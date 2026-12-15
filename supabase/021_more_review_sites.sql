-- FixAFlood: review links for Angi, HomeAdvisor, Nextdoor, Houzz and Thumbtack too (set in the portal's Company tab).
-- Run after 020. Safe to re-run.
create or replace function review_click(t uuid, site text) returns text
language plpgsql security definer set search_path = public as $$
declare r review_requests; st jsonb; url text; k text;
begin
  select * into r from review_requests where token = t;
  if r.id is null then return null; end if;
  select doc_settings into st from companies where id = r.company_id;
  k := case when site = 'google' then 'google_review_url' when site = 'other' then 'other_review_url'
            when site in ('yelp','facebook','bbb','angi','homeadvisor','nextdoor','houzz','thumbtack') then site || '_url' else null end;
  if k is null then return null; end if;
  url := st ->> k;
  update review_requests set clicked_at = coalesce(clicked_at, now()), clicked_site = coalesce(clicked_site, site) where id = r.id;
  insert into lead_activities (lead_id, kind, body, author_email) values (r.lead_id, 'system', 'Customer opened the ' || site || ' review link', 'customer');
  return url;
end $$;
grant execute on function review_click(uuid, text) to anon, authenticated;
select 'review sites ready' as result;
