-- FixAFlood: test Allied-owned market for Eugene, Oregon and the surrounding area.
-- Creates "Allied Restoration Company Eugene" (verified, live, portal suite on, Michael and Ty as owners, Allied forms and settings copied in)
-- and gives it the Eugene territory as a house territory, routing every lead from ZIP codes starting with 974
-- (Eugene, Springfield, Cottage Grove, Junction City, Creswell, Veneta, Florence, Oakridge and the rest of the 974 area).
-- Run in Supabase > SQL Editor. Safe to re-run.

insert into companies (name, slug, email, phone, listing_tier, claimed, verified, onboarding_status, portal_suite, portal_suite_since, city, state)
values ('Allied Restoration Company Eugene', 'allied-restoration-company-eugene', 'michael@teamallied.co', null, 'exclusive', true, true, 'live', true, current_date, 'Eugene', 'OR')
on conflict (slug) do update set portal_suite = true, verified = true, onboarding_status = 'live';

insert into company_members (company_id, email, name, role)
select id, 'michael@teamallied.co', 'Michael Tabayoyon', 'owner' from companies where slug = 'allied-restoration-company-eugene'
on conflict (company_id, email) do update set role = 'owner';

-- Ty Amelung is also an owner of the Eugene company
insert into company_members (company_id, email, name, role)
select id, 'ty@teamallied.co', 'Ty Amelung', 'owner' from companies where slug = 'allied-restoration-company-eugene'
on conflict (company_id, email) do update set role = 'owner';

-- Allied's document settings and the starter forms (work authorizations, change order, COS, drying report and the rest)
update companies c set doc_settings = a.doc_settings
from companies a where a.slug = 'allied-restoration-company' and c.slug = 'allied-restoration-company-eugene'
  and (c.doc_settings is null or c.doc_settings = '{}'::jsonb);
insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
select c.id, t.kind, t.name, t.body, t.company_signs, t.sort, t.library_key from doc_templates t, companies c
where t.company_id is null and c.slug = 'allied-restoration-company-eugene'
  and not exists (select 1 from doc_templates x where x.company_id = c.id and x.library_key = t.library_key);

-- Eugene becomes a house territory for the new company, keeping its market price, and covers the whole 974 ZIP area
update territories set status = 'house', exclusive_company_id = (select id from companies where slug = 'allied-restoration-company-eugene'),
  company_name = 'Allied Restoration Company Eugene', zip3 = '974'
where slug = 'or-eugene';
update companies c set home_territory_id = t.id from territories t
where c.slug = 'allied-restoration-company-eugene' and t.slug = 'or-eugene';

select c.name, c.verified, c.portal_suite, t.city, t.status, t.zip3, t.price_monthly,
  (select string_agg(m.email || ' (' || m.role || ')', ', ') from company_members m where m.company_id = c.id) as team
from companies c left join territories t on t.exclusive_company_id = c.id
where c.slug = 'allied-restoration-company-eugene';
