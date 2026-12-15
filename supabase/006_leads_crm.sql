-- FixAFlood: leads + company CRM (phase 1). Allied Restoration Company is the pilot company.
-- Run in Supabase > SQL Editor after 005. Safe to re-run.

-- 1. Company team members (people who log in to a company's CRM portal)
create table if not exists company_members (
  company_id uuid not null references companies(id) on delete cascade,
  email text not null,
  name text,
  role text not null default 'member' check (role in ('owner','member')),
  added_at timestamptz default now(),
  primary key (company_id, email)
);
alter table company_members enable row level security;

create or replace function my_company_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select company_id from company_members where lower(email) = lower(auth.jwt() ->> 'email')
  union select id from companies where owner_id = auth.uid();
$$;
create or replace function is_company_owner(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from company_members where company_id = cid and role = 'owner'
                 and lower(email) = lower(auth.jwt() ->> 'email'))
      or exists (select 1 from companies where id = cid and owner_id = auth.uid());
$$;
grant execute on function my_company_ids(), is_company_owner(uuid) to authenticated;

drop policy if exists "Members see their team" on company_members;
create policy "Members see their team" on company_members for select to authenticated
  using (company_id in (select my_company_ids()) or is_staff());
drop policy if exists "Owners and staff manage team" on company_members;
create policy "Owners and staff manage team" on company_members for all to authenticated
  using (is_company_owner(company_id) or is_staff()) with check (is_company_owner(company_id) or is_staff());

-- 2. Leads
create table if not exists leads (
  id uuid primary key default gen_random_uuid(),
  lead_code text unique,
  received_at timestamptz not null default now(),
  company_id uuid references companies(id) on delete set null,
  territory_id uuid references territories(id) on delete set null,
  routed_to text,
  source text default 'website',
  damage_type text,
  first_name text, last_name text, phone text, email text, address text, zip text,
  answers text, description text, photos_url text, consent text, page text,
  stage text not null default 'new' check (stage in
    ('new','contacted','inspection_scheduled','estimate_sent','won','in_progress','completed','review_requested','lost')),
  job_value numeric,
  assigned_to text,
  next_follow_up date,
  lost_reason text,
  updated_at timestamptz default now()
);
create index if not exists leads_company_idx on leads (company_id, stage);
create index if not exists leads_received_idx on leads (received_at desc);
alter table leads enable row level security;

drop policy if exists "Staff manage leads" on leads;
create policy "Staff manage leads" on leads for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists "Companies see their leads" on leads;
create policy "Companies see their leads" on leads for select to authenticated
  using (company_id in (select my_company_ids()));
drop policy if exists "Companies work their leads" on leads;
create policy "Companies work their leads" on leads for update to authenticated
  using (company_id in (select my_company_ids())) with check (company_id in (select my_company_ids()));
drop policy if exists "Companies add their own leads" on leads;
create policy "Companies add their own leads" on leads for insert to authenticated
  with check (company_id in (select my_company_ids()));

-- Companies can't reassign a lead to someone else
create or replace function guard_lead_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' then return new; end if;
  if new.company_id is distinct from old.company_id or new.lead_code is distinct from old.lead_code then
    raise exception 'Only the FixAFlood team can reassign a lead';
  end if;
  return new;
end $$;
drop trigger if exists leads_guard on leads;
create trigger leads_guard before update on leads for each row execute function guard_lead_update();

drop trigger if exists leads_touch on leads;
create trigger leads_touch before update on leads for each row execute function touch_updated_at();

-- 3. Activity timeline (notes, calls, stage changes)
create table if not exists lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  kind text not null default 'note' check (kind in ('note','call','email','text','stage','system')),
  body text,
  author_email text,
  created_at timestamptz default now()
);
create index if not exists lead_activities_lead_idx on lead_activities (lead_id, created_at);
alter table lead_activities enable row level security;

drop policy if exists "Read activity on visible leads" on lead_activities;
create policy "Read activity on visible leads" on lead_activities for select to authenticated
  using (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())));
drop policy if exists "Add activity on visible leads" on lead_activities;
create policy "Add activity on visible leads" on lead_activities for insert to authenticated
  with check (lower(author_email) = lower(auth.jwt() ->> 'email')
    and (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids()))));

create or replace function log_lead_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into lead_activities (lead_id, kind, body, author_email)
    values (new.id, 'system', 'Lead received' || coalesce(' from ' || new.source, ''), 'system');
  elsif new.stage is distinct from old.stage then
    insert into lead_activities (lead_id, kind, body, author_email)
    values (new.id, 'stage', replace(old.stage,'_',' ') || ' -> ' || replace(new.stage,'_',' '),
            coalesce(auth.jwt() ->> 'email', 'system'));
  end if;
  return new;
end $$;
drop trigger if exists leads_activity on leads;
create trigger leads_activity after insert or update on leads for each row execute function log_lead_activity();

-- 4. Pilot company: Allied Restoration Company (SF Bay Area)
insert into companies (name, slug, email, website, service_area, listing_tier, claimed, verified)
values ('Allied Restoration Company', 'allied-restoration-company', 'dispatch@teamallied.co',
        'https://sanfranciscofloodrepair.com', 'San Francisco Bay Area', 'exclusive', true, true)
on conflict (slug) do nothing;

update territories set exclusive_company_id = (select id from companies where slug = 'allied-restoration-company')
where status = 'house' and state = 'CA' and exclusive_company_id is null;

select (select count(*) from companies where slug = 'allied-restoration-company') as allied_company,
       (select count(*) from territories where exclusive_company_id is not null) as territories_linked;
