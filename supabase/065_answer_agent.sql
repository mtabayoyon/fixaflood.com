-- FixAFlood answering agent: one row per conversation (web chat or text messages).
create table if not exists answer_conversations (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('chat','sms')),
  session_key text not null,            -- browser session id (chat) or 10-digit phone (sms)
  messages jsonb not null default '[]', -- [{role:"user"|"assistant", content:"..."}]
  turns int not null default 0,
  lead_code text,
  client_ip text,
  page text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists answer_conv_key on answer_conversations (channel, session_key, updated_at desc);
create index if not exists answer_conv_ip on answer_conversations (client_ip, started_at desc);
alter table answer_conversations enable row level security;
-- No policies: only the Edge Function (service role) reads and writes it.
