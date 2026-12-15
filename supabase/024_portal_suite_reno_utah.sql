-- FixAFlood: Pro Portal suite as a paid add-on per company, plus Allied's owned markets in Reno and Utah.
-- Run in Supabase > SQL Editor after 023. Safe to re-run.

-- 0. Let scripts run from the Supabase SQL Editor get past the company safety checks.
--    Website and portal requests come in through the API (as 'authenticator'), so they are still checked.
create or replace function guard_company_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' or session_user <> 'authenticator' then return new; end if;  -- SQL Editor and server scripts pass; website requests are checked
  if new.owner_id is distinct from old.owner_id or new.slug is distinct from old.slug
     or new.listing_tier is distinct from old.listing_tier or new.claimed is distinct from old.claimed
     or new.verified is distinct from old.verified or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.home_territory_id is distinct from old.home_territory_id then
    raise exception 'Only the FixAFlood team can change that field';
  end if;
  return new;
end $$;

-- 1. The suite: estimates, e-signature documents, forms, job file, price list, templates, review requests
insert into plans (key, name, price_monthly, price_annual, description, sort) values
  ('portal_suite', 'Pro Portal suite', 149, 1788,
   'Estimates with e-signature, the 9 signable job documents, job file (photos, moisture, drying logs), price list and templates, review requests. Includes 3 users; each extra user is the per-user price.', 4),
  ('portal_suite_user', 'Pro Portal extra user', 29, 348, 'Each portal user beyond the 3 included with the suite.', 5)
on conflict (key) do nothing;

alter table companies add column if not exists portal_suite boolean not null default false;
alter table companies add column if not exists portal_suite_price numeric;          -- blank = plan price
alter table companies add column if not exists portal_suite_since date;

-- Only the FixAFlood team can turn the suite on or off (companies cannot switch it on themselves)
create or replace function guard_company_suite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' or session_user <> 'authenticator' then return new; end if;  -- SQL Editor and server scripts pass; website requests are checked
  if new.portal_suite is distinct from old.portal_suite or new.portal_suite_price is distinct from old.portal_suite_price
     or new.portal_suite_since is distinct from old.portal_suite_since or new.onboarding_status is distinct from old.onboarding_status then
    raise exception 'Only the FixAFlood team can change the portal suite or onboarding status';
  end if;
  return new;
end $$;
drop trigger if exists companies_suite_guard on companies;
create trigger companies_suite_guard before update on companies for each row execute function guard_company_suite();

-- Allied already uses everything
update companies set portal_suite = true, portal_suite_since = coalesce(portal_suite_since, current_date) where slug = 'allied-restoration-company';

-- 2. Allied-owned startup markets: Reno and Salt Lake City
insert into companies (name, slug, email, phone, listing_tier, claimed, verified, onboarding_status, portal_suite, portal_suite_since, city, state)
values ('Allied Restoration Company Reno', 'allied-restoration-company-reno', 'michael@teamallied.co', null, 'exclusive', true, true, 'live', true, current_date, 'Reno', 'NV'),
       ('Allied Restoration Company Utah', 'allied-restoration-company-utah', 'michael@teamallied.co', null, 'exclusive', true, true, 'live', true, current_date, 'Salt Lake City', 'UT')
on conflict (slug) do update set portal_suite = true, verified = true, onboarding_status = 'live';

insert into company_members (company_id, email, name, role)
select id, 'michael@teamallied.co', 'Michael Tabayoyon', 'owner' from companies where slug in ('allied-restoration-company-reno','allied-restoration-company-utah')
on conflict (company_id, email) do update set role = 'owner';

-- Copy the starter forms and Allied's document settings into both, so they are ready to work
update companies c set doc_settings = a.doc_settings
from companies a where a.slug = 'allied-restoration-company' and c.slug in ('allied-restoration-company-reno','allied-restoration-company-utah')
  and (c.doc_settings is null or c.doc_settings = '{}'::jsonb);
insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
select c.id, t.kind, t.name, t.body, t.company_signs, t.sort, t.library_key from doc_templates t, companies c
where t.company_id is null and c.slug in ('allied-restoration-company-reno','allied-restoration-company-utah')
  and not exists (select 1 from doc_templates x where x.company_id = c.id and x.library_key = t.library_key);

-- House territories owned by the new companies, still carrying their market price
update territories set status = 'house', exclusive_company_id = (select id from companies where slug = 'allied-restoration-company-reno'),
  company_name = 'Allied Restoration Company Reno', price_monthly = 299, price_annual = 3588
where slug = 'nv-reno';
update territories set status = 'house', exclusive_company_id = (select id from companies where slug = 'allied-restoration-company-utah'),
  company_name = 'Allied Restoration Company Utah', price_monthly = 249, price_annual = 2988
where slug = 'ut-salt-lake-city';
update companies c set home_territory_id = t.id from territories t
where (c.slug, t.slug) in (('allied-restoration-company-reno','nv-reno'), ('allied-restoration-company-utah','ut-salt-lake-city'));

select c.name, c.portal_suite, t.city, t.status, t.price_monthly
from companies c left join territories t on t.exclusive_company_id = c.id
where c.slug like 'allied-restoration-company%' order by c.name, t.city;
