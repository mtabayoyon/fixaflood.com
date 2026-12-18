-- 079: Market price lists.
-- One FixAFlood base price list (Allied's Bay Area list = 1.00). Each territory gets a cost multiplier from the
-- BEA Regional Price Parities (cost of living by metro area), relative to San Francisco-Oakland-Fremont.
-- Bay Area territories are held at 1.00. Each company's default list (price_items) = base x its multiplier x
-- (1 + its whole-list %). Prices a company edits by hand are kept when the base changes (custom = true).
-- Companies can also save extra lists (a TPA list, a cash list) as a % up or down from their default list.
-- Admin can raise the base list once a year for inflation; every company's untouched items follow.

-- 1. Base list (the master every company's default list is built from)
create table if not exists base_price_items (
  item_code text primary key,
  category text, description text not null, unit text,
  price numeric not null default 0, unit_cost numeric, active boolean not null default true,
  updated_at timestamptz default now()
);
alter table base_price_items enable row level security;
drop policy if exists "read base prices" on base_price_items;
create policy "read base prices" on base_price_items for select to authenticated using (true);
drop policy if exists "staff write base prices" on base_price_items;
create policy "staff write base prices" on base_price_items for all to authenticated using (is_staff()) with check (is_staff());

-- seed from Allied's current list (only the first time)
insert into base_price_items (item_code, category, description, unit, price, unit_cost, active)
select item_code, category, description, unit, price, unit_cost, active from price_items
 where company_id = (select id from companies where name = 'Allied Restoration Company' order by created_at limit 1)
on conflict (item_code) do nothing;

-- 2. Market multiplier per territory
create table if not exists territory_cost_index (
  slug text primary key,
  cbsa text, area text, rpp numeric, year int not null default 2025,
  multiplier numeric not null default 1,
  updated_at timestamptz default now()
);
alter table territory_cost_index enable row level security;
drop policy if exists "read cost index" on territory_cost_index;
create policy "read cost index" on territory_cost_index for select to authenticated using (true);
drop policy if exists "staff write cost index" on territory_cost_index;
create policy "staff write cost index" on territory_cost_index for all to authenticated using (is_staff()) with check (is_staff());

-- 3. Company settings and price list bookkeeping
alter table companies add column if not exists price_multiplier numeric;          -- null = use the home territory's
alter table companies add column if not exists price_list_pct numeric not null default 0;   -- whole-list up/down %
alter table price_items add column if not exists custom boolean not null default false;     -- edited by hand: kept on rebuilds
alter table price_items add column if not exists market_price numeric;                      -- what the market list says now

-- A hand edit to price marks the item custom (rebuilds set faf.rebuild so they don't).
create or replace function price_items_mark_custom() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('faf.rebuild', true), '') <> '1' and new.price is distinct from old.price then new.custom := true; end if;
  return new;
end $$;
drop trigger if exists price_items_custom on price_items;
create trigger price_items_custom before update on price_items for each row execute function price_items_mark_custom();

create or replace function company_price_multiplier(cid uuid) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(c.price_multiplier,
    (select ci.multiplier from territories t join territory_cost_index ci on ci.slug = t.slug where t.id = c.home_territory_id),
    (select ci.multiplier from territories t join territory_cost_index ci on ci.slug = t.slug where t.exclusive_company_id = c.id order by t.slug limit 1),
    1) from companies c where c.id = cid;
$$;
revoke execute on function company_price_multiplier(uuid) from public, anon;
grant execute on function company_price_multiplier(uuid) to authenticated;

-- Rebuild one company's default list from the base list. Untouched items move to the market price; custom items
-- keep their price (market_price shows where the market is). Items the company added itself are left alone.
create or replace function rebuild_company_prices(cid uuid) returns json language plpgsql security definer set search_path = public as $$
declare m numeric; pct numeric; ins int; upd int;
begin
  if not (is_staff() or cid in (select my_company_ids()) or auth.uid() is null) then raise exception 'Not allowed'; end if;
  m := company_price_multiplier(cid);
  select coalesce(price_list_pct, 0) into pct from companies where id = cid;
  perform set_config('faf.rebuild', '1', true);
  with ins_rows as (
    insert into price_items (company_id, item_code, category, description, unit, price, unit_cost, active, source, market_price)
    select cid, b.item_code, b.category, b.description, b.unit, round(b.price * m * (1 + pct/100), 2), b.unit_cost, b.active, 'market', round(b.price * m * (1 + pct/100), 2)
      from base_price_items b
     where not exists (select 1 from price_items p where p.company_id = cid and p.item_code = b.item_code)
    returning 1) select count(*) into ins from ins_rows;
  with upd_rows as (
    update price_items p set
      market_price = round(b.price * m * (1 + pct/100), 2),
      price = case when p.custom then p.price else round(b.price * m * (1 + pct/100), 2) end,
      updated_at = now()
      from base_price_items b
     where p.company_id = cid and p.item_code = b.item_code
    returning 1) select count(*) into upd from upd_rows;
  perform set_config('faf.rebuild', '0', true);
  return json_build_object('multiplier', m, 'pct', pct, 'added', ins, 'updated', upd);
end $$;
revoke execute on function rebuild_company_prices(uuid) from public, anon;
grant execute on function rebuild_company_prices(uuid) to authenticated;

-- Whole-list % for a company's default list, then rebuild.
create or replace function set_price_list_pct(cid uuid, p numeric) returns json language plpgsql security definer set search_path = public as $$
begin
  if not (is_staff() or cid in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  if p < -50 or p > 100 then raise exception 'Keep it between -50%% and +100%%'; end if;
  update companies set price_list_pct = p where id = cid;
  return rebuild_company_prices(cid);
end $$;
revoke execute on function set_price_list_pct(uuid, numeric) from public, anon;
grant execute on function set_price_list_pct(uuid, numeric) to authenticated;

-- Put one hand-edited item back on the market price.
create or replace function reset_price_item(pid uuid) returns void language plpgsql security definer set search_path = public as $$
declare r price_items;
begin
  select * into r from price_items where id = pid;
  if r.id is null or not (is_staff() or r.company_id in (select my_company_ids())) then raise exception 'Not allowed'; end if;
  perform set_config('faf.rebuild', '1', true);
  update price_items set custom = false, price = coalesce(market_price, price), updated_at = now() where id = pid;
  perform set_config('faf.rebuild', '0', true);
end $$;
revoke execute on function reset_price_item(uuid) from public, anon;
grant execute on function reset_price_item(uuid) to authenticated;

-- 4. Extra saved lists (TPA, cash, etc.): a % up or down from the default list, with optional per-item prices.
create table if not exists price_lists (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  adjust_pct numeric not null default 0,
  notes text,
  created_at timestamptz default now(),
  unique (company_id, name)
);
create table if not exists price_list_items (
  list_id uuid not null references price_lists(id) on delete cascade,
  item_code text not null,
  price numeric not null,
  primary key (list_id, item_code)
);
alter table price_lists enable row level security;
alter table price_list_items enable row level security;
drop policy if exists "company and staff price_lists" on price_lists;
create policy "company and staff price_lists" on price_lists for all to authenticated
  using (is_staff() or company_id in (select my_company_ids())) with check (is_staff() or company_id in (select my_company_ids()));
drop policy if exists "company and staff price_list_items" on price_list_items;
create policy "company and staff price_list_items" on price_list_items for all to authenticated
  using (exists (select 1 from price_lists l where l.id = list_id and (is_staff() or l.company_id in (select my_company_ids()))))
  with check (exists (select 1 from price_lists l where l.id = list_id and (is_staff() or l.company_id in (select my_company_ids()))));
alter table estimates add column if not exists price_list_id uuid references price_lists(id) on delete set null;

-- 5. Admin: raise (or lower) the base list for inflation, then rebuild every company. Custom prices stay put.
create or replace function bump_base_prices(p numeric) returns json language plpgsql security definer set search_path = public as $$
declare n int; c record; done int := 0;
begin
  if not is_staff() then raise exception 'Not allowed'; end if;
  if p < -20 or p > 20 then raise exception 'Keep it between -20%% and +20%%'; end if;
  update base_price_items set price = round(price * (1 + p/100), 2), updated_at = now();
  get diagnostics n = row_count;
  for c in select id from companies loop perform rebuild_company_prices(c.id); done := done + 1; end loop;
  return json_build_object('items', n, 'companies', done, 'pct', p);
end $$;
revoke execute on function bump_base_prices(numeric) from public, anon;
grant execute on function bump_base_prices(numeric) to authenticated;

create or replace function rebuild_all_prices() returns json language plpgsql security definer set search_path = public as $$
declare c record; done int := 0;
begin
  if not (is_staff() or auth.uid() is null) then raise exception 'Not allowed'; end if;
  for c in select id from companies loop perform rebuild_company_prices(c.id); done := done + 1; end loop;
  return json_build_object('companies', done);
end $$;
revoke execute on function rebuild_all_prices() from public, anon;
grant execute on function rebuild_all_prices() to authenticated;

-- 079: Market price lists. Bay Area = 1.00 (Allied's current prices). Every other territory gets a multiplier from
-- BEA Regional Price Parities 2025 (all items, metro area), relative to San Francisco-Oakland-Fremont (116.511).
insert into territory_cost_index (slug, cbsa, area, rpp, multiplier) values
('ak-anchorage','11260','Anchorage, AK',106.532,0.914),
('ak-fairbanks','21820','Fairbanks-College, AK',104.437,0.896),
('ak-juneau','11260','Anchorage, AK (nearest, estimate)',106.532,0.914),
('ak-wasilla','11260','Anchorage, AK',106.532,0.914),
('al-birmingham','13820','Birmingham, AL',92.727,0.796),
('al-huntsville','26620','Huntsville, AL',94.152,0.808),
('al-mobile','33660','Mobile, AL',89.499,0.768),
('al-montgomery','33860','Montgomery, AL',90.975,0.781),
('al-tuscaloosa','46220','Tuscaloosa, AL',88.883,0.763),
('ar-bentonville','22220','Fayetteville-Springdale-Rogers, AR',90.471,0.777),
('ar-fayetteville','22220','Fayetteville-Springdale-Rogers, AR',90.471,0.777),
('ar-fort-smith','22900','Fort Smith, AR-OK',85.143,0.731),
('ar-jonesboro','27860','Jonesboro, AR',84.535,0.726),
('ar-little-rock','30780','Little Rock-North Little Rock-Conway, AR',88.599,0.760),
('ar-springdale','22220','Fayetteville-Springdale-Rogers, AR',90.471,0.777),
('az-chandler','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-flagstaff','22380','Flagstaff, AZ',102.179,0.877),
('az-gilbert','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-glendale','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-mesa','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-peoria','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-phoenix','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-scottsdale','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-tempe','38060','Phoenix-Mesa-Chandler, AZ',103.476,0.888),
('az-tucson','46060','Tucson, AZ',98.726,0.847),
('ca-anaheim','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-bakersfield','12540','Bakersfield-Delano, CA',103.237,0.886),
('ca-fremont','41860','San Francisco-Oakland-Fremont, CA',116.511,1.000),
('ca-fresno','23420','Fresno, CA',104.598,0.898),
('ca-huntington-beach','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-irvine','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-long-beach','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-los-angeles','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-modesto','33700','Modesto, CA',106.631,0.915),
('ca-oakland','41860','San Francisco-Oakland-Fremont, CA',116.511,1.000),
('ca-ontario','40140','Riverside-San Bernardino-Ontario, CA',107.802,0.925),
('ca-oxnard','37100','Oxnard-Thousand Oaks-Ventura, CA',113.242,0.972),
('ca-pasadena','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-petaluma','42220','Santa Rosa-Petaluma, CA',110.413,1.000),
('ca-riverside','40140','Riverside-San Bernardino-Ontario, CA',107.802,0.925),
('ca-sacramento','40900','Sacramento-Roseville-Folsom, CA',109.404,0.939),
('ca-san-diego','41740','San Diego-Chula Vista-Carlsbad, CA',113.288,0.972),
('ca-san-francisco','41860','San Francisco-Oakland-Fremont, CA',116.511,1.000),
('ca-san-jose','41940','San Jose-Sunnyvale-Santa Clara, CA',113.133,1.000),
('ca-santa-ana','31080','Los Angeles-Long Beach-Anaheim, CA',111.431,0.956),
('ca-santa-clara','41940','San Jose-Sunnyvale-Santa Clara, CA',113.133,1.000),
('ca-santa-rosa','42220','Santa Rosa-Petaluma, CA',110.413,1.000),
('ca-stockton','44700','Stockton-Lodi, CA',107.715,0.925),
('ca-sunnyvale','41940','San Jose-Sunnyvale-Santa Clara, CA',113.133,1.000),
('ca-walnut-creek','41860','San Francisco-Oakland-Fremont, CA',116.511,1.000),
('co-aurora','19740','Denver-Aurora-Centennial, CO',105.158,0.903),
('co-boulder','14500','Boulder, CO',107.026,0.919),
('co-colorado-springs','17820','Colorado Springs, CO',102.607,0.881),
('co-denver','19740','Denver-Aurora-Centennial, CO',105.158,0.903),
('co-fort-collins','22660','Fort Collins-Loveland, CO',102.944,0.884),
('co-lakewood','19740','Denver-Aurora-Centennial, CO',105.158,0.903),
('co-pueblo','39380','Pueblo, CO',93.337,0.801),
('co-thornton','19740','Denver-Aurora-Centennial, CO',105.158,0.903),
('ct-bridgeport','14860','Bridgeport-Stamford-Danbury, CT',107.621,0.924),
('ct-hartford','25540','Hartford-West Hartford-East Hartford, CT',103.128,0.885),
('ct-new-haven','35300','New Haven, CT',105.038,0.902),
('ct-norwalk','14860','Bridgeport-Stamford-Danbury, CT',107.621,0.924),
('ct-stamford','14860','Bridgeport-Stamford-Danbury, CT',107.621,0.924),
('ct-waterbury','47930','Waterbury-Shelton, CT',99.966,0.858),
('de-dover','20100','Dover, DE',95.145,0.817),
('de-middletown','37980','Philadelphia-Camden-Wilmington, PA-NJ-DE-MD',102.124,0.877),
('de-newark','37980','Philadelphia-Camden-Wilmington, PA-NJ-DE-MD',102.124,0.877),
('de-wilmington','37980','Philadelphia-Camden-Wilmington, PA-NJ-DE-MD',102.124,0.877),
('fl-boca-raton','33100','Miami-Fort Lauderdale-West Palm Beach, FL',112.317,0.964),
('fl-cape-coral','15980','Cape Coral-Fort Myers, FL',100.273,0.861),
('fl-fort-lauderdale','33100','Miami-Fort Lauderdale-West Palm Beach, FL',112.317,0.964),
('fl-fort-myers','15980','Cape Coral-Fort Myers, FL',100.273,0.861),
('fl-gainesville','23540','Gainesville, FL',94.723,0.813),
('fl-jacksonville','27260','Jacksonville, FL',97.391,0.836),
('fl-miami','33100','Miami-Fort Lauderdale-West Palm Beach, FL',112.317,0.964),
('fl-naples','34940','Naples-Marco Island, FL',101.029,0.867),
('fl-orlando','36740','Orlando-Kissimmee-Sanford, FL',99.232,0.852),
('fl-pensacola','37860','Pensacola-Ferry Pass-Brent, FL',95.659,0.821),
('fl-port-st-lucie','38940','Port St. Lucie, FL',98.114,0.842),
('fl-sarasota','35840','North Port-Bradenton-Sarasota, FL',100.344,0.861),
('fl-st-petersburg','45300','Tampa-St. Petersburg-Clearwater, FL',103.428,0.888),
('fl-tallahassee','45220','Tallahassee, FL',92.004,0.790),
('fl-tampa','45300','Tampa-St. Petersburg-Clearwater, FL',103.428,0.888),
('fl-west-palm-beach','33100','Miami-Fort Lauderdale-West Palm Beach, FL',112.317,0.964),
('ga-alpharetta','12060','Atlanta-Sandy Springs-Roswell, GA',99.877,0.857),
('ga-athens','12020','Athens-Clarke County, GA',91.102,0.782),
('ga-atlanta','12060','Atlanta-Sandy Springs-Roswell, GA',99.877,0.857),
('ga-augusta','12260','Augusta-Richmond County, GA-SC',89.864,0.771),
('ga-columbus','17980','Columbus, GA-AL',87.260,0.749),
('ga-macon','31420','Macon-Bibb County, GA',86.596,0.743),
('ga-marietta','12060','Atlanta-Sandy Springs-Roswell, GA',99.877,0.857),
('ga-savannah','42340','Savannah, GA',93.079,0.799),
('hi-hilo','27980','Kahului-Wailuku, HI (nearest, estimate)',109.440,0.939),
('hi-honolulu','46520','Urban Honolulu, HI',110.757,0.951),
('hi-kahului','27980','Kahului-Wailuku, HI',109.440,0.939),
('hi-kailua','46520','Urban Honolulu, HI',110.757,0.951),
('ia-cedar-rapids','16300','Cedar Rapids, IA',90.880,0.780),
('ia-davenport','19340','Davenport-Moline-Rock Island, IA-IL',90.339,0.775),
('ia-des-moines','19780','Des Moines-West Des Moines, IA',93.405,0.802),
('ia-iowa-city','26980','Iowa City, IA',93.213,0.800),
('ia-sioux-city','43580','Sioux City, IA-NE-SD',88.430,0.759),
('id-boise','14260','Boise City, ID',100.431,0.862),
('id-coeur-dalene','17660','Coeur d''Alene, ID',100.126,0.859),
('id-idaho-falls','26820','Idaho Falls, ID',96.384,0.827),
('id-meridian','14260','Boise City, ID',100.431,0.862),
('id-nampa','14260','Boise City, ID',100.431,0.862),
('il-aurora','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-chicago','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-evanston','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-joliet','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-naperville','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-peoria','37900','Peoria, IL',90.488,0.777),
('il-rockford','40420','Rockford, IL',91.407,0.785),
('il-schaumburg','16980','Chicago-Naperville-Elgin, IL-IN',103.644,0.890),
('il-springfield','44100','Springfield, IL',91.967,0.789),
('in-bloomington','14020','Bloomington, IN',94.062,0.807),
('in-carmel','26900','Indianapolis-Carmel-Greenwood, IN',94.603,0.812),
('in-evansville','21780','Evansville, IN',90.095,0.773),
('in-fort-wayne','23060','Fort Wayne, IN',91.371,0.784),
('in-indianapolis','26900','Indianapolis-Carmel-Greenwood, IN',94.603,0.812),
('in-south-bend','43780','South Bend-Mishawaka, IN-MI',91.773,0.788),
('ks-kansas-city','28140','Kansas City, MO-KS',94.172,0.808),
('ks-lawrence','29940','Lawrence, KS',91.726,0.787),
('ks-olathe','28140','Kansas City, MO-KS',94.172,0.808),
('ks-overland-park','28140','Kansas City, MO-KS',94.172,0.808),
('ks-topeka','45820','Topeka, KS',90.116,0.773),
('ks-wichita','48620','Wichita, KS',90.350,0.775),
('ky-bowling-green','14540','Bowling Green, KY',91.080,0.782),
('ky-covington','17140','Cincinnati, OH-KY-IN',94.680,0.813),
('ky-lexington','30460','Lexington-Fayette, KY',93.741,0.805),
('ky-louisville','31140','Louisville/Jefferson County, KY-IN',94.110,0.808),
('ky-owensboro','36980','Owensboro, KY',89.470,0.768),
('la-baton-rouge','12940','Baton Rouge, LA',90.309,0.775),
('la-lafayette','29180','Lafayette, LA',86.638,0.744),
('la-lake-charles','29340','Lake Charles, LA',85.529,0.734),
('la-metairie','35380','New Orleans-Metairie, LA',92.058,0.790),
('la-new-orleans','35380','New Orleans-Metairie, LA',92.058,0.790),
('la-shreveport','43340','Shreveport-Bossier City, LA',84.464,0.725),
('ma-boston','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-brockton','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-cambridge','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-lowell','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-newton','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-quincy','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('ma-springfield','44140','Springfield, MA',95.835,0.823),
('ma-worcester','49340','Worcester, MA',101.973,0.875),
('md-annapolis','12580','Baltimore-Columbia-Towson, MD',103.692,0.890),
('md-baltimore','12580','Baltimore-Columbia-Towson, MD',103.692,0.890),
('md-columbia','12580','Baltimore-Columbia-Towson, MD',103.692,0.890),
('md-frederick','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('md-germantown','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('md-rockville','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('md-silver-spring','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('me-bangor','12620','Bangor, ME',96.529,0.828),
('me-lewiston','30340','Lewiston-Auburn, ME',94.251,0.809),
('me-portland','38860','Portland-South Portland, ME',101.746,0.873),
('me-south-portland','38860','Portland-South Portland, ME',101.746,0.873),
('mi-ann-arbor','11460','Ann Arbor, MI',100.472,0.862),
('mi-detroit','19820','Detroit-Warren-Dearborn, MI',98.645,0.847),
('mi-grand-rapids','24340','Grand Rapids-Wyoming-Kentwood, MI',94.846,0.814),
('mi-kalamazoo','28020','Kalamazoo-Portage, MI',94.111,0.808),
('mi-lansing','29620','Lansing-East Lansing, MI',94.215,0.809),
('mi-sterling-heights','19820','Detroit-Warren-Dearborn, MI',98.645,0.847),
('mi-troy','19820','Detroit-Warren-Dearborn, MI',98.645,0.847),
('mi-warren','19820','Detroit-Warren-Dearborn, MI',98.645,0.847),
('mn-bloomington','33460','Minneapolis-St. Paul-Bloomington, MN-WI',105.332,0.904),
('mn-duluth','20260','Duluth, MN-WI',90.467,0.776),
('mn-minneapolis','33460','Minneapolis-St. Paul-Bloomington, MN-WI',105.332,0.904),
('mn-plymouth','33460','Minneapolis-St. Paul-Bloomington, MN-WI',105.332,0.904),
('mn-rochester','40340','Rochester, MN',92.537,0.794),
('mn-st-paul','33460','Minneapolis-St. Paul-Bloomington, MN-WI',105.332,0.904),
('mo-columbia','17860','Columbia, MO',90.864,0.780),
('mo-independence','28140','Kansas City, MO-KS',94.172,0.808),
('mo-kansas-city','28140','Kansas City, MO-KS',94.172,0.808),
('mo-lees-summit','28140','Kansas City, MO-KS',94.172,0.808),
('mo-springfield','44180','Springfield, MO',89.960,0.772),
('mo-st-louis','41180','St. Louis, MO-IL',93.623,0.804),
('ms-biloxi','25060','Gulfport-Biloxi, MS',91.171,0.783),
('ms-gulfport','25060','Gulfport-Biloxi, MS',91.171,0.783),
('ms-hattiesburg','25620','Hattiesburg, MS',88.422,0.759),
('ms-jackson','27140','Jackson, MS',90.183,0.774),
('ms-southaven','32820','Memphis, TN-MS-AR',93.434,0.802),
('mt-billings','13740','Billings, MT',95.871,0.823),
('mt-bozeman','14580','Bozeman, MT',105.248,0.903),
('mt-great-falls','24500','Great Falls, MT',99.058,0.850),
('mt-helena','25740','Helena, MT',97.880,0.840),
('mt-missoula','33540','Missoula, MT',98.740,0.847),
('nc-asheville','11700','Asheville, NC',94.459,0.811),
('nc-cary','39580','Raleigh-Cary, NC',95.910,0.823),
('nc-charlotte','16740','Charlotte-Concord-Gastonia, NC-SC',95.165,0.817),
('nc-durham','20500','Durham-Chapel Hill, NC',95.307,0.818),
('nc-fayetteville','22180','Fayetteville, NC',90.098,0.773),
('nc-greensboro','24660','Greensboro-High Point, NC',90.819,0.779),
('nc-raleigh','39580','Raleigh-Cary, NC',95.910,0.823),
('nc-wilmington','48900','Wilmington, NC',94.390,0.810),
('nc-winston-salem','49180','Winston-Salem, NC',89.979,0.772),
('nd-bismarck','13900','Bismarck, ND',93.615,0.803),
('nd-fargo','22020','Fargo, ND-MN',93.131,0.799),
('nd-grand-forks','24220','Grand Forks, ND-MN',89.194,0.766),
('nd-minot','33500','Minot, ND',89.446,0.768),
('ne-bellevue','36540','Omaha, NE-IA',94.036,0.807),
('ne-grand-island','24260','Grand Island, NE',88.071,0.756),
('ne-lincoln','30700','Lincoln, NE',93.743,0.805),
('ne-omaha','36540','Omaha, NE-IA',94.036,0.807),
('nh-concord','31700','Manchester-Nashua, NH (nearest, estimate)',105.442,0.905),
('nh-manchester','31700','Manchester-Nashua, NH',105.442,0.905),
('nh-nashua','31700','Manchester-Nashua, NH',105.442,0.905),
('nh-portsmouth','14460','Boston-Cambridge-Newton, MA-NH',109.884,0.943),
('nj-cherry-hill','37980','Philadelphia-Camden-Wilmington, PA-NJ-DE-MD',102.124,0.877),
('nj-edison','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-elizabeth','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-jersey-city','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-newark','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-paterson','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-princeton','45940','Trenton-Princeton, NJ',103.819,0.891),
('nj-toms-river','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('nj-trenton','45940','Trenton-Princeton, NJ',103.819,0.891),
('nm-albuquerque','10740','Albuquerque, NM',97.023,0.833),
('nm-las-cruces','29740','Las Cruces, NM',91.660,0.787),
('nm-rio-rancho','10740','Albuquerque, NM',97.023,0.833),
('nm-santa-fe','42140','Santa Fe, NM',100.338,0.861),
('nv-henderson','29820','Las Vegas-Henderson-North Las Vegas, NV',101.701,0.873),
('nv-las-vegas','29820','Las Vegas-Henderson-North Las Vegas, NV',101.701,0.873),
('nv-north-las-vegas','29820','Las Vegas-Henderson-North Las Vegas, NV',101.701,0.873),
('nv-reno','39900','Reno, NV',102.683,0.881),
('nv-sparks','39900','Reno, NV',102.683,0.881),
('ny-albany','10580','Albany-Schenectady-Troy, NY',100.476,0.862),
('ny-bronx','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-brooklyn','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-buffalo','15380','Buffalo-Cheektowaga, NY',96.485,0.828),
('ny-long-island','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-new-york-city','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-queens','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-rochester','40380','Rochester, NY',97.735,0.839),
('ny-staten-island','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-syracuse','45060','Syracuse, NY',96.437,0.828),
('ny-white-plains','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('ny-yonkers','35620','New York-Newark-Jersey City, NY-NJ',113.750,0.976),
('oh-akron','10420','Akron, OH',92.736,0.796),
('oh-canton','15940','Canton-Massillon, OH',88.810,0.762),
('oh-cincinnati','17140','Cincinnati, OH-KY-IN',94.680,0.813),
('oh-cleveland','17410','Cleveland, OH',93.254,0.800),
('oh-columbus','18140','Columbus, OH',94.804,0.814),
('oh-dayton','19430','Dayton-Kettering-Beavercreek, OH',91.963,0.789),
('oh-toledo','45780','Toledo, OH',90.777,0.779),
('ok-broken-arrow','46140','Tulsa, OK',88.684,0.761),
('ok-edmond','36420','Oklahoma City, OK',89.772,0.771),
('ok-norman','36420','Oklahoma City, OK',89.772,0.771),
('ok-oklahoma-city','36420','Oklahoma City, OK',89.772,0.771),
('ok-tulsa','46140','Tulsa, OK',88.684,0.761),
('or-beaverton','38900','Portland-Vancouver-Hillsboro, OR-WA',107.484,0.923),
('or-bend','13460','Bend, OR',105.488,0.905),
('or-eugene','21660','Eugene-Springfield, OR',103.474,0.888),
('or-gresham','38900','Portland-Vancouver-Hillsboro, OR-WA',107.484,0.923),
('or-hillsboro','38900','Portland-Vancouver-Hillsboro, OR-WA',107.484,0.923),
('or-medford','32780','Medford, OR',103.259,0.886),
('or-portland','38900','Portland-Vancouver-Hillsboro, OR-WA',107.484,0.923),
('or-salem','41420','Salem, OR',105.582,0.906),
('pa-allentown','10900','Allentown-Bethlehem-Easton, PA-NJ',100.593,0.863),
('pa-erie','21500','Erie, PA',91.426,0.785),
('pa-harrisburg','25420','Harrisburg-Carlisle, PA',99.247,0.852),
('pa-lancaster','29540','Lancaster, PA',98.841,0.848),
('pa-philadelphia','37980','Philadelphia-Camden-Wilmington, PA-NJ-DE-MD',102.124,0.877),
('pa-pittsburgh','38300','Pittsburgh, PA',95.178,0.817),
('pa-reading','39740','Reading, PA',97.634,0.838),
('pa-scranton','42540','Scranton--Wilkes-Barre, PA',94.045,0.807),
('ri-cranston','39300','Providence-Warwick, RI-MA',101.421,0.870),
('ri-newport','39300','Providence-Warwick, RI-MA',101.421,0.870),
('ri-pawtucket','39300','Providence-Warwick, RI-MA',101.421,0.870),
('ri-providence','39300','Providence-Warwick, RI-MA',101.421,0.870),
('ri-warwick','39300','Providence-Warwick, RI-MA',101.421,0.870),
('sc-charleston','16700','Charleston-North Charleston, SC',99.063,0.850),
('sc-columbia','17900','Columbia, SC',91.910,0.789),
('sc-greenville','24860','Greenville-Anderson-Greer, SC',91.566,0.786),
('sc-mount-pleasant','16700','Charleston-North Charleston, SC',99.063,0.850),
('sc-myrtle-beach','34820','Myrtle Beach-Conway-North Myrtle Beach, SC',91.865,0.788),
('sc-north-charleston','16700','Charleston-North Charleston, SC',99.063,0.850),
('sc-rock-hill','16740','Charlotte-Concord-Gastonia, NC-SC',95.165,0.817),
('sd-aberdeen','00999','U.S. non-metro average (nearest, estimate)',88.794,0.762),
('sd-rapid-city','39660','Rapid City, SD',91.500,0.785),
('sd-sioux-falls','43620','Sioux Falls, SD-MN',93.194,0.800),
('tn-chattanooga','16860','Chattanooga, TN-GA',92.686,0.796),
('tn-clarksville','17300','Clarksville, TN-KY',92.160,0.791),
('tn-franklin','34980','Nashville-Davidson--Murfreesboro--Franklin, TN',97.737,0.839),
('tn-knoxville','28940','Knoxville, TN',93.812,0.805),
('tn-memphis','32820','Memphis, TN-MS-AR',93.434,0.802),
('tn-murfreesboro','34980','Nashville-Davidson--Murfreesboro--Franklin, TN',97.737,0.839),
('tn-nashville','34980','Nashville-Davidson--Murfreesboro--Franklin, TN',97.737,0.839),
('tx-arlington','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-austin','12420','Austin-Round Rock-San Marcos, TX',97.344,0.835),
('tx-corpus-christi','18580','Corpus Christi, TX',92.022,0.790),
('tx-dallas','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-el-paso','21340','El Paso, TX',89.534,0.768),
('tx-fort-worth','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-frisco','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-galveston','26420','Houston-Pasadena-The Woodlands, TX',98.942,0.849),
('tx-houston','26420','Houston-Pasadena-The Woodlands, TX',98.942,0.849),
('tx-irving','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-lubbock','31180','Lubbock, TX',90.782,0.779),
('tx-mckinney','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-plano','19100','Dallas-Fort Worth-Arlington, TX',102.690,0.881),
('tx-round-rock','12420','Austin-Round Rock-San Marcos, TX',97.344,0.835),
('tx-san-antonio','41700','San Antonio-New Braunfels, TX',94.018,0.807),
('tx-sugar-land','26420','Houston-Pasadena-The Woodlands, TX',98.942,0.849),
('tx-the-woodlands','26420','Houston-Pasadena-The Woodlands, TX',98.942,0.849),
('tx-waco','47380','Waco, TX',91.972,0.789),
('ut-ogden','36260','Ogden, UT',103.318,0.887),
('ut-orem','39340','Provo-Orem-Lehi, UT',101.124,0.868),
('ut-provo','39340','Provo-Orem-Lehi, UT',101.124,0.868),
('ut-salt-lake-city','41620','Salt Lake City-Murray, UT',103.897,0.892),
('ut-st-george','41100','St. George, UT',100.121,0.859),
('ut-west-jordan','41620','Salt Lake City-Murray, UT',103.897,0.892),
('ut-west-valley-city','41620','Salt Lake City-Murray, UT',103.897,0.892),
('va-alexandria','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('va-arlington','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('va-chesapeake','47260','Virginia Beach-Chesapeake-Norfolk, VA-NC',95.896,0.823),
('va-fairfax','47900','Washington-Arlington-Alexandria, DC-VA-MD-WV',107.680,0.924),
('va-newport-news','47260','Virginia Beach-Chesapeake-Norfolk, VA-NC',95.896,0.823),
('va-norfolk','47260','Virginia Beach-Chesapeake-Norfolk, VA-NC',95.896,0.823),
('va-richmond','40060','Richmond, VA',95.701,0.821),
('va-roanoke','40220','Roanoke, VA',91.691,0.787),
('va-virginia-beach','47260','Virginia Beach-Chesapeake-Norfolk, VA-NC',95.896,0.823),
('vt-burlington','15540','Burlington-South Burlington, VT',101.026,0.867),
('vt-montpelier','15540','Burlington-South Burlington, VT (nearest, estimate)',101.026,0.867),
('vt-rutland','00999','U.S. non-metro average (nearest, estimate)',88.794,0.762),
('vt-south-burlington','15540','Burlington-South Burlington, VT',101.026,0.867),
('wa-bellevue','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-everett','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-kent','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-olympia','36500','Olympia-Lacey-Tumwater, WA',106.074,0.910),
('wa-redmond','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-seattle','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-spokane','44060','Spokane-Spokane Valley, WA',102.481,0.880),
('wa-tacoma','42660','Seattle-Tacoma-Bellevue, WA',111.934,0.961),
('wa-vancouver','38900','Portland-Vancouver-Hillsboro, OR-WA',107.484,0.923),
('wi-appleton','11540','Appleton, WI',91.735,0.787),
('wi-green-bay','24580','Green Bay, WI',92.435,0.793),
('wi-kenosha','28450','Kenosha, WI',101.545,0.872),
('wi-madison','31540','Madison, WI',96.603,0.829),
('wi-milwaukee','33340','Milwaukee-Waukesha, WI',96.319,0.827),
('wi-racine','39540','Racine-Mount Pleasant, WI',95.287,0.818),
('wv-charleston','16620','Charleston, WV',86.916,0.746),
('wv-huntington','26580','Huntington-Ashland, WV-KY-OH',86.611,0.743),
('wv-morgantown','34060','Morgantown, WV',90.980,0.781),
('wv-parkersburg','37620','Parkersburg-Vienna, WV',85.244,0.732),
('wy-casper','16220','Casper, WY',94.877,0.814),
('wy-cheyenne','16940','Cheyenne, WY',97.969,0.841),
('wy-gillette','16220','Casper, WY (nearest, estimate)',94.877,0.814),
('wy-laramie','16940','Cheyenne, WY (nearest, estimate)',97.969,0.841)
on conflict (slug) do update set cbsa=excluded.cbsa, area=excluded.area, rpp=excluded.rpp, multiplier=excluded.multiplier, updated_at=now();

-- Build every company's default list now (Allied stays exactly as it is at 1.00).
select rebuild_all_prices();
select 'market price lists ready' as status;
