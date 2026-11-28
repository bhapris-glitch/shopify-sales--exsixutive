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
    return json({ success: true, merchantId: merchant.id, session, trialPlan: "premium", message: "Your trial is reserved. It starts when Shopify approves the installation.", installUrl: authorize.toString() }, 201);
  } catch (error) {
    console.error("Shopify installation setup failed:", error instanceof Error ? error.message : error);
    return json({ error: "We could not prepare the Shopify installation. Check the Supabase tables and server configuration, then try again." }, 500);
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
          trial_chat_limit: 50,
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
  if (request.method === "GET" && route === "/shopify/callback") return await shopifyCallback(request, env);
  return json({ error: "This API route has not yet been migrated to Supabase." }, 501);
});
