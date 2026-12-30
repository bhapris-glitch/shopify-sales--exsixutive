-- Admin-only platform aggregates for registered stores and shopper chat activity.
-- Apply after 20261203000000_storefront_runtime.sql.
create or replace function public.admin_platform_metrics()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'metrics', jsonb_build_object(
      'merchants', (select count(*) from public.merchants),
      'activeTrials', (select count(*) from public.merchants where trial_status = 'active' and trial_ends_at > now()),
      'paidMerchants', (select count(*) from public.merchants where lower(coalesce(billing_status, '')) in ('active', 'trialing', 'past_due')),
      'monthlyRevenue', (select coalesce(sum(billing_amount), 0) from public.merchants where lower(coalesce(billing_status, '')) in ('active', 'trialing', 'past_due')),
      'conversations', (select count(distinct (merchant_id, conversation_id)) from public.storefront_chat_messages),
      'chats', (select count(*) from public.storefront_chat_messages where role = 'user'),
      'uninstalledMerchants', (select count(*) from public.merchants where uninstalled_at is not null or (shopify_connected = false and shopify_access_token is null and trial_status <> 'pending'))
    ),
    'recentActivity', coalesce((
      select jsonb_agg(jsonb_build_object(
        'shop', m.shop,
        'email', m.email,
        'shopifyConnected', m.shopify_connected,
        'trialStatus', m.trial_status,
        'trialStartedAt', m.trial_started_at,
        'trialEndsAt', m.trial_ends_at,
        'trialChatUsage', m.trial_chat_usage,
        'trialChatLimit', m.trial_chat_limit,
        'chatUsage', m.trial_chat_usage,
        'plan', coalesce(m.billing_plan, m.trial_plan),
        'subscriptionStatus', m.billing_status,
        'currentPeriodEnd', m.billing_period_end,
        'paidAt', m.billing_paid_at,
        'uninstalledAt', m.uninstalled_at,
        'createdAt', m.created_at,
        'updatedAt', m.updated_at
      ) order by m.updated_at desc)
      from (select * from public.merchants order by updated_at desc limit 100) as m
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_platform_metrics() from public, anon, authenticated;
grant execute on function public.admin_platform_metrics() to service_role;
