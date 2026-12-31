# Zavoka AI

Static storefront and merchant dashboard hosted on Cloudflare Workers, with the API hosted as a Supabase Edge Function.

## Current deployment

- `wrangler.toml` and `src/worker.js` serve website assets and proxy `/api/*` to the Supabase `api` Edge Function.
- `supabase/functions/api/index.ts` provides health and plan responses, Shopify install/OAuth, Paddle transaction checkout, and Paddle webhook routes. Other API features have not yet been migrated and return HTTP 501.
- `.github/workflows/deploy-cloudflare.yml` deploys the Cloudflare Worker; `.github/workflows/deploy-supabase.yml` deploys the Supabase Edge Function.
- `supabase/migrations/20261128000000_shopify_install.sql` creates the Supabase tables used by the Shopify install flow.
- `supabase/migrations/20261130000000_paddle_billing.sql` adds Paddle billing fields and sets the default trial allowance to 35 chats.

## Configure deployment

1. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub Actions secrets.
2. Confirm `SUPABASE_URL` and the publishable/anon key in `wrangler.toml` point to your Supabase project. Never put a service-role key in the Worker configuration.
3. Add `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` as GitHub Actions secrets for Supabase function deployment.
4. Apply `supabase/migrations/20261128000000_shopify_install.sql` in the Supabase SQL Editor if it has not already been applied.
5. Configure Supabase function secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_REDIRECT_URI` (for example `https://zavoka.com/api/shopify/callback`), `FRONTEND_URL` (for example `https://zavoka.com`), and optionally `SHOPIFY_SCOPES`.
6. Apply `supabase/migrations/20261130000000_paddle_billing.sql` in the Supabase SQL Editor.
7. In Supabase Dashboard → your project → **Edge Functions → Secrets**, add `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_STARTER`, `PADDLE_PRICE_GROWTH`, and `PADDLE_PRICE_PREMIUM`. Use Paddle recurring price IDs (`pri_...`) for the three plans. Set `PADDLE_ENVIRONMENT=sandbox` for Paddle sandbox testing; omit it or set it to `production` for live billing. Keep these values server-side, never in GitHub, `wrangler.toml`, or browser code.
8. In Paddle, configure a notification destination at `https://zavoka.com/api/paddle/webhook` for `transaction.completed`, `transaction.payment_failed`, `subscription.created`, `subscription.updated`, `subscription.activated`, `subscription.canceled`, `subscription.past_due`, `subscription.paused`, and `subscription.resumed`. Copy the destination's endpoint secret key into Supabase Edge Function Secrets as `PADDLE_WEBHOOK_SECRET`.
9. Ensure Supabase Edge Function Secrets also contain `SUPABASE_SERVICE_ROLE_KEY` and `FRONTEND_URL=https://zavoka.com`; `SUPABASE_URL` is used by the function and should match the project. Test with Paddle sandbox credentials, price IDs, and webhook secret together before switching all Paddle values to live mode.
10. For Shopify AI chat, add `OPENAI_API_KEY` to Supabase Edge Function Secrets (never to browser code or `wrangler.toml`). The API uses only `gpt-6-luna` for standard replies and `gpt-6.1-terra` for cart/bundle recommendations and scheduled sales insights. Product questions require the `search_shopify_products` model tool, which returns live Shopify catalog prices, availability, and variant URLs. Stable merchant voice and policy context is sent first with a per-store prompt-cache key; cache savings depend on OpenAI's prompt-cache eligibility and prefix reuse. OpenAI usage is billed to your account.
11. Apply `supabase/migrations/20261203000000_storefront_runtime.sql` and `supabase/migrations/20261204000000_ai_sales_insights.sql`, then deploy the updated `api` Edge Function. Chat transcripts are saved to Supabase; the dashboard only reads cached insights and does not start analytics model calls.
12. Add `SALES_INSIGHTS_CRON_SECRET` to Supabase Edge Function Secrets and add `SUPABASE_API_FUNCTION_URL` (the full `https://<project-ref>.supabase.co/functions/v1/api` URL) plus the same `SALES_INSIGHTS_CRON_SECRET` as GitHub Actions secrets. `.github/workflows/refresh-sales-insights.yml` refreshes insights nightly in batches using `gpt-6.1-terra`; it can also be started manually from GitHub Actions.
13. Register the callback URL in Shopify and configure the Cloudflare Worker custom domain/DNS.
12. Register the callback URL in Shopify and configure the Cloudflare Worker custom domain/DNS.

The workflows deploy code; they do not create projects, apply database migrations, or configure secrets. Never commit service-role keys or third-party API secrets.

## Feature status and security

The Supabase API includes Shopify catalog chat, product cards and cart/checkout actions, multilingual responses, tiered proactive nudges, secure Growth/Pro order lookup, Pro single-use discount codes with merchant-configured subtotal and percentage caps, lead capture, handoffs, dashboard analytics with scheduled cached sales insights, and Paddle billing. AI chat requires `OPENAI_API_KEY`; responses use the connected catalog and verified store settings. The Pro discount feature requires Shopify `write_discounts` permission (new installs request it; existing shops may need to reconnect/reauthorize). Discount limits are enforced by Shopify, but product cost/margin data is not integrated. Abandoned-cart email automation and completed-order sales attribution remain dependent on their separate integrations.

The Supabase function uses `verify_jwt = false` so public storefront routes work through the Worker. Merchant routes validate a server-issued session; storefront routes validate the connected Shopify domain and enforce the trial-chat allowance in the database. Keep all service-role, Shopify, Paddle, and OpenAI secrets server-side. Test Shopify OAuth and OpenAI responses with a development store before production.

## Repository notes

The root contains the public website assets. `.assetsignore` excludes deployment source and database migrations from public assets. The migration files must remain in the repository for Supabase database setup, but they are not served to website visitors.
