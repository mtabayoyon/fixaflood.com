-- FixAFlood: company profile used on estimates (logo, address, licensing, default terms).
-- Run in Supabase > SQL Editor after 010. Safe to re-run.
alter table companies add column if not exists address_line text;
alter table companies add column if not exists city text;
alter table companies add column if not exists state text;
alter table companies add column if not exists zip text;
alter table companies add column if not exists license_info text;     -- e.g. CA CSLB #1234567 (B, C-33)
alter table companies add column if not exists iicrc_firm text;       -- IICRC certified firm number
alter table companies add column if not exists insurance_info text;   -- e.g. General liability and workers' comp on file
alter table companies add column if not exists default_terms text;    -- pre-filled on new estimates
alter table companies add column if not exists default_op_pct numeric;

-- Company owners (portal role "owner") can edit their own profile; protected fields stay staff-only (guard trigger)
drop policy if exists "Company owners update profile" on companies;
create policy "Company owners update profile" on companies for update to authenticated
  using (is_company_owner(id)) with check (is_company_owner(id));

-- Public bucket for company logos: <company_id>/logo-<time>.png
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-logos', 'company-logos', true, 2097152, array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do nothing;

drop policy if exists "Company logos: upload" on storage.objects;
create policy "Company logos: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'company-logos' and (is_staff() or is_company_owner(((storage.foldername(name))[1])::uuid)));
drop policy if exists "Company logos: replace" on storage.objects;
create policy "Company logos: replace" on storage.objects for update to authenticated
  using (bucket_id = 'company-logos' and (is_staff() or is_company_owner(((storage.foldername(name))[1])::uuid)));
drop policy if exists "Company logos: delete" on storage.objects;
create policy "Company logos: delete" on storage.objects for delete to authenticated
  using (bucket_id = 'company-logos' and (is_staff() or is_company_owner(((storage.foldername(name))[1])::uuid)));

select 'company profile ready' as status;
