-- FixAFlood: Drying Report document (charts for every moisture point, atmosphere and grain depression, equipment).
-- Adds the report to the forms library and to every company's Forms, and gives documents the data the charts need.
-- Run in Supabase > SQL Editor after 031. Safe to re-run.

alter table doc_templates drop constraint if exists doc_templates_kind_check;
alter table doc_templates add constraint doc_templates_kind_check check (kind in ('eswa_residential','eswa_commercial','eswa_tpa','appointment','change_order',
  'repair_contract','limitations','remove_equipment','certificate_satisfaction','drying_report','other'));

create or replace function document_context(d job_documents) returns json
language plpgsql stable security definer set search_path = public as $$
declare l leads; c companies; e estimates; s document_signatures;
begin
  select * into l from leads where id = d.lead_id;
  select * into c from companies where id = d.company_id;
  if d.estimate_id is not null then select * into e from estimates where id = d.estimate_id; end if;
  select * into s from document_signatures where document_id = d.id order by created_at desc limit 1;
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

insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
values (null, 'drying_report', 'Drying Report', $dr$# Drying Report
Prepared {{today}} by {{company_name}}

## Job
| Customer | {{customer_name}} |
|---|---|
| Property | {{property_address}} |
| Date of loss | {{date_of_loss}} |
| Type of loss | {{damage_type}} |
| Property type | {{property_type}} |
| Insurance company | {{insurance_company}} |
| Claim number | {{claim_number}} |
| Adjuster | {{adjuster_name}} {{adjuster_email}} |

## Drying summary
{{drying_summary}}

## Moisture readings by monitoring point
Each chart shows the readings from the date of loss (Day 1), the target drying line and the dry standard for that material.
{{moisture_charts}}

## Atmospheric readings and grain depression
Grain depression is the affected-area GPP minus the dehumidifier exhaust GPP. A steady grain depression shows the dehumidifiers are removing water from the air.
{{atmosphere_chart}}
{{atmospheric_readings}}

## Drying equipment
{{equipment_list}}

## Technician notes
[[long:Technician notes]]

---
Dry standards come from the material defaults or from readings of the same material in an unaffected area. Prepared by {{company_name}}, {{company_phone}}.$dr$, false, 95, 'drying_report')
on conflict (library_key) where company_id is null do update set body = excluded.body, name = excluded.name, kind = excluded.kind, company_signs = false;

insert into doc_templates (company_id, kind, name, body, company_signs, sort, library_key)
select c.id, t.kind, t.name, t.body, false, t.sort, t.library_key
from doc_templates t cross join (select distinct company_id as id from doc_templates where company_id is not null) c
where t.company_id is null and t.library_key = 'drying_report'
  and not exists (select 1 from doc_templates x where x.company_id = c.id and x.library_key = 'drying_report');

select count(*) as companies_with_drying_report from doc_templates where library_key = 'drying_report' and company_id is not null;
