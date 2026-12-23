import { prioritizeIdeas } from "./budgetFocus.js";
import { isCategoryList, suggestCategories } from "./categorySuggestions.js";
import {
  applySecurityHeaders,
  checkSameOrigin,
  jsonResponse,
  verifyCloudflareAccess
} from "./security.js";
import {
  closeBankSession,
  completeBankSession,
  fetchAccountSnapshot,
  isEnableBankingConfigured,
  listBelgianAspsps,
  startBankAuth
} from "./enableBanking.js";
import {
  BELGIAN_BRAND_CATALOG,
  classifyMerchantIntelligent
} from "./categorizer.js";

export { Vault } from "./vault.js";
const MAX_CATEGORIZE_BATCH = 40;

function vaultKeyForUser(email) {
  return `vault:${(email || "default").toLowerCase()}`;
}

function sessionKeyForUser(email) {
  return `eb_sessions:${(email || "default").toLowerCase()}`;
}

// What the app needs to list a connection. IBANs and holder names stay on the server.
const describeSession = s => ({
  id: s.sessionId, bank: s.aspsp?.name || "Belgian Bank", connectedAt: s.connectedAt || "",
  uids: (s.accounts || []).map(a => a.uid).filter(Boolean)
});

async function readSessions(env, email) {
  return (await env.KOFFERS_VAULT?.get(sessionKeyForUser(email), { type: "json" })) || [];
}

// Forget only the sessions whose end is confirmed.
async function closeSessions(env, email, sessions) {
  const closed = new Set();
  for (const { sessionId } of sessions) {
    try {
      if (!sessionId) continue;
      await closeBankSession(env, sessionId);
      closed.add(sessionId);
    } catch { /* Still listed, so the user can retry. */ }
  }
  let left = await readSessions(env, email);
  if (closed.size) {
    left = left.filter(s => !closed.has(s.sessionId));
    if (left.length) await env.KOFFERS_VAULT.put(sessionKeyForUser(email), JSON.stringify(left));
    else await env.KOFFERS_VAULT.delete(sessionKeyForUser(email));
  }
  const failed = sessions.filter(s => !closed.has(s.sessionId)).length;
  return jsonResponse({ ok: !failed, failed, sessions: left.map(describeSession) }, failed ? 502 : 200);
}

const notMemberPage = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Koffers</title>
<style>body{font-family:system-ui,sans-serif;background:#FCF5E7;color:#0E393E;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}
main{max-width:440px;background:#FFFCF6;border-radius:16px;padding:32px;line-height:1.6}h1{margin:0 0 8px;font-size:22px}a{color:#9B4829}</style></head><body><main>
<h1>Koffers est en bêta privée</h1><p>Cette adresse e-mail n’a pas encore d’accès. Demande une invitation à la personne qui t’a parlé de Koffers, ou change d’adresse.</p>
<p lang="en">Koffers is in private beta. This email address has no access yet. Ask for an invitation, or use another address.</p>
<p><a href="/cdn-cgi/access/logout">Changer d’adresse · Use another address</a></p></main></body></html>`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. Always enforce Cloudflare Zero Trust Access (when REQUIRE_CF_ACCESS !== "false")
    const auth = await verifyCloudflareAccess(request, env);
    if (!auth.ok) {
      if (url.pathname.startsWith("/api/")) {
        return jsonResponse({ error: auth.error, mode: auth.mode }, auth.status || 401);
      }
      const html = auth.mode === "not-member" ? notMemberPage : `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Koffers — Access Required</title>
<style>body{font-family:system-ui,sans-serif;background:#F8F7F3;color:#1F2421;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;}
.card{max-width:480px;background:#fff;border:1px solid #E6E2D8;border-radius:16px;padding:32px;box-shadow:0 8px 24px rgba(0,0,0,0.04);}
h1{margin:0 0 8px;font-size:20px;color:#175A63;}p{line-height:1.6;color:#4B524E;font-size:14px;}code{background:#F1EFEA;padding:2px 6px;border-radius:4px;}</style>
</head><body><div class="card"><h1>Koffers Access Denied (${auth.status || 401})</h1><p>${auth.error.replace(/</g, "&lt;")}</p>
<p>Protect this Worker behind <strong>Cloudflare Zero Trust Access</strong> and configure <code>CF_ACCESS_TEAM_DOMAIN</code> and <code>CF_ACCESS_AUD</code>.</p></div></body></html>`;
      return applySecurityHeaders(
        new Response(html, { status: auth.status || 401, headers: { "Content-Type": "text/html; charset=utf-8" } }),
        { isApi: true }
      );
    }

    // 2. Enforce Same-Origin CSRF protection on mutating API calls
    if (url.pathname.startsWith("/api/") && !checkSameOrigin(request)) {
      return jsonResponse({ error: "Cross-origin state-changing request rejected." }, 403);
    }

    // Preview storage starts empty. Production must still have its legacy
    // namespace so a missing binding cannot initialize a blank vault.
    const preview = env.KOFFERS_PREVIEW === "true";
    const vaultEnabled = Boolean(env.VAULTS && (preview || env.KOFFERS_VAULT));
    // Hosted instances serve several people. Bank links need a commercial contract, and no name may leave the server.
    const hosted = env.KOFFERS_HOSTED === "true";
    const restricted = preview || hosted;
    if (restricted && url.pathname.startsWith("/api/banking/")) {
      return jsonResponse({ error: "Banking is disabled on this instance" }, 403);
    }

    // 3. API Routes
    if (url.pathname === "/api/status" && request.method === "GET") {
      const brandCount = BELGIAN_BRAND_CATALOG.reduce((s, g) => s + g.keywords.length, 0);
      return jsonResponse({
        ok: true,
        user: auth.email,
        authMode: auth.mode,
        preview,
        hosted,
        kvEnabled: vaultEnabled,
        enableBankingEnabled: !restricted && isEnableBankingConfigured(env),
        workersAiEnabled: !hosted && Boolean(env.AI),
        brandCatalogCount: brandCount,
        region: request.cf?.country || "BE",
        timestamp: new Date().toISOString()
      });
    }

    if (url.pathname === "/api/budget-focus") {
      if (request.method !== "POST") return jsonResponse({ error: "POST required" }, 405);
      if (restricted || !env.AI || auth.mode !== "cf-access") {
        return jsonResponse({ error: "AI focus unavailable" }, 403);
      }
      return prioritizeIdeas(request, env.AI);
    }

    if (url.pathname === "/api/suggest-categories") {
      if (request.method !== "POST") return jsonResponse({ error: "POST required" }, 405);
      if (restricted || !env.AI || auth.mode !== "cf-access") {
        return jsonResponse({ error: "AI suggestions unavailable" }, 403);
      }
      return suggestCategories(request, env.AI);
    }

    // Intelligent Merchant / Brand / Market Categorization API
    if (url.pathname === "/api/categorize" && request.method === "POST") {
      try {
        const body = await request.json();
        const items = Array.isArray(body.items) ? body.items.slice(0, MAX_CATEGORIZE_BATCH) : [];
        const userRules = Array.isArray(body.userRules) ? body.userRules : [];
        const allowExternal = !restricted && body.allowExternal === true;
        const categories = isCategoryList(body.categories) ? body.categories : [];

        // Deduplicate external lookups within the same batch
        const results = [];
        let externalCount = 0;
        const MAX_EXTERNAL_PER_BATCH = 8; // polite rate limiting for Nominatim/Wikidata

        for (const item of items) {
          const permitExt = allowExternal && externalCount < MAX_EXTERNAL_PER_BATCH;
          const res = await classifyMerchantIntelligent(item, env, userRules, {
            allowExternal: permitExt, categories, onLookup: () => { externalCount++; }
          });
          results.push({ id: item.id, merchant: item.merchant, ...res });
        }
        return jsonResponse({ ok: true, results });
      } catch (err) {
        return jsonResponse({ error: `Categorization failed: ${err.message}` }, 400);
      }
    }

    if (url.pathname === "/api/vault") {
      if (!vaultEnabled) {
        return jsonResponse({ enabled: false, error: "Cloud sync unavailable" }, 503);
      }
      const email = auth.email.toLowerCase();
      const id = env.VAULTS.idFromName(vaultKeyForUser(email));
      const forwarded = new Request(request);
      forwarded.headers.set("X-Vault-User", email);
      return env.VAULTS.get(id).fetch(forwarded);
    }

    // Belgian Open Banking (Enable Banking PSD2) Endpoints
    if (url.pathname === "/api/banking/aspsps" && request.method === "GET") {
      if (!isEnableBankingConfigured(env)) {
        return jsonResponse({ configured: false, aspsps: [] });
      }
      try {
        const data = await listBelgianAspsps(env);
        return jsonResponse({ configured: true, aspsps: data.aspsps || [] });
      } catch (err) {
        return jsonResponse({ error: err.message }, err.status || 502);
      }
    }

    if (url.pathname === "/api/banking/connect" && request.method === "POST") {
      if (!isEnableBankingConfigured(env)) {
        return jsonResponse({
          configured: false,
          error: "Enable Banking secrets are not configured yet. See README.md to enable live Belgian PSD2 syncing."
        }, 501);
      }
      try {
        const body = await request.json();
        const aspspName = String(body.aspspName || "").trim();
        if (!aspspName) return jsonResponse({ error: "Missing aspspName." }, 400);
        const state = crypto.randomUUID();
        if (env.KOFFERS_VAULT) {
          await env.KOFFERS_VAULT.put(`eb_state:${state}`, auth.email, { expirationTtl: 900 });
        }
        const authResp = await startBankAuth(env, { aspspName, state, validDays: 90 });
        if (!/^https:\/\//i.test(authResp.url)) throw new Error("Invalid bank authorization address.");
        return jsonResponse({ ok: true, url: authResp.url, state });
      } catch (err) {
        return jsonResponse({ error: err.message }, err.status || 502);
      }
    }

    if (url.pathname === "/api/banking/callback" && request.method === "GET") {
      if (!isEnableBankingConfigured(env)) {
        return Response.redirect(`${url.origin}/?bank_error=not_configured`, 302);
      }
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const errParam = url.searchParams.get("error");
      if (errParam || !code) {
        return Response.redirect(`${url.origin}/?bank_error=${errParam ? "refused" : "missing_code"}`, 302);
      }
      // Without this check, a crafted link could attach someone else's bank account to this vault.
      const expectedUser = env.KOFFERS_VAULT && state ? await env.KOFFERS_VAULT.get(`eb_state:${state}`) : null;
      if (!expectedUser || expectedUser !== auth.email) {
        return Response.redirect(`${url.origin}/?bank_error=invalid_state`, 302);
      }
      await env.KOFFERS_VAULT.delete(`eb_state:${state}`);
      try {
        const session = await completeBankSession(env, code);
        if (env.KOFFERS_VAULT) {
          const sKey = sessionKeyForUser(auth.email);
          const existing = (await env.KOFFERS_VAULT.get(sKey, { type: "json" })) || [];
          existing.push({
            sessionId: session.session_id,
            aspsp: session.aspsp,
            accounts: session.accounts || [],
            connectedAt: new Date().toISOString()
          });
          await env.KOFFERS_VAULT.put(sKey, JSON.stringify(existing));
        }
        return Response.redirect(`${url.origin}/?bank_connected=1`, 302);
      } catch {
        return Response.redirect(`${url.origin}/?bank_error=failed`, 302);
      }
    }

    if (url.pathname === "/api/banking/sessions" && request.method === "GET") {
      return jsonResponse({ sessions: (await readSessions(env, auth.email)).map(describeSession) });
    }

    if (url.pathname === "/api/banking/disconnect" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const sessions = await readSessions(env, auth.email);
      if (body?.all === true) return closeSessions(env, auth.email, sessions);
      const target = sessions.find(s => s.sessionId && s.sessionId === body?.id);
      if (!target) return jsonResponse({ error: "Unknown bank connection" }, 404);
      return closeSessions(env, auth.email, [target]);
    }

    if (url.pathname === "/api/banking/sync" && request.method === "POST") {
      if (!isEnableBankingConfigured(env) || !env.KOFFERS_VAULT) {
        return jsonResponse({
          configured: false,
          error: "Live sync requires Enable Banking credentials and KOFFERS_VAULT KV binding."
        }, 501);
      }
      try {
        const sessions = (await env.KOFFERS_VAULT.get(sessionKeyForUser(auth.email), { type: "json" })) || [];
        const dateFrom = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        // Deduplicate by account uid (keep newest session per account if user re-authorized)
        const latestByUid = new Map();
        for (const sess of sessions) {
          for (const acct of sess.accounts || []) {
            if (!acct.uid) continue;
            latestByUid.set(acct.uid, { acct, bank: sess.aspsp?.name || "Belgian Bank" });
          }
        }

        const syncedAccounts = [];
        for (const { acct, bank } of latestByUid.values()) {
          const snap = await fetchAccountSnapshot(env, acct.uid, dateFrom);
          syncedAccounts.push({
            uid: acct.uid,
            iban: acct.account_id?.iban || "",
            name: acct.name || "",
            product: acct.product || "",
            details: acct.details || "",
            cashAccountType: acct.cash_account_type || "",
            currency: acct.currency || "EUR",
            bank,
            balances: snap.balances,
            transactions: snap.transactions
          });
        }
        return jsonResponse({ ok: true, accounts: syncedAccounts });
      } catch (err) {
        return jsonResponse({ error: err.message }, err.status || 502);
      }
    }

    // 4. Serve Static Assets from ./public via ASSETS binding with strict security headers
    const assetResponse = await env.ASSETS.fetch(request);
    return applySecurityHeaders(assetResponse, { isApi: false });
  }
};
