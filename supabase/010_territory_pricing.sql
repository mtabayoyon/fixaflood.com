-- FixAFlood: per-territory price adjustment (percent up or down from each company's price list).
-- Run in Supabase > SQL Editor after 009. Safe to re-run.
alter table territories add column if not exists price_adjust_pct numeric not null default 0;
alter table estimates add column if not exists price_adjust_pct numeric not null default 0;
alter table estimates add column if not exists price_territory text;

-- Which territory's adjustment applies to a lead: the lead's territory, else the company's territory
-- whose ZIP3s include the lead's ZIP, else the company's home territory. Returns {pct, territory}.
create or replace function price_adjust_for_lead(lid uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; t territories;
begin
  select * into l from leads where id = lid;
  if l.id is null then return json_build_object('pct', 0, 'territory', null); end if;
  if not (is_staff() or l.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if l.territory_id is not null then select * into t from territories where id = l.territory_id; end if;
  if t.id is null and l.zip is not null and length(l.zip) >= 3 then
    select * into t from territories
     where exclusive_company_id = l.company_id and zip3 is not null
       and left(l.zip, 3) = any (regexp_split_to_array(zip3, '[^0-9]+'))
     order by price_adjust_pct desc limit 1;
  end if;
  if t.id is null then
    select tt.* into t from territories tt join companies c on c.home_territory_id = tt.id where c.id = l.company_id;
  end if;
  if t.id is null then return json_build_object('pct', 0, 'territory', null); end if;
  return json_build_object('pct', coalesce(t.price_adjust_pct, 0), 'territory', t.city || ', ' || t.state);
end $$;
grant execute on function price_adjust_for_lead(uuid) to authenticated;

select 'territory pricing ready' as status;
