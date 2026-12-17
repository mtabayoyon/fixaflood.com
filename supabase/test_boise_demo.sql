-- FixAFlood: Boise demo account for michael@michaeltaylorproperties.com, so he can look around the Pro Portal.
-- Creates "Michael Taylor Properties (Boise demo)" with the full portal suite, Allied's forms and settings,
-- and 10 TEST jobs in different pipeline stages. Boise is NOT assigned to him: real Boise leads do not go to this account.
-- Run in Supabase > SQL Editor. Safe to re-run (test jobs are only added once).

insert into companies (name, slug, email, phone, listing_tier, claimed, verified, onboarding_status, portal_suite, portal_suite_since, city, state, home_territory_id)
select 'Michael Taylor Properties (Boise demo)', 'demo-boise-michael-taylor', 'michael@michaeltaylorproperties.com', null, 'free', true, false, 'approved', true, current_date, 'Boise', 'ID', t.id
from territories t where t.slug = 'id-boise'
on conflict (slug) do update set portal_suite = true, onboarding_status = coalesce(companies.onboarding_status, 'approved');

insert into company_members (company_id, email, name, role)
select id, 'michael@michaeltaylorproperties.com', 'Michael', 'owner' from companies where slug = 'demo-boise-michael-taylor'
on conflict (company_id, email) do update set role = 'owner';

-- Allied's document settings and the starter forms
update companies c set doc_settings = a.doc_settings
from companies a where a.slug = 'allied-restoration-company' and c.slug = 'demo-boise-michael-taylor'
  and (c.doc_settings is null or c.doc_settings = '{}'::jsonb);
insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
select c.id, t.kind, t.name, t.body, t.company_signs, t.sort, t.library_key from doc_templates t, companies c
where t.company_id is null and c.slug = 'demo-boise-michael-taylor'
  and not exists (select 1 from doc_templates x where x.company_id = c.id and x.library_key = t.library_key);

-- 10 test jobs across the pipeline (no customer emails, so nothing is ever emailed to anyone)
insert into leads (lead_code, company_id, territory_id, source, damage_type, first_name, last_name, phone, email, address, zip,
                   description, stage, property_type, date_of_loss, assigned_to, received_at, stage_changed_at)
select 'BOISE-DEMO-' || d.n, c.id, c.home_territory_id, 'test', d.dmg, d.fn, 'Sample (demo)', d.ph, null, d.addr, d.zip,
       'DEMO JOB, not a real customer. ' || d.what, d.stage, d.ptype, current_date - d.age, 'Michael',
       now() - (d.age || ' days')::interval, now() - (d.in_stage || ' days')::interval
from companies c
cross join (values
  (1,  'Burst pipe',       'Dana',   '(208) 555-0101', '1200 W Main St, Boise, ID',          '83702', 'Supply line burst under the kitchen sink, water into the hallway.', 'new',                  'residential', 0,  0),
  (2,  'Water heater leak', 'Chris',  '(208) 555-0102', '3400 N Cole Rd, Boise, ID',          '83704', 'Water heater failed in the garage, drywall wet on two walls.',       'contacted',            'residential', 1,  0),
  (3,  'Toilet overflow',  'Jordan', '(208) 555-0103', '850 E Park Blvd, Boise, ID',          '83712', 'Upstairs toilet overflowed, ceiling stain in the living room.',      'inspection_scheduled', 'residential', 2,  1),
  (4,  'Roof leak',        'Taylor', '(208) 555-0104', '5600 W Overland Rd, Boise, ID',       '83705', 'Roof leak over the office suite, ceiling tiles and carpet wet.',     'estimate_sent',        'commercial',  4,  2),
  (5,  'Dishwasher leak',  'Morgan', '(208) 555-0105', '2100 E Fairview Ave, Meridian, ID',   '83642', 'Dishwasher leaked for days, cupboards and hardwood affected.',       'won',                  'residential', 5,  1),
  (6,  'Washing machine',  'Casey',  '(208) 555-0106', '7800 W Ustick Rd, Boise, ID',         '83704', 'Washer hose failed in the laundry room, water into two bedrooms.',  'drying',               'residential', 6,  3),
  (7,  'Frozen pipe',      'Riley',  '(208) 555-0107', '400 S Capitol Blvd, Boise, ID',       '83702', 'Frozen sprinkler line burst in a retail space.',                      'dry',                  'commercial',  12, 2),
  (8,  'Slab leak',        'Avery',  '(208) 555-0108', '1500 N Eagle Rd, Eagle, ID',          '83616', 'Slab leak under the bathroom, flooring and baseboards removed.',     'repairs',              'residential', 20, 5),
  (9,  'Ice maker line',   'Quinn',  '(208) 555-0109', '9100 W Fairview Ave, Boise, ID',      '83704', 'Ice maker line leak, drying finished and repairs done.',             'invoiced',             'residential', 30, 4),
  (10, 'Sewer backup',     'Jamie',  '(208) 555-0110', '2600 S Vista Ave, Boise, ID',         '83705', 'Basement sewer backup, cleaned, dried, rebuilt and paid.',           'paid',                 'residential', 45, 3)
) as d(n, dmg, fn, ph, addr, zip, what, stage, ptype, age, in_stage)
where c.slug = 'demo-boise-michael-taylor'
  and not exists (select 1 from leads l where l.lead_code = 'BOISE-DEMO-' || d.n);

select c.name, c.portal_suite, c.onboarding_status,
  (select string_agg(m.email || ' (' || m.role || ')', ', ') from company_members m where m.company_id = c.id) as team,
  (select string_agg(l.stage, ', ' order by l.lead_code) from leads l where l.company_id = c.id) as test_jobs
from companies c where c.slug = 'demo-boise-michael-taylor';
