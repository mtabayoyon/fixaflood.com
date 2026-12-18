-- FixAFlood Script 71: QuickBooks Online connection, one per Pro Portal company (plug and play).
-- Tokens live only here and are read only by the "quickbooks" Edge Function (RLS on, no policies).
create table if not exists qbo_connections (
  company_id uuid primary key references companies(id) on delete cascade,
  realm_id text not null,
  env text not null default 'sandbox',
  qbo_company_name text,
  access_token text not null,
  refresh_token text not null,
  access_expires_at timestamptz not null,
  item_id text,                       -- the "FixAFlood services" item invoice lines post to
  connected_by text,
  connected_at timestamptz default now(),
  updated_at timestamptz default now(),
  last_error text
);
alter table qbo_connections enable row level security;

-- Portal record -> QuickBooks record (customers today; room for more kinds later)
create table if not exists qbo_links (
  company_id uuid not null references companies(id) on delete cascade,
  kind text not null,
  local_id uuid not null,
  qbo_id text not null,
  created_at timestamptz default now(),
  primary key (company_id, kind, local_id)
);
alter table qbo_links enable row level security;

alter table invoices add column if not exists qbo_id text;
alter table invoices add column if not exists qbo_synced_at timestamptz;
alter table invoices add column if not exists qbo_error text;
alter table invoice_payments add column if not exists qbo_id text;
