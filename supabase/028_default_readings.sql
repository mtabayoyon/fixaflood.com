-- FixAFlood: default readings for the first three days, filled in so the charts show the drying curve and grain depression
-- from day one. They are marked "Default (not measured)" until a tech saves a real reading for that day, which replaces them.
-- Default readings never print on documents or reports; only real readings do.
-- Run in Supabase > SQL Editor after 027. Safe to re-run.

alter table moisture_readings add column if not exists is_default boolean not null default false;
alter table atmospheric_readings add column if not exists is_default boolean not null default false;

-- 1. Moisture: each new default point gets readings of 100, 80 and 75 for days 1, 2 and 3 (company can change them in
--    document settings, key "moisture_default_readings": [100,80,75])
create or replace function add_default_moisture_readings(pid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare p moisture_points; c companies; vals jsonb; v jsonb; i int := 0; day0 timestamptz;
begin
  select * into p from moisture_points where id = pid;
  if p.id is null then return 0; end if;
  if exists (select 1 from moisture_readings where point_id = pid) then return 0; end if;
  select * into c from companies where id = p.company_id;
  vals := case when jsonb_typeof(c.doc_settings -> 'moisture_default_readings') = 'array' then c.doc_settings -> 'moisture_default_readings' else '[100,80,75]'::jsonb end;
  day0 := date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' + interval '10 hours';
  for v in select * from jsonb_array_elements(vals) loop
    insert into moisture_readings (lead_id, point_id, room, location, material, reading, dry_standard, meter, taken_at, taken_by, is_default)
    values (p.lead_id, p.id, p.room, p.location, p.material, (v #>> '{}')::numeric, p.dry_standard, p.meter, day0 + (i || ' days')::interval, 'default', true);
    i := i + 1;
  end loop;
  return i;
end $$;

create or replace function ensure_moisture_points(lid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare l leads; x jsonb; n int := 0; i int := 0; pid uuid;
begin
  select * into l from leads where id = lid;
  if l.id is null or not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if exists (select 1 from moisture_points where lead_id = lid) then return 0; end if;
  -- Older jobs: turn existing readings into points first, so their history stays together (no defaults added)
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
    values (lid, 'Affected area', null, x->>'material', nullif(x->>'dry_standard','')::numeric, x->>'meter', true, i * 10, auth.email())
    returning id into pid;
    perform add_default_moisture_readings(pid);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Default points created before this script get their default readings too (only if they have no readings yet)
select add_default_moisture_readings(id) from moisture_points where is_default and not exists (select 1 from moisture_readings r where r.point_id = moisture_points.id);

-- 2. Atmosphere: days 1-3 for Outside, Unaffected, Affected and Dehu exhaust, showing the affected area drying and the
--    grain depression (affected GPP minus dehu exhaust GPP) on day one. GPP and dew point use the portal's formula.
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

-- 3. Documents and reports show only real readings
create or replace function document_context(d job_documents) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; c companies; e estimates; s document_signatures;
begin
  select * into l from leads where id = d.lead_id;
  select * into c from companies where id = d.company_id;
  if d.estimate_id is not null then select * into e from estimates where id = d.estimate_id; end if;
  select * into s from document_signatures where document_id = d.id order by created_at desc limit 1;
  return json_build_object(
    'document', json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'body', d.body, 'status', d.status, 'values', d.doc_values,
      'company_signs', d.company_signs, 'company_signer_name', d.company_signer_name, 'company_signer_title', d.company_signer_title,
      'company_signed_at', d.company_signed_at, 'created_at', d.created_at, 'sent_at', d.sent_at, 'signed_at', d.signed_at, 'signer_name', d.signer_name),
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
      'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info,
      'iicrc_firm', c.iicrc_firm, 'insurance_info', c.insurance_info, 'settings', c.doc_settings),
    'lead', json_build_object('first_name', l.first_name, 'last_name', l.last_name, 'email', l.email, 'phone', l.phone,
      'address', l.address, 'zip', l.zip, 'damage_type', l.damage_type, 'assigned_to', l.assigned_to, 'date_of_loss', l.date_of_loss,
      'property_type', l.property_type, 'insurance_company', l.insurance_company, 'claim_number', l.claim_number,
      'policy_number', l.policy_number, 'adjuster_name', l.adjuster_name, 'adjuster_phone', l.adjuster_phone,
      'adjuster_email', l.adjuster_email, 'tpa', l.tpa),
    'estimate', case when e.id is null then null else json_build_object('estimate_no', e.estimate_no, 'title', e.title, 'total', e.total,
      'created_at', e.created_at, 'status', e.status) end,
    'moisture', (select coalesce(json_agg(json_build_object('room', m.room, 'location', m.location, 'material', m.material,
      'reading', m.reading, 'dry_standard', m.dry_standard, 'taken_at', m.taken_at) order by m.taken_at desc), '[]'::json)
      from (select * from moisture_readings where lead_id = d.lead_id and not coalesce(is_default, false) order by taken_at desc limit 40) m),
    'atmosphere', (select coalesce(json_agg(json_build_object('location', a.location, 'temp_f', a.temp_f, 'rh', a.rh,
      'gpp', a.gpp, 'taken_at', a.taken_at) order by a.taken_at desc), '[]'::json)
      from (select * from atmospheric_readings where lead_id = d.lead_id and not coalesce(is_default, false) order by taken_at desc limit 20) a),
    'equipment', (select coalesce(json_agg(json_build_object('equipment', q.equipment, 'quantity', q.quantity, 'room', q.room,
      'placed_on', q.placed_on, 'removed_on', q.removed_on) order by q.placed_on), '[]'::json) from job_equipment q where q.lead_id = d.lead_id),
    'signature', case when s.id is null then null else json_build_object('action', s.action, 'signer_name', s.signer_name,
      'signer_email', s.signer_email, 'initials', s.initials, 'signature_png', s.signature_png, 'reason', s.reason,
      'customer_values', s.customer_values, 'created_at', s.created_at) end);
end $$;

select (select count(*) from moisture_readings where is_default) as default_moisture_readings;
