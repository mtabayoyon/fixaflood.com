-- FixAFlood: company team roles are now Owner, Admin and Member.
-- Admins manage the company like an owner (team, invites, company profile, forms, prices) but cannot add, change or remove owners.
-- Run in Supabase > SQL Editor after 039. Safe to re-run.

alter table company_members drop constraint if exists company_members_role_check;
alter table company_members add constraint company_members_role_check check (role in ('owner','admin','member'));

-- Owners and admins both count as company managers everywhere the portal checks "owner"
create or replace function is_company_owner(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from company_members where company_id = cid and role in ('owner','admin')
                 and lower(email) = lower(auth.jwt() ->> 'email'))
      or exists (select 1 from companies where id = cid and owner_id = auth.uid());
$$;

-- The signed-in person's role in a company
create or replace function my_company_role(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from companies where id = cid and owner_id = auth.uid()) then 'owner'
              else (select role from company_members where company_id = cid and lower(email) = lower(auth.jwt() ->> 'email')) end;
$$;
grant execute on function my_company_role(uuid) to authenticated;

-- Admins can't add, change or remove owners (only owners and FixAFlood staff can)
create or replace function guard_company_owners() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid := coalesce(new.company_id, old.company_id);
begin
  if is_staff() or auth.role() = 'service_role' or session_user <> 'authenticator' then return coalesce(new, old); end if;
  if coalesce(my_company_role(cid), '') = 'owner' then return coalesce(new, old); end if;
  if (tg_op in ('UPDATE','DELETE') and old.role = 'owner') or (tg_op in ('INSERT','UPDATE') and new.role = 'owner') then
    raise exception 'Only an owner can add, change or remove owners';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists company_members_owner_guard on company_members;
create trigger company_members_owner_guard before insert or update or delete on company_members for each row execute function guard_company_owners();

select 'ready' as company_admin_role;
