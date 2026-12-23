import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/index.js";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });

function setup(kv = new Map()) {
  return {
    kv,
    env: {
      REQUIRE_CF_ACCESS: "false",
      ENABLE_BANKING_APP_ID: "fictional-app", ENABLE_BANKING_PRIVATE_KEY: pem,
      ENABLE_BANKING_REDIRECT_URI: "http://localhost/api/banking/callback",
      KOFFERS_VAULT: {
        get: async (key, options) => kv.has(key) ? (options?.type === "json" ? JSON.parse(kv.get(key)) : kv.get(key)) : null,
        put: async (key, value) => { kv.set(key, value); },
        delete: async key => { kv.delete(key); }
      },
      ASSETS: { fetch: async () => new Response("asset") }
    }
  };
}

// Replace the network for one test. Every outgoing request is recorded.
function upstream(t, answer) {
  const calls = [], original = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return answer(String(url), init); };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

const get = (env, path, origin = "http://localhost") => worker.fetch(new Request(origin + path), env);
const post = (env, path, body) => worker.fetch(new Request("http://localhost" + path, {
  method: "POST", body: JSON.stringify(body), headers: { Origin: "http://localhost" }
}), env);

test("a bank callback without the state issued to this user links nothing", async t => {
  const calls = upstream(t, () => Response.json({ session_id: "other", accounts: [{ uid: "x" }] }));
  const { env, kv } = setup(new Map([["eb_state:someone-else", "other@example.org"]]));
  for (const query of ["code=abc", "code=abc&state=", "code=abc&state=unknown", "code=abc&state=someone-else"]) {
    const res = await get(env, "/api/banking/callback?" + query);
    assert.match(res.headers.get("Location"), /bank_error=invalid_state$/, query);
  }
  assert.equal(calls.length, 0);
  assert.equal([...kv.keys()].some(key => key.startsWith("eb_sessions:")), false);
});

test("a bank callback works once with its own state", async t => {
  upstream(t, url => Response.json(url.endsWith("/auth") ? { url: "https://bank.example/login" } : { session_id: "s", accounts: [] }));
  const { env, kv } = setup();
  const { state } = await (await post(env, "/api/banking/connect", { aspspName: "Fictional" })).json();
  assert.match((await get(env, "/api/banking/callback?code=abc&state=" + state)).headers.get("Location"), /bank_connected=1$/);
  assert.match((await get(env, "/api/banking/callback?code=abc&state=" + state)).headers.get("Location"), /invalid_state$/);
  assert.ok(kv.has("eb_sessions:local-dev@koffers.local"));
});

test("text from the bank or the address never reaches the redirect", async t => {
  upstream(t, () => Response.json({ message: "Account BE00 of Jane Fictional" }, { status: 400 }));
  const { env } = setup(new Map([["eb_state:mine", "local-dev@koffers.local"]]));
  const failed = await get(env, "/api/banking/callback?code=abc&state=mine");
  assert.match(failed.headers.get("Location"), /\?bank_error=failed$/);
  const refused = await get(env, "/api/banking/callback?error=Call+0800+now");
  assert.match(refused.headers.get("Location"), /\?bank_error=refused$/);
});

test("only a secure bank address is passed to the browser", async t => {
  upstream(t, () => Response.json({ url: "javascript:alert(1)" }));
  const res = await post(setup().env, "/api/banking/connect", { aspspName: "Fictional" });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).url, undefined);
});

test("the development bypass only works on this computer", async () => {
  const { env } = setup();
  for (const origin of ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"]) {
    assert.equal((await get(env, "/api/status", origin)).status, 200, origin);
  }
  for (const origin of ["https://koffers.example.org", "https://localhost.example.org"]) {
    assert.equal((await get(env, "/api/status", origin)).status, 503, origin);
  }
});

test("an online lookup leaves no merchant name in storage", async t => {
  const calls = upstream(t, () => Response.json([{ category: "shop", type: "bakery", extratags: { shop: "bakery" } }]));
  const { env, kv } = setup();
  const res = await post(env, "/api/categorize", { items: [{ id: 1, merchant: "Zzyzx Fictional", amount: -4 }], allowExternal: true });
  assert.equal((await res.json()).results[0].category, "Groceries");
  assert.ok(calls.length > 0);
  assert.deepEqual([...kv.keys()], []);
});

test("request logs do not keep addresses or bank codes", () => {
  const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.observability.redact_query_string, true);
  assert.equal(config.observability.logs.invocation_logs, false);
});

test("the app never displays text taken from its address", async () => {
  const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");
  const shown = async code => {
    const context = vm.createContext({
      URLSearchParams, crypto, messages: [], setTimeout: () => 1, clearTimeout() {},
      history: { replaceState() {} }, fetch: async () => { throw new Error("offline"); },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { getElementById: () => ({}), addEventListener() {} },
      window: { addEventListener() {}, location: { search: "?bank_error=" + encodeURIComponent(code) } }
    });
    vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
      renderAll = () => {}; showToast = text => messages.push(text); globalThis.check = checkEdgeStatus; })();`), context);
    await context.check();
    return context.messages[0];
  };
  assert.match(await shown("invalid_state"), /Nothing was linked/);
  for (const code of ["Call 0800 now", "constructor", "__proto__"]) {
    assert.equal(await shown(code), "The bank connection failed. Try again.", code);
  }
});
