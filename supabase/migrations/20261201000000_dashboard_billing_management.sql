-- Dashboard settings and Paddle subscription management fields.
-- Apply after 20261130000000_paddle_billing.sql.
alter table public.merchants
  add column if not exists billing_plan text,
  add column if not exists billing_status text,
  add column if not exists billing_amount numeric,
  add column if not exists billing_currency text,
  add column if not exists billing_paid_at timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists settings jsonb not null default '{}'::jsonb,
  add column if not exists automation jsonb not null default '{"abandonedCartEnabled":false,"abandonedCartDelayMinutes":60}'::jsonb,
  add column if not exists uninstall_requested_at timestamptz,
  add column if not exists uninstalled_at timestamptz;

create index if not exists merchant_sessions_merchant_expiration_idx
  on public.merchant_sessions (merchant_id, expires_at);
