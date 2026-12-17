-- FixAFlood Script 58: Pro Portal plans (Starter, Pro, Business), self-serve signup and payment. Safe to re-run.
-- Starter is free with any exclusive territory. Pro and Business turn on the portal suite (estimates, documents, job file...).
-- Payment runs through Stripe Checkout from /pricing/; the directory function calls activate_portal_plan() when it's paid.

insert into plans (key, name, price_monthly, price_annual, description, sort) values
  ('portal_starter',  'Pro Portal Starter',  49, 490,  'Leads, pipeline, customers, Biz Dev, new-lead alerts. 2 users. Free with any exclusive territory.', 10),
  ('portal_pro',      'Pro Portal Pro',     149, 1490, 'Starter plus estimates with e-signature, the signable job documents, change orders, invoices, job file, drying reports, job packages, review requests. 3 users.', 11),
  ('portal_business', 'Pro Portal Business',299, 2990, 'Pro plus the AI agents as they launch (job file checker, collections and lien deadlines, insurance claim packages, job assistant), QuickBooks sync when it launches, onboarding call. 10 users.', 12),
  ('portal_user',     'Extra portal user (Starter/Pro)', 29, 290, 'Each user beyond the plan''s included users.', 13),
  ('portal_user_biz', 'Extra portal user (Business)',    19, 190, 'Each user beyond the 10 included with Business.', 14)
on conflict (key) do update set name = excluded.name, price_monthly = excluded.price_monthly, price_annual = excluded.price_annual, description = excluded.description, sort = excluded.sort;

alter table companies add column if not exists portal_plan text;            -- starter, pro, business (blank = none)
alter table companies add column if not exists portal_users int;
alter table companies add column if not exists portal_billing text;         -- monthly or yearly
alter table companies add column if not exists portal_subscription text;    -- Stripe subscription id

-- Only the FixAFlood team (or the server) can change a company's plan
create or replace function guard_company_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' or session_user <> 'authenticator' then return new; end if;
  if new.portal_plan is distinct from old.portal_plan or new.portal_users is distinct from old.portal_users
     or new.portal_billing is distinct from old.portal_billing or new.portal_subscription is distinct from old.portal_subscription then
    raise exception 'Only the FixAFlood team can change the portal plan';
  end if;
  return new;
end $$;
drop trigger if exists guard_company_plan on companies;
create trigger guard_company_plan before update on companies for each row execute function guard_company_plan();

-- Called by the directory function (service role) when a plan checkout is paid. Finds the company by its owner's
-- email, or creates it, sets the plan and makes the buyer the owner. Returns the company id.
create or replace function activate_portal_plan(p_email text, p_company text, p_name text, p_phone text, p_city text, p_state text,
  p_website text, p_plan text, p_users int, p_billing text, p_subscription text, p_customer text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; em text := lower(trim(coalesce(p_email, ''))); base text;
begin
  if p_plan not in ('starter', 'pro', 'business') then raise exception 'Unknown plan'; end if;
  select company_id into cid from company_members where lower(email) = em and role = 'owner' limit 1;
  if cid is null then select id into cid from companies where lower(email) = em limit 1; end if;
  if cid is null then
    base := trim(both '-' from regexp_replace(lower(coalesce(nullif(p_company, ''), 'company') || '-' || coalesce(p_city, '')), '[^a-z0-9]+', '-', 'g'));
    insert into companies (name, slug, email, phone, website, listing_tier, claimed, verified, onboarding_status, city, state)
    values (coalesce(nullif(p_company, ''), 'New company'), base || '-' || substr(md5(random()::text), 1, 4), em, p_phone, p_website,
            'free', true, false, 'approved', p_city, p_state)
    returning id into cid;
  end if;
  update companies set portal_plan = p_plan, portal_users = p_users, portal_billing = p_billing, portal_subscription = p_subscription,
    portal_suite = (p_plan in ('pro', 'business')), portal_suite_since = case when p_plan in ('pro', 'business') then coalesce(portal_suite_since, current_date) else portal_suite_since end,
    stripe_customer_id = coalesce(stripe_customer_id, nullif(p_customer, '')), onboarding_status = coalesce(onboarding_status, 'approved')
  where id = cid;
  insert into company_members (company_id, email, name, role) values (cid, em, nullif(p_name, ''), 'owner')
  on conflict (company_id, email) do update set role = 'owner';
  return cid;
end $$;
revoke all on function activate_portal_plan(text, text, text, text, text, text, text, text, int, text, text, text) from public, anon, authenticated;

-- Called when a plan subscription is cancelled: back to Starter if they own a territory, otherwise no plan
create or replace function end_portal_plan(p_subscription text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update companies c set portal_plan = case when exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status in ('sold', 'house')) then 'starter' else null end,
    portal_suite = false, portal_subscription = null
  where portal_subscription = p_subscription;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function end_portal_plan(text) from public, anon, authenticated;

-- Starter comes free with an exclusive territory
create or replace function territory_starter_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.exclusive_company_id is not null and new.exclusive_company_id is distinct from old.exclusive_company_id then
    update companies set portal_plan = 'starter' where id = new.exclusive_company_id and portal_plan is null;
  end if;
  return new;
end $$;
drop trigger if exists territory_starter_plan on territories;
create trigger territory_starter_plan after update of exclusive_company_id on territories for each row execute function territory_starter_plan();
update companies c set portal_plan = 'starter'
where portal_plan is null and exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status in ('sold', 'house'));
update companies set portal_plan = 'pro' where portal_plan is null and portal_suite;

select key, name, price_monthly, price_annual from plans where key like 'portal_%' order by sort;
