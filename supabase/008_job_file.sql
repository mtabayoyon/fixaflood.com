-- FixAFlood: job file (phase 2) - photos, moisture readings, atmospheric (psychrometric) readings, equipment log.
-- Run in Supabase > SQL Editor after 007. Safe to re-run.

-- Fills company_id from the lead so every job record belongs to the lead's company
create or replace function set_company_from_lead() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.company_id := (select company_id from leads where id = new.lead_id);
  return new;
end $$;

-- 1. Photos (files live in the private "job-photos" storage bucket: <company_id>/<lead_id>/<file>)
create table if not exists job_photos (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  path text not null,
  room text, caption text,
  uploaded_by text,
  created_at timestamptz default now()
);

-- 2. Moisture readings (materials)
create table if not exists moisture_readings (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  room text, location text, material text,
  reading numeric not null, dry_standard numeric, meter text,
  taken_by text, taken_at timestamptz default now()
);

-- 3. Atmospheric readings (temperature, RH; GPP and dew point calculated in the portal)
create table if not exists atmospheric_readings (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  location text not null,              -- Outside, Unaffected, Affected: <room>, Dehu exhaust
  temp_f numeric not null, rh numeric not null, gpp numeric, dew_point_f numeric,
  taken_by text, taken_at timestamptz default now()
);

-- 4. Equipment on the job (for billing and drying logs)
create table if not exists job_equipment (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  equipment text not null, quantity int not null default 1, room text,
  placed_on date not null default current_date, removed_on date,
  added_by text, created_at timestamptz default now()
);

do $$
declare t text;
begin
  foreach t in array array['job_photos','moisture_readings','atmospheric_readings','job_equipment'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create index if not exists %I on %I (lead_id)', t || '_lead_idx', t);
    execute format('drop trigger if exists %I on %I', t || '_company', t);
    execute format('create trigger %I before insert or update of lead_id on %I for each row execute function set_company_from_lead()', t || '_company', t);
    execute format('drop policy if exists "Company and staff manage" on %I', t);
    execute format('create policy "Company and staff manage" on %I for all to authenticated
      using (is_staff() or company_id in (select my_company_ids()))
      with check (is_staff() or lead_id in (select id from leads where company_id in (select my_company_ids())))', t);
  end loop;
end $$;

-- 5. Private photo storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-photos', 'job-photos', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

drop policy if exists "Job photos: read" on storage.objects;
create policy "Job photos: read" on storage.objects for select to authenticated
  using (bucket_id = 'job-photos' and (is_staff() or (storage.foldername(name))[1] in (select c::text from my_company_ids() as c)));
drop policy if exists "Job photos: upload" on storage.objects;
create policy "Job photos: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'job-photos' and (is_staff() or (storage.foldername(name))[1] in (select c::text from my_company_ids() as c)));
drop policy if exists "Job photos: delete" on storage.objects;
create policy "Job photos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'job-photos' and (is_staff() or (storage.foldername(name))[1] in (select c::text from my_company_ids() as c)));

select 'job file ready' as status;
