-- FixAFlood: team roles for the admin dashboard
-- Run AFTER 002_admin_dashboard.sql, in Supabase > SQL Editor. Safe to re-run.
--
-- Roles:
--   owner   - everything, including adding and removing team members
--   admin   - territories, pricing plans, companies and reviews
--   manager - companies (website users) and reviews; sees territories and pricing read-only

alter table admins add column if not exists name text;
alter table admins add column if not exists role text not null default 'admin';
alter table admins drop constraint if exists admins_role_check;
alter table admins add constraint admins_role_check check (role in ('owner','admin','manager'));

create or replace function staff_role() returns text
language sql stable security definer set search_path = public as $$
  select role from admins where lower(email) = lower(auth.jwt() ->> 'email') limit 1;
$$;
create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(staff_role() = 'owner', false); $$;
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$ select coalesce(staff_role() in ('owner','admin'), false); $$;
create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$ select staff_role() is not null; $$;
grant execute on function staff_role(), is_owner(), is_admin(), is_staff() to anon, authenticated;

-- Companies and reviews: any team member
drop policy if exists "Admins manage companies" on companies;
drop policy if exists "Staff manage companies" on companies;
create policy "Staff manage companies" on companies for all to authenticated
  using (is_staff()) with check (is_staff());

drop policy if exists "Admins manage reviews" on reviews;
drop policy if exists "Admins read all reviews" on reviews;
drop policy if exists "Staff manage reviews" on reviews;
create policy "Staff manage reviews" on reviews for all to authenticated
  using (is_staff()) with check (is_staff());

-- Territories and plans stay owner/admin only (policies from 002 use is_admin)

-- Team list: everyone on the team can see it, only owners change it
drop policy if exists "Admins read admins" on admins;
drop policy if exists "Staff read team" on admins;
create policy "Staff read team" on admins for select to authenticated using (is_staff());
drop policy if exists "Owners manage team" on admins;
create policy "Owners manage team" on admins for all to authenticated
  using (is_owner()) with check (is_owner());

-- Never allow the last owner to be removed or downgraded
create or replace function keep_an_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' and old.role = 'owner') or (tg_op = 'UPDATE' and old.role = 'owner' and new.role <> 'owner') then
    if (select count(*) from admins where role = 'owner') <= 1 then
      raise exception 'There must always be at least one owner';
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists admins_keep_owner on admins;
create trigger admins_keep_owner before update or delete on admins for each row execute function keep_an_owner();

-- Column guards: team members can change listing fields and moderate reviews
create or replace function guard_company_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' then return new; end if;
  if new.owner_id is distinct from old.owner_id or new.slug is distinct from old.slug
     or new.listing_tier is distinct from old.listing_tier or new.claimed is distinct from old.claimed
     or new.verified is distinct from old.verified or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.home_territory_id is distinct from old.home_territory_id then
    raise exception 'Only the FixAFlood team can change that field';
  end if;
  return new;
end $$;

create or replace function guard_review_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_staff() or auth.role() = 'service_role' then return new; end if;
  if new.company_id is distinct from old.company_id or new.user_id is distinct from old.user_id
     or new.rating is distinct from old.rating or new.body is distinct from old.body
     or new.status is distinct from old.status then
    raise exception 'Companies can only reply to or flag a review';
  end if;
  return new;
end $$;

-- Anyone added before roles existed stays an admin.
select email, role from admins;
