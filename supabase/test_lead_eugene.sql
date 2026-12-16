-- FixAFlood: add a fresh TEST lead to Allied Restoration Company Eugene, for trying the job file, drying defaults and documents.
-- Safe to run more than once: each run adds one more test lead with its own code.
insert into leads (lead_code, company_id, territory_id, source, damage_type, first_name, last_name, phone, email, address, zip,
                   description, stage, property_type, date_of_loss, assigned_to)
select 'EUG-TEST-' || to_char(now() at time zone 'America/Los_Angeles', 'MMDD-HH24MI'),
       c.id, c.home_territory_id, 'test', 'Burst pipe', 'Test', 'Lead (demo)', '(855) 349-2356', 'michael+eugene@teamallied.co',
       '125 E 8th Ave, Eugene, OR', '97401',
       'TEST LEAD: burst supply line under the kitchen sink, water into the hallway and hardwood floor. Not a real customer.',
       'new', 'residential', current_date, 'Michael Tabayoyon'
from companies c where c.slug = 'allied-restoration-company-eugene'
returning lead_code, first_name, last_name, address, stage;
