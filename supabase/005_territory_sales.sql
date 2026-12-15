-- FixAFlood: territory sales fields used by Stripe checkout (lead catcher script) and lead routing.
-- Run in Supabase > SQL Editor. Safe to re-run.
alter table territories add column if not exists pending_until timestamptz;
alter table territories add column if not exists checkout_session text;
alter table territories add column if not exists company_name text;
alter table territories add column if not exists contact_name text;
alter table territories add column if not exists contact_email text;
alter table territories add column if not exists contact_phone text;
alter table territories add column if not exists paid_on timestamptz;
alter table territories add column if not exists renews_on timestamptz;
alter table territories add column if not exists stripe_subscription text;
alter table territories add column if not exists lead_email text;
alter table territories add column if not exists zip3 text;
alter table territories add column if not exists listing_id text;
alter table territories add column if not exists website text;

alter table territories drop constraint if exists territories_status_check;
alter table territories add constraint territories_status_check
  check (status in ('available','pending','verifying','reserved','sold','house','paused'));

-- Buyer contact details are private: the public can no longer read territories directly.
drop policy if exists "Public can read territories" on territories;
create or replace view public_territories with (security_invoker = false) as
  select id, slug, city, state, state_name, tier, price_monthly, price_annual, status, exclusive_company_id, company_name, website, listing_id
  from territories;
grant select on public_territories to anon, authenticated;

drop policy if exists "Staff read territories" on territories;
create policy "Staff read territories" on territories for select to authenticated using (is_staff());
