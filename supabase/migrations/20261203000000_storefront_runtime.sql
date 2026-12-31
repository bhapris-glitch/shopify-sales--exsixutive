-- Runtime data for storefront chat, lead capture, and measurable sales events.
create table if not exists public.storefront_events (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  visitor_id text not null,
  conversation_id text not null,
  event_type text not null check (event_type in ('chat', 'recommendation', 'product_click', 'add_to_cart', 'checkout_start', 'nudge_impression', 'nudge_click', 'discount_issued')),
  product_id text,
  created_at timestamptz not null default now()
);

alter table public.storefront_events drop constraint if exists storefront_events_event_type_check;
alter table public.storefront_events add constraint storefront_events_event_type_check check (event_type in ('chat', 'recommendation', 'product_click', 'add_to_cart', 'checkout_start', 'nudge_impression', 'nudge_click', 'discount_issued'));

create index if not exists storefront_events_merchant_created_idx on public.storefront_events (merchant_id, created_at desc);
create index if not exists storefront_events_merchant_conversation_idx on public.storefront_events (merchant_id, conversation_id);

create table if not exists public.storefront_chat_messages (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  visitor_id text not null,
  conversation_id text not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) <= 2000),
  created_at timestamptz not null default now()
);

create index if not exists storefront_chat_messages_merchant_created_idx on public.storefront_chat_messages (merchant_id, created_at desc);
create index if not exists storefront_chat_messages_conversation_idx on public.storefront_chat_messages (merchant_id, conversation_id, created_at);

create table if not exists public.storefront_leads (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  shop text not null,
  visitor_id text not null,
  conversation_id text not null,
  name text,
  email text not null,
  consented_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists storefront_leads_merchant_created_idx on public.storefront_leads (merchant_id, created_at desc);

alter table public.storefront_events enable row level security;
alter table public.storefront_chat_messages enable row level security;
alter table public.storefront_leads enable row level security;
revoke all on public.storefront_events, public.storefront_chat_messages, public.storefront_leads from anon, authenticated;
grant all on public.storefront_events, public.storefront_chat_messages, public.storefront_leads to service_role;

-- Atomically enforce the free-trial quota; paid merchants are not charged against it.
create or replace function public.reserve_storefront_chat(p_merchant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  reserved boolean := false;
begin
  update public.merchants
  set trial_chat_usage = case
    when lower(coalesce(billing_status, '')) in ('active', 'trialing', 'past_due') then trial_chat_usage
    else trial_chat_usage + 1
  end,
  updated_at = now()
  where id = p_merchant_id
    and shopify_connected = true
    and uninstall_requested_at is null
    and (
      lower(coalesce(billing_status, '')) in ('active', 'trialing', 'past_due')
      or (trial_status = 'active' and trial_ends_at > now() and trial_chat_usage < trial_chat_limit)
    );
  reserved := found;
  return reserved;
end;
$$;
revoke all on function public.reserve_storefront_chat(uuid) from public, anon, authenticated;
grant execute on function public.reserve_storefront_chat(uuid) to service_role;
