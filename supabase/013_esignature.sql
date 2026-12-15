-- FixAFlood: e-signature on estimates. Customers sign at fixaflood.com/sign/?t=<link code> (email/text link or on site).
-- Run in Supabase > SQL Editor after 012. Safe to re-run.

create table if not exists estimate_signatures (
  id uuid primary key default gen_random_uuid(),
  estimate_id uuid not null references estimates(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  action text not null default 'signed' check (action in ('signed','declined')),
  signer_name text not null,
  signer_email text,
  signature_png text,              -- drawn signature (PNG data URL)
  reason text,                     -- decline reason
  snapshot jsonb not null,         -- exactly what the customer saw: totals, lines, terms
  ip text, user_agent text,
  created_at timestamptz default now()
);
create index if not exists estimate_signatures_est_idx on estimate_signatures (estimate_id);
alter table estimate_signatures enable row level security;
drop policy if exists "Company and staff read signatures" on estimate_signatures;
create policy "Company and staff read signatures" on estimate_signatures for select to authenticated
  using (is_staff() or company_id in (select my_company_ids()));

-- Customer-facing view of an estimate (no costs or margins). Callable without logging in, by link code only.
create or replace function estimate_for_signing(t uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare e estimates; l leads; c companies; s estimate_signatures;
begin
  select * into e from estimates where public_token = t;
  if e.id is null or e.status = 'void' then return json_build_object('error', 'This estimate link is not valid.'); end if;
  select * into l from leads where id = e.lead_id;
  select * into c from companies where id = e.company_id;
  select * into s from estimate_signatures where estimate_id = e.id order by created_at desc limit 1;
  return json_build_object(
    'estimate', json_build_object('estimate_no', e.estimate_no, 'title', e.title, 'status', e.status, 'created_at', e.created_at,
      'subtotal', e.subtotal, 'op_pct', e.op_pct, 'op_amount', e.op_amount, 'tax_pct', e.tax_pct, 'tax_amount', e.tax_amount,
      'minimum', e.minimum, 'total', e.total, 'notes', e.notes, 'terms', e.terms, 'signed_at', e.signed_at, 'signer_name', e.signer_name),
    'lines', (select coalesce(json_agg(json_build_object('section', x.section, 'description', x.description, 'unit', x.unit,
              'qty', x.qty, 'unit_price', x.unit_price) order by x.seq), '[]'::json) from estimate_lines x where x.estimate_id = e.id),
    'customer', json_build_object('name', trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')), 'email', l.email,
              'address', l.address, 'zip', l.zip),
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
              'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info,
              'iicrc_firm', c.iicrc_firm, 'insurance_info', c.insurance_info),
    'signature', case when s.id is null then null else json_build_object('action', s.action, 'signer_name', s.signer_name,
              'signature_png', s.signature_png, 'created_at', s.created_at, 'reason', s.reason) end);
end $$;

create or replace function sign_estimate(t uuid, signer text, signer_email text, sig text, agree boolean) returns json
language plpgsql security definer set search_path = public as $$
declare e estimates; snap json; hdr json;
begin
  if not coalesce(agree, false) then return json_build_object('error', 'Please check the box to agree.'); end if;
  if length(trim(coalesce(signer, ''))) < 2 then return json_build_object('error', 'Please type your full name.'); end if;
  if sig is null or sig !~ '^data:image/png;base64,' or length(sig) < 500 or length(sig) > 600000 then
    return json_build_object('error', 'Please draw your signature.'); end if;
  select * into e from estimates where public_token = t for update;
  if e.id is null or e.status in ('void') then return json_build_object('error', 'This estimate link is not valid.'); end if;
  if e.status = 'signed' then return json_build_object('ok', true, 'already', true); end if;
  if e.status = 'declined' then return json_build_object('error', 'This estimate was declined. Contact the company for a new one.'); end if;
  snap := estimate_for_signing(t);
  begin hdr := current_setting('request.headers', true)::json; exception when others then hdr := null; end;
  insert into estimate_signatures (estimate_id, company_id, action, signer_name, signer_email, signature_png, snapshot, ip, user_agent)
  values (e.id, e.company_id, 'signed', trim(signer), nullif(trim(coalesce(signer_email,'')), ''), sig, snap::jsonb,
          split_part(coalesce(hdr ->> 'x-forwarded-for', ''), ',', 1), left(coalesce(hdr ->> 'user-agent', ''), 300));
  update estimates set status = 'signed', signed_at = now(), signer_name = trim(signer) where id = e.id;
  update leads set stage = 'won' where id = e.lead_id and stage in ('new','contacted','inspection_scheduled','estimate_sent');
  insert into lead_activities (lead_id, kind, body, author_email)
  values (e.lead_id, 'system', 'Estimate ' || e.estimate_no || ' signed by ' || trim(signer) || ' ($' || to_char(coalesce(e.total,0), 'FM999,999,990.00') || ')', 'customer');
  return json_build_object('ok', true);
end $$;

create or replace function decline_estimate(t uuid, signer text, why text) returns json
language plpgsql security definer set search_path = public as $$
declare e estimates;
begin
  select * into e from estimates where public_token = t for update;
  if e.id is null or e.status in ('void','signed','declined') then return json_build_object('error', 'This estimate can no longer be declined.'); end if;
  insert into estimate_signatures (estimate_id, company_id, action, signer_name, reason, snapshot)
  values (e.id, e.company_id, 'declined', coalesce(nullif(trim(signer),''), 'Customer'), left(why, 1000), estimate_for_signing(t)::jsonb);
  update estimates set status = 'declined' where id = e.id;
  insert into lead_activities (lead_id, kind, body, author_email)
  values (e.lead_id, 'system', 'Estimate ' || e.estimate_no || ' declined' || coalesce(': ' || nullif(trim(why),''), ''), 'customer');
  return json_build_object('ok', true);
end $$;

grant execute on function estimate_for_signing(uuid) to anon, authenticated;
grant execute on function sign_estimate(uuid, text, text, text, boolean) to anon, authenticated;
grant execute on function decline_estimate(uuid, text, text) to anon, authenticated;

-- Sending an estimate moves the lead to "Estimate sent"
create or replace function estimate_sent_stage() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'sent' and (old.status is distinct from 'sent') then
    update leads set stage = 'estimate_sent' where id = new.lead_id and stage in ('new','contacted','inspection_scheduled');
  end if;
  return new;
end $$;
drop trigger if exists estimates_sent_stage on estimates;
create trigger estimates_sent_stage after update on estimates for each row execute function estimate_sent_stage();

select 'e-signature ready' as status;
