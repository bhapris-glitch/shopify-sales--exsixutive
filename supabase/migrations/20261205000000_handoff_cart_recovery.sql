-- Durable merchant handoffs and consent-gated Shopify checkout recovery.

alter table public.merchants
  add column if not exists cart_recovery_webhooks_configured boolean not null default false;

alter table public.merchant_handoffs
  add column if not exists notification_status text not null default 'pending',
  add column if not exists notified_at timestamptz;

alter table public.merchant_handoffs drop constraint if exists merchant_handoffs_notification_status_check;
alter table public.merchant_handoffs add constraint merchant_handoffs_notification_status_check
  check (notification_status in ('pending', 'sending', 'sent', 'failed'));
with ranked_handoffs as (
  select id, row_number() over (partition by merchant_id, conversation_id order by created_at desc, id desc) as rank
  from public.merchant_handoffs
)
delete from public.merchant_handoffs as handoff using ranked_handoffs
where handoff.id = ranked_handoffs.id and ranked_handoffs.rank > 1;
create unique index if not exists merchant_handoffs_merchant_conversation_uidx
  on public.merchant_handoffs (merchant_id, conversation_id);

create table if not exists public.cart_recoveries (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  checkout_id text not null,
  customer_email text,
  email_consent boolean not null default false,
  items jsonb not null default '[]'::jsonb,
  checkout_url text,
  currency text not null default 'USD',
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'completed', 'suppressed', 'failed')),
  due_at timestamptz not null,
  processing_at timestamptz,
  sent_at timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (merchant_id, checkout_id)
);
create index if not exists cart_recoveries_due_idx on public.cart_recoveries (due_at) where status in ('pending', 'processing');
create index if not exists cart_recoveries_merchant_created_idx on public.cart_recoveries (merchant_id, created_at desc);
alter table public.cart_recoveries enable row level security;
revoke all on public.cart_recoveries from anon, authenticated;
grant all on public.cart_recoveries to service_role;

create or replace function public.upsert_cart_recovery(
  p_merchant_id uuid,
  p_shop text,
  p_checkout_id text,
  p_customer_email text,
  p_email_consent boolean,
  p_items jsonb,
  p_checkout_url text,
  p_currency text,
  p_due_at timestamptz,
  p_status text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.cart_recoveries as current_recovery (
    merchant_id, shop, checkout_id, customer_email, email_consent, items,
    checkout_url, currency, due_at, status
  ) values (
    p_merchant_id, p_shop, p_checkout_id, p_customer_email, p_email_consent,
    coalesce(p_items, '[]'::jsonb), p_checkout_url, coalesce(p_currency, 'USD'),
    p_due_at, p_status
  )
  on conflict (merchant_id, checkout_id) do update set
    shop = excluded.shop,
    customer_email = case when current_recovery.status in ('sent', 'completed') then current_recovery.customer_email else excluded.customer_email end,
    email_consent = case when current_recovery.status in ('sent', 'completed') then current_recovery.email_consent else excluded.email_consent end,
    items = case when current_recovery.status in ('sent', 'completed') then current_recovery.items else excluded.items end,
    checkout_url = case when current_recovery.status in ('sent', 'completed') then current_recovery.checkout_url else excluded.checkout_url end,
    currency = case when current_recovery.status in ('sent', 'completed') then current_recovery.currency else excluded.currency end,
    due_at = case when current_recovery.status = 'pending' and excluded.status = 'pending' then current_recovery.due_at else excluded.due_at end,
    status = case when current_recovery.status in ('sent', 'completed') then current_recovery.status else excluded.status end,
    processing_at = null,
    attempts = case when current_recovery.status in ('sent', 'completed') then current_recovery.attempts else 0 end,
    updated_at = now();
end;
$$;
revoke all on function public.upsert_cart_recovery(uuid, text, text, text, boolean, jsonb, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.upsert_cart_recovery(uuid, text, text, text, boolean, jsonb, text, text, timestamptz, text) to service_role;

create or replace function public.claim_due_cart_recoveries(p_limit integer default 20)
returns setof public.cart_recoveries
language sql
security definer
set search_path = public
as $$
  with due as (
    select id
    from public.cart_recoveries
    where (status = 'pending' and due_at <= now())
       or (status = 'processing' and processing_at < now() - interval '15 minutes')
    order by due_at asc
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  )
  update public.cart_recoveries as recovery
  set status = 'processing', processing_at = now(), updated_at = now()
  from due
  where recovery.id = due.id
  returning recovery.*;
$$;
revoke all on function public.claim_due_cart_recoveries(integer) from public, anon, authenticated;
grant execute on function public.claim_due_cart_recoveries(integer) to service_role;
