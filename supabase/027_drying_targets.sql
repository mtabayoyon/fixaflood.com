-- FixAFlood: default drying targets. Each moisture point's target goes 100%, 80%, 75% of its first reading over days 1-3.
-- Run in Supabase > SQL Editor after 026. Safe to re-run.
alter table moisture_points add column if not exists target_pcts numeric[] not null default '{100,80,75}';
select count(*) as points, count(*) filter (where target_pcts = '{100,80,75}') as with_default_targets from moisture_points;
