-- FixAFlood: Territory and Services Agreement, built from each company's territories and prices, sent for e-signature from Admin.
-- Run in Supabase > SQL Editor after 024. Safe to re-run. DRAFT TERMS: have your attorney review the template before sending.

-- 0. Pay-per-click (Google Ads) management as a paid service
insert into plans (key, name, price_monthly, price_annual, description, sort) values
  ('ppc_management', 'Pay-per-click ad management', 299, 3588,
   'FixAFlood builds and manages the partner''s Google Ads and Local Services Ads for its territories. Monthly fee is the greater of this price or the percentage of ad spend set on the company. Ad spend is paid by the partner directly to Google and is not included.', 6)
on conflict (key) do nothing;
alter table companies add column if not exists ppc_management boolean not null default false;
alter table companies add column if not exists ppc_fee numeric;            -- blank = plan price (the monthly minimum)
alter table companies add column if not exists ppc_pct numeric;            -- % of ad spend, if greater than the fee
alter table companies add column if not exists ppc_ad_budget numeric;      -- planned monthly ad spend, paid to Google by the partner
alter table companies add column if not exists ppc_since date;

-- 1. The agreement template (one standard template, editable in Admin > Agreements)
create table if not exists agreement_templates (
  key text primary key,
  name text not null,
  body text not null,
  settings jsonb not null default '{}'::jsonb,     -- FixAFlood party info and default terms
  updated_at timestamptz default now()
);
alter table agreement_templates enable row level security;
drop policy if exists "Staff manage agreement templates" on agreement_templates;
create policy "Staff manage agreement templates" on agreement_templates for all to authenticated using (is_staff()) with check (is_staff());

-- 2. Agreements
create table if not exists partner_agreements (
  id uuid primary key default gen_random_uuid(),
  agreement_no serial,
  company_id uuid not null references companies(id) on delete cascade,
  title text not null default 'Territory and Services Agreement',
  body text not null,                                  -- copy of the template when created (editable per agreement)
  terms jsonb not null default '{}'::jsonb,            -- territories, prices, suite, users, term, start date
  status text not null default 'draft' check (status in ('draft','sent','signed','declined','void')),
  public_token uuid not null default gen_random_uuid(),
  faf_signer_name text, faf_signer_title text, faf_signed_at timestamptz,
  sent_at timestamptz, sent_to text, send_count int not null default 0,
  signed_at timestamptz, signer_name text, signer_title text, signer_email text, signature_png text,
  ip text, user_agent text, snapshot jsonb, decline_reason text, signed_notified_at timestamptz,
  activated_at timestamptz, activated_by text,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now()
);
create index if not exists partner_agreements_co_idx on partner_agreements (company_id, created_at desc);
create unique index if not exists partner_agreements_token_idx on partner_agreements (public_token);
drop trigger if exists partner_agreements_touch on partner_agreements;
create trigger partner_agreements_touch before update on partner_agreements for each row execute function touch_updated_at();
alter table partner_agreements enable row level security;
drop policy if exists "Staff manage agreements" on partner_agreements;
create policy "Staff manage agreements" on partner_agreements for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists "Company reads own agreements" on partner_agreements;
create policy "Company reads own agreements" on partner_agreements for select to authenticated using (company_id in (select my_company_ids()));

-- 3. Everything the agreement shows, shaped for the shared document renderer
create or replace function agreement_context(a partner_agreements) returns json
language plpgsql stable security definer set search_path = public as $$
declare c companies; tp agreement_templates; t jsonb; s jsonb; rows text := ''; total numeric := 0; x jsonb;
        suite_price numeric; extra int; extra_price numeric; setup numeric; m text;
begin
  select * into c from companies where id = a.company_id;
  select * into tp from agreement_templates where key = 'territory_services';
  t := coalesce(a.terms, '{}'::jsonb); s := coalesce(tp.settings, '{}'::jsonb);
  rows := E'| Item | Detail | Monthly |\n|---|---|---|';
  for x in select * from jsonb_array_elements(coalesce(t->'territories', '[]'::jsonb)) loop
    rows := rows || E'\n| ' || case when coalesce(t->>'listing','exclusive') = 'basic' then 'Basic listing' else 'Exclusive territory' end
         || ' | ' || coalesce(x->>'city','') || ', ' || coalesce(x->>'st','') || ' | ' || to_char(coalesce((x->>'price')::numeric,0), 'FM$999,990.00') || ' |';
    total := total + coalesce((x->>'price')::numeric, 0);
  end loop;
  if coalesce((t->>'suite')::boolean, false) then
    suite_price := coalesce((t->>'suite_price')::numeric, 149);
    rows := rows || E'\n| Pro Portal suite | ' || coalesce(t->>'included_users','3') || ' users included | ' || to_char(suite_price, 'FM$999,990.00') || ' |';
    total := total + suite_price;
    extra := coalesce((t->>'extra_users')::int, 0); extra_price := coalesce((t->>'extra_user_price')::numeric, 29);
    if extra > 0 then
      rows := rows || E'\n| Extra portal users | ' || extra || ' x ' || to_char(extra_price, 'FM$999,990.00') || ' | ' || to_char(extra * extra_price, 'FM$999,990.00') || ' |';
      total := total + extra * extra_price;
    end if;
  end if;
  if coalesce((t->>'ppc')::boolean, false) then
    rows := rows || E'\n| Pay-per-click ad management | ' ||
      case when coalesce((t->>'ppc_pct')::numeric, 0) > 0 then 'Greater of ' || to_char(coalesce((t->>'ppc_fee')::numeric, 299), 'FM$999,990.00') || ' or ' || (t->>'ppc_pct') || '% of monthly ad spend'
           else 'Monthly management fee' end
      || case when coalesce((t->>'ppc_budget')::numeric, 0) > 0 then '; planned ad spend ' || to_char((t->>'ppc_budget')::numeric, 'FM$999,990') || '/mo, paid directly to Google' else '; ad spend paid directly to Google' end
      || ' | ' || to_char(greatest(coalesce((t->>'ppc_fee')::numeric, 299), coalesce((t->>'ppc_pct')::numeric, 0) / 100 * coalesce((t->>'ppc_budget')::numeric, 0)), 'FM$999,990.00') || ' |';
    total := total + greatest(coalesce((t->>'ppc_fee')::numeric, 299), coalesce((t->>'ppc_pct')::numeric, 0) / 100 * coalesce((t->>'ppc_budget')::numeric, 0));
  end if;
  setup := coalesce((t->>'setup_fee')::numeric, 0);
  m := to_char(total, 'FM$999,990.00');
  return json_build_object(
    'document', json_build_object('id', a.id, 'kind', 'partner_agreement', 'title', a.title, 'body', a.body, 'status', a.status, 'values', '{}'::json,
      'company_signs', true, 'company_signer_name', a.faf_signer_name, 'company_signer_title', a.faf_signer_title, 'company_signed_at', a.faf_signed_at,
      'created_at', a.created_at, 'sent_at', a.sent_at, 'signed_at', a.signed_at, 'signer_name', a.signer_name, 'agreement_no', a.agreement_no),
    'company', json_build_object('name', coalesce(s->>'faf_name', 'FixAFlood'), 'logo_url', s->>'faf_logo_url', 'phone', coalesce(s->>'faf_phone','(855) 349-2356'),
      'email', coalesce(s->>'faf_email','partners@fixaflood.com'), 'website', 'fixaflood.com', 'address_line', s->>'faf_address',
      'settings', s || jsonb_build_object(
        'agreement_no', a.agreement_no::text,
        'partner_name', c.name, 'partner_email', coalesce(c.email,''), 'partner_phone', coalesce(c.phone,''),
        'partner_address', concat_ws(', ', nullif(c.address_line,''), nullif(concat_ws(', ', nullif(c.city,''), nullif(c.state,'')), ''), nullif(c.zip,'')),
        'partner_license', coalesce(c.license_info,''), 'partner_iicrc', coalesce(c.iicrc_firm,''),
        'effective_date', to_char(coalesce(a.sent_at, a.created_at) at time zone 'America/Los_Angeles', 'FMMonth FMDD, YYYY'),
        'start_date', coalesce(to_char((t->>'start_date')::date, 'FMMonth FMDD, YYYY'), 'the date both parties sign'),
        'term_months', coalesce(t->>'term_months', '12'),
        'fee_schedule', rows, 'monthly_total', m,
        'setup_line', case when setup > 0 then 'plus a one-time setup fee of ' || to_char(setup, 'FM$999,990.00') || ', due at signing.' else 'No setup fee.' end,
        'extra_user_price', to_char(coalesce((t->>'extra_user_price')::numeric, 29), 'FM$999,990.00'),
        'payment_fee', coalesce(t->>'payment_fee_pct', '1') || '%',
        'response_minutes', coalesce(t->>'response_minutes', s->>'response_minutes', '15'),
        'min_gl_insurance', coalesce(t->>'min_gl_insurance', s->>'min_gl_insurance', '$1,000,000'),
        'special_terms', coalesce(nullif(t->>'notes',''), 'None.'))),
    'lead', json_build_object('first_name', split_part(coalesce(a.signer_name, ''), ' ', 1), 'last_name', '', 'email', coalesce(a.sent_to, c.email)),
    'signature', case when a.status in ('signed','declined') then json_build_object('action', a.status, 'signer_name', a.signer_name,
      'signer_email', a.signer_email, 'signature_png', a.signature_png, 'reason', a.decline_reason,
      'created_at', coalesce(a.signed_at, a.updated_at), 'signer_title', a.signer_title) else null end);
end $$;

create or replace function agreement_for_staff(aid uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare a partner_agreements;
begin
  select * into a from partner_agreements where id = aid;
  if a.id is null or not (is_staff() or a.company_id in (select my_company_ids())) then return json_build_object('error', 'Agreement not found.'); end if;
  return agreement_context(a);
end $$;

create or replace function agreement_for_signing(t uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare a partner_agreements;
begin
  select * into a from partner_agreements where public_token = t;
  if a.id is null or a.status in ('void','draft') then return json_build_object('error', 'This agreement link is not valid.'); end if;
  return agreement_context(a);
end $$;

create or replace function sign_agreement(t uuid, signer text, signer_title text, signer_email text, sig text, agree boolean) returns json
language plpgsql security definer set search_path = public as $$
declare a partner_agreements; hdr json;
begin
  if not coalesce(agree, false) then return json_build_object('error', 'Please check the box to agree.'); end if;
  if length(trim(coalesce(signer, ''))) < 2 then return json_build_object('error', 'Please type your full name.'); end if;
  if sig is null or sig !~ '^data:image/png;base64,' or length(sig) < 500 or length(sig) > 600000 then return json_build_object('error', 'Please draw your signature.'); end if;
  select * into a from partner_agreements where public_token = t for update;
  if a.id is null or a.status in ('void','draft') then return json_build_object('error', 'This agreement link is not valid.'); end if;
  if a.status = 'signed' then return json_build_object('ok', true, 'already', true); end if;
  if a.status = 'declined' then return json_build_object('error', 'This agreement was declined. Contact FixAFlood for a new one.'); end if;
  begin hdr := current_setting('request.headers', true)::json; exception when others then hdr := null; end;
  update partner_agreements set snapshot = agreement_context(a)::jsonb, status = 'signed', signed_at = now(), signer_name = trim(signer),
    signer_title = nullif(trim(coalesce(sign_agreement.signer_title,'')), ''), signer_email = nullif(lower(trim(coalesce(sign_agreement.signer_email,''))), ''), signature_png = sig,
    ip = split_part(coalesce(hdr ->> 'x-forwarded-for', ''), ',', 1), user_agent = left(coalesce(hdr ->> 'user-agent', ''), 300)
  where id = a.id;
  return json_build_object('ok', true);
end $$;

create or replace function decline_agreement(t uuid, signer text, why text) returns json
language plpgsql security definer set search_path = public as $$
declare a partner_agreements;
begin
  select * into a from partner_agreements where public_token = t for update;
  if a.id is null or a.status not in ('sent') then return json_build_object('error', 'This agreement can no longer be declined.'); end if;
  update partner_agreements set status = 'declined', signer_name = coalesce(nullif(trim(signer),''), 'Partner'), decline_reason = left(why, 1000) where id = a.id;
  return json_build_object('ok', true);
end $$;

-- 4. After signing (and payment), staff put the terms into effect: territories, listing and portal suite
create or replace function activate_agreement(aid uuid) returns json
language plpgsql security definer set search_path = public as $$
declare a partner_agreements; c companies; x jsonb; n int := 0; taken text := '';
begin
  if not is_staff() then raise exception 'Only the FixAFlood team can activate agreements'; end if;
  select * into a from partner_agreements where id = aid for update;
  if a.id is null or a.status <> 'signed' then return json_build_object('error', 'Only signed agreements can be activated.'); end if;
  select * into c from companies where id = a.company_id;
  if coalesce(a.terms->>'listing','exclusive') = 'exclusive' then
    for x in select * from jsonb_array_elements(coalesce(a.terms->'territories', '[]'::jsonb)) loop
      if exists (select 1 from territories where slug = x->>'slug' and exclusive_company_id is not null and exclusive_company_id <> c.id) then
        taken := taken || (x->>'city') || ', ';
      else
        update territories set exclusive_company_id = c.id, company_name = c.name,
          status = case when status = 'house' then 'house' else 'sold' end,
          price_monthly = coalesce((x->>'price')::numeric, price_monthly), price_annual = coalesce((x->>'price')::numeric, price_monthly) * 12
        where slug = x->>'slug';
        n := n + 1;
      end if;
    end loop;
  end if;
  update companies set listing_tier = coalesce(a.terms->>'listing', listing_tier),
    portal_suite = coalesce((a.terms->>'suite')::boolean, portal_suite),
    portal_suite_price = case when coalesce((a.terms->>'suite')::boolean, false) then (a.terms->>'suite_price')::numeric else portal_suite_price end,
    portal_suite_since = case when coalesce((a.terms->>'suite')::boolean, false) then coalesce(portal_suite_since, current_date) else portal_suite_since end,
    ppc_management = case when coalesce((a.terms->>'ppc')::boolean, false) then true else ppc_management end,
    ppc_fee = case when coalesce((a.terms->>'ppc')::boolean, false) then (a.terms->>'ppc_fee')::numeric else ppc_fee end,
    ppc_pct = case when coalesce((a.terms->>'ppc')::boolean, false) then (a.terms->>'ppc_pct')::numeric else ppc_pct end,
    ppc_ad_budget = case when coalesce((a.terms->>'ppc')::boolean, false) then (a.terms->>'ppc_budget')::numeric else ppc_ad_budget end,
    ppc_since = case when coalesce((a.terms->>'ppc')::boolean, false) then coalesce(ppc_since, current_date) else ppc_since end
  where id = c.id;
  update partner_agreements set activated_at = now(), activated_by = auth.email() where id = a.id;
  return json_build_object('ok', true, 'territories', n, 'already_taken', nullif(rtrim(taken, ', '), ''));
end $$;

-- 5. The standard template (DRAFT: attorney review before use)
insert into agreement_templates (key, name, settings, body) values ('territory_services', 'Territory and Services Agreement',
  jsonb_build_object('faf_name', 'FixAFlood', 'faf_logo_url', 'https://fixaflood.com/assets/fixaflood-logo@2x.png', 'faf_legal_name', 'Allied Restoration Network', 'faf_address', '', 'faf_email', 'partners@fixaflood.com',
    'faf_phone', '(855) 349-2356', 'governing_state', 'California', 'venue', 'Sonoma County, California', 'response_minutes', '15', 'min_gl_insurance', '$1,000,000'),
$body$# Territory and Services Agreement
Agreement no. {{agreement_no}}

This Territory and Services Agreement (the "Agreement") is made on {{effective_date}} between **{{faf_legal_name}}**, operator of FixAFlood.com ("FixAFlood"), and **{{partner_name}}** ("Partner").

## 1. What FixAFlood provides
- **Exclusive territory.** For each exclusive territory listed in Section 4, FixAFlood will show Partner as the only restoration company on that city's FixAFlood page, and will route to Partner the phone calls and web requests FixAFlood receives for that territory.
- **Basic listing.** If Section 4 lists a basic listing instead, Partner gets a verified listing on the city page. A basic listing is not exclusive and does not include routed leads.
- **Pay-per-click advertising.** If Section 4 includes pay-per-click ad management, FixAFlood will set up and manage Google Ads and Local Services Ads for Partner's territories, including keywords, budgets, call tracking and a monthly report. Partner owns its ad accounts and pays ad spend directly to Google. FixAFlood does not promise any number of clicks, calls or jobs from advertising.
- **Pro Portal suite.** If Section 4 includes the Pro Portal suite, Partner gets estimates with e-signature, signable job documents, the job file (photos, moisture and drying logs), the price list and templates, and review requests, for the number of users listed.
- FixAFlood is a referral and software service. It does not perform restoration work and is not a party to any contract between Partner and its customers.

## 2. No guarantee of leads
Lead volume depends on weather, season, search engines and other things FixAFlood does not control. FixAFlood does not promise any number of calls, leads or jobs, and fees are not refunded based on lead volume.

## 3. Partner commitments
- Keep every contractor license required in each territory, general liability insurance of at least {{min_gl_insurance}} per occurrence naming FixAFlood as an additional insured, and workers' compensation insurance as required by law. Provide certificates when asked, and tell FixAFlood within 5 business days if any license or policy lapses.
- Answer or return routed calls within {{response_minutes}} minutes, 24 hours a day, 7 days a week, and respond on site promptly to emergencies.
- Contract directly with each customer, do the work professionally and to IICRC standards, and be solely responsible for its estimates, workmanship, warranties, permits, taxes, employees and subcontractors.
- Ask every customer for a review the same way. Never pay or offer anything for a review, and never ask only happy customers.
- Use the FixAFlood name and logo only as FixAFlood approves, and stop using them when this Agreement ends.
- Follow all laws that apply, including consumer protection, contractor, privacy, telemarketing and anti-discrimination laws.

## 4. Territories, services and fees
{{fee_schedule}}

**Total monthly fees: {{monthly_total}}** {{setup_line}}

- Fees are billed monthly in advance starting on {{start_date}}, by card or bank payment through FixAFlood's payment processor. FixAFlood does not store card or bank account numbers.
- Pay-per-click management fees are billed monthly with the other fees. Ad spend is not included and is paid by Partner directly to Google. Either party may stop pay-per-click management with 30 days' written notice without ending the rest of this Agreement.
- Portal users beyond those included cost {{extra_user_price}} per user per month.
- If Partner chooses to take customer payments through FixAFlood, a platform fee of {{payment_fee}} of each payment applies, in addition to the payment processor's own fees.
- FixAFlood may change fees for a renewal period by giving 30 days' written notice.

Special terms: {{special_terms}}

## 5. Late payment
If a payment is more than 10 days late, FixAFlood may pause lead routing and portal access until it is paid. If a payment is more than 30 days late, FixAFlood may end this Agreement and offer the territory to another company.

## 6. Term and ending the Agreement
- The initial term is {{term_months}} months from the start date. After that, this Agreement renews month to month.
- After the initial term, either party may end this Agreement with 30 days' written notice.
- FixAFlood may end this Agreement immediately by written notice if Partner's license or insurance lapses, Partner abandons a customer job, Partner has a pattern of unresolved customer complaints, or Partner breaks Section 3.
- When this Agreement ends, routed leads stop, the territory may be offered to another company, and Partner may export its own job records from the portal for 30 days.

## 7. Customer information
Partner may use customer information from routed leads only to serve that customer, must keep it secure, and may not sell it. Each party is responsible for its own compliance with privacy laws.

## 8. Independent businesses
FixAFlood and Partner are independent businesses. This Agreement does not make either one the other's employee, partner, joint venturer, franchisee or agent, and neither may bind the other.

## 9. Responsibility and limits
- Partner will defend, indemnify and hold harmless FixAFlood from claims arising from Partner's work, its employees or subcontractors, or its breach of this Agreement.
- Neither party is liable for lost profits or indirect, special or consequential damages. FixAFlood's total liability under this Agreement is limited to the fees Partner paid in the 12 months before the claim.

## 10. General
- {{governing_state}} law governs this Agreement. The parties will first try in good faith for 30 days to resolve any dispute; after that, any case will be heard in {{venue}}.
- This is the entire agreement on this subject. Changes must be in writing and signed by both parties. Notices may be sent by email to the addresses below.
- Partner may not transfer this Agreement or a territory without FixAFlood's written consent.
- Electronic signatures on this Agreement are legally binding.

## Partner information
| Legal name | {{partner_name}} |
|---|---|
| Address | {{partner_address}} |
| Contractor license | {{partner_license}} |
| IICRC firm | {{partner_iicrc}} |
| Notice email | {{partner_email}} |
$body$)
on conflict (key) do nothing;

update agreement_templates set body = replace(replace(body,
  '- **Pro Portal suite.** If Section 4 includes', $t$- **Pay-per-click advertising.** If Section 4 includes pay-per-click ad management, FixAFlood will set up and manage Google Ads and Local Services Ads for Partner's territories, including keywords, budgets, call tracking and a monthly report. Partner owns its ad accounts and pays ad spend directly to Google. FixAFlood does not promise any number of clicks, calls or jobs from advertising.
- **Pro Portal suite.** If Section 4 includes$t$),
  '- Portal users beyond those included cost', $t$- Pay-per-click management fees are billed monthly with the other fees. Ad spend is not included and is paid by Partner directly to Google. Either party may stop pay-per-click management with 30 days' written notice without ending the rest of this Agreement.
- Portal users beyond those included cost$t$)
where key = 'territory_services' and body not like '%Pay-per-click advertising%';

select key, name, length(body) as template_length, body like '%Pay-per-click advertising%' as has_ppc from agreement_templates;
