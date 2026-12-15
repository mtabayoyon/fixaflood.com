-- FixAFlood: moisture monitoring points with dry standards and a target drying curve.
-- Every job starts with three default points (wood floor, drywall, framing). Companies can add any other material.
-- Run in Supabase > SQL Editor after 025. Safe to re-run.

-- 1. Monitoring points
create table if not exists moisture_points (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  room text, location text, material text not null,
  dry_standard numeric,                 -- goal reading (from the material default or an unaffected reference reading)
  target_days int not null default 3,   -- days the target curve takes to reach the dry standard
  meter text,                           -- meter / scale, so readings stay comparable
  is_default boolean not null default false,
  sort int not null default 100,
  dried_at timestamptz, archived boolean not null default false,
  created_by text, created_at timestamptz default now()
);
create index if not exists moisture_points_lead_idx on moisture_points (lead_id, sort);
alter table moisture_points enable row level security;
drop trigger if exists moisture_points_company on moisture_points;
create trigger moisture_points_company before insert or update of lead_id on moisture_points for each row execute function set_company_from_lead();
drop policy if exists "Company and staff manage" on moisture_points;
create policy "Company and staff manage" on moisture_points for all to authenticated
  using (is_staff() or company_id in (select my_company_ids()))
  with check (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())));

alter table moisture_readings add column if not exists point_id uuid references moisture_points(id) on delete cascade;
create index if not exists moisture_readings_point_idx on moisture_readings (point_id, taken_at);

-- 2. Default materials and dry standards. Each company can change these in its document settings
--    (key "moisture_defaults"): a list of {material, dry_standard, meter}.
create or replace function moisture_default_list(cid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select doc_settings -> 'moisture_defaults' from companies where id = cid and jsonb_typeof(doc_settings -> 'moisture_defaults') = 'array'),
    '[{"material":"Hardwood floor","dry_standard":12,"meter":"Pin meter, wood scale (% MC)"},
      {"material":"Drywall","dry_standard":1,"meter":"Pin meter, drywall scale (% MC)"},
      {"material":"Framing / studs","dry_standard":15,"meter":"Pin meter, wood scale (% MC)"}]'::jsonb);
$$;

-- Adds the default points to a job if it has none yet (called when the Moisture tab opens). Returns how many it added.
create or replace function ensure_moisture_points(lid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare l leads; x jsonb; n int := 0; i int := 0;
begin
  select * into l from leads where id = lid;
  if l.id is null or not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if exists (select 1 from moisture_points where lead_id = lid) then return 0; end if;
  -- Older jobs: turn existing readings into points first, so their history stays together
  insert into moisture_points (lead_id, room, location, material, dry_standard, meter, sort)
  select lid, r.room, r.location, coalesce(r.material, 'Other'), max(r.dry_standard), max(r.meter), 50
  from moisture_readings r where r.lead_id = lid group by r.room, r.location, coalesce(r.material, 'Other');
  update moisture_readings r set point_id = p.id from moisture_points p
  where r.lead_id = lid and p.lead_id = lid and r.point_id is null
    and p.room is not distinct from r.room and p.location is not distinct from r.location and p.material = coalesce(r.material, 'Other');
  if exists (select 1 from moisture_points where lead_id = lid) then return (select count(*) from moisture_points where lead_id = lid); end if;
  for x in select * from jsonb_array_elements(moisture_default_list(l.company_id)) loop
    i := i + 1;
    insert into moisture_points (lead_id, room, location, material, dry_standard, meter, is_default, sort, created_by)
    values (lid, 'Affected area', null, x->>'material', nullif(x->>'dry_standard','')::numeric, x->>'meter', true, i * 10, auth.email());
    n := n + 1;
  end loop;
  return n;
end $$;

select count(*) as points from moisture_points;
