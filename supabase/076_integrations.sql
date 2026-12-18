-- 076: Integrations for providers: API keys and outgoing webhooks (Zapier, Make, any URL).
-- API keys: the company owner makes a key in the portal (shown once). Only a SHA-256 hash is stored.
-- The api Edge Function checks the key and works only on that company's data.
-- Webhooks: when something happens (new lead, stage change, signed estimate, invoice sent or paid)
-- FixAFlood POSTs JSON to each of the company's webhook URLs, signed with that hook's secret.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_net;

create table if not exists company_api_keys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  created_by text, created_at timestamptz default now(),
  last_used_at timestamptz, revoked_at timestamptz
);
create index if not exists company_api_keys_co_idx on company_api_keys (company_id);
alter table company_api_keys enable row level security;
drop policy if exists "company and staff read keys" on company_api_keys;
create policy "company and staff read keys" on company_api_keys for select to authenticated using (is_staff() or company_id in (select my_company_ids()));

create or replace function create_api_key(cid uuid, kname text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare raw text;
begin
  if not (is_staff() or is_company_owner(cid)) then raise exception 'Only the company owner can make API keys'; end if;
  raw := 'faf_live_' || encode(gen_random_bytes(24), 'hex');
  insert into company_api_keys (company_id, name, prefix, key_hash, created_by)
    values (cid, coalesce(nullif(trim(kname), ''), 'API key'), left(raw, 14), encode(digest(raw, 'sha256'), 'hex'), auth.jwt()->>'email');
  return raw;
end $$;
grant execute on function create_api_key(uuid, text) to authenticated;

create or replace function revoke_api_key(kid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select company_id into cid from company_api_keys where id = kid;
  if cid is null or not (is_staff() or is_company_owner(cid)) then raise exception 'Not allowed'; end if;
  update company_api_keys set revoked_at = now() where id = kid and revoked_at is null;
end $$;
grant execute on function revoke_api_key(uuid) to authenticated;

create table if not exists company_webhooks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text,
  url text not null check (url ~ '^https://'),
  events text[] not null default array['lead.created','lead.stage_changed','estimate.signed','invoice.sent','invoice.paid'],
  secret text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  active boolean not null default true,
  created_by text, created_at timestamptz default now(),
  last_sent_at timestamptz, last_event text, sent_count int not null default 0
);
create index if not exists company_webhooks_co_idx on company_webhooks (company_id);
alter table company_webhooks enable row level security;
drop policy if exists "company and staff manage hooks" on company_webhooks;
create policy "company and staff manage hooks" on company_webhooks for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));

create or replace function fire_webhooks(cid uuid, ev text, payload jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare h record; body jsonb;
begin
  if cid is null then return; end if;
  for h in select * from company_webhooks where company_id = cid and active and ev = any(events) loop
    body := jsonb_build_object('event', ev, 'sent_at', now(), 'company_id', cid, 'data', payload);
    perform net.http_post(url := h.url, body := body,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-FixAFlood-Event', ev,
        'X-FixAFlood-Signature', encode(hmac(body::text, h.secret, 'sha256'), 'hex')),
      timeout_milliseconds := 8000);
    update company_webhooks set last_sent_at = now(), last_event = ev, sent_count = sent_count + 1 where id = h.id;
  end loop;
exception when others then
  raise warning 'webhook % failed: %', ev, sqlerrm;   -- never block the change that fired it
end $$;
revoke all on function fire_webhooks(uuid, text, jsonb) from public, anon, authenticated;

create or replace function lead_payload(l leads) returns jsonb language sql stable as $$
  select jsonb_build_object('id', l.id, 'lead_code', l.lead_code, 'received_at', l.received_at, 'stage', l.stage, 'source', l.source,
    'damage_type', l.damage_type, 'first_name', l.first_name, 'last_name', l.last_name, 'phone', l.phone, 'email', l.email,
    'address', l.address, 'zip', l.zip, 'description', l.description, 'job_value', l.job_value,
    'portal_url', 'https://fixaflood.com/portal/?lead=' || l.id)
$$;

create or replace function leads_webhooks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.company_id is not null then perform fire_webhooks(new.company_id, 'lead.created', lead_payload(new));
  elsif tg_op = 'UPDATE' then
    if old.company_id is null and new.company_id is not null then perform fire_webhooks(new.company_id, 'lead.created', lead_payload(new));
    elsif new.stage is distinct from old.stage then perform fire_webhooks(new.company_id, 'lead.stage_changed', lead_payload(new) || jsonb_build_object('previous_stage', old.stage));
    end if;
  end if;
  return new;
end $$;
drop trigger if exists leads_webhooks on leads;
create trigger leads_webhooks after insert or update of company_id, stage on leads for each row execute function leads_webhooks();

create or replace function estimates_webhooks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.signed_at is not null and (tg_op = 'INSERT' or old.signed_at is null) then
    perform fire_webhooks(new.company_id, 'estimate.signed', jsonb_build_object('id', new.id, 'estimate_no', new.estimate_no, 'title', new.title,
      'total', new.total, 'signed_at', new.signed_at, 'lead_id', new.lead_id));
  end if;
  return new;
end $$;
drop trigger if exists estimates_webhooks on estimates;
create trigger estimates_webhooks after insert or update of signed_at on estimates for each row execute function estimates_webhooks();

create or replace function invoices_webhooks() returns trigger
language plpgsql security definer set search_path = public as $$
declare p jsonb;
begin
  p := jsonb_build_object('id', new.id, 'invoice_no', new.invoice_no, 'status', new.status, 'total', new.total, 'amount_paid', new.amount_paid,
    'due_on', new.due_on, 'issued_on', new.issued_on, 'lead_id', new.lead_id);
  if new.sent_at is not null and (tg_op = 'INSERT' or old.sent_at is null) then perform fire_webhooks(new.company_id, 'invoice.sent', p); end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then perform fire_webhooks(new.company_id, 'invoice.paid', p); end if;
  return new;
end $$;
drop trigger if exists invoices_webhooks on invoices;
create trigger invoices_webhooks after insert or update of sent_at, status on invoices for each row execute function invoices_webhooks();

insert into portal_features (key, name, description, min_plan, sort) values
  ('integrations', 'Integrations', 'QuickBooks, Stripe, webhooks and Zapier, API keys, calendar feed and CallRail', 'pro', 12)
on conflict (key) do nothing;

-- send a sample event to one hook (the "Send test" button)
create or replace function test_webhook(hid uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare h record; body jsonb;
begin
  select * into h from company_webhooks where id = hid;
  if h.id is null or not (is_staff() or h.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  body := jsonb_build_object('event', 'test', 'sent_at', now(), 'company_id', h.company_id,
    'data', jsonb_build_object('message', 'Test from FixAFlood. Real events look like this, with the record under data.'));
  perform net.http_post(url := h.url, body := body, headers := jsonb_build_object('Content-Type', 'application/json', 'X-FixAFlood-Event', 'test',
    'X-FixAFlood-Signature', encode(hmac(body::text, h.secret, 'sha256'), 'hex')), timeout_milliseconds := 8000);
  update company_webhooks set last_sent_at = now(), last_event = 'test', sent_count = sent_count + 1 where id = h.id;
end $$;
grant execute on function test_webhook(uuid) to authenticated;
