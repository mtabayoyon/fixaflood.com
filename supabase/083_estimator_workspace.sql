-- 083: Estimator workspace + feature suggestions.
-- When an estimating service confirms its email on the Adjuster & Estimator Directory, it gets a free
-- estimator workspace in the Pro Portal: projects (leads), the estimate writer, market price lists, saved lists,
-- templates and the insurance claim package. Leads routing, Biz Dev, jobs board, DIY, Game Plan, payouts and
-- QuickBooks stay off. Every portal user can send feature suggestions; staff see them in admin.
alter table companies add column if not exists kind text not null default 'restoration';
alter table claims_pro_profiles add column if not exists company_id uuid references companies(id) on delete set null;

create or replace function company_effective_plan(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when c.kind = 'estimator' then 'estimator'
    when exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status = 'house') then 'business'
    when c.portal_plan in ('starter','pro','business') then
      case when c.portal_suite and c.portal_plan = 'starter' then 'pro' else c.portal_plan end
    when c.portal_suite then 'pro'
    when exists (select 1 from territories t where t.exclusive_company_id = c.id and t.status = 'sold') then 'starter'
    else 'starter' end
  from companies c where c.id = cid
$$;

create or replace function company_features(cid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p text; rk int; ov jsonb; out jsonb := '{}'::jsonb; f record;
  est text[] := array['pipeline','suite','claims','training'];
begin
  if not (is_staff() or cid in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  p := company_effective_plan(cid);
  rk := case p when 'business' then 3 when 'pro' then 2 else 1 end;
  select coalesce(feature_overrides, '{}'::jsonb) into ov from companies where id = cid;
  for f in select * from portal_features loop
    out := out || jsonb_build_object(f.key, case when ov ? f.key then (ov->>f.key)::boolean
      when p = 'estimator' then f.key = any(est)
      else rk >= case f.min_plan when 'business' then 3 when 'pro' then 2 else 1 end end);
  end loop;
  return out || jsonb_build_object('_plan', p, '_kind', (select kind from companies where id = cid));
end $$;
grant execute on function company_features(uuid) to authenticated;

create table if not exists portal_feedback (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete set null,
  email text, kind text not null default 'idea' check (kind in ('idea','problem','other')),
  body text not null, page text, plan text,
  status text not null default 'new' check (status in ('new','planned','done','declined')),
  admin_note text, created_at timestamptz default now()
);
alter table portal_feedback enable row level security;
drop policy if exists "members add feedback" on portal_feedback;
create policy "members add feedback" on portal_feedback for insert to authenticated
  with check (company_id is null or company_id in (select my_company_ids()) or is_staff());
drop policy if exists "members read own feedback" on portal_feedback;
create policy "members read own feedback" on portal_feedback for select to authenticated
  using (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "staff update feedback" on portal_feedback;
create policy "staff update feedback" on portal_feedback for update to authenticated using (is_staff()) with check (is_staff());
select 'estimator workspace ready' as status;
grant execute on function rebuild_company_prices(uuid) to service_role;
