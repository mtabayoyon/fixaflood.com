-- 064: Stripe Connect for DIY rentals. Customer pays by card when ordering; when a provider accepts,
-- their payout is sent to their connected Stripe account and FixAFlood keeps the platform fee.
alter table companies add column if not exists stripe_account_id text;
alter table companies add column if not exists stripe_ready boolean not null default false;

alter table diy_orders drop constraint if exists diy_orders_status_check;
alter table diy_orders add constraint diy_orders_status_check check (status in
  ('awaiting_payment','offered','accepted','no_provider','cancelled','completed','refunded'));
alter table diy_orders add column if not exists checkout_session text;
alter table diy_orders add column if not exists payment_intent text;
alter table diy_orders add column if not exists charge_id text;
alter table diy_orders add column if not exists stripe_customer text;
alter table diy_orders add column if not exists paid_at timestamptz;
alter table diy_orders add column if not exists transfer_id text;
alter table diy_orders add column if not exists transferred_at timestamptz;
alter table diy_orders add column if not exists payout_status text not null default 'none';  -- none, pending_connect, paid, failed

-- Companies can't set their own Stripe account or ready flag (only the function does)
create or replace function guard_company_stripe() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' then return new; end if;
  if new.stripe_account_id is distinct from old.stripe_account_id or new.stripe_ready is distinct from old.stripe_ready then
    raise exception 'Payout settings are managed by FixAFlood';
  end if;
  return new;
end $$;
drop trigger if exists companies_guard_stripe on companies;
create trigger companies_guard_stripe before update on companies for each row execute function guard_company_stripe();

select count(*) filter (where stripe_ready) as companies_ready, count(*) as companies from companies;
