-- Fix: logo upload blocked by row-level security. Storage also needs a read rule for the uploader.
drop policy if exists "Company logos: read" on storage.objects;
create policy "Company logos: read" on storage.objects for select
  using (bucket_id = 'company-logos');
select 'logo upload fixed' as status;
