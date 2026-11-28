-- Minimum private data model for Shopify OAuth installation.
-- Apply this migration before deploying the Supabase Edge Function.

create extension if not exists pgcrypto;

create table if not exists public.merchants (
  id uuid primary key default gen_random_uuid(),
  shop text not null unique check (shop = lower(shop)),
  email text,
  trial_status text not null default 'pending' check (trial_status in ('pending', 'active', 'ended')),
  trial_plan text not null default 'premium',
  trial_chat_limit integer not null default 50 check (trial_chat_limit > 0),
  trial_chat_usage integer not null default 0 check (trial_chat_usage >= 0),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  shopify_access_token text,
  shopify_scopes text,
  shopify_connected boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.oauth_states (
  state_hash text primary key check (length(state_hash) = 64),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  trial_status text not null default 'pending',
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists oauth_states_expiration_idx on public.oauth_states (expires_at);

create table if not exists public.merchant_sessions (
  session_hash text primary key check (length(session_hash) = 64),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists merchant_sessions_expiration_idx on public.merchant_sessions (expires_at);

alter table public.merchants enable row level security;
alter table public.oauth_states enable row level security;
alter table public.merchant_sessions enable row level security;

revoke all on public.merchants, public.oauth_states, public.merchant_sessions from anon, authenticated;
grant all on public.merchants, public.oauth_states, public.merchant_sessions to service_role;
