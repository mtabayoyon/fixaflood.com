-- 092: contact details found on each prospect's own website (by the enrich-prospects GitHub Action)
alter table bd_prospects add column if not exists email text;
alter table bd_prospects add column if not exists contact_name text;
alter table bd_prospects add column if not exists contact_title text;
alter table bd_prospects add column if not exists enriched_at timestamptz;
select 'ok' as status;
