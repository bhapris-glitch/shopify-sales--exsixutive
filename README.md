# Zavoka AI

Static storefront and merchant dashboard hosted on Cloudflare Workers, with the API hosted as a Supabase Edge Function.

## Current deployment

- `wrangler.toml` and `src/worker.js` serve website assets and proxy `/api/*` to the Supabase `api` Edge Function.
- `supabase/functions/api/index.ts` currently provides health and plan responses plus Shopify install and OAuth callback routes. Other API features have not yet been migrated and return HTTP 501.
- `.github/workflows/deploy-cloudflare.yml` deploys the Cloudflare Worker; `.github/workflows/deploy-supabase.yml` deploys the Supabase Edge Function.
- `supabase/migrations/20261128000000_shopify_install.sql` is required to create the Supabase tables used by the Shopify install flow. It is the project's database setup SQL, not an obsolete backend file.

## Configure deployment

1. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub Actions secrets.
2. Confirm `SUPABASE_URL` and the publishable/anon key in `wrangler.toml` point to your Supabase project. Never put a service-role key in the Worker configuration.
3. Add `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` as GitHub Actions secrets for Supabase function deployment.
4. Apply the SQL migration above in the Supabase SQL Editor.
5. Configure Supabase function secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_REDIRECT_URI` (for example `https://zavoka.com/api/shopify/callback`), `FRONTEND_URL` (for example `https://zavoka.com`), and optionally `SHOPIFY_SCOPES`.
6. Register the callback URL in Shopify and configure the Cloudflare Worker custom domain/DNS.

The workflows deploy code; they do not create projects, apply database migrations, or configure secrets. Never commit service-role keys or third-party API secrets.

## Feature status and security

The install form and Shopify OAuth callback use Supabase. Other frontend API features—including login, dashboard data, Shopify catalog/webhooks, Stripe billing, AI chat, and email—still need their Supabase routes and data model before they can work; those requests currently return HTTP 501. Do not treat those features as production-ready.

The Supabase function uses `verify_jwt = false` so its public routes work through the Worker. Any private routes must implement route-level authentication and authorization before deployment. Review the Shopify callback signature handling, database row-level security, and OAuth flow with a development store before production.

## Repository notes

The root contains the public website assets. `.assetsignore` excludes deployment source and database migrations from public assets. The migration file must remain in the repository for Supabase database setup, but it is not served to website visitors.
