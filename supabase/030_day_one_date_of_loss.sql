-- FixAFlood: default readings start on the job's date of loss (Day 1), then Day 2 and Day 3 follow.
-- Jobs without a date of loss start today. Run in Supabase > SQL Editor after 029. Safe to re-run.

create or replace function add_default_moisture_readings(pid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare p moisture_points; c companies; dol date; vals jsonb; v jsonb; i int := 0; day0 timestamptz;
begin
  select * into p from moisture_points where id = pid;
  if p.id is null then return 0; end if;
  if exists (select 1 from moisture_readings where point_id = pid) then return 0; end if;
  select * into c from companies where id = p.company_id;
  vals := case when jsonb_typeof(c.doc_settings -> 'moisture_default_readings') = 'array' then c.doc_settings -> 'moisture_default_readings' else '[100,80,75]'::jsonb end;
  select date_of_loss into dol from leads where id = p.lead_id;
  day0 := (coalesce(dol, (now() at time zone 'America/Los_Angeles')::date)::timestamp + interval '10 hours') at time zone 'America/Los_Angeles';
  for v in select * from jsonb_array_elements(vals) loop
    insert into moisture_readings (lead_id, point_id, room, location, material, reading, dry_standard, meter, taken_at, taken_by, is_default)
    values (p.lead_id, p.id, p.room, p.location, p.material, (v #>> '{}')::numeric, p.dry_standard, p.meter, day0 + (i || ' days')::interval, 'default', true);
    i := i + 1;
  end loop;
  return i;
end $$;

drop function if exists ensure_atmo_defaults(uuid);
create or replace function ensure_atmo_defaults(lid uuid, force boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare l leads; day0 timestamptz; n int := 0; r record;
begin
  select * into l from leads where id = lid;
  if l.id is null or not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if not force and exists (select 1 from atmospheric_readings where lead_id = lid) then return 0; end if;
  if exists (select 1 from atmospheric_readings where lead_id = lid and is_default) then return 0; end if;
  day0 := (coalesce(l.date_of_loss, (now() at time zone 'America/Los_Angeles')::date)::timestamp + interval '10 hours') at time zone 'America/Los_Angeles';
  for r in select * from (values
    ('Outside', 0, 68, 55, 55.8, 51.2), ('Outside', 1, 68, 55, 55.8, 51.2), ('Outside', 2, 68, 55, 55.8, 51.2),
    ('Unaffected area', 0, 70, 45, 48.8, 47.7), ('Unaffected area', 1, 70, 45, 48.8, 47.7), ('Unaffected area', 2, 70, 45, 48.8, 47.7),
    ('Affected area', 0, 75, 70, 90.8, 64.5), ('Affected area', 1, 78, 55, 78.6, 60.5), ('Affected area', 2, 80, 45, 68.5, 56.7),
    ('Dehu exhaust', 0, 95, 25, 61.1, 53.7), ('Dehu exhaust', 1, 97, 20, 51.9, 49.3), ('Dehu exhaust', 2, 98, 17, 45.4, 45.8)
  ) as v(loc, d, t, h, gpp, dew) loop
    insert into atmospheric_readings (lead_id, location, temp_f, rh, gpp, dew_point_f, taken_at, taken_by, is_default)
    values (lid, r.loc, r.t, r.h, r.gpp, r.dew, day0 + (r.d || ' days')::interval, 'default', true);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Move default readings already created so Day 1 lands on the date of loss (only untouched defaults move)
with firsts as (
  select r.point_id, min(r.taken_at) as t0 from moisture_readings r where r.is_default group by r.point_id
)
update moisture_readings r set taken_at = (l.date_of_loss::timestamp + interval '10 hours') at time zone 'America/Los_Angeles' + (r.taken_at - f.t0)
from firsts f, leads l where r.is_default and r.point_id = f.point_id and l.id = r.lead_id and l.date_of_loss is not null;
with firsts as (
  select a.lead_id, min(a.taken_at) as t0 from atmospheric_readings a where a.is_default group by a.lead_id
)
update atmospheric_readings a set taken_at = (l.date_of_loss::timestamp + interval '10 hours') at time zone 'America/Los_Angeles' + (a.taken_at - f.t0)
from firsts f, leads l where a.is_default and a.lead_id = f.lead_id and l.id = a.lead_id and l.date_of_loss is not null;

select 'ready' as day_one_is_date_of_loss;
