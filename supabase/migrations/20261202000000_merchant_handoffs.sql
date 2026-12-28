create table if not exists public.merchant_handoffs (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  conversation_id text not null,
  visitor_id text not null,
  transcript text not null,
  created_at timestamptz not null default now()
);

create index if not exists merchant_handoffs_merchant_created_idx
  on public.merchant_handoffs (merchant_id, created_at desc);

alter table public.merchant_handoffs enable row level security;
revoke all on public.merchant_handoffs from anon, authenticated;
grant all on public.merchant_handoffs to service_role;
