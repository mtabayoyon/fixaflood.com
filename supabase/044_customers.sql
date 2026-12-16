-- FixAFlood: Customers for every company in the Pro Portal (Sales > Customers), importable from QuickBooks, HubSpot,
-- JobSight or any CSV. Each customer is residential or commercial with a vertical; commercial customers can be linked
-- to a Biz Dev account. Run in Supabase > SQL Editor. Safe to re-run.

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,                      -- person or business name as it shows to the team
  company_name text,                       -- business name for commercial customers
  email text, phone text,
  address text, city text, state text, zip text,
  type text not null default 'residential' check (type in ('residential','commercial')),
  vertical text,                           -- Residential homeowner, Property management, HOA / community management, ...
  account_id uuid references referral_partners(id) on delete set null,   -- Biz Dev account for commercial customers
  source text not null default 'manual',   -- quickbooks, hubspot, jobsight, csv, manual
  external_id text,
  total_sales numeric, last_activity date,
  notes text,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists customers_co_idx on customers (company_id, name);
create index if not exists customers_email_idx on customers (company_id, lower(email));
create index if not exists customers_phone_idx on customers (company_id, phone);
drop trigger if exists customers_touch on customers;
create trigger customers_touch before update on customers for each row execute function touch_updated_at();
alter table customers enable row level security;
drop policy if exists "Company and staff manage" on customers;
create policy "Company and staff manage" on customers for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));

alter table leads add column if not exists customer_id uuid references customers(id) on delete set null;
create index if not exists leads_customer_idx on leads (customer_id);

select 'ready' as customers;
