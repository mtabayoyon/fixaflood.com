-- 094: Territories & franchises: deal profiles for the three models (100% house territory, partner house territory,
-- network franchise), deal documents filled from the deal and e-signed through the existing agreement signing page,
-- and a compliance gate that locks franchise documents until the legal work is done. Staff only.
create table if not exists deals (
  id uuid primary key default gen_random_uuid(),
  deal_no serial,
  model text not null check (model in ('house','partner','franchise')),
  status text not null default 'prospect' check (status in ('prospect','term_sheet','negotiating','signed','active','ended')),
  territory_slug text, market_name text,
  partner_name text, partner_company text, partner_email text, partner_phone text, partner_address text,
  faf_share numeric default 50, partner_capital numeric, equipment_value numeric,
  market_fee numeric, rmo_name text, rmo_salary numeric,
  initial_fee numeric, monthly_fee numeric, transfer_fee numeric, term_years int default 5,
  attorney_reviewed boolean not null default false, notes text,
  created_by text, created_at timestamptz default now(), updated_at timestamptz default now());
alter table deals enable row level security;
drop policy if exists deals_staff on deals;
create policy deals_staff on deals for all to authenticated using (is_staff()) with check (is_staff());

create table if not exists compliance_items (
  key text primary key, label text not null, sort int not null default 0,
  done boolean not null default false, done_at timestamptz, done_by text, note text);
alter table compliance_items enable row level security;
drop policy if exists compliance_staff on compliance_items;
create policy compliance_staff on compliance_items for all to authenticated using (is_staff()) with check (is_staff());
insert into compliance_items (key, label, sort) values
 ('tim_path', 'Attorney confirmed the franchise path and approved the franchise agreement', 1),
 ('fdd_final', 'Franchise Disclosure Document final, with audited financial statements', 2),
 ('ca_registered', 'California franchise registration effective (DFPI)', 3),
 ('states_registered', 'Registered or exempt in every other state where we will sell', 4),
 ('receipt_process', '14-day FDD delivery and Item 23 receipt process in place', 5)
on conflict (key) do nothing;

-- deal documents ride on partner_agreements (same signing page and e-signature)
alter table partner_agreements alter column company_id drop not null;
alter table partner_agreements add column if not exists deal_id uuid references deals(id) on delete cascade;
alter table partner_agreements add column if not exists doc_key text;
create index if not exists partner_agreements_deal_idx on partner_agreements (deal_id);

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'agreement_context_base') then
    alter function agreement_context(partner_agreements) rename to agreement_context_base;
  end if;
end $$;

create or replace function agreement_context(a partner_agreements) returns json
language plpgsql stable security definer set search_path = public as $$
declare base jsonb; d deals; t territories; m jsonb; money text := 'FM$999,999,990';
begin
  base := agreement_context_base(a)::jsonb;
  if a.deal_id is null then return base::json; end if;
  select * into d from deals where id = a.deal_id;
  select * into t from territories where slug = d.territory_slug and service = 'water' limit 1;
  m := jsonb_build_object(
    'deal_no', d.deal_no::text,
    'model_name', case d.model when 'house' then '100% house territory' when 'partner' then 'Partner house territory' else 'Network franchise' end,
    'market_name', coalesce(nullif(d.market_name,''), concat_ws(', ', t.city, t.state), 'the Territory'),
    'territory_zips', coalesce(t.zip3, ''),
    'partner_name', coalesce(d.partner_name, ''), 'partner_company', coalesce(nullif(d.partner_company,''), d.partner_name, ''),
    'partner_email', coalesce(d.partner_email, ''), 'partner_phone', coalesce(d.partner_phone, ''), 'partner_address', coalesce(d.partner_address, ''),
    'faf_share', coalesce(d.faf_share, 50)::text || '%', 'partner_share', (100 - coalesce(d.faf_share, 50))::text || '%',
    'partner_capital', to_char(coalesce(d.partner_capital, 0), money), 'equipment_value', to_char(coalesce(d.equipment_value, 0), money),
    'market_fee', to_char(coalesce(d.market_fee, 0), money), 'rmo_name', coalesce(d.rmo_name, ''), 'rmo_salary', to_char(coalesce(d.rmo_salary, 0), money),
    'initial_fee', to_char(coalesce(d.initial_fee, 0), money), 'monthly_fee', to_char(coalesce(d.monthly_fee, 0), money),
    'transfer_fee', to_char(coalesce(d.transfer_fee, 0), money), 'term_years', coalesce(d.term_years, 5)::text,
    'special_terms', coalesce(nullif(d.notes, ''), 'None.'),
    'effective_date', to_char(coalesce(a.sent_at, a.created_at) at time zone 'America/Los_Angeles', 'FMMonth FMDD, YYYY'),
    'agreement_no', a.agreement_no::text);
  base := jsonb_set(base, '{company,settings}', coalesce(base #> '{company,settings}', '{}'::jsonb) || m);
  base := jsonb_set(base, '{lead}', jsonb_build_object('first_name', split_part(coalesce(a.signer_name, d.partner_name, ''), ' ', 1), 'last_name', '', 'email', coalesce(a.sent_to, d.partner_email, '')));
  return base::json;
end $$;

create or replace function agreement_for_staff(aid uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare a partner_agreements;
begin
  select * into a from partner_agreements where id = aid;
  if a.id is null or not (is_staff() or (a.company_id is not null and a.company_id in (select my_company_ids()))) then return json_build_object('error', 'Agreement not found.'); end if;
  return agreement_context(a);
end $$;

insert into agreement_templates (key, name, settings, body) values
('deal_term_sheet', 'Market Partner Term Sheet', '{}'::jsonb, $b$# Market Partner Term Sheet
Deal no. {{deal_no}} · {{effective_date}}

This term sheet summarizes the proposed terms for a new market company in **{{market_name}}** between FixAFlood, Inc. or its designated affiliate ("FixAFlood") and **{{partner_company}}** ("Partner"). It is **non-binding**, except for the confidentiality paragraph below. Binding terms will be set out in definitive agreements reviewed by both parties' counsel.

## 1. The market company
- A new limited liability company formed to provide water, fire and mold restoration services in {{market_name}} (the "Territory").
- Ownership: FixAFlood {{faf_share}}, Partner {{partner_share}}.
- The company operates under a brand licensed from FixAFlood or its affiliate. It owns no brand, logo, word mark or software.

## 2. Contributions
- Partner: {{partner_capital}} in cash.
- FixAFlood: a startup vehicle and equipment package valued at about {{equipment_value}}, and a responsible managing owner who holds the contractor's license.

## 3. Fees and compensation
- Market fee to FixAFlood: {{market_fee}} per month, covering the Territory license, lead routing, the Pro Portal, back-office support and the brand license.
- Responsible managing owner: {{rmo_name}}, at {{rmo_salary}} per year.
- No royalty, technology or back-office percentage.
- Profit, after fees, salaries and reserves, is distributed by ownership.

## 4. Management
- The responsible managing owner has sole contract authority and runs day-to-day operations.
- Owner approval is needed for new debt over an agreed amount, a sale of the company, new owners and annual budgets.

## 5. Territory and other business
- The company holds a license to the Territory while it exists and is in good standing; the Territory returns to FixAFlood if the company dissolves.
- FixAFlood and its affiliates remain free to do business anywhere with anyone. Only the Territory is shared through the company.

## 6. Next markets
Partner may buy an option on a further market, priced market by market.

## 7. Confidentiality (binding)
Both parties keep the terms and each other's business information confidential.

Special terms: {{special_terms}}
$b$),
('deal_operating_terms', 'Market Company Operating Agreement: Key Terms', '{}'::jsonb, $b$# Market Company Operating Agreement: Key Terms
Deal no. {{deal_no}} · {{effective_date}}

These are the agreed key terms that the operating agreement of the **{{market_name}}** market company (the "Company") will contain, between FixAFlood, Inc. or its affiliate ("FixAFlood") and **{{partner_company}}** ("Partner").

## 1. Ownership and capital
- Units: FixAFlood {{faf_share}}, Partner {{partner_share}}.
- Initial capital: Partner {{partner_capital}} in cash; FixAFlood a vehicle and equipment package valued at {{equipment_value}}.
- Additional capital only by owner approval, in proportion to ownership.

## 2. Management
- Manager-managed. FixAFlood appoints the manager and the responsible managing owner, {{rmo_name}}, who holds the contractor's license and has sole contract authority.
- Major decisions need both owners: selling the Company or its assets, admitting owners, borrowing above the agreed limit, changing the business, and dissolving.

## 3. Fees, salary and distributions
- The Company pays FixAFlood a market fee of {{market_fee}} per month under a separate Brand and Market License Agreement.
- The responsible managing owner is paid {{rmo_salary}} per year.
- Distributions by ownership, quarterly, after fees, salaries and a cash reserve set by the manager.

## 4. Brand and intellectual property
All brands, logos, word marks, software, price lists and methods remain the property of FixAFlood and its affiliates. The Company uses them only under license.

## 5. Transfers and exit
- No transfer of units without the other owner's consent. Right of first refusal for the other owner.
- Buy-sell: either owner may offer to buy the other out at a stated price; the other must buy or sell at that price.
- If the Company dissolves or the license ends, the Territory returns to FixAFlood.

## 6. Reporting
Monthly financials from the Pro Portal and QuickBooks; annual tax return and K-1s.

Special terms: {{special_terms}}
$b$),
('deal_brand_license', 'Brand and Market License Agreement', '{}'::jsonb, $b$# Brand and Market License Agreement
Agreement no. {{agreement_no}} · {{effective_date}}

Between FixAFlood, Inc. ("Licensor") and **{{partner_company}}** ("Licensee"), for the market of **{{market_name}}** (the "Territory").

## 1. License
Licensor grants Licensee a non-transferable license, while this Agreement is in force and Licensee is in good standing, to: operate in the Territory under the licensed operator brand; receive FixAFlood leads and calls routed to the Territory; and use the FixAFlood Pro Portal.

## 2. Ownership
Licensor and its affiliates own all brands, logos, word marks, software, content, price lists and methods. Licensee gains no ownership and will not register any similar name or domain.

## 3. Market fee
Licensee pays Licensor {{market_fee}} per month, in advance, by card or bank payment. No royalty or percentage fee applies.

## 4. Standards
Licensee follows the FixAFlood operating standards: answering leads within 15 minutes, keeping its contractor's license, insurance and certifications current, and asking every customer for a review.

## 5. Term and termination
Term of {{term_years}} years, renewing for like terms while in good standing. Either party may end it for an uncured material breach after 60 days' written notice (10 days for nonpayment). On termination, use of the brand, leads and the Pro Portal stops and the Territory returns to Licensor.

## 6. General
California law. Licensee's good-faith communication with any government agency is never restricted.

Special terms: {{special_terms}}
$b$),
('franchise_agreement', 'FixAFlood Network Franchise Agreement', '{}'::jsonb, $b$# FixAFlood Network Franchise Agreement
Agreement no. {{agreement_no}} · {{effective_date}}

Between FixAFlood, Inc., a Delaware corporation ("FixAFlood"), and **{{partner_company}}** ("Franchisee"), for the territory of **{{market_name}}** (the "Territory").

Franchisee confirms it received FixAFlood's Franchise Disclosure Document at least 14 days before signing this Agreement or paying any fee.

## 1. Grant
FixAFlood grants Franchisee the right, during the term and while in good standing, to operate as a FixAFlood network pro in the Territory: to be shown as the Territory's FixAFlood pro, receive FixAFlood leads and calls for the Territory first, use the FixAFlood network marks and badge as FixAFlood approves, and use the FixAFlood Pro Portal. Franchisee operates under its own company name.

## 2. Territory and exclusivity
The Territory is the set of ZIP codes listed in Exhibit A. While Franchisee is in good standing, FixAFlood will not grant another network franchise in the Territory.

## 3. Fees
- Initial franchise fee: {{initial_fee}}.
- Monthly territory fee: {{monthly_fee}}, billed in advance. FixAFlood may raise it once per year by no more than 5%.
- Transfer fee: {{transfer_fee}}.
- No other fees are payable unless added by a written amendment signed by both parties.

## 4. No guarantee of results
FixAFlood does not promise any number of leads, calls, jobs or revenue.

## 5. Franchisee obligations
Follow the operating standards in the Operations Manual: answer leads within 15 minutes, 24 hours a day; keep its contractor's license, insurance (naming FixAFlood as additional insured) and IICRC certification current; ask every customer for a review; and follow all applicable laws. FixAFlood may update the Operations Manual but may not add fees or materially increase Franchisee's costs through it.

## 6. Customers and data
Customers and jobs Franchisee wins belong to Franchisee. FixAFlood keeps a record of network leads to run the platform.

## 7. Term and renewal
Initial term of {{term_years}} years. Franchisee may renew for further terms of the same length if in good standing, on FixAFlood's then-current agreement, with no renewal fee.

## 8. Default and termination
Franchisee may cure a standards default within 60 days of written notice, and nonpayment within 10 days. FixAFlood may terminate immediately for fraud, loss of license or abandonment. On termination, exclusivity and portal access end and Franchisee stops using the marks. There is no post-term restriction on Franchisee's restoration business.

## 9. Transfer
Franchisee may transfer this Agreement with its business to a buyer FixAFlood approves, after the buyer completes training and pays the transfer fee.

## 10. General
California law; venue in Franchisee's home county for a California franchisee. Disputes go to mediation first. Nothing in this Agreement limits Franchisee's good-faith communication with any government agency.

Special terms: {{special_terms}}
$b$),
('franchise_guaranty', 'Owner Guaranty', '{}'::jsonb, $b$# Owner Guaranty
Agreement no. {{agreement_no}} · {{effective_date}}

In consideration of FixAFlood, Inc. ("FixAFlood") entering into the FixAFlood Network Franchise Agreement with **{{partner_company}}** ("Franchisee") for **{{market_name}}**, the undersigned owner of Franchisee personally guarantees Franchisee's payment of the fees due under that Agreement.

This guaranty covers fees only. It ends when the Franchise Agreement ends and all fees then due are paid. The undersigned waives notice of each payment due but keeps every defense available to Franchisee.

Guarantor: {{partner_name}}
$b$),
('fdd_receipt', 'FDD Receipt (Item 23)', '{}'::jsonb, $b$# Receipt: FixAFlood Franchise Disclosure Document

This disclosure document summarizes certain provisions of the franchise agreement and other information in plain language. Read this disclosure document and all agreements carefully.

If FixAFlood, Inc. offers you a franchise, it must provide this disclosure document to you 14 calendar days before you sign a binding agreement with, or make a payment to, the franchisor or an affiliate in connection with the proposed franchise sale.

If FixAFlood, Inc. does not deliver this disclosure document on time or if it contains a false or misleading statement, or a material omission, a violation of federal and state law may have occurred and should be reported to the Federal Trade Commission and the appropriate state agency.

Prospective franchisee: {{partner_company}} ({{partner_name}}) · Territory: {{market_name}}

By signing below, I confirm I received the FixAFlood, Inc. Franchise Disclosure Document, including all exhibits, on the date I sign this receipt.
$b$)
on conflict (key) do nothing;
select 'ok' as status;
