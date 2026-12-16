-- FixAFlood: Biz Dev for every company in the Pro Portal. Accounts by customer vertical (property management, HOAs, multi-family,
-- commercial and facilities, hospitality, healthcare, schools, government, agents and others), every visit, call and
-- lunch-and-learn, follow-up dates, and the jobs and revenue each account brings in.
-- Run in Supabase > SQL Editor. Safe to re-run.

create table if not exists referral_partners (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,                       -- business name
  category text not null default 'Other',   -- the customer vertical: Property management, HOA / community management, Multi-family, Commercial / facilities, ...
  contact_name text, phone text, email text, address text,
  status text not null default 'prospect' check (status in ('prospect','contacted','meeting','active','inactive')),
  owner_email text,                         -- team member who owns the relationship
  next_touch date,
  notes text,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists referral_partners_co_idx on referral_partners (company_id, status);
drop trigger if exists referral_partners_touch on referral_partners;
create trigger referral_partners_touch before update on referral_partners for each row execute function touch_updated_at();

create table if not exists referral_touches (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references referral_partners(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  kind text not null default 'Visit',       -- Visit, Call, Email, Text, Lunch-and-learn, Meeting, Gift / thank-you, Other
  happened_on date not null default current_date,
  notes text,
  by_email text, created_at timestamptz default now()
);
create index if not exists referral_touches_partner_idx on referral_touches (partner_id, happened_on desc);
create or replace function referral_touch_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.company_id := (select company_id from referral_partners where id = new.partner_id); return new; end $$;
drop trigger if exists referral_touches_company on referral_touches;
create trigger referral_touches_company before insert or update of partner_id on referral_touches for each row execute function referral_touch_company();

-- Which partner sent each lead
alter table leads add column if not exists referral_partner_id uuid references referral_partners(id) on delete set null;
create index if not exists leads_referral_idx on leads (referral_partner_id);

alter table referral_partners enable row level security;
alter table referral_touches enable row level security;
drop policy if exists "Company and staff manage" on referral_partners;
create policy "Company and staff manage" on referral_partners for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "Company and staff manage" on referral_touches;
create policy "Company and staff manage" on referral_touches for all to authenticated
  using (is_staff() or company_id in (select my_company_ids()))
  with check (is_staff() or partner_id in (select id from referral_partners where company_id in (select my_company_ids())));

-- Partner list with the numbers that matter: last touch, touches this year, jobs sent, revenue from those jobs
create or replace function referral_partner_stats(cid uuid) returns table (
  partner_id uuid, last_touch date, touches_90d int, leads_sent int, jobs_won int, revenue numeric)
language sql stable security definer set search_path = public as $$
  select p.id,
    (select max(t.happened_on) from referral_touches t where t.partner_id = p.id),
    (select count(*)::int from referral_touches t where t.partner_id = p.id and t.happened_on > current_date - 90),
    (select count(*)::int from leads l where l.referral_partner_id = p.id),
    (select count(*)::int from leads l where l.referral_partner_id = p.id and l.stage not in ('new','contacted','inspection_scheduled','estimate_sent','lost')),
    coalesce((select sum(i.total) from invoices i join leads l on l.id = i.lead_id where l.referral_partner_id = p.id and i.status <> 'void'), 0)
  from referral_partners p
  where p.company_id = cid and (is_staff() or cid in (select my_company_ids()));
$$;

select 'ready' as biz_dev;
