const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

const normalizeShop = (value: unknown): string | null => {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    const hostname = url.hostname.replace(/\.$/, "");
    if (!hostname || hostname === "localhost" || !hostname.includes(".") || hostname.length > 253) return null;
    if (hostname.split(".").some((part) => !part || part.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(part))) return null;
    return hostname;
  } catch {
    return null;
  }
};

const validEmail = (value: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || ""));
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const randomHex = (length: number) => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return hex(bytes);
};

const dbRequest = async (env: Record<string, string>, path: string, options: { method?: string; body?: unknown; prefer?: string } = {}) => {
  const base = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "");
  if (!base || !key) throw new Error("Supabase server credentials are not configured.");
  const headers = new Headers({ apikey: key, authorization: `Bearer ${key}`, accept: "application/json" });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.prefer) headers.set("prefer", options.prefer);
  const response = await fetch(`${base}/rest/v1/${path}`, {
    method: options.method || "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });
  const result = await response.text();
  if (!response.ok) throw new Error(`Supabase database request failed (${response.status}).`);
  return result ? JSON.parse(result) : null;
};

const shopifyHmacValid = async (query: URLSearchParams, secret: string) => {
  const supplied = query.get("hmac") || "";
  if (!/^[a-f0-9]{64}$/i.test(supplied) || !secret) return false;
  const message = [...new Set([...query.keys()].filter((key) => key !== "hmac" && key !== "signature"))]
    .sort()
    .map((key) => `${key}=${query.getAll(key).join(",")}`)
    .join("&");
  const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = hex(new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message))));
  let difference = digest.length ^ supplied.length;
  for (let index = 0; index < Math.max(digest.length, supplied.length); index++) {
    difference |= (digest.charCodeAt(index) || 0) ^ (supplied.toLowerCase().charCodeAt(index) || 0);
  }
  return difference === 0;
};

const install = async (request: Request, env: Record<string, string>) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Send valid JSON with your Shopify store URL and work email." }, 400);
  }
  const shop = normalizeShop(body.shop);
  const email = String(body.email || "").trim().toLowerCase();
  if (!shop) return json({ error: "Enter a valid Shopify store domain, such as your-store.myshopify.com or yourstore.com." }, 400);
  if (!validEmail(email)) return json({ error: "Enter a valid work email address." }, 400);

  const missing = ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_REDIRECT_URI", "FRONTEND_URL", "SUPABASE_SERVICE_ROLE_KEY"].filter((key) => !env[key]);
  if (missing.length) return json({ error: "Shopify installation is not fully configured on the server.", code: "SHOPIFY_NOT_CONFIGURED" }, 503);

  try {
    const now = new Date();
    const [merchant] = await dbRequest(env, "merchants?on_conflict=shop", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: { shop, email, updated_at: now.toISOString() }
    }) || [];
    if (!merchant?.id) throw new Error("Supabase did not return the merchant record.");

    const state = randomHex(24);
    const session = randomHex(32);
    await dbRequest(env, `oauth_states?merchant_id=eq.${encodeURIComponent(merchant.id)}`, { method: "DELETE" });
    await dbRequest(env, "oauth_states", {
      method: "POST",
      prefer: "return=minimal",
      body: { state_hash: await sha256(state), merchant_id: merchant.id, shop, trial_status: merchant.trial_status || "pending", expires_at: new Date(now.getTime() + 10 * 60_000).toISOString() }
    });
    await dbRequest(env, "merchant_sessions", {
      method: "POST",
      prefer: "return=minimal",
      body: { session_hash: await sha256(session), merchant_id: merchant.id, expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString() }
    });

    const scopes = env.SHOPIFY_SCOPES || "read_products,read_orders,read_checkouts,read_content,read_script_tags,write_script_tags";
    const authorize = new URL(`https://${shop}/admin/oauth/authorize`);
    authorize.searchParams.set("client_id", env.SHOPIFY_API_KEY);
    authorize.searchParams.set("scope", scopes);
    authorize.searchParams.set("redirect_uri", env.SHOPIFY_REDIRECT_URI);
    authorize.searchParams.set("state", state);
          return json({ success: true, merchantId: merchant.id, session, trialPlan: "premium", trialDays: 5, trialChatLimit: 35, message: "Your 5-day Premium trial with 35 AI chats is reserved. It starts when Shopify approves the installation.", installUrl: authorize.toString() }, 201);
  } catch (error) {
    console.error("Shopify installation setup failed:", error instanceof Error ? error.message : error);
    return json({ error: "We could not prepare the Shopify installation. Check the Supabase tables and server configuration, then try again." }, 500);
  }
};

const paddlePlans: Record<string, { priceEnv: string; name: string; amount: number }> = {
  starter: { priceEnv: "PADDLE_PRICE_STARTER", name: "Starter", amount: 25 },
  growth: { priceEnv: "PADDLE_PRICE_GROWTH", name: "Growth", amount: 59 },
  premium: { priceEnv: "PADDLE_PRICE_PREMIUM", name: "Premium", amount: 149 }
};

const paddleApiBase = (env: Record<string, string>) =>
  String(env.PADDLE_API_BASE_URL || (env.PADDLE_ENVIRONMENT === "sandbox" ? "https://sandbox-api.paddle.com" : "https://api.paddle.com")).replace(/\\/$/, "");

const paddleRequest = async (env: Record<string, string>, path: string, options: { method?: string; body?: unknown } = {}) => {
  if (!env.PADDLE_API_KEY) throw new Error("Paddle is not configured.");
  const response = await fetch(`${paddleApiBase(env)}${path}`, {
    method: options.method || "GET",
    headers: { authorization: `Bearer ${env.PADDLE_API_KEY}`, "content-type": "application/json", accept: "application/json" },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Paddle API request failed:", response.status, result.error?.code || "unknown error");
    throw new Error("Paddle could not complete this billing request. Please try again or contact support.");
  }
  return result.data || {};
};

type MerchantRow = Record<string, any>;
const getDashboardMerchant = async (request: Request, env: Record<string, string>, url: URL) => {
  const session = request.headers.get("x-merchant-session") || "";
  const body = request.method === "GET" ? {} : await request.clone().json().catch(() => ({}));
  const merchantId = String(url.searchParams.get("merchantId") || body.merchantId || "");
  if (!session || !merchantId) return { error: json({ error: "Your merchant session has expired. Please sign in again." }, 401) };
  const sessionHash = await sha256(session);
  const sessionFilters = new URLSearchParams({ select: "merchant_id", session_hash: `eq.${sessionHash}`, merchant_id: `eq.${merchantId}`, expires_at: `gt.${new Date().toISOString()}` });
  const [authorized] = await dbRequest(env, `merchant_sessions?${sessionFilters.toString()}`) || [];
  if (!authorized) return { error: json({ error: "Your merchant session has expired. Please sign in again." }, 401) };
  const merchantFilters = new URLSearchParams({ id: `eq.${merchantId}` });
  const [merchant] = await dbRequest(env, `merchants?${merchantFilters.toString()}`) || [];
  if (!merchant) return { error: json({ error: "Merchant account not found." }, 404) };
  return { merchant: merchant as MerchantRow };
};

const getPaddleSubscription = async (env: Record<string, string>, merchant: MerchantRow) => {
  if (!merchant.paddle_subscription_id) return null;
  return await paddleRequest(env, `/subscriptions/${encodeURIComponent(merchant.paddle_subscription_id)}`);
};

const billingDetails = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    const subscription = await getPaddleSubscription(env, merchant).catch(() => null);
    const status = String(subscription?.status || merchant.billing_status || "").toLowerCase();
    const plan = String(merchant.billing_plan || "").toLowerCase();
    const trialActive = merchant.trial_status === "active" && !!merchant.trial_ends_at && Date.parse(merchant.trial_ends_at) > Date.now() && Number(merchant.trial_chat_usage || 0) < Number(merchant.trial_chat_limit || 35);
    const scheduledChange = subscription?.scheduled_change || null;
    const item = subscription?.items?.[0];
    const amount = item?.price?.unit_price?.amount ? Number(item.price.unit_price.amount) / 100 : Number(merchant.billing_amount || 0);
    const currency = item?.price?.unit_price?.currency_code || merchant.billing_currency || "USD";
    const periodEnd = subscription?.current_billing_period?.ends_at || merchant.billing_period_end || null;
    const paid = ["active", "trialing", "past_due"].includes(status);
    const chatLimit = Number(merchant.trial_chat_limit || 35);
    return json({
      plan, planName: paddlePlans[plan]?.name || plan || "Premium", subscriptionStatus: status || (trialActive ? "trialing" : "inactive"),
      email: merchant.email || "", amount, currency, paidAt: merchant.billing_paid_at || null,
      paddleSubscriptionId: merchant.paddle_subscription_id || "", trialActive,
      trialEndsAt: merchant.trial_ends_at || null, usage: Number(merchant.trial_chat_usage || 0), limit: chatLimit,
      paid, chatLocked: !trialActive && !paid, currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: scheduledChange?.action === "cancel" || merchant.cancel_at_period_end === true
    });
  } catch (error) {
    console.error("Merchant billing lookup failed:", error instanceof Error ? error.message : error);
    return json({ error: "Billing details are temporarily unavailable. Please try again." }, 500);
  }
};

const merchantCancellation = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    const subscription = await getPaddleSubscription(env, merchant).catch(() => null);
    const status = String(subscription?.status || merchant.billing_status || "").toLowerCase();
    const periodEnd = subscription?.current_billing_period?.ends_at || merchant.billing_period_end || null;
    return json({ hasSubscription: !!merchant.paddle_subscription_id, subscriptionStatus: status, currentPeriodEnd: periodEnd, cancelAtPeriodEnd: subscription?.scheduled_change?.action === "cancel" || merchant.cancel_at_period_end === true });
  } catch (error) {
    console.error("Merchant cancellation lookup failed:", error instanceof Error ? error.message : error);
    return json({ error: "Subscription status is temporarily unavailable." }, 500);
  }
};

const cancelPaddleSubscription = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (!merchant.paddle_subscription_id) return json({ error: "There is no active Paddle subscription to cancel." }, 404);
    const subscription = await getPaddleSubscription(env, merchant);
    if (["canceled", "cancelled"].includes(String(subscription.status || "").toLowerCase())) return json({ error: "This subscription has already ended." }, 409);
    const updated = await paddleRequest(env, `/subscriptions/${encodeURIComponent(merchant.paddle_subscription_id)}`, {
      method: "PATCH", body: { scheduled_change: { action: "cancel", effective_at: "next_billing_period" } }
    });
    const periodEnd = updated.current_billing_period?.ends_at || subscription.current_billing_period?.ends_at || merchant.billing_period_end || null;
    const filters = new URLSearchParams({ id: `eq.${merchant.id}` });
    await dbRequest(env, `merchants?${filters.toString()}`, { method: "PATCH", prefer: "return=minimal", body: { cancel_at_period_end: true, ...(periodEnd ? { billing_period_end: periodEnd } : {}) } });
    return json({ success: true, currentPeriodEnd: periodEnd });
  } catch (error) {
    console.error("Paddle cancellation request failed:", error instanceof Error ? error.message : error);
    return json({ error: error instanceof Error ? error.message : "Unable to cancel this subscription." }, 502);
  }
};

const previewPaddlePlanChange = async (request: Request, env: Record<string, string>, url: URL) => {
  const plan = String(url.searchParams.get("plan") || "").toLowerCase();
  const selectedPlan = paddlePlans[plan];
  if (!selectedPlan || !env[selectedPlan.priceEnv]) return json({ error: "Choose a valid plan with a configured Paddle price." }, 400);
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (!merchant.paddle_subscription_id) return json({ error: "No Paddle subscription is available to change." }, 409);
    const subscription = await getPaddleSubscription(env, merchant);
    if (!["active", "trialing"].includes(String(subscription.status || "").toLowerCase())) return json({ error: "Only active subscriptions can be changed." }, 409);
    if (subscription.scheduled_change?.action === "cancel") return json({ error: "Undo the scheduled cancellation before changing plans." }, 409);
    if (String(subscription.items?.[0]?.price?.id || "") === env[selectedPlan.priceEnv]) return json({ error: "This is already your current plan." }, 400);
    const preview = await paddleRequest(env, `/subscriptions/${encodeURIComponent(merchant.paddle_subscription_id)}/preview`, {
      method: "POST", body: { items: [{ price_id: env[selectedPlan.priceEnv], quantity: 1 }], proration_billing_mode: "prorated_immediately" }
    });
    const totals = preview.immediate_transaction?.details?.totals || preview.recurring_transaction_details?.totals || {};
    return json({ plan, amountDue: Number(totals.total || totals.grand_total || 0), currency: String(totals.currency_code || subscription.currency_code || "USD").toLowerCase() });
  } catch (error) {
    console.error("Paddle plan preview failed:", error instanceof Error ? error.message : error);
    return json({ error: error instanceof Error ? error.message : "Paddle could not preview this plan change." }, 502);
  }
};

const changePaddlePlan = async (request: Request, env: Record<string, string>, url: URL) => {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: "Send a valid plan selection." }, 400); }
  const plan = String(body.plan || "").toLowerCase();
  const selectedPlan = paddlePlans[plan];
  if (!selectedPlan || !env[selectedPlan.priceEnv]) return json({ error: "Choose a valid plan with a configured Paddle price." }, 400);
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (!merchant.paddle_subscription_id) return json({ error: "No Paddle subscription is available to change." }, 409);
    const subscription = await getPaddleSubscription(env, merchant);
    if (!["active", "trialing"].includes(String(subscription.status || "").toLowerCase()) || subscription.scheduled_change?.action === "cancel") return json({ error: "This subscription is not eligible for an immediate plan change." }, 409);
    if (String(subscription.items?.[0]?.price?.id || "") === env[selectedPlan.priceEnv]) return json({ error: "This is already your current plan." }, 400);
    const updated = await paddleRequest(env, `/subscriptions/${encodeURIComponent(merchant.paddle_subscription_id)}`, {
      method: "PATCH", body: { items: [{ price_id: env[selectedPlan.priceEnv], quantity: 1 }], proration_billing_mode: "prorated_immediately" }
    });
    const periodEnd = updated.current_billing_period?.ends_at || subscription.current_billing_period?.ends_at || null;
    return json({ success: true, currentPeriodEnd: periodEnd, amountDue: null, currency: String(updated.currency_code || subscription.currency_code || "USD").toLowerCase() });
  } catch (error) {
    console.error("Paddle plan change failed:", error instanceof Error ? error.message : error);
    return json({ error: error instanceof Error ? error.message : "Paddle could not change this plan." }, 502);
  }
};

const merchantSettings = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (request.method === "GET") {
      const trialActive = merchant.trial_status === "active" && !!merchant.trial_ends_at && Date.parse(merchant.trial_ends_at) > Date.now() && Number(merchant.trial_chat_usage || 0) < Number(merchant.trial_chat_limit || 35);
      const settings = merchant.settings && typeof merchant.settings === "object" ? merchant.settings : {};
      return json({ settings, trialActive, trialEndsAt: merchant.trial_ends_at || null, usage: Number(merchant.trial_chat_usage || 0), limit: Number(merchant.trial_chat_limit || 35), paid: ["active", "trialing"].includes(String(merchant.billing_status || "").toLowerCase()), uninstallRequestedAt: merchant.uninstall_requested_at || null, uninstalledAt: merchant.uninstalled_at || null, shopifyConnected: merchant.shopify_connected === true });
    }
    if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
    const body = await request.json();
    const settings = Object.fromEntries(["agentName", "agentPic", "storeName", "primaryColor", "chatBackground", "accentColor", "widgetPosition", "themeColor", "behavior", "welcomeMessage", "businessInfo", "shippingPolicy", "returnPolicy", "faq", "discountRules", "recommendedProductIds", "whatsappNumber"].map((key) => [key, String(body[key] || "").slice(0, key === "agentPic" ? 1_500_000 : 20_000)]));
    const whatsappNumber = settings.whatsappNumber.trim();
    if (whatsappNumber && !/^\+?[1-9]\d{7,14}$/.test(whatsappNumber.replace(/[\s().-]/g, ""))) return json({ error: "Enter a valid WhatsApp number with country code." }, 400);
    settings.whatsappNumber = whatsappNumber.replace(/[\s().-]/g, "");
    if (!settings.agentName.trim() || !settings.storeName.trim()) return json({ error: "Agent name and store name are required." }, 400);
    if (settings.widgetPosition && !["bottom-left", "bottom-right"].includes(settings.widgetPosition)) return json({ error: "Choose a valid widget position." }, 400);
    const filters = new URLSearchParams({ id: `eq.${merchant.id}` });
    await dbRequest(env, `merchants?${filters.toString()}`, { method: "PATCH", prefer: "return=minimal", body: { settings, updated_at: new Date().toISOString() } });
    return json({ success: true });
  } catch (error) {
    console.error("Merchant settings request failed:", error instanceof Error ? error.message : error);
    return json({ error: "Unable to load or save merchant settings." }, 500);
  }
};

const merchantAutomation = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (request.method === "GET") return json({ automation: merchant.automation || { abandonedCartEnabled: false, abandonedCartDelayMinutes: 60 }, shopifyConnected: merchant.shopify_connected === true, emailConfigured: !!env.EMAIL_API_KEY });
    if (request.method !== "PUT") return json({ error: "Method not allowed." }, 405);
    const body = await request.json();
    const delay = Number(body.abandonedCartDelayMinutes);
    if (![30, 60, 120, 240, 1440].includes(delay)) return json({ error: "Choose a supported email delay." }, 400);
    if (body.abandonedCartEnabled === true && merchant.shopify_connected !== true) return json({ error: "Connect Shopify before enabling cart recovery." }, 409);
    const automation = { abandonedCartEnabled: body.abandonedCartEnabled === true, abandonedCartDelayMinutes: delay };
    const filters = new URLSearchParams({ id: `eq.${merchant.id}` });
    await dbRequest(env, `merchants?${filters.toString()}`, { method: "PATCH", prefer: "return=minimal", body: { automation, updated_at: new Date().toISOString() } });
    return json({ success: true, automation });
  } catch (error) {
    console.error("Merchant automation request failed:", error instanceof Error ? error.message : error);
    return json({ error: "Unable to load or save automation settings." }, 500);
  }
};

const merchantUninstall = async (request: Request, env: Record<string, string>, url: URL) => {
  try {
    const auth = await getDashboardMerchant(request, env, url);
    if (auth.error) return auth.error;
    const merchant = auth.merchant!;
    if (merchant.paddle_subscription_id && ["active", "trialing", "past_due"].includes(String(merchant.billing_status || "").toLowerCase()) && merchant.cancel_at_period_end !== true) return json({ error: "Cancel your Paddle subscription before uninstalling." }, 409);
    const requestedAt = new Date().toISOString();
    const filters = new URLSearchParams({ id: `eq.${merchant.id}` });
    await dbRequest(env, `merchants?${filters.toString()}`, { method: "PATCH", prefer: "return=minimal", body: { shopify_connected: false, shopify_access_token: null, uninstall_requested_at: requestedAt, updated_at: requestedAt } });
    return json({ success: true, uninstallRequestedAt: requestedAt });
  } catch (error) {
    console.error("Merchant uninstall request failed:", error instanceof Error ? error.message : error);
    return json({ error: "Unable to disconnect this store right now." }, 500);
  }
};

const emptyDashboard = () => json({ metrics: { conversations: 0, recommendedProducts: 0, recommendations: 0, cartRecovery: 0, conversionRate: "0%", orders: 0, revenue: 0, currency: "USD", pendingCarts: 0 }, orders: [] });
const merchantOverview = async (request: Request, env: Record<string, string>, url: URL) => {
  const auth = await getDashboardMerchant(request, env, url);
  if (auth.error) return auth.error;
  const filters = new URLSearchParams({ select: "id,conversation_id,visitor_id,transcript,created_at", merchant_id: `eq.${auth.merchant!.id}`, order: "created_at.desc", limit: "50" });
  const records = await dbRequest(env, `merchant_handoffs?${filters.toString()}`) || [];
  const handoffs = records.map((record: Record<string, unknown>) => ({ id: record.id, conversationId: record.conversation_id, visitorId: record.visitor_id, transcript: record.transcript, createdAt: record.created_at }));
  return json({ metrics: { conversations: 0, recommendations: 0, productClicks: 0, checkoutStarts: 0, attributedPurchases: 0, attributedRevenue: 0, leads: 0, conversionRate: "0%", currency: "USD" }, products: [], conversations: [], leads: [], handoffs });
};
const storefrontHandoff = async (request: Request, env: Record<string, string>) => {
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: "Send a valid chat handoff." }, 400); }
  const shop = normalizeShop(body.shop);
  const conversationId = String(body.conversationId || "").slice(0, 120);
  const visitorId = String(body.visitorId || "").slice(0, 120);
  const transcript = String(body.transcript || "").trim().slice(-5000);
  if (!shop || !conversationId || !visitorId || !transcript) return json({ error: "A store and chat transcript are required." }, 400);
  try {
    const filters = new URLSearchParams({ select: "id", shop: `eq.${shop}` });
    const [merchant] = await dbRequest(env, `merchants?${filters.toString()}`) || [];
    if (!merchant?.id) return json({ error: "This store could not receive the handoff." }, 404);
    await dbRequest(env, "merchant_handoffs", { method: "POST", prefer: "return=minimal", body: { merchant_id: merchant.id, shop, conversation_id: conversationId, visitor_id: visitorId, transcript } });
    return json({ success: true }, 201);
  } catch (error) {
    console.error("Storefront handoff failed:", error instanceof Error ? error.message : error);
    return json({ error: "Unable to save this chat handoff." }, 500);
  }
};

const merchantEventMetrics = async (request: Request, env: Record<string, string>, url: URL) => {
  const auth = await getDashboardMerchant(request, env, url);
  if (auth.error) return auth.error;
  return json({ addToCarts: 0 });
};

const dashboardData = async (request: Request, env: Record<string, string>, url: URL) => {
  const auth = await getDashboardMerchant(request, env, url);
  if (auth.error) return auth.error;
  return emptyDashboard();
};


const paddleCheckout = async (request: Request, env: Record<string, string>) => {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Send valid JSON with your plan, Shopify store URL, and billing email." }, 400);
  }
  const plan = String(body.plan || "").toLowerCase();
  let shop = normalizeShop(body.shop);
  const email = String(body.email || "").trim().toLowerCase();
  const merchantId = String(body.merchantId || "");
  const selectedPlan = paddlePlans[plan];
  if (!selectedPlan) return json({ error: "Choose a valid plan: Starter, Growth, or Premium." }, 400);
  if (!validEmail(email)) return json({ error: "Enter a valid billing email address." }, 400);
  const missing = ["PADDLE_API_KEY", "PADDLE_WEBHOOK_SECRET", selectedPlan.priceEnv, "FRONTEND_URL", "SUPABASE_SERVICE_ROLE_KEY"].filter((key) => !env[key]);
  if (missing.length) return json({ error: "Paddle billing is not fully configured on the server.", code: "PADDLE_NOT_CONFIGURED" }, 503);

  try {
    if (!shop && merchantId) {
      const filters = new URLSearchParams({ select: "shop", id: `eq.${merchantId}` });
      const [existingMerchant] = await dbRequest(env, `merchants?${filters.toString()}`) || [];
      shop = normalizeShop(existingMerchant?.shop);
    }
    if (!shop) return json({ error: "Enter a valid Shopify store domain, such as your-store.myshopify.com or yourstore.com." }, 400);
    const [merchant] = await dbRequest(env, "merchants?on_conflict=shop", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: { shop, email, updated_at: new Date().toISOString() }
    }) || [];
    if (!merchant?.id) throw new Error("Supabase did not return the merchant record.");

    const frontend = new URL(env.FRONTEND_URL);
    const apiBase = paddleApiBase(env);
    const response = await fetch(`${apiBase}/transactions`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.PADDLE_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ price_id: env[selectedPlan.priceEnv], quantity: 1 }],
        custom_data: { merchant_id: merchant.id, shop, plan, email },
        checkout: { url: `${frontend.origin}/dashboard.html?billing=success&merchantId=${encodeURIComponent(merchant.id)}` }
      })
    });
    const result = await response.json();
    const checkoutUrl = result.data?.checkout?.url;
    if (!response.ok || !checkoutUrl) {
      console.error("Paddle transaction creation failed:", response.status, result.error?.code || "unknown error");
      return json({ error: "Paddle could not start checkout. Please try again or contact support." }, 502);
    }
    const checkout = new URL(checkoutUrl);
    if (checkout.protocol !== "https:" || !(checkout.hostname === "paddle.com" || checkout.hostname.endsWith(".paddle.com"))) {
      return json({ error: "Paddle returned an invalid checkout URL." }, 502);
    }
    return json({ success: true, merchantId: merchant.id, url: checkout.toString() }, 200);
  } catch (error) {
    console.error("Paddle checkout setup failed:", error instanceof Error ? error.message : error);
    return json({ error: "We could not prepare checkout. Check the Paddle billing migration and server configuration." }, 500);
  }
};

const paddleWebhook = async (request: Request, env: Record<string, string>) => {
  const secret = String(env.PADDLE_WEBHOOK_SECRET || "");
  if (!secret) return json({ error: "Paddle webhook is not configured." }, 503);
  const signatureHeader = request.headers.get("paddle-signature") || "";
  const signatureParts = signatureHeader.split(";").map((part) => part.trim().split("=", 2));
  const timestamp = signatureParts.find(([key]) => key === "ts")?.[1] || "";
  const signatures = signatureParts.filter(([key]) => key === "h1").map(([, value]) => value || "");
  if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !signatures.length) {
    return json({ error: "Invalid Paddle webhook signature." }, 400);
  }
  const payload = await request.text();
  const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(`${timestamp}:${payload}`))));
  const validSignature = signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    let difference = expected.length ^ signature.length;
    for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ (signature.toLowerCase().charCodeAt(index) || 0);
    return difference === 0;
  });
  if (!validSignature) return json({ error: "Invalid Paddle webhook signature." }, 400);

  let event: Record<string, any>;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "Invalid webhook payload." }, 400);
  }
  const data = event.data || {};
  const eventType = String(event.event_type || "");
  const metadata = data.custom_data || {};
  const merchantId = String(metadata.merchant_id || "");
  const plan = String(metadata.plan || "").toLowerCase();
  try {
    if (eventType === "transaction.completed") {
      if (merchantId && paddlePlans[plan]) {
        const filters = new URLSearchParams({ id: `eq.${merchantId}` });
        await dbRequest(env, `merchants?${filters.toString()}`, {
          method: "PATCH",
          prefer: "return=minimal",
          body: {
            billing_plan: plan,
            billing_status: "active",
            paddle_customer_id: data.customer_id || null,
            paddle_subscription_id: data.subscription_id || null,
            paddle_transaction_id: data.id || null,
            paddle_price_id: data.items?.[0]?.price?.id || null,
            billing_paid_at: data.billed_at || data.created_at || new Date().toISOString(),
            billing_amount: Number(data.details?.totals?.total || 0) / 100,
            billing_currency: data.currency_code || "USD",
            cancel_at_period_end: false
          }
        });
      }
    } else if (eventType.startsWith("subscription.")) {
      const subscriptionId = String(data.id || "");
      if (subscriptionId) {
        const filters = new URLSearchParams(merchantId
          ? { id: `eq.${merchantId}` }
          : { paddle_subscription_id: `eq.${subscriptionId}` });
        const periodEnd = data.billing_period?.ends_at;
        await dbRequest(env, `merchants?${filters.toString()}`, {
          method: "PATCH",
          prefer: "return=minimal",
          body: {
            ...(paddlePlans[plan] ? { billing_plan: plan } : {}),
            billing_status: String(data.status || eventType.slice("subscription.".length)),
            paddle_customer_id: data.customer_id || null,
            paddle_subscription_id: subscriptionId,
            paddle_price_id: data.items?.[0]?.price?.id || null,
            billing_period_end: periodEnd && Number.isFinite(Date.parse(periodEnd)) ? new Date(periodEnd).toISOString() : null,
            cancel_at_period_end: data.scheduled_change?.action === "cancel",
            billing_currency: data.currency_code || "USD"
          }
        });
      }
    } else if (eventType === "transaction.payment_failed" && data.subscription_id) {
      const filters = new URLSearchParams({ paddle_subscription_id: `eq.${data.subscription_id}` });
      await dbRequest(env, `merchants?${filters.toString()}`, { method: "PATCH", prefer: "return=minimal", body: { billing_status: "past_due" } });
    }
    return json({ received: true });
  } catch (error) {
    console.error("Paddle webhook processing failed:", error instanceof Error ? error.message : error);
    return json({ error: "Webhook processing failed; Paddle may retry this event." }, 500);
  }
};

const shopifyCallback = async (request: Request, env: Record<string, string>) => {
  const url = new URL(request.url);
  const shop = normalizeShop(url.searchParams.get("shop"));
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!shop || !code || !state || !await shopifyHmacValid(url.searchParams, env.SHOPIFY_API_SECRET || "")) {
    return text("Invalid or expired Shopify authorization.", 400);
  }
  if (!env.SHOPIFY_API_KEY || !env.SHOPIFY_API_SECRET || !env.FRONTEND_URL) {
    return text("Shopify installation is not configured on the server.", 503);
  }

  try {
    const stateHash = await sha256(state);
    const filters = new URLSearchParams({
      select: "state_hash,merchant_id,shop,trial_status,expires_at",
      state_hash: `eq.${stateHash}`,
      shop: `eq.${shop}`,
      expires_at: `gt.${new Date().toISOString()}`
    });
    const [oauthState] = await dbRequest(env, `oauth_states?${filters.toString()}`) || [];
    if (!oauthState) return text("This Shopify authorization has expired. Please start the installation again.", 400);

    const tokenResponse = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_id: env.SHOPIFY_API_KEY, client_secret: env.SHOPIFY_API_SECRET, code })
    });
    if (!tokenResponse.ok) {
      console.error("Shopify access token exchange failed:", tokenResponse.status);
      return text("Shopify could not complete the installation. Please try again.", 502);
    }
    const token = await tokenResponse.json();
    if (!token.access_token) return text("Shopify did not return an access token. Please try the installation again.", 502);

    const started = new Date();
    const trialEnds = new Date(started.getTime() + 5 * 24 * 60 * 60_000);
    const merchantFilters = new URLSearchParams({ id: `eq.${oauthState.merchant_id}`, shop: `eq.${shop}` });
    await dbRequest(env, `merchants?${merchantFilters.toString()}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        shopify_access_token: token.access_token,
        shopify_scopes: token.scope || "",
        shopify_connected: true,
        updated_at: started.toISOString(),
        ...(oauthState.trial_status === "pending" || !oauthState.trial_status ? {
                     trial_status: "active",
           trial_plan: "premium",
           trial_chat_limit: 35,
           trial_started_at: started.toISOString(),
          trial_ends_at: trialEnds.toISOString()
        } : {})
      }
    });
    await dbRequest(env, `oauth_states?state_hash=eq.${stateHash}`, { method: "DELETE" });

    const destination = new URL("/dashboard.html", env.FRONTEND_URL);
    destination.searchParams.set("shopify", "connected");
    destination.searchParams.set("merchantId", oauthState.merchant_id);
    return Response.redirect(destination.toString(), 302);
  } catch (error) {
    console.error("Shopify authorization callback failed:", error instanceof Error ? error.message : error);
    return text("We could not finish connecting Shopify. Please contact support or try installing again.", 500);
  }
};

Deno.serve(async (request) => {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/functions\/v1\/api(?=\/|$)/, "").replace(/^\/api(?=\/|$)/, "") || "/";
  const env = Deno.env.toObject();

  if (request.method === "GET" && route === "/health") {
    return json({ ok: true, service: "zavoka-api", backend: "supabase-edge-functions" });
  }
  if (request.method === "GET" && route === "/plans") {
    return json({
      starter: { name: "Starter", price: 25, chatLimit: 500 },
      growth: { name: "Growth", price: 59, chatLimit: 1200 },
      premium: { name: "Premium", price: 149, chatLimit: 2300 }
    });
  }
  if (request.method === "POST" && route === "/install") return await install(request, env);
  if (request.method === "POST" && route === "/checkout") return await paddleCheckout(request, env);
  if (request.method === "POST" && route === "/storefront/handoff") return await storefrontHandoff(request, env);
  if (request.method === "POST" && route === "/paddle/webhook") return await paddleWebhook(request, env);
  if (request.method === "GET" && route === "/shopify/callback") return await shopifyCallback(request, env);
  if (route === "/merchant/billing" && request.method === "GET") return await billingDetails(request, env, url);
  if (route === "/merchant/cancellation" && request.method === "GET") return await merchantCancellation(request, env, url);
  if (route === "/merchant/cancel-subscription" && request.method === "POST") return await cancelPaddleSubscription(request, env, url);
  if (route === "/merchant/plan-change-preview" && request.method === "GET") return await previewPaddlePlanChange(request, env, url);
  if (route === "/merchant/change-plan" && request.method === "POST") return await changePaddlePlan(request, env, url);
  if (route === "/merchant/settings" && ["GET", "PUT"].includes(request.method)) return await merchantSettings(request, env, url);
  if (route === "/merchant/automation" && ["GET", "PUT"].includes(request.method)) return await merchantAutomation(request, env, url);
  if (route === "/merchant/uninstall" && request.method === "POST") return await merchantUninstall(request, env, url);
  if (route === "/merchant/v1-overview" && request.method === "GET") return await merchantOverview(request, env, url);
  if (route === "/merchant/v1-event-metrics" && request.method === "GET") return await merchantEventMetrics(request, env, url);
  if (route === "/dashboard" && request.method === "GET") return await dashboardData(request, env, url);
  return json({ error: "API route not found." }, 404);
});
