-- FixAFlood: weekly review reminders after a signed Certificate of Satisfaction.
-- Every customer gets the same request (no review gating). Up to 4 weekly emails; stops when they tap a review
-- button, say they already left one, or opt out. Run after 019. Safe to re-run.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists review_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  lead_id uuid references leads(id) on delete cascade,
  document_id uuid references job_documents(id) on delete set null,
  email text, name text,
  token uuid not null default gen_random_uuid(),
  sent_count int not null default 0,
  last_sent_at timestamptz,
  next_send_at timestamptz not null default now() + interval '7 days',
  clicked_at timestamptz, clicked_site text,
  stopped_at timestamptz, stop_reason text,          -- already_reviewed, unsubscribed, max_reached
  created_at timestamptz default now()
);
create unique index if not exists review_requests_token_idx on review_requests (token);
create unique index if not exists review_requests_doc_idx on review_requests (document_id);
alter table review_requests enable row level security;
drop policy if exists "Company and staff read review requests" on review_requests;
create policy "Company and staff read review requests" on review_requests for select to authenticated
  using (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company stops review requests" on review_requests;
create policy "Company stops review requests" on review_requests for update to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));

-- Start the reminders when a Certificate of Satisfaction is signed
create or replace function start_review_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare l leads; em text;
begin
  if new.kind = 'certificate_satisfaction' and new.status = 'signed' and old.status is distinct from 'signed' then
    select * into l from leads where id = new.lead_id;
    select coalesce(nullif(s.signer_email,''), l.email) into em from document_signatures s
      where s.document_id = new.id and s.action = 'signed' order by s.created_at desc limit 1;
    em := coalesce(em, l.email);
    if em is not null then
      insert into review_requests (company_id, lead_id, document_id, email, name)
      values (new.company_id, new.lead_id, new.id, lower(trim(em)), coalesce(new.signer_name, trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,''))))
      on conflict (document_id) do nothing;
      update leads set stage = 'review_requested' where id = new.lead_id and stage in ('won','in_progress','completed');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists job_documents_review on job_documents;
create trigger job_documents_review after update of status on job_documents for each row execute function start_review_request();

-- Public, by token: record a review click and return where to go
create or replace function review_click(t uuid, site text) returns text
language plpgsql security definer set search_path = public as $$
declare r review_requests; st jsonb; url text;
begin
  select * into r from review_requests where token = t;
  if r.id is null then return null; end if;
  select doc_settings into st from companies where id = r.company_id;
  url := st ->> (case site when 'google' then 'google_review_url' when 'yelp' then 'yelp_url' when 'facebook' then 'facebook_url'
                           when 'bbb' then 'bbb_url' else 'other_review_url' end);
  update review_requests set clicked_at = coalesce(clicked_at, now()), clicked_site = coalesce(clicked_site, site) where id = r.id;
  insert into lead_activities (lead_id, kind, body, author_email) values (r.lead_id, 'system', 'Customer opened the ' || site || ' review link', 'customer');
  return url;
end $$;

create or replace function review_stop(t uuid, why text) returns json
language plpgsql security definer set search_path = public as $$
declare r review_requests;
begin
  select * into r from review_requests where token = t;
  if r.id is null then return json_build_object('error', 'Link not found.'); end if;
  update review_requests set stopped_at = coalesce(stopped_at, now()),
    stop_reason = coalesce(stop_reason, case when why = 'reviewed' then 'already_reviewed' else 'unsubscribed' end) where id = r.id;
  insert into lead_activities (lead_id, kind, body, author_email)
  values (r.lead_id, 'system', case when why = 'reviewed' then 'Customer says they already left a review' else 'Customer turned off review reminders' end, 'customer');
  return json_build_object('ok', true, 'company', (select name from companies where id = r.company_id));
end $$;

create or replace function review_links_for(t uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('company', c.name, 'logo_url', c.logo_url, 'settings', json_build_object(
    'google', (c.doc_settings ->> 'google_review_url') is not null, 'yelp', (c.doc_settings ->> 'yelp_url') is not null,
    'facebook', (c.doc_settings ->> 'facebook_url') is not null, 'bbb', (c.doc_settings ->> 'bbb_url') is not null,
    'other', (c.doc_settings ->> 'other_review_url') is not null, 'other_label', c.doc_settings ->> 'other_review_label'))
  from review_requests r join companies c on c.id = r.company_id where r.token = t;
$$;

grant execute on function review_click(uuid, text), review_stop(uuid, text), review_links_for(uuid) to anon, authenticated;

-- Daily at 9 a.m. Pacific (17:00 UTC) send any reminders that are due
do $$ begin perform cron.unschedule('review-reminders'); exception when others then null; end $$;
select cron.schedule('review-reminders', '0 17 * * *', $c$
  select net.http_post(url := 'https://ndmpnrolasnmififwhah.supabase.co/functions/v1/send-estimate',
    body := '{"action":"review_reminders"}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
$c$);

select 'review reminders ready' as result;
