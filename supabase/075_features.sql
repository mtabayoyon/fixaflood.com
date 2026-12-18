-- 075: feature switches by plan, with per-company overrides.
-- Each portal feature has the lowest plan that includes it (starter, pro, business).
-- A company gets a feature when its plan includes it, unless the FixAFlood team
-- switched it on or off for that company in the admin dashboard.
create table if not exists portal_features (
  key text primary key,
  name text not null,
  description text,
  min_plan text not null default 'pro' check (min_plan in ('starter','pro','business')),
  sort int default 0
);
insert into portal_features (key, name, description, min_plan, sort) values
  ('pipeline',      'Leads and pipeline',        'Pipeline, all leads, customers, new-lead alerts', 'starter', 1),
  ('bizdev',        'Biz Dev accounts',          'Referral accounts, touches and follow-ups', 'starter', 2),
  ('prospects',     'Prospect lists',            'Pre-filled business development lists for the company''s territories', 'pro', 3),
  ('jobs',          'Jobs board',                'Operations board from authorization to completion', 'starter', 4),
  ('suite',         'Job tools (portal suite)',  'Estimates, e-signature documents, forms, templates, price list, job file, invoices', 'pro', 5),
  ('diy',           'DIY rentals',               'DIY drying rental orders and packages', 'starter', 6),
  ('claims',        'Insurance claim package',   'Claim package and program guidelines', 'business', 7),
  ('quickbooks',    'QuickBooks sync',           'Send invoices, customers and payments to QuickBooks Online', 'business', 8),
  ('game_plan',     'Game Plan',                 'Vision, scorecard, 90-day priorities, issues, to-dos, weekly huddle and planning meetings', 'pro', 9),
  ('training',      'Training videos',           'The Training tab', 'starter', 10),
  ('payouts',       'Payouts',                   'Stripe payouts for DIY and customer payments', 'starter', 11)
on conflict (key) do nothing;

alter table portal_features enable row level security;
drop policy if exists "read features" on portal_features;
create policy "read features" on portal_features for select to authenticated using (true);
drop policy if exists "staff write features" on portal_features;
create policy "staff write features" on portal_features for all to authenticated using (is_staff()) with check (is_staff());

alter table companies add column if not exists feature_overrides jsonb not null default '{}'::jsonb;   -- {"quickbooks": true, "game_plan": false}

-- only the FixAFlood team can change the overrides
create or replace function guard_company_features() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.feature_overrides is distinct from old.feature_overrides and not is_staff() then
    raise exception 'Only the FixAFlood team can change feature switches';
  end if;
  return new;
end $$;
drop trigger if exists companies_features_guard on companies;
create trigger companies_features_guard before update on companies for each row execute function guard_company_features();

-- The plan a company effectively has: its paid plan, or pro if the suite was turned on by hand,
-- or starter if it owns a territory, or business for FixAFlood's own (house) markets.
create or replace function company_effective_plan(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status = 'house') then 'business'
    when c.portal_plan in ('starter','pro','business') then
      case when c.portal_suite and c.portal_plan = 'starter' then 'pro' else c.portal_plan end
    when c.portal_suite then 'pro'
    when exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status = 'sold') then 'starter'
    else 'starter' end
  from companies c where c.id = cid
$$;

create or replace function company_features(cid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p text; rk int; ov jsonb; out jsonb := '{}'::jsonb; f record;
begin
  if not (is_staff() or cid in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  p := company_effective_plan(cid);
  rk := case p when 'business' then 3 when 'pro' then 2 else 1 end;
  select coalesce(feature_overrides, '{}'::jsonb) into ov from companies where id = cid;
  for f in select * from portal_features loop
    out := out || jsonb_build_object(f.key, case when ov ? f.key then (ov->>f.key)::boolean
      else rk >= case f.min_plan when 'business' then 3 when 'pro' then 2 else 1 end end);
  end loop;
  return out || jsonb_build_object('_plan', p);
end $$;
grant execute on function company_features(uuid) to authenticated;
revoke all on function company_effective_plan(uuid) from public, anon;
