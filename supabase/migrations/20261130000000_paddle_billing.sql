-- Paddle subscription state and the current free-trial allowance (35 chats).
-- Apply after 20261128000000_shopify_install.sql.
alter table public.merchants
  add column if not exists paddle_customer_id text,
  add column if not exists paddle_subscription_id text,
  add column if not exists paddle_price_id text,
  add column if not exists paddle_transaction_id text,
  add column if not exists billing_period_end timestamptz;

create index if not exists merchants_paddle_customer_id_idx on public.merchants (paddle_customer_id);
create unique index if not exists merchants_paddle_subscription_id_idx
  on public.merchants (paddle_subscription_id) where paddle_subscription_id is not null;

alter table public.merchants alter column trial_chat_limit set default 35;
update public.merchants set trial_chat_limit = 35 where trial_status = 'pending';
