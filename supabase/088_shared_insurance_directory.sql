-- 088: carriers and adjusters any pro adds are shared with every Pro Portal user.
-- Only business contact details for carriers and adjusters: name, title, email, phone, claims line.
-- Nothing about the customer or the claim is shared.
alter table insurance_contacts add column if not exists shared boolean not null default true;
update insurance_contacts set shared = true where shared is distinct from true and source = 'Added from a job';
drop policy if exists "Pro users read shared and own" on insurance_contacts;
create policy "Pro users read shared and own" on insurance_contacts for select to authenticated
  using (company_id is null or shared or is_staff() or company_id in (select my_company_ids()));

alter table insurance_carriers add column if not exists community boolean not null default false;
alter table insurance_carriers add column if not exists added_by_company uuid references companies(id) on delete set null;
drop policy if exists carriers_add on insurance_carriers;
create policy carriers_add on insurance_carriers for insert to authenticated
  with check (community and added_by_company in (select my_company_ids()));
-- a pro may fill in blanks on a carrier another pro added (staff-verified carriers stay staff-only)
drop policy if exists carriers_fill on insurance_carriers;
create policy carriers_fill on insurance_carriers for update to authenticated
  using (community and exists (select 1 from my_company_ids())) with check (community);
drop policy if exists carriers_staff on insurance_carriers;
create policy carriers_staff on insurance_carriers for all to authenticated using (is_staff()) with check (is_staff());
select 'ok' as status;
