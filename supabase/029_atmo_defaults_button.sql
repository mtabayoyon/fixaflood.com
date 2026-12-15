-- FixAFlood: lets the Atmosphere tab add the 3-day default readings to a job that already has readings.
-- Run in Supabase > SQL Editor after 028. Safe to re-run.

drop function if exists ensure_atmo_defaults(uuid);
create or replace function ensure_atmo_defaults(lid uuid, force boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare l leads; day0 timestamptz; n int := 0; r record;
begin
  select * into l from leads where id = lid;
  if l.id is null or not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if not force and exists (select 1 from atmospheric_readings where lead_id = lid) then return 0; end if;
  if exists (select 1 from atmospheric_readings where lead_id = lid and is_default) then return 0; end if;
  day0 := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' + interval '10 hours';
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

select 'ready' as atmosphere_defaults;
