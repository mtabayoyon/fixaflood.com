-- FixAFlood: admin dashboard setup (territories, pricing plans, admin access)
-- Run once in Supabase > SQL Editor. Safe to re-run.

-- 1. More territory fields
alter table territories add column if not exists state_name text;
alter table territories add column if not exists tier text;
alter table territories add column if not exists price_annual numeric;
alter table territories add column if not exists status text not null default 'available';
alter table territories add column if not exists notes text;
alter table territories add column if not exists updated_at timestamptz default now();
alter table territories drop constraint if exists territories_status_check;
alter table territories add constraint territories_status_check
  check (status in ('available','reserved','sold','house','paused'));

-- 2. Pricing plans (listing tiers and add-ons)
create table if not exists plans (
  key text primary key,
  name text not null,
  price_monthly numeric not null default 0,
  price_annual numeric,
  description text,
  active boolean not null default true,
  sort int default 0,
  updated_at timestamptz default now()
);
alter table plans enable row level security;

insert into plans (key, name, price_monthly, price_annual, description, sort) values
  ('free', 'Free claimed listing', 0, 0, 'Name, phone and service area on cities nobody has bought.', 1),
  ('basic', 'Basic listing', 39, 468, 'Verified badge, photos, reviews, website link, placed above free listings. Non-exclusive, no routed leads.', 2),
  ('exclusive', 'Exclusive territory', 199, 2388, 'Only company on the city page; all routed calls and form leads. Default price; each territory can override.', 3)
on conflict (key) do nothing;

-- 3. Admins
create table if not exists admins (
  email text primary key,
  added_at timestamptz default now()
);
alter table admins enable row level security;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where lower(email) = lower(auth.jwt() ->> 'email'));
$$;
grant execute on function is_admin() to anon, authenticated;

-- 4. Admin access rules
drop policy if exists "Admins manage territories" on territories;
create policy "Admins manage territories" on territories for all to authenticated
  using (is_admin()) with check (is_admin());

drop policy if exists "Admins manage companies" on companies;
create policy "Admins manage companies" on companies for all to authenticated
  using (is_admin()) with check (is_admin());

drop policy if exists "Admins manage reviews" on reviews;
create policy "Admins manage reviews" on reviews for all to authenticated
  using (is_admin()) with check (is_admin());

drop policy if exists "Admins read all reviews" on reviews;
create policy "Admins read all reviews" on reviews for select to authenticated using (is_admin());

drop policy if exists "Public can read active plans" on plans;
create policy "Public can read active plans" on plans for select using (active or is_admin());

drop policy if exists "Admins manage plans" on plans;
create policy "Admins manage plans" on plans for all to authenticated
  using (is_admin()) with check (is_admin());

drop policy if exists "Admins read admins" on admins;
create policy "Admins read admins" on admins for select to authenticated using (is_admin());

-- 5. Column guards: companies and reviewers edit only their own allowed fields, admins edit anything
grant update on companies to authenticated;
grant update on reviews to authenticated;

create or replace function guard_company_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_admin() or auth.role() = 'service_role' then return new; end if;
  if new.owner_id is distinct from old.owner_id or new.slug is distinct from old.slug
     or new.listing_tier is distinct from old.listing_tier or new.claimed is distinct from old.claimed
     or new.verified is distinct from old.verified or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.home_territory_id is distinct from old.home_territory_id then
    raise exception 'Only FixAFlood admins can change that field';
  end if;
  return new;
end $$;
drop trigger if exists companies_guard on companies;
create trigger companies_guard before update on companies for each row execute function guard_company_update();

create or replace function guard_review_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if is_admin() or auth.role() = 'service_role' then return new; end if;
  if new.company_id is distinct from old.company_id or new.user_id is distinct from old.user_id
     or new.rating is distinct from old.rating or new.body is distinct from old.body
     or new.status is distinct from old.status then
    raise exception 'Companies can only reply to or flag a review';
  end if;
  return new;
end $$;
drop trigger if exists reviews_guard on reviews;
create trigger reviews_guard before update on reviews for each row execute function guard_review_update();

-- 6. Keep updated_at current
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists territories_touch on territories;
create trigger territories_touch before update on territories for each row execute function touch_updated_at();
drop trigger if exists plans_touch on plans;
create trigger plans_touch before update on plans for each row execute function touch_updated_at();

-- 7. Load all territories from the site's current price list (data/territory_prices.json)
insert into territories (slug, city, state, state_name, tier, price_monthly, price_annual, status) values
('al-birmingham','Birmingham','AL','Alabama','C',199,2388,'available'),
('al-huntsville','Huntsville','AL','Alabama','C',199,2388,'available'),
('al-montgomery','Montgomery','AL','Alabama','C',199,2388,'available'),
('al-mobile','Mobile','AL','Alabama','C',199,2388,'available'),
('al-tuscaloosa','Tuscaloosa','AL','Alabama','E',199,2388,'available'),
('ak-anchorage','Anchorage','AK','Alaska','C',199,2388,'available'),
('ak-fairbanks','Fairbanks','AK','Alaska','E',199,2388,'available'),
('ak-juneau','Juneau','AK','Alaska','E',199,2388,'available'),
('ak-wasilla','Wasilla','AK','Alaska','E',199,2388,'available'),
('az-phoenix','Phoenix','AZ','Arizona','A',199,2388,'available'),
('az-tucson','Tucson','AZ','Arizona','B',199,2388,'available'),
('az-mesa','Mesa','AZ','Arizona','C',199,2388,'available'),
('az-chandler','Chandler','AZ','Arizona','C',199,2388,'available'),
('az-scottsdale','Scottsdale','AZ','Arizona','C',199,2388,'available'),
('az-gilbert','Gilbert','AZ','Arizona','C',199,2388,'available'),
('az-glendale','Glendale','AZ','Arizona','A',199,2388,'available'),
('az-tempe','Tempe','AZ','Arizona','B',199,2388,'available'),
('az-peoria','Peoria','AZ','Arizona','C',199,2388,'available'),
('az-flagstaff','Flagstaff','AZ','Arizona','D',199,2388,'available'),
('ar-little-rock','Little Rock','AR','Arkansas','D',199,2388,'available'),
('ar-fayetteville','Fayetteville','AR','Arkansas','D',199,2388,'available'),
('ar-fort-smith','Fort Smith','AR','Arkansas','E',199,2388,'available'),
('ar-springdale','Springdale','AR','Arkansas','D',199,2388,'available'),
('ar-jonesboro','Jonesboro','AR','Arkansas','E',199,2388,'available'),
('ar-bentonville','Bentonville','AR','Arkansas','C',199,2388,'available'),
('ca-los-angeles','Los Angeles','CA','California','A',199,2388,'available'),
('ca-san-diego','San Diego','CA','California','A',199,2388,'available'),
('ca-san-jose','San Jose','CA','California','B',199,2388,'house'),
('ca-san-francisco','San Francisco','CA','California','C',199,2388,'house'),
('ca-fresno','Fresno','CA','California','C',199,2388,'available'),
('ca-sacramento','Sacramento','CA','California','B',199,2388,'available'),
('ca-long-beach','Long Beach','CA','California','B',199,2388,'available'),
('ca-oakland','Oakland','CA','California','C',199,2388,'house'),
('ca-bakersfield','Bakersfield','CA','California','C',199,2388,'available'),
('ca-anaheim','Anaheim','CA','California','C',199,2388,'available'),
('ca-santa-ana','Santa Ana','CA','California','C',199,2388,'available'),
('ca-riverside','Riverside','CA','California','C',199,2388,'available'),
('ca-irvine','Irvine','CA','California','C',199,2388,'available'),
('ca-stockton','Stockton','CA','California','C',199,2388,'available'),
('ca-fremont','Fremont','CA','California','D',199,2388,'house'),
('ca-santa-rosa','Santa Rosa','CA','California','D',199,2388,'house'),
('ca-walnut-creek','Walnut Creek','CA','California','C',199,2388,'house'),
('ca-petaluma','Petaluma','CA','California','C',199,2388,'house'),
('ca-santa-clara','Santa Clara','CA','California','C',199,2388,'house'),
('ca-sunnyvale','Sunnyvale','CA','California','D',199,2388,'house'),
('ca-pasadena','Pasadena','CA','California','C',199,2388,'available'),
('ca-ontario','Ontario','CA','California','D',199,2388,'available'),
('ca-modesto','Modesto','CA','California','C',199,2388,'available'),
('ca-oxnard','Oxnard','CA','California','C',199,2388,'available'),
('ca-huntington-beach','Huntington Beach','CA','California','C',199,2388,'available'),
('co-denver','Denver','CO','Colorado','A',199,2388,'available'),
('co-colorado-springs','Colorado Springs','CO','Colorado','B',199,2388,'available'),
('co-aurora','Aurora','CO','Colorado','D',199,2388,'available'),
('co-fort-collins','Fort Collins','CO','Colorado','C',199,2388,'available'),
('co-lakewood','Lakewood','CO','Colorado','C',199,2388,'available'),
('co-boulder','Boulder','CO','Colorado','C',199,2388,'available'),
('co-pueblo','Pueblo','CO','Colorado','D',199,2388,'available'),
('co-thornton','Thornton','CO','Colorado','C',199,2388,'available'),
('ct-bridgeport','Bridgeport','CT','Connecticut','D',199,2388,'available'),
('ct-new-haven','New Haven','CT','Connecticut','D',199,2388,'available'),
('ct-hartford','Hartford','CT','Connecticut','E',199,2388,'available'),
('ct-stamford','Stamford','CT','Connecticut','C',199,2388,'available'),
('ct-waterbury','Waterbury','CT','Connecticut','C',199,2388,'available'),
('ct-norwalk','Norwalk','CT','Connecticut','C',199,2388,'available'),
('de-wilmington','Wilmington','DE','Delaware','D',199,2388,'available'),
('de-dover','Dover','DE','Delaware','D',199,2388,'available'),
('de-newark','Newark','DE','Delaware','D',199,2388,'available'),
('de-middletown','Middletown','DE','Delaware','C',199,2388,'available'),
('fl-jacksonville','Jacksonville','FL','Florida','B',199,2388,'available'),
('fl-miami','Miami','FL','Florida','C',199,2388,'available'),
('fl-tampa','Tampa','FL','Florida','A',199,2388,'available'),
('fl-orlando','Orlando','FL','Florida','A',199,2388,'available'),
('fl-st-petersburg','St. Petersburg','FL','Florida','D',199,2388,'available'),
('fl-fort-lauderdale','Fort Lauderdale','FL','Florida','C',199,2388,'available'),
('fl-tallahassee','Tallahassee','FL','Florida','C',199,2388,'available'),
('fl-cape-coral','Cape Coral','FL','Florida','C',199,2388,'available'),
('fl-fort-myers','Fort Myers','FL','Florida','C',199,2388,'available'),
('fl-sarasota','Sarasota','FL','Florida','B',199,2388,'available'),
('fl-west-palm-beach','West Palm Beach','FL','Florida','C',199,2388,'available'),
('fl-naples','Naples','FL','Florida','C',199,2388,'available'),
('fl-pensacola','Pensacola','FL','Florida','D',199,2388,'available'),
('fl-gainesville','Gainesville','FL','Florida','C',199,2388,'available'),
('fl-port-st-lucie','Port St. Lucie','FL','Florida','E',199,2388,'available'),
('fl-boca-raton','Boca Raton','FL','Florida','C',199,2388,'available'),
('ga-atlanta','Atlanta','GA','Georgia','A',199,2388,'available'),
('ga-augusta','Augusta','GA','Georgia','C',199,2388,'available'),
('ga-columbus','Columbus','GA','Georgia','C',199,2388,'available'),
('ga-savannah','Savannah','GA','Georgia','C',199,2388,'available'),
('ga-athens','Athens','GA','Georgia','C',199,2388,'available'),
('ga-macon','Macon','GA','Georgia','C',199,2388,'available'),
('ga-marietta','Marietta','GA','Georgia','B',199,2388,'available'),
('ga-alpharetta','Alpharetta','GA','Georgia','C',199,2388,'available'),
('hi-honolulu','Honolulu','HI','Hawaii','D',199,2388,'available'),
('hi-hilo','Hilo','HI','Hawaii','E',199,2388,'available'),
('hi-kailua','Kailua','HI','Hawaii','E',199,2388,'available'),
('hi-kahului','Kahului','HI','Hawaii','E',199,2388,'available'),
('id-boise','Boise','ID','Idaho','B',199,2388,'available'),
('id-meridian','Meridian','ID','Idaho','D',199,2388,'available'),
('id-nampa','Nampa','ID','Idaho','D',199,2388,'available'),
('id-idaho-falls','Idaho Falls','ID','Idaho','C',199,2388,'available'),
('id-coeur-dalene','Coeur d''Alene','ID','Idaho','D',199,2388,'available'),
('il-chicago','Chicago','IL','Illinois','A',199,2388,'available'),
('il-aurora','Aurora','IL','Illinois','D',199,2388,'available'),
('il-naperville','Naperville','IL','Illinois','C',199,2388,'available'),
('il-joliet','Joliet','IL','Illinois','C',199,2388,'available'),
('il-rockford','Rockford','IL','Illinois','D',199,2388,'available'),
('il-springfield','Springfield','IL','Illinois','D',199,2388,'available'),
('il-peoria','Peoria','IL','Illinois','C',199,2388,'available'),
('il-schaumburg','Schaumburg','IL','Illinois','C',199,2388,'available'),
('il-evanston','Evanston','IL','Illinois','D',199,2388,'available'),
('in-indianapolis','Indianapolis','IN','Indiana','B',199,2388,'available'),
('in-fort-wayne','Fort Wayne','IN','Indiana','C',199,2388,'available'),
('in-evansville','Evansville','IN','Indiana','D',199,2388,'available'),
('in-south-bend','South Bend','IN','Indiana','D',199,2388,'available'),
('in-carmel','Carmel','IN','Indiana','C',199,2388,'available'),
('in-bloomington','Bloomington','IN','Indiana','D',199,2388,'available'),
('ia-des-moines','Des Moines','IA','Iowa','C',199,2388,'available'),
('ia-cedar-rapids','Cedar Rapids','IA','Iowa','D',199,2388,'available'),
('ia-davenport','Davenport','IA','Iowa','C',199,2388,'available'),
('ia-sioux-city','Sioux City','IA','Iowa','D',199,2388,'available'),
('ia-iowa-city','Iowa City','IA','Iowa','E',199,2388,'available'),
('ks-wichita','Wichita','KS','Kansas','C',199,2388,'available'),
('ks-overland-park','Overland Park','KS','Kansas','D',199,2388,'available'),
('ks-kansas-city','Kansas City','KS','Kansas','C',199,2388,'available'),
('ks-olathe','Olathe','KS','Kansas','D',199,2388,'available'),
('ks-topeka','Topeka','KS','Kansas','E',199,2388,'available'),
('ks-lawrence','Lawrence','KS','Kansas','C',199,2388,'available'),
('ky-louisville','Louisville','KY','Kentucky','C',199,2388,'available'),
('ky-lexington','Lexington','KY','Kentucky','C',199,2388,'available'),
('ky-bowling-green','Bowling Green','KY','Kentucky','D',199,2388,'available'),
('ky-owensboro','Owensboro','KY','Kentucky','E',199,2388,'available'),
('ky-covington','Covington','KY','Kentucky','D',199,2388,'available'),
('la-new-orleans','New Orleans','LA','Louisiana','C',199,2388,'available'),
('la-baton-rouge','Baton Rouge','LA','Louisiana','C',199,2388,'available'),
('la-shreveport','Shreveport','LA','Louisiana','D',199,2388,'available'),
('la-lafayette','Lafayette','LA','Louisiana','B',199,2388,'available'),
('la-lake-charles','Lake Charles','LA','Louisiana','D',199,2388,'available'),
('la-metairie','Metairie','LA','Louisiana','D',199,2388,'available'),
('me-portland','Portland','ME','Maine','C',199,2388,'available'),
('me-lewiston','Lewiston','ME','Maine','D',199,2388,'available'),
('me-bangor','Bangor','ME','Maine','E',199,2388,'available'),
('me-south-portland','South Portland','ME','Maine','E',199,2388,'available'),
('md-baltimore','Baltimore','MD','Maryland','B',199,2388,'available'),
('md-columbia','Columbia','MD','Maryland','D',199,2388,'available'),
('md-germantown','Germantown','MD','Maryland','C',199,2388,'available'),
('md-silver-spring','Silver Spring','MD','Maryland','D',199,2388,'available'),
('md-frederick','Frederick','MD','Maryland','C',199,2388,'available'),
('md-rockville','Rockville','MD','Maryland','D',199,2388,'available'),
('md-annapolis','Annapolis','MD','Maryland','C',199,2388,'available'),
('ma-boston','Boston','MA','Massachusetts','B',199,2388,'available'),
('ma-worcester','Worcester','MA','Massachusetts','D',199,2388,'available'),
('ma-springfield','Springfield','MA','Massachusetts','D',199,2388,'available'),
('ma-cambridge','Cambridge','MA','Massachusetts','D',199,2388,'available'),
('ma-lowell','Lowell','MA','Massachusetts','D',199,2388,'available'),
('ma-brockton','Brockton','MA','Massachusetts','E',199,2388,'available'),
('ma-quincy','Quincy','MA','Massachusetts','D',199,2388,'available'),
('ma-newton','Newton','MA','Massachusetts','D',199,2388,'available'),
('mi-detroit','Detroit','MI','Michigan','C',199,2388,'available'),
('mi-grand-rapids','Grand Rapids','MI','Michigan','C',199,2388,'available'),
('mi-warren','Warren','MI','Michigan','C',199,2388,'available'),
('mi-sterling-heights','Sterling Heights','MI','Michigan','C',199,2388,'available'),
('mi-ann-arbor','Ann Arbor','MI','Michigan','D',199,2388,'available'),
('mi-lansing','Lansing','MI','Michigan','C',199,2388,'available'),
('mi-troy','Troy','MI','Michigan','C',199,2388,'available'),
('mi-kalamazoo','Kalamazoo','MI','Michigan','C',199,2388,'available'),
('mn-minneapolis','Minneapolis','MN','Minnesota','A',199,2388,'available'),
('mn-st-paul','St. Paul','MN','Minnesota','D',199,2388,'available'),
('mn-rochester','Rochester','MN','Minnesota','C',199,2388,'available'),
('mn-duluth','Duluth','MN','Minnesota','C',199,2388,'available'),
('mn-bloomington','Bloomington','MN','Minnesota','D',199,2388,'available'),
('mn-plymouth','Plymouth','MN','Minnesota','C',199,2388,'available'),
('ms-jackson','Jackson','MS','Mississippi','B',199,2388,'available'),
('ms-gulfport','Gulfport','MS','Mississippi','D',199,2388,'available'),
('ms-southaven','Southaven','MS','Mississippi','E',199,2388,'available'),
('ms-hattiesburg','Hattiesburg','MS','Mississippi','E',199,2388,'available'),
('ms-biloxi','Biloxi','MS','Mississippi','E',199,2388,'available'),
('mo-kansas-city','Kansas City','MO','Missouri','C',199,2388,'available'),
('mo-st-louis','St. Louis','MO','Missouri','C',199,2388,'available'),
('mo-springfield','Springfield','MO','Missouri','D',199,2388,'available'),
('mo-columbia','Columbia','MO','Missouri','D',199,2388,'available'),
('mo-independence','Independence','MO','Missouri','E',199,2388,'available'),
('mo-lees-summit','Lee''s Summit','MO','Missouri','E',199,2388,'available'),
('mt-billings','Billings','MT','Montana','D',199,2388,'available'),
('mt-missoula','Missoula','MT','Montana','E',199,2388,'available'),
('mt-great-falls','Great Falls','MT','Montana','C',199,2388,'available'),
('mt-bozeman','Bozeman','MT','Montana','D',199,2388,'available'),
('mt-helena','Helena','MT','Montana','C',199,2388,'available'),
('ne-omaha','Omaha','NE','Nebraska','C',199,2388,'available'),
('ne-lincoln','Lincoln','NE','Nebraska','C',199,2388,'available'),
('ne-bellevue','Bellevue','NE','Nebraska','C',199,2388,'available'),
('ne-grand-island','Grand Island','NE','Nebraska','E',199,2388,'available'),
('nv-las-vegas','Las Vegas','NV','Nevada','B',199,2388,'available'),
('nv-henderson','Henderson','NV','Nevada','D',199,2388,'available'),
('nv-reno','Reno','NV','Nevada','C',199,2388,'available'),
('nv-north-las-vegas','North Las Vegas','NV','Nevada','D',199,2388,'available'),
('nv-sparks','Sparks','NV','Nevada','C',199,2388,'available'),
('nh-manchester','Manchester','NH','New Hampshire','C',199,2388,'available'),
('nh-nashua','Nashua','NH','New Hampshire','C',199,2388,'available'),
('nh-concord','Concord','NH','New Hampshire','B',199,2388,'available'),
('nh-portsmouth','Portsmouth','NH','New Hampshire','D',199,2388,'available'),
('nj-newark','Newark','NJ','New Jersey','D',199,2388,'available'),
('nj-jersey-city','Jersey City','NJ','New Jersey','C',199,2388,'available'),
('nj-paterson','Paterson','NJ','New Jersey','E',199,2388,'available'),
('nj-elizabeth','Elizabeth','NJ','New Jersey','E',199,2388,'available'),
('nj-edison','Edison','NJ','New Jersey','C',199,2388,'available'),
('nj-toms-river','Toms River','NJ','New Jersey','D',199,2388,'available'),
('nj-trenton','Trenton','NJ','New Jersey','C',199,2388,'available'),
('nj-cherry-hill','Cherry Hill','NJ','New Jersey','D',199,2388,'available'),
('nj-princeton','Princeton','NJ','New Jersey','C',199,2388,'available'),
('nm-albuquerque','Albuquerque','NM','New Mexico','C',199,2388,'available'),
('nm-las-cruces','Las Cruces','NM','New Mexico','E',199,2388,'available'),
('nm-rio-rancho','Rio Rancho','NM','New Mexico','E',199,2388,'available'),
('nm-santa-fe','Santa Fe','NM','New Mexico','D',199,2388,'available'),
('ny-new-york-city','New York City','NY','New York','B',199,2388,'available'),
('ny-brooklyn','Brooklyn','NY','New York','B',199,2388,'available'),
('ny-queens','Queens','NY','New York','C',199,2388,'available'),
('ny-bronx','Bronx','NY','New York','D',199,2388,'available'),
('ny-staten-island','Staten Island','NY','New York','D',199,2388,'available'),
('ny-buffalo','Buffalo','NY','New York','D',199,2388,'available'),
('ny-rochester','Rochester','NY','New York','C',199,2388,'available'),
('ny-yonkers','Yonkers','NY','New York','D',199,2388,'available'),
('ny-syracuse','Syracuse','NY','New York','C',199,2388,'available'),
('ny-albany','Albany','NY','New York','D',199,2388,'available'),
('ny-white-plains','White Plains','NY','New York','C',199,2388,'available'),
('ny-long-island','Long Island','NY','New York','C',199,2388,'available'),
('nc-charlotte','Charlotte','NC','North Carolina','B',199,2388,'available'),
('nc-raleigh','Raleigh','NC','North Carolina','B',199,2388,'available'),
('nc-greensboro','Greensboro','NC','North Carolina','C',199,2388,'available'),
('nc-durham','Durham','NC','North Carolina','C',199,2388,'available'),
('nc-winston-salem','Winston-Salem','NC','North Carolina','E',199,2388,'available'),
('nc-fayetteville','Fayetteville','NC','North Carolina','D',199,2388,'available'),
('nc-wilmington','Wilmington','NC','North Carolina','D',199,2388,'available'),
('nc-asheville','Asheville','NC','North Carolina','C',199,2388,'available'),
('nc-cary','Cary','NC','North Carolina','C',199,2388,'available'),
('nd-fargo','Fargo','ND','North Dakota','C',199,2388,'available'),
('nd-bismarck','Bismarck','ND','North Dakota','E',199,2388,'available'),
('nd-grand-forks','Grand Forks','ND','North Dakota','E',199,2388,'available'),
('nd-minot','Minot','ND','North Dakota','E',199,2388,'available'),
('oh-columbus','Columbus','OH','Ohio','C',199,2388,'available'),
('oh-cleveland','Cleveland','OH','Ohio','B',199,2388,'available'),
('oh-cincinnati','Cincinnati','OH','Ohio','C',199,2388,'available'),
('oh-toledo','Toledo','OH','Ohio','C',199,2388,'available'),
('oh-akron','Akron','OH','Ohio','C',199,2388,'available'),
('oh-dayton','Dayton','OH','Ohio','C',199,2388,'available'),
('oh-canton','Canton','OH','Ohio','C',199,2388,'available'),
('ok-oklahoma-city','Oklahoma City','OK','Oklahoma','C',199,2388,'available'),
('ok-tulsa','Tulsa','OK','Oklahoma','C',199,2388,'available'),
('ok-norman','Norman','OK','Oklahoma','C',199,2388,'available'),
('ok-broken-arrow','Broken Arrow','OK','Oklahoma','D',199,2388,'available'),
('ok-edmond','Edmond','OK','Oklahoma','C',199,2388,'available'),
('or-portland','Portland','OR','Oregon','C',199,2388,'available'),
('or-salem','Salem','OR','Oregon','C',199,2388,'available'),
('or-eugene','Eugene','OR','Oregon','D',199,2388,'available'),
('or-gresham','Gresham','OR','Oregon','C',199,2388,'available'),
('or-hillsboro','Hillsboro','OR','Oregon','B',199,2388,'available'),
('or-bend','Bend','OR','Oregon','D',199,2388,'available'),
('or-beaverton','Beaverton','OR','Oregon','D',199,2388,'available'),
('or-medford','Medford','OR','Oregon','C',199,2388,'available'),
('pa-philadelphia','Philadelphia','PA','Pennsylvania','B',199,2388,'available'),
('pa-pittsburgh','Pittsburgh','PA','Pennsylvania','B',199,2388,'available'),
('pa-allentown','Allentown','PA','Pennsylvania','C',199,2388,'available'),
('pa-erie','Erie','PA','Pennsylvania','D',199,2388,'available'),
('pa-reading','Reading','PA','Pennsylvania','C',199,2388,'available'),
('pa-scranton','Scranton','PA','Pennsylvania','D',199,2388,'available'),
('pa-lancaster','Lancaster','PA','Pennsylvania','B',199,2388,'available'),
('pa-harrisburg','Harrisburg','PA','Pennsylvania','C',199,2388,'available'),
('ri-providence','Providence','RI','Rhode Island','C',199,2388,'available'),
('ri-warwick','Warwick','RI','Rhode Island','C',199,2388,'available'),
('ri-cranston','Cranston','RI','Rhode Island','D',199,2388,'available'),
('ri-pawtucket','Pawtucket','RI','Rhode Island','D',199,2388,'available'),
('ri-newport','Newport','RI','Rhode Island','D',199,2388,'available'),
('sc-charleston','Charleston','SC','South Carolina','C',199,2388,'available'),
('sc-columbia','Columbia','SC','South Carolina','D',199,2388,'available'),
('sc-north-charleston','North Charleston','SC','South Carolina','C',199,2388,'available'),
('sc-mount-pleasant','Mount Pleasant','SC','South Carolina','D',199,2388,'available'),
('sc-greenville','Greenville','SC','South Carolina','B',199,2388,'available'),
('sc-myrtle-beach','Myrtle Beach','SC','South Carolina','C',199,2388,'available'),
('sc-rock-hill','Rock Hill','SC','South Carolina','C',199,2388,'available'),
('sd-sioux-falls','Sioux Falls','SD','South Dakota','C',199,2388,'available'),
('sd-rapid-city','Rapid City','SD','South Dakota','C',199,2388,'available'),
('sd-aberdeen','Aberdeen','SD','South Dakota','E',199,2388,'available'),
('tn-nashville','Nashville','TN','Tennessee','B',199,2388,'available'),
('tn-memphis','Memphis','TN','Tennessee','B',199,2388,'available'),
('tn-knoxville','Knoxville','TN','Tennessee','D',199,2388,'available'),
('tn-chattanooga','Chattanooga','TN','Tennessee','C',199,2388,'available'),
('tn-clarksville','Clarksville','TN','Tennessee','C',199,2388,'available'),
('tn-murfreesboro','Murfreesboro','TN','Tennessee','D',199,2388,'available'),
('tn-franklin','Franklin','TN','Tennessee','C',199,2388,'available'),
('tx-houston','Houston','TX','Texas','A',199,2388,'available'),
('tx-san-antonio','San Antonio','TX','Texas','B',199,2388,'available'),
('tx-dallas','Dallas','TX','Texas','A',199,2388,'available'),
('tx-austin','Austin','TX','Texas','A',199,2388,'available'),
('tx-fort-worth','Fort Worth','TX','Texas','B',199,2388,'available'),
('tx-el-paso','El Paso','TX','Texas','C',199,2388,'available'),
('tx-arlington','Arlington','TX','Texas','C',199,2388,'available'),
('tx-corpus-christi','Corpus Christi','TX','Texas','C',199,2388,'available'),
('tx-plano','Plano','TX','Texas','C',199,2388,'available'),
('tx-lubbock','Lubbock','TX','Texas','E',199,2388,'available'),
('tx-irving','Irving','TX','Texas','C',199,2388,'available'),
('tx-frisco','Frisco','TX','Texas','A',199,2388,'available'),
('tx-mckinney','McKinney','TX','Texas','C',199,2388,'available'),
('tx-sugar-land','Sugar Land','TX','Texas','D',199,2388,'available'),
('tx-the-woodlands','The Woodlands','TX','Texas','C',199,2388,'available'),
('tx-galveston','Galveston','TX','Texas','D',199,2388,'available'),
('tx-round-rock','Round Rock','TX','Texas','D',199,2388,'available'),
('tx-waco','Waco','TX','Texas','D',199,2388,'available'),
('ut-salt-lake-city','Salt Lake City','UT','Utah','B',199,2388,'available'),
('ut-west-valley-city','West Valley City','UT','Utah','D',199,2388,'available'),
('ut-provo','Provo','UT','Utah','C',199,2388,'available'),
('ut-west-jordan','West Jordan','UT','Utah','D',199,2388,'available'),
('ut-orem','Orem','UT','Utah','C',199,2388,'available'),
('ut-st-george','St. George','UT','Utah','E',199,2388,'available'),
('ut-ogden','Ogden','UT','Utah','D',199,2388,'available'),
('vt-burlington','Burlington','VT','Vermont','C',199,2388,'available'),
('vt-south-burlington','South Burlington','VT','Vermont','E',199,2388,'available'),
('vt-rutland','Rutland','VT','Vermont','E',199,2388,'available'),
('vt-montpelier','Montpelier','VT','Vermont','E',199,2388,'available'),
('va-virginia-beach','Virginia Beach','VA','Virginia','C',199,2388,'available'),
('va-norfolk','Norfolk','VA','Virginia','B',199,2388,'available'),
('va-chesapeake','Chesapeake','VA','Virginia','C',199,2388,'available'),
('va-richmond','Richmond','VA','Virginia','C',199,2388,'available'),
('va-arlington','Arlington','VA','Virginia','C',199,2388,'available'),
('va-alexandria','Alexandria','VA','Virginia','B',199,2388,'available'),
('va-newport-news','Newport News','VA','Virginia','D',199,2388,'available'),
('va-fairfax','Fairfax','VA','Virginia','C',199,2388,'available'),
('va-roanoke','Roanoke','VA','Virginia','D',199,2388,'available'),
('wa-seattle','Seattle','WA','Washington','A',199,2388,'house'),
('wa-spokane','Spokane','WA','Washington','C',199,2388,'available'),
('wa-tacoma','Tacoma','WA','Washington','D',199,2388,'available'),
('wa-vancouver','Vancouver','WA','Washington','B',199,2388,'available'),
('wa-bellevue','Bellevue','WA','Washington','C',199,2388,'available'),
('wa-kent','Kent','WA','Washington','C',199,2388,'available'),
('wa-everett','Everett','WA','Washington','B',199,2388,'available'),
('wa-redmond','Redmond','WA','Washington','D',199,2388,'available'),
('wa-olympia','Olympia','WA','Washington','C',199,2388,'available'),
('wv-charleston','Charleston','WV','West Virginia','C',199,2388,'available'),
('wv-huntington','Huntington','WV','West Virginia','C',199,2388,'available'),
('wv-morgantown','Morgantown','WV','West Virginia','E',199,2388,'available'),
('wv-parkersburg','Parkersburg','WV','West Virginia','E',199,2388,'available'),
('wi-milwaukee','Milwaukee','WI','Wisconsin','C',199,2388,'available'),
('wi-madison','Madison','WI','Wisconsin','C',199,2388,'available'),
('wi-green-bay','Green Bay','WI','Wisconsin','C',199,2388,'available'),
('wi-kenosha','Kenosha','WI','Wisconsin','E',199,2388,'available'),
('wi-racine','Racine','WI','Wisconsin','E',199,2388,'available'),
('wi-appleton','Appleton','WI','Wisconsin','C',199,2388,'available'),
('wy-cheyenne','Cheyenne','WY','Wyoming','D',199,2388,'available'),
('wy-casper','Casper','WY','Wyoming','E',199,2388,'available'),
('wy-laramie','Laramie','WY','Wyoming','E',199,2388,'available'),
('wy-gillette','Gillette','WY','Wyoming','E',199,2388,'available')
on conflict (slug) do update set
  city = excluded.city, state = excluded.state, state_name = excluded.state_name, tier = excluded.tier;

select count(*) as territories_loaded from territories;
