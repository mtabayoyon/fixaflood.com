-- 074: Game Plan. A simple operating system for each company in the Pro Portal:
-- the vision (long-range plan), a weekly scorecard, 90-day priorities, an issues list,
-- to-dos, and the meeting rhythm (weekly huddle, quarterly and annual planning).
-- Everything is private to the company (and FixAFlood staff).

create table if not exists gp_plan (
  company_id uuid primary key references companies(id) on delete cascade,
  core_values text, focus text, long_target text, marketing text,
  three_year text, one_year text,
  updated_by text, updated_at timestamptz default now()
);

create table if not exists gp_measurables (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  auto_key text,                    -- filled from the portal: leads_new, est_signed, est_signed_value, invoiced, collected, ar_open, active_jobs, past_target
  owner_email text,
  goal numeric, goal_dir text not null default 'min' check (goal_dir in ('min','max')),   -- min: at least the goal, max: at most
  unit text default 'count' check (unit in ('count','money','pct')),
  sort int default 0, active boolean not null default true,
  created_at timestamptz default now()
);
create index if not exists gp_measurables_co_idx on gp_measurables (company_id, sort);

create table if not exists gp_values (
  measurable_id uuid not null references gp_measurables(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  week_start date not null,
  value numeric,
  primary key (measurable_id, week_start)
);

create table if not exists gp_priorities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  quarter text not null,            -- e.g. 2027-Q1
  title text not null,
  owner_email text,
  status text not null default 'on' check (status in ('on','off','done','missed')),
  company_wide boolean not null default true,
  notes text,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists gp_priorities_co_idx on gp_priorities (company_id, quarter);

create table if not exists gp_issues (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  title text not null, notes text,
  owner_email text,
  rank int,                          -- 1-3 when picked as top issues for the meeting
  long_term boolean not null default false,   -- parked for the quarterly meeting
  status text not null default 'open' check (status in ('open','solved')),
  solution text,
  created_by text, created_at timestamptz default now(), solved_at timestamptz
);
create index if not exists gp_issues_co_idx on gp_issues (company_id, status);

create table if not exists gp_todos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  title text not null,
  owner_email text,
  due_on date,
  done boolean not null default false,
  created_at timestamptz default now(), done_at timestamptz
);
create index if not exists gp_todos_co_idx on gp_todos (company_id, done);

create table if not exists gp_meetings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  kind text not null default 'weekly' check (kind in ('weekly','quarterly','annual')),
  held_on date not null default current_date,
  rating numeric,
  headlines text, notes text,
  checklist jsonb default '{}'::jsonb,
  created_by text, created_at timestamptz default now()
);
create index if not exists gp_meetings_co_idx on gp_meetings (company_id, held_on desc);

do $$ declare t text; begin
  foreach t in array array['gp_plan','gp_measurables','gp_values','gp_priorities','gp_issues','gp_todos','gp_meetings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "company and staff" on %I', t);
    execute format('create policy "company and staff" on %I for all to authenticated using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()))', t);
  end loop;
end $$;

drop trigger if exists gp_plan_touch on gp_plan;
create trigger gp_plan_touch before update on gp_plan for each row execute function touch_updated_at();
drop trigger if exists gp_priorities_touch on gp_priorities;
create trigger gp_priorities_touch before update on gp_priorities for each row execute function touch_updated_at();
