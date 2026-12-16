-- FixAFlood: job workflow pipeline that follows the job from lead to paid.
-- Stages: New, Contacted, Inspection, Estimate sent, Authorized, Drying, Dry, Repairs, Completed, Invoiced, Paid, Review, Lost.
-- Jobs move forward on their own as things happen in the system (never backward); anyone can still drag a card.
-- Run in Supabase > SQL Editor after 036. Safe to re-run.

-- 1. New stages (old "Job in progress" jobs move to Drying)
alter table leads drop constraint if exists leads_stage_check;
update leads set stage = 'drying' where stage = 'in_progress';
alter table leads add constraint leads_stage_check check (stage in
  ('new','contacted','inspection_scheduled','estimate_sent','won','drying','dry','repairs','completed','invoiced','paid','review_requested','lost','in_progress'));

-- 2. When each job entered its stage, and a history of moves (for days in stage and averages)
alter table leads add column if not exists stage_changed_at timestamptz;
update leads set stage_changed_at = coalesce(stage_changed_at, updated_at, received_at, now()) where stage_changed_at is null;
create table if not exists lead_stage_events (
  id bigserial primary key,
  lead_id uuid not null references leads(id) on delete cascade,
  company_id uuid references companies(id) on delete cascade,
  from_stage text, to_stage text not null,
  changed_at timestamptz not null default now(),
  changed_by text
);
create index if not exists lead_stage_events_lead_idx on lead_stage_events (lead_id, changed_at);
create index if not exists lead_stage_events_co_idx on lead_stage_events (company_id, changed_at);
alter table lead_stage_events enable row level security;
drop policy if exists "Company and staff read" on lead_stage_events;
create policy "Company and staff read" on lead_stage_events for select to authenticated
  using (is_staff() or company_id in (select my_company_ids()));

create or replace function lead_stage_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.stage_changed_at := coalesce(new.stage_changed_at, now()); return new; end if;
  if new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
  return new;
end $$;
drop trigger if exists leads_stage_stamp on leads;
create trigger leads_stage_stamp before insert or update of stage on leads for each row execute function lead_stage_stamp();

create or replace function lead_stage_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    insert into lead_stage_events (lead_id, company_id, from_stage, to_stage, changed_by)
    values (new.id, new.company_id, case when tg_op = 'INSERT' then null else old.stage end, new.stage, coalesce(auth.email(), 'system'));
  end if;
  return null;
end $$;
drop trigger if exists leads_stage_log on leads;
create trigger leads_stage_log after insert or update of stage on leads for each row execute function lead_stage_log();

-- 3. Forward-only automatic moves
create or replace function stage_rank(s text) returns int language sql immutable as $$
  select array_position(array['new','contacted','inspection_scheduled','estimate_sent','won','drying','dry','repairs','completed','invoiced','paid','review_requested'], case when s = 'in_progress' then 'drying' else s end);
$$;
create or replace function advance_stage(lid uuid, target text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update leads set stage = target where id = lid and stage <> 'lost' and coalesce(stage_rank(stage), 0) < stage_rank(target);
end $$;

-- Equipment placed -> Drying. All equipment removed -> Dry.
create or replace function workflow_equipment() returns trigger
language plpgsql security definer set search_path = public as $$
declare lid uuid := coalesce(new.lead_id, old.lead_id);
begin
  if exists (select 1 from job_equipment where lead_id = lid and removed_on is null) then perform advance_stage(lid, 'drying');
  elsif exists (select 1 from job_equipment where lead_id = lid) then perform advance_stage(lid, 'dry'); end if;
  return null;
end $$;
drop trigger if exists job_equipment_workflow on job_equipment;
create trigger job_equipment_workflow after insert or update on job_equipment for each row execute function workflow_equipment();

-- Every monitoring point's latest real reading at or below its dry standard -> Dry
create or replace function workflow_moisture() returns trigger
language plpgsql security definer set search_path = public as $$
declare lid uuid := new.lead_id; total int; dry int;
begin
  if coalesce(new.is_default, false) then return null; end if;
  select count(*), count(*) filter (where lr.reading <= p.dry_standard) into total, dry
  from moisture_points p
  join lateral (select r.reading from moisture_readings r where r.point_id = p.id and not r.is_default order by r.taken_at desc limit 1) lr on true
  where p.lead_id = lid and not p.archived and p.dry_standard is not null;
  if total > 0 and dry = total
     and total = (select count(*) from moisture_points where lead_id = lid and not archived and dry_standard is not null) then
    perform advance_stage(lid, 'dry');
  else
    perform advance_stage(lid, 'drying');
  end if;
  return null;
end $$;
drop trigger if exists moisture_readings_workflow on moisture_readings;
create trigger moisture_readings_workflow after insert or update of reading, is_default on moisture_readings for each row execute function workflow_moisture();

-- Signed documents: work authorization -> Authorized, repair contract -> Repairs, removal authorization -> Dry, COS -> Completed
create or replace function workflow_documents() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'signed' and old.status is distinct from 'signed' then
    if new.kind in ('eswa_residential','eswa_commercial','eswa_tpa') then perform advance_stage(new.lead_id, 'won');
    elsif new.kind = 'repair_contract' then perform advance_stage(new.lead_id, 'repairs');
    elsif new.kind = 'remove_equipment' then perform advance_stage(new.lead_id, 'dry');
    elsif new.kind = 'certificate_satisfaction' then perform advance_stage(new.lead_id, 'completed');
    end if;
  end if;
  return null;
end $$;
drop trigger if exists job_documents_workflow on job_documents;
create trigger job_documents_workflow after update of status on job_documents for each row execute function workflow_documents();

-- Invoice sent -> Invoiced. Paid in full -> Paid (or Review if the review request already went out)
create or replace function workflow_invoices() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('sent','partial') then perform advance_stage(new.lead_id, 'invoiced');
  elsif new.status = 'paid' then
    perform advance_stage(new.lead_id, 'paid');
    if exists (select 1 from review_requests where lead_id = new.lead_id) then perform advance_stage(new.lead_id, 'review_requested'); end if;
  end if;
  return null;
end $$;
drop trigger if exists invoices_workflow on invoices;
create trigger invoices_workflow after insert or update of status on invoices for each row execute function workflow_invoices();

-- Review requests no longer skip ahead of invoicing: the job moves to Review only once it is paid
create or replace function start_review_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare l leads; em text;
begin
  if new.kind = 'certificate_satisfaction' and new.status = 'signed' and old.status is distinct from 'signed' then
    select * into l from leads where id = new.lead_id;
    select coalesce(nullif(s.signer_email,''), l.email) into em from document_signatures s
      where s.document_id = new.id and s.action = 'signed' order by s.created_at desc limit 1;
    em := coalesce(em, l.email);
    if em is not null then
      insert into review_requests (company_id, lead_id, document_id, email, name)
      values (new.company_id, new.lead_id, new.id, lower(trim(em)), coalesce(new.signer_name, trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,''))))
      on conflict (document_id) do nothing;
      update leads set stage = 'review_requested' where id = new.lead_id and stage = 'paid';
    end if;
  end if;
  return new;
end $$;

-- 4. Stage summary for the pipeline header: jobs per stage, average days in stage now, and finished moves
create or replace function pipeline_summary(cid uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'now', (select coalesce(json_agg(json_build_object('stage', stage, 'jobs', n, 'avg_days', round(avg_days::numeric, 1))), '[]'::json) from (
      select stage, count(*) n, avg(extract(epoch from now() - stage_changed_at) / 86400) avg_days
      from leads where company_id = cid group by stage) x),
    'history', (select coalesce(json_agg(json_build_object('stage', from_stage, 'moves', n, 'avg_days', round(avg_days::numeric, 1))), '[]'::json) from (
      select e.from_stage, count(*) n, avg(extract(epoch from e.changed_at - p.changed_at) / 86400) avg_days
      from lead_stage_events e
      join lateral (select changed_at from lead_stage_events p where p.lead_id = e.lead_id and p.changed_at < e.changed_at order by p.changed_at desc limit 1) p on true
      where e.company_id = cid and e.from_stage is not null and e.changed_at > now() - interval '180 days'
      group by e.from_stage) y))
  where is_staff() or cid in (select my_company_ids());
$$;

select stage, count(*) from leads group by stage order by stage_rank(stage) nulls last;
