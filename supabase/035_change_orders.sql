-- FixAFlood: change orders built from two estimates. Compares the signed (original) estimate with a revised one, line by line,
-- and fills the Change Order with what was added, removed or changed and the new contract price.
-- Run in Supabase > SQL Editor after 034. Safe to re-run.

alter table job_documents add column if not exists base_estimate_id uuid references estimates(id) on delete set null;

-- Line-by-line difference between two estimates (matched by price-list code, or by description when there is no code).
-- Returns only lines that were added, removed or changed. No costs or margins.
create or replace function estimate_diff(base uuid, newe uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare a estimates; b estimates;
begin
  select * into a from estimates where id = base;
  select * into b from estimates where id = newe;
  if a.id is null or b.id is null or a.lead_id <> b.lead_id then return null; end if;
  -- Signed-in users only see their own company's estimates; customers reach it only through their document (called inside document_context)
  if auth.role() = 'authenticated' and not (is_staff() or a.company_id in (select my_company_ids())) then return null; end if;
  return (
    with x as (
      select coalesce(nullif(item_code,''), lower(description)) as k, max(section) as section, max(description) as description, max(unit) as unit,
             sum(qty) as qty, max(unit_price) as price, sum(qty * unit_price) as amount, min(seq) as seq
      from estimate_lines where estimate_id = a.id group by 1),
    y as (
      select coalesce(nullif(item_code,''), lower(description)) as k, max(section) as section, max(description) as description, max(unit) as unit,
             sum(qty) as qty, max(unit_price) as price, sum(qty * unit_price) as amount, min(seq) as seq
      from estimate_lines where estimate_id = b.id group by 1),
    j as (
      select coalesce(y.section, x.section) as section, coalesce(y.description, x.description) as description, coalesce(y.unit, x.unit) as unit,
             x.qty as base_qty, y.qty as new_qty, x.price as base_price, y.price as new_price,
             coalesce(x.amount, 0) as base_amount, coalesce(y.amount, 0) as new_amount,
             coalesce(y.amount, 0) - coalesce(x.amount, 0) as diff,
             case when x.k is null then 'added' when y.k is null then 'removed' else 'changed' end as change,
             coalesce(y.seq, x.seq, 0) as seq
      from x full join y on x.k = y.k
      where x.k is null or y.k is null or x.qty is distinct from y.qty or x.price is distinct from y.price)
    select json_build_object(
      'base_no', a.estimate_no, 'base_title', a.title, 'base_total', a.total, 'base_signed_at', a.signed_at, 'base_created_at', a.created_at,
      'new_no', b.estimate_no, 'new_title', b.title, 'new_total', b.total,
      'difference', coalesce(b.total, 0) - coalesce(a.total, 0),
      'lines', coalesce((select json_agg(json_build_object('section', section, 'description', description, 'unit', unit, 'base_qty', base_qty, 'new_qty', new_qty,
                'base_price', base_price, 'new_price', new_price, 'base_amount', round(base_amount, 2), 'new_amount', round(new_amount, 2),
                'diff', round(diff, 2), 'change', change) order by seq) from j), '[]'::json))
  );
end $$;
revoke execute on function estimate_diff(uuid, uuid) from anon, public;
grant execute on function estimate_diff(uuid, uuid) to authenticated;

create or replace function document_context(d job_documents) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; c companies; e estimates; s document_signatures; chg json;
begin
  select * into l from leads where id = d.lead_id;
  select * into c from companies where id = d.company_id;
  if d.estimate_id is not null then select * into e from estimates where id = d.estimate_id; end if;
  select * into s from document_signatures where document_id = d.id order by created_at desc limit 1;
  if d.kind = 'change_order' and d.base_estimate_id is not null and d.estimate_id is not null then chg := estimate_diff(d.base_estimate_id, d.estimate_id); end if;
  return json_build_object(
    'document', json_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'body', d.body, 'status', d.status, 'values', d.doc_values,
      'company_signs', d.company_signs, 'company_signer_name', d.company_signer_name, 'company_signer_title', d.company_signer_title,
      'company_signed_at', d.company_signed_at, 'created_at', d.created_at, 'sent_at', d.sent_at, 'signed_at', d.signed_at, 'signer_name', d.signer_name),
    'company', json_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'email', c.email, 'website', c.website,
      'address_line', c.address_line, 'city', c.city, 'state', c.state, 'zip', c.zip, 'license_info', c.license_info,
      'iicrc_firm', c.iicrc_firm, 'insurance_info', c.insurance_info, 'settings', c.doc_settings),
    'lead', json_build_object('first_name', l.first_name, 'last_name', l.last_name, 'email', l.email, 'phone', l.phone,
      'address', l.address, 'zip', l.zip, 'damage_type', l.damage_type, 'assigned_to', l.assigned_to, 'date_of_loss', l.date_of_loss,
      'property_type', l.property_type, 'insurance_company', l.insurance_company, 'claim_number', l.claim_number,
      'policy_number', l.policy_number, 'adjuster_name', l.adjuster_name, 'adjuster_phone', l.adjuster_phone,
      'adjuster_email', l.adjuster_email, 'tpa', l.tpa),
    'estimate', case when e.id is null then null else json_build_object('estimate_no', e.estimate_no, 'title', e.title, 'total', e.total,
      'created_at', e.created_at, 'status', e.status) end,
    'moisture', (select coalesce(json_agg(json_build_object('room', m.room, 'location', m.location, 'material', m.material,
      'reading', m.reading, 'dry_standard', m.dry_standard, 'taken_at', m.taken_at, 'is_default', m.is_default) order by m.taken_at desc), '[]'::json)
      from (select * from moisture_readings where lead_id = d.lead_id order by taken_at desc limit 40) m),
    'atmosphere', (select coalesce(json_agg(json_build_object('location', a.location, 'temp_f', a.temp_f, 'rh', a.rh,
      'gpp', a.gpp, 'taken_at', a.taken_at, 'is_default', a.is_default) order by a.taken_at desc), '[]'::json)
      from (select * from atmospheric_readings where lead_id = d.lead_id order by taken_at desc limit 20) a),
    'equipment', (select coalesce(json_agg(json_build_object('equipment', q.equipment, 'quantity', q.quantity, 'room', q.room,
      'placed_on', q.placed_on, 'removed_on', q.removed_on) order by q.placed_on), '[]'::json) from job_equipment q where q.lead_id = d.lead_id),
    'change', chg,
    'points', (select coalesce(json_agg(json_build_object('id', p.id, 'room', p.room, 'location', p.location, 'material', p.material,
      'dry_standard', p.dry_standard, 'meter', p.meter, 'target_pcts', p.target_pcts,
      'readings', (select coalesce(json_agg(json_build_object('reading', r.reading, 'taken_at', r.taken_at, 'is_default', r.is_default) order by r.taken_at), '[]'::json)
                   from moisture_readings r where r.point_id = p.id)) order by p.sort, p.created_at), '[]'::json)
      from moisture_points p where p.lead_id = d.lead_id and not p.archived),
    'atmosphere_all', (select coalesce(json_agg(json_build_object('location', a.location, 'temp_f', a.temp_f, 'rh', a.rh, 'gpp', a.gpp,
      'dew_point_f', a.dew_point_f, 'taken_at', a.taken_at, 'is_default', a.is_default) order by a.taken_at), '[]'::json)
      from atmospheric_readings a where a.lead_id = d.lead_id),
    'signature', case when s.id is null then null else json_build_object('action', s.action, 'signer_name', s.signer_name,
      'signer_email', s.signer_email, 'initials', s.initials, 'signature_png', s.signature_png, 'reason', s.reason,
      'customer_values', s.customer_values, 'created_at', s.created_at) end);
end $$;

-- Change Order wording: show the line-by-line changes right under the description (templates and unsigned change orders)
update doc_templates set body = replace(body, '[[long:Description of changes*]]', E'[[long:Description of changes*]]\n{{change_order_items}}')
where kind = 'change_order' and body like '%[[long:Description of changes*]]%' and body not like '%{{change_order_items}}%';
update job_documents set body = replace(body, '[[long:Description of changes*]]', E'[[long:Description of changes*]]\n{{change_order_items}}')
where kind = 'change_order' and status in ('draft','sent') and body like '%[[long:Description of changes*]]%' and body not like '%{{change_order_items}}%';

select count(*) as change_order_templates_updated from doc_templates where kind = 'change_order' and body like '%{{change_order_items}}%';
