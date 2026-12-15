-- FixAFlood: Ty gets Super admin on the FixAFlood admin dashboard (role "owner" = Super admin: everything,
-- including adding and removing team members). Run in Supabase > SQL Editor. Safe to re-run.
insert into admins (email, name, role) values ('ty@teamallied.co', 'Ty Amelung', 'owner')
on conflict (email) do update set role = 'owner', name = coalesce(admins.name, excluded.name);
select email, name, role from admins order by role, email;
