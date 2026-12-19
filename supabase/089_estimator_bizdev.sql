-- 089: estimators get Biz Dev with prospects from our databases in their home market,
-- plus restoration companies (their main customers) from the public directory listings (name, phone, website only).
create or replace function company_features(cid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p text; rk int; ov jsonb; out jsonb := '{}'::jsonb; f record;
  est text[] := array['pipeline','suite','claims','training','bizdev','prospects'];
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

drop policy if exists "owners and staff read bd_prospects" on bd_prospects;
create policy "owners and staff read bd_prospects" on bd_prospects for select to authenticated
  using (is_staff()
    or exists (select 1 from territories t where t.slug = bd_prospects.territory_slug and t.exclusive_company_id in (select my_company_ids()))
    or exists (select 1 from companies c join territories t on t.id = c.home_territory_id
               where c.kind = 'estimator' and t.slug = bd_prospects.territory_slug and c.id in (select my_company_ids())));

-- territories row readable for an estimator's home market (for the Biz Dev market picker)
create or replace function my_bd_markets(cid uuid) returns table(slug text, city text, state text)
language sql stable security definer set search_path = public as $$
  select t.slug, t.city, t.state from territories t
  where cid in (select my_company_ids()) and (t.exclusive_company_id = cid or t.id = (select home_territory_id from companies where id = cid and kind = 'estimator'))
  order by t.state, t.city;
$$;
revoke execute on function my_bd_markets(uuid) from public, anon;
grant execute on function my_bd_markets(uuid) to authenticated;

create or replace function estimator_restoration_prospects(cid uuid) returns table(id text, territory_slug text, name text, phone text, website text)
language sql stable security definer set search_path = public as $$
  select 'rc-' || w.listing_id::text, w.territory_slug, w.company, w.phone, w.website from water_contacts w
  join territories t on t.slug = w.territory_slug
  join companies c on c.home_territory_id = t.id and c.id = cid and c.kind = 'estimator'
  where cid in (select my_company_ids()) and w.company is not null
  order by w.rank nulls last limit 500;
$$;
revoke execute on function estimator_restoration_prospects(uuid) from public, anon;
grant execute on function estimator_restoration_prospects(uuid) to authenticated;
select 'ok' as status;
