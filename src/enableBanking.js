/**
 * Enable Banking PSD2 API Client for Cloudflare Workers
 * Official docs: https://enablebanking.com/docs/api/reference/
 * Belgium coverage: KBC, CBC, KBC Brussels, BNP Paribas Fortis, Belfius, ING, Argenta, Crelan, Keytrade, Beobank, Wise
 *
 * Uses native Web Crypto API (RS256) so zero npm crypto packages are required.
 */

const EB_API_BASE = "https://api.enablebanking.com";

export function isEnableBankingConfigured(env) {
  return Boolean(
    env.ENABLE_BANKING_APP_ID &&
    env.ENABLE_BANKING_PRIVATE_KEY &&
    env.ENABLE_BANKING_REDIRECT_URI
  );
}

function uint8ArrayToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function jsonToBase64Url(obj) {
  return uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToArrayBuffer(pem) {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const b64 = normalized
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function createEnableBankingJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = { typ: "JWT", alg: "RS256", kid: appId };
  const payload = {
    iss: "enablebanking.com",
    aud: "api.enablebanking.com",
    iat: now,
    exp: now + 3600
  };

  const signingInput = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`;
  const keyBuffer = pemToArrayBuffer(privateKeyPem);
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(signature))}`;
}

async function ebFetch(env, path, options = {}) {
  const jwt = await createEnableBankingJwt(env.ENABLE_BANKING_APP_ID, env.ENABLE_BANKING_PRIVATE_KEY);
  const resp = await fetch(`${EB_API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await resp.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!resp.ok) {
    const err = new Error(data.message || data.detail || `Enable Banking HTTP ${resp.status}`);
    err.status = resp.status;
    err.details = data;
    throw err;
  }
  return data;
}

export async function listBelgianAspsps(env) {
  return ebFetch(env, "/aspsps?country=BE", { method: "GET" });
}

export async function startBankAuth(env, { aspspName, state, validDays = 90 }) {
  const validUntil = new Date(Date.now() + validDays * 24 * 60 * 60 * 1000).toISOString();
  return ebFetch(env, "/auth", {
    method: "POST",
    body: JSON.stringify({
      access: { valid_until: validUntil },
      aspsp: { name: aspspName, country: "BE" },
      state,
      redirect_url: env.ENABLE_BANKING_REDIRECT_URI,
      psu_type: "personal"
    })
  });
}

export async function completeBankSession(env, code) {
  return ebFetch(env, "/sessions", {
    method: "POST",
    body: JSON.stringify({ code })
  });
}

// Resolves only when Enable Banking confirms that the access is over, now or earlier.
export async function closeBankSession(env, sessionId) {
  try {
    await ebFetch(env, `/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE", signal: AbortSignal.timeout(15000)
    });
  } catch (err) {
    const over = ["CLOSED_SESSION", "EXPIRED_SESSION", "REVOKED_SESSION", "SESSION_DOES_NOT_EXIST"];
    if (!over.includes(err.details?.error)) throw err;
  }
}

// Banks send their history in pages. The next page needs the same parameters plus the key, even after an empty page.
async function fetchTransactions(env, accountUid, dateFromIso) {
  const query = new URLSearchParams({ date_from: dateFromIso });
  const read = () => ebFetch(env, `/accounts/${encodeURIComponent(accountUid)}/transactions?${query}`, { method: "GET" });
  let page = await read();
  const transactions = page.transactions || [];
  // shortcut: 20 pages per account, raise it if a sync reports missing older transactions
  for (let count = 1; page.continuation_key && count < 20; count++) {
    query.set("continuation_key", page.continuation_key);
    const next = await read().catch(() => null);
    // Keep what was read. The key left over tells the app that some is missing.
    if (!next) break;
    transactions.push(...(next.transactions || []));
    page = next;
  }
  return { transactions, continuation_key: page.continuation_key || null };
}

export async function fetchAccountSnapshot(env, accountUid, dateFromIso) {
  const [balances, transactions] = await Promise.all([
    ebFetch(env, `/accounts/${encodeURIComponent(accountUid)}/balances`, { method: "GET" }),
    fetchTransactions(env, accountUid, dateFromIso)
  ]);
  return { balances, transactions };
}
