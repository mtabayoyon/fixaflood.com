-- FixAFlood: default (starting) readings print on documents and reports too, marked "default" so readers can tell them from measured readings.
-- Run in Supabase > SQL Editor after 030. Safe to re-run.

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
    'signature', case when s.id is null then null else json_build_object('action', s.action, 'signer_name', s.signer_name,
      'signer_email', s.signer_email, 'initials', s.initials, 'signature_png', s.signature_png, 'reason', s.reason,
      'customer_values', s.customer_values, 'created_at', s.created_at) end);
end $$;

select 'ready' as defaults_print;
