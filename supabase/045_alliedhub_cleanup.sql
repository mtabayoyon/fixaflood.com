-- Script 45: clean up the AlliedHub customer import
-- The import ran on the older page code, which guessed a vertical for contacts AlliedHub had not tagged.
-- This marks those guesses Unsorted and sets their Biz Dev accounts to Prospect. Real AlliedHub verticals stay as they are.

drop table if exists ah_verticals;
create temp table ah_verticals(v text);
insert into ah_verticals values
('Property Managers'),('Potential Restoration Clients'),('Commercial Electrician'),('Rental Sales'),
('Solar Power/Panel Companies'),('Restoration Companies'),('Construction Companies'),('TPA Program'),
('Catastrophe Response Worker'),('Rental Company (Re-Rents)'),('Healthcare Companies'),('Events'),('Burning Man'),
('Insurance Adjusters / Agents'),('Plumber'),('Equipment Rocket MarketPlace'),('Flooring'),('Asbestos/Lead/Mold Testing'),
('Equipment Sales'),('Electrical Contractor'),('Potential Vendor / Vendee'),('Current Vendor / Vendee'),('Potential Hires'),
('Equipment Repair / Maintenance'),('Drywall Contractor'),('Contents Cleaning'),('Cleaners'),('Newly Imported Restoration Contacts');

update customers set vertical = 'Unsorted'
where source = 'alliedhub' and coalesce(vertical, '') not in (select v from ah_verticals);

update referral_partners p set category = 'Unsorted', status = 'prospect'
where p.category not in (select v from ah_verticals)
  and p.id in (select account_id from customers where source = 'alliedhub' and account_id is not null)
  and not exists (select 1 from referral_touches t where t.partner_id = p.id)
  and not exists (select 1 from leads l where l.referral_partner_id = p.id);

select
  (select count(*) from customers where source = 'alliedhub') as alliedhub_customers,
  (select count(*) from customers where source = 'alliedhub' and type = 'commercial') as commercial,
  (select count(*) from customers where source = 'alliedhub' and vertical = 'Unsorted') as unsorted,
  (select count(*) from referral_partners where id in (select account_id from customers where source = 'alliedhub')) as bizdev_accounts;
