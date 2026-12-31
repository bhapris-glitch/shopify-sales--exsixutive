-- Cached asynchronous AI summaries for merchant sales analytics.
create table if not exists public.storefront_sales_insights (
  merchant_id uuid primary key references public.merchants(id) on delete cascade,
  insights text not null default '',
  generated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.storefront_sales_insights enable row level security;
revoke all on public.storefront_sales_insights from anon, authenticated;
grant all on public.storefront_sales_insights to service_role;
