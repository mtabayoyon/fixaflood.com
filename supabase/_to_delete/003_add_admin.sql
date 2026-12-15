-- Give an email address access to the FixAFlood admin dashboard.
-- Replace the email below, then run in Supabase > SQL Editor.
insert into admins (email) values ('you@example.com') on conflict do nothing;
