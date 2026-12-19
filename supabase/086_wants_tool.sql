-- 086: adjusters can ask for the free estimating workspace too
alter table claims_pro_profiles add column if not exists wants_tool boolean not null default false;
select 'ok' as status;
