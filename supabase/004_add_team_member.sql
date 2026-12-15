-- Add the first owner (you). Replace the email, then run in Supabase > SQL Editor.
-- After this, add everyone else from the Team tab in the dashboard.
insert into admins (email, name, role) values ('you@example.com', 'Michael', 'owner')
on conflict (email) do update set role = 'owner';
