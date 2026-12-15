-- FixAFlood: new-lead email alerts, speed-to-lead timing, and the intake checklist on each lead.
-- Run in Supabase > SQL Editor after 017. Safe to re-run.

create extension if not exists pg_net;

alter table leads add column if not exists intake jsonb not null default '{}'::jsonb;   -- call intake checklist answers
alter table leads add column if not exists first_contact_at timestamptz;              -- speed to lead
alter table leads add column if not exists alerted_at timestamptz;                    -- new-lead email sent
alter table company_members add column if not exists notify_leads boolean not null default true;
alter table company_members add column if not exists phone text;                       -- for text alerts later

-- 1. Email the company as soon as a lead is assigned to it (website, phone app, or added in the portal)
create or replace function alert_new_lead() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.company_id is not null and new.alerted_at is null
     and (tg_op = 'INSERT' or old.company_id is distinct from new.company_id) then
    perform net.http_post(
      url := 'https://ndmpnrolasnmififwhah.supabase.co/functions/v1/send-estimate',
      body := jsonb_build_object('action', 'new_lead', 'lead_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  end if;
  return new;
end $$;
drop trigger if exists leads_alert on leads;
create trigger leads_alert after insert or update of company_id on leads for each row execute function alert_new_lead();

-- 2. Speed to lead: first call, text or email, or the first move out of "New"
create or replace function stamp_first_contact() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.first_contact_at is null and old.stage = 'new' and new.stage <> 'new' then new.first_contact_at := now(); end if;
  return new;
end $$;
drop trigger if exists leads_first_contact on leads;
create trigger leads_first_contact before update of stage on leads for each row execute function stamp_first_contact();

create or replace function stamp_first_contact_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('call','text','email') then
    update leads set first_contact_at = new.created_at where id = new.lead_id and first_contact_at is null;
  end if;
  return new;
end $$;
drop trigger if exists lead_activities_first_contact on lead_activities;
create trigger lead_activities_first_contact after insert on lead_activities for each row execute function stamp_first_contact_activity();

-- Members can turn their own alerts on or off; owners manage everyone's
drop policy if exists "Members update own alert settings" on company_members;
create policy "Members update own alert settings" on company_members for update to authenticated
  using (lower(email) = lower(auth.jwt() ->> 'email') or is_company_owner(company_id) or is_staff())
  with check (lower(email) = lower(auth.jwt() ->> 'email') or is_company_owner(company_id) or is_staff());

select 'lead alerts ready' as result;
