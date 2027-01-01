-- One-time email verification challenges for merchant dashboard sign-in.
create table if not exists public.merchant_login_codes (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  code_hash text not null check (length(code_hash) = 64),
  attempts integer not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists merchant_login_codes_merchant_created_idx
  on public.merchant_login_codes (merchant_id, created_at desc);
create index if not exists merchant_login_codes_expiration_idx
  on public.merchant_login_codes (expires_at);

alter table public.merchant_login_codes enable row level security;
revoke all on public.merchant_login_codes from anon, authenticated;
grant all on public.merchant_login_codes to service_role;
