-- FixAFlood: remember when each team member was invited (shown on the Team tab).
-- Run in Supabase > SQL Editor after 037. Safe to re-run.
alter table company_members add column if not exists invited_at timestamptz;
select 'ready' as team_invites;
