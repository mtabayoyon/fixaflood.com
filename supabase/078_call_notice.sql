-- 078: "You just got a FixAFlood call" emails to unclaimed listings.
-- When the phone line rings an unclaimed water listing, the directory function emails that company
-- (at most once every 7 days) with a link to its listing and a claim link. Texts come later, once
-- Twilio toll-free verification is approved.
alter table water_contacts add column if not exists call_notice_at timestamptz;
alter table water_contacts add column if not exists call_notices_sent int not null default 0;
