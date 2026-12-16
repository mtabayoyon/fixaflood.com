-- FixAFlood: remember when each FixAFlood staff member was invited (Admin > Team).
-- Run in Supabase > SQL Editor. Safe to re-run.
alter table admins add column if not exists invited_at timestamptz;
select email, role, invited_at from admins order by added_at;
