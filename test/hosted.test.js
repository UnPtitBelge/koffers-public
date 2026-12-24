import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import worker, { Vault } from "../src/index.js";

const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");
const TEAM = "https://hosted-test.cloudflareaccess.com", ORIGIN = "https://beta.example";
const ALICE = "alice@example.org", BOB = "bob@example.org", PASS = "a long fictional phrase";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");

function token(email) {
  const body = part({ alg: "RS256", kid: "k" }) + "." +
    part({ email, iss: TEAM, aud: ["beta"], exp: Math.floor(Date.now() / 1000) + 600 });
  return body + "." + createSign("RSA-SHA256").update(body).sign(privateKey, "base64url");
}

// The production Worker with one SQLite vault per name, as Durable Objects provide.
function server(t, members = [ALICE, BOB], extra = {}) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k" }] });
  t.after(() => { globalThis.fetch = original; });
  const kv = new Map(members.map(email => ["member:" + email, "active"])), vaults = new Map(), uploads = [];
  const env = {
    KOFFERS_HOSTED: "true", CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: "beta",
    KOFFERS_VAULT: { get: async key => kv.get(key) ?? null, delete: async key => { kv.delete(key); } },
    ASSETS: { fetch: async () => new Response("asset") },
    VAULTS: { idFromName: name => name, get: name => {
      if (!vaults.has(name)) {
        const db = new DatabaseSync(":memory:");
        let queue = Promise.resolve();
        vaults.set(name, { db, object: new Vault({
          storage: {
            sql: { exec: (query, ...values) => db.prepare(query).all(...values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v)) },
            transactionSync(fn) { db.exec("BEGIN"); try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } }
          },
          blockConcurrencyWhile: fn => queue = queue.then(fn)
        }, env) });
      }
      return vaults.get(name).object;
    } },
    ...extra
  };
  const call = (email, path, init = {}) => {
    if (init.method === "PUT") uploads.push(init.body);
    return worker.fetch(new Request(ORIGIN + path, {
      ...init, headers: { ...init.headers, Origin: ORIGIN, ...(email && { "Cf-Access-Jwt-Assertion": token(email) }) }
    }), env);
  };
  const stored = () => [...vaults.values()].map(({ db }) =>
    db.prepare("SELECT bytes FROM vault ORDER BY part").all().map(r => Buffer.from(r.bytes).toString()).join("")).join("");
  return { kv, env, call, uploads, stored, vaults };
}

function browser(cloud, email, { local = new Map(), answer = true } = {}) {
  const messages = [], questions = [], visited = [];
  const context = vm.createContext({
    crypto, TextEncoder, TextDecoder, atob, btoa, Uint8Array, URLSearchParams, messages, questions,
    fetch: (path, init) => cloud.call(email, path, init),
    document: { getElementById: () => null, addEventListener() {} },
    location: { search: "", assign: to => visited.push(to), replace: to => visited.push(to), reload: () => visited.push("reload") },
    window: { location: { search: "" }, addEventListener() {}, confirm: text => { questions.push(text); return answer; } },
    localStorage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k) },
    setTimeout: () => 1, clearTimeout() {}
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
    renderAll = () => {}; showToast = text => messages.push(text);
    globalThis.api = {
      get state() { return state; }, get locked() { return Boolean(locked); }, get dirty() { return syncDirty; }, get conflict() { return conflict; },
      async open() { const res = await fetch("/api/status"); edgeStatus = await res.json(); if (claimBrowser()) await reconcileNow(false); },
      saveState, syncVaultToCloud, resetVault, enableVault, unlockVault, needsEncryption, flushCloudSyncOnExit
    };
  })();`), context);
  return Object.assign(context.api, { local, messages, questions, visited,
    spend(merchant) { context.api.state.transactions.push({ id: merchant, date: "2026-12-01", merchant, amount: -4 }); context.api.saveState(); } });
}

async function member(cloud, email, merchant) {
  const b = browser(cloud, email);
  await b.open();
  assert.equal(await b.enableVault(PASS), true);
  b.spend(merchant);
  await b.syncVaultToCloud(true);
  assert.equal(b.dirty, false);
  return b;
}

test("only listed members enter, and the list applies without a new deployment", async t => {
  const cloud = server(t, [ALICE]);
  assert.equal((await cloud.call(ALICE, "/api/status")).status, 200);
  assert.equal((await cloud.call("Alice@Example.org", "/api/status")).status, 200);
  assert.equal((await cloud.call(BOB, "/api/status")).status, 403);
  cloud.kv.set("member:" + BOB, "active");
  assert.equal((await cloud.call(BOB, "/api/status")).status, 200);
  cloud.kv.delete("member:" + ALICE);
  for (const path of ["/", "/api/status", "/api/vault"]) assert.equal((await cloud.call(ALICE, path)).status, 403, path);
  assert.equal((await cloud.call(null, "/api/vault")).status, 401);
});

test("the hosted version ignores ALLOWED_EMAILS and stays closed without its list", async t => {
  const cloud = server(t, [], { ALLOWED_EMAILS: ALICE });
  assert.equal((await cloud.call(ALICE, "/api/status")).status, 403);
  cloud.env.KOFFERS_VAULT = undefined;
  assert.equal((await cloud.call(ALICE, "/api/status")).status, 503);
  cloud.env.KOFFERS_VAULT = { get: async () => { throw new Error("KV down"); } };
  assert.equal((await cloud.call(ALICE, "/api/status")).ok, false);
});

test("someone who is not a member sees a plain explanation and a way out", async t => {
  const page = await (await server(t, []).call(BOB, "/")).text();
  assert.match(page, /bêta/);
  assert.match(page, /\/cdn-cgi\/access\/logout/);
  assert.doesNotMatch(page, /CF_ACCESS|ALLOWED_EMAILS|JWT/);
});

test("the server never stores a readable vault, even when asked to reset", async t => {
  const cloud = server(t), readable = JSON.stringify({ version: 2, transactions: [{ merchant: "Fictional Bakery" }], accounts: [] });
  const put = (revision, headers) => cloud.call(ALICE, "/api/vault", { method: "PUT", body: readable, headers: { "If-Match": `"${revision}"`, ...headers } });
  assert.equal((await put("empty")).status, 400);
  const reset = await put("empty", { "X-Vault-Reset": "1" });
  assert.equal(reset.status, 200);
  assert.doesNotMatch(cloud.stored(), /Bakery|transactions/);
  assert.equal((await (await cloud.call(ALICE, "/api/vault")).json()).data, null);
});

test("two members never see or change each other's vault", async t => {
  const cloud = server(t);
  const a = await member(cloud, ALICE, "Alice Bakery"), b = await member(cloud, BOB, "Bob Bakery");
  assert.equal(cloud.vaults.size, 2);
  const read = async (email, headers) => (await cloud.call(email, "/api/vault", { headers })).json();
  const [alice, bob] = [await read(ALICE), await read(BOB)];
  assert.notEqual(alice.data.state.ciphertext, bob.data.state.ciphertext);
  assert.notEqual(alice.data.state.salt, bob.data.state.salt);
  // A forged owner header is replaced by the signed-in address.
  assert.equal((await read(BOB, { "X-Vault-User": ALICE })).revision, bob.revision);
  const forged = await cloud.call(BOB, "/api/vault", { method: "PUT", body: JSON.stringify(bob.data.state),
    headers: { "If-Match": `"${alice.revision}"`, "X-Vault-User": ALICE } });
  assert.equal(forged.status, 409);
  await b.resetVault();
  assert.equal((await read(ALICE)).revision, alice.revision);
  assert.equal(a.state.transactions[0].merchant, "Alice Bakery");
});

test("a forged owner header cannot reach an older copy kept for someone else", async t => {
  const cloud = server(t);
  cloud.kv.set("vault:" + ALICE, { state: { version: 3, ciphertext: "fictional" } });
  const forged = await cloud.call(BOB, "/api/vault", { headers: { "X-Vault-User": ALICE } });
  assert.equal((await forged.json()).data, null);
});

test("nothing is uploaded before a passphrase is chosen, then only ciphertext", async t => {
  const cloud = server(t), a = browser(cloud, ALICE);
  a.spend("Fictional Bakery"); // Typed before the server answered.
  await a.open();
  assert.equal(a.needsEncryption(), true);
  await a.syncVaultToCloud(true);
  await a.syncVaultToCloud(false);
  a.flushCloudSyncOnExit();
  assert.equal(await a.enableVault("too short"), false);
  assert.equal(cloud.uploads.length, 0);
  assert.equal(await a.enableVault(PASS), true);
  assert.equal(a.needsEncryption(), false);
  assert.equal(a.dirty, false);
  assert.equal(cloud.uploads.length, 1);
  for (const text of [cloud.stored(), ...cloud.uploads]) assert.doesNotMatch(text, /Fictional|transactions|fictional phrase/);
  const other = browser(cloud, ALICE);
  await other.open();
  assert.equal(other.locked, true);
  assert.equal(await other.unlockVault(PASS), true);
  assert.equal(other.state.transactions[0].merchant, "Fictional Bakery");
});

test("choosing a passphrase in two browsers leaves the second one asking for the first", async t => {
  const cloud = server(t), a = browser(cloud, ALICE), b = browser(cloud, ALICE);
  await a.open();
  await b.open();
  assert.equal(await a.enableVault(PASS), true);
  assert.equal(await b.enableVault("another fictional phrase"), false);
  assert.equal(b.locked, true);
  assert.equal(await b.unlockVault(PASS), true);
  assert.equal(b.conflict, false);
});

test("a reset without the passphrase starts over, and the other browser can follow", async t => {
  const cloud = server(t), a = await member(cloud, ALICE, "Fictional Bakery"), b = browser(cloud, ALICE);
  await b.open();
  await b.resetVault();
  assert.equal(b.locked, false);
  assert.equal(b.needsEncryption(), true);
  assert.equal(b.questions.length, 1, "no bank question where banks cannot be connected");
  assert.equal(await b.enableVault(PASS), true);
  await b.resetVault();

  const cloud2 = server(t), c = await member(cloud2, ALICE, "Fictional Bakery"), d = browser(cloud2, ALICE);
  await d.open();
  await d.resetVault();
  await c.syncVaultToCloud(true); // Nothing to send.
  c.spend("Late edit");
  await c.syncVaultToCloud(true);
  assert.equal(c.conflict, true);
  assert.equal(c.state.transactions.length, 2, "kept until the person decides");
  await c.syncVaultToCloud(false);
  assert.equal(c.conflict, false);
  assert.equal(c.state.transactions.length, 0);
  assert.equal(c.needsEncryption(), true);
  assert.ok(a);
});

test("a browser used by someone else asks first and never mixes two people", async t => {
  const cloud = server(t), a = await member(cloud, ALICE, "Alice Bakery"), before = cloud.uploads.length;
  const no = browser(cloud, BOB, { local: a.local, answer: false });
  await no.open();
  no.spend("Bob Bakery");
  await no.syncVaultToCloud(true);
  assert.equal(cloud.uploads.length, before);
  assert.deepEqual([...new Set(no.visited)], ["/cdn-cgi/access/logout"]);
  const yes = browser(cloud, BOB, { local: a.local });
  await yes.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(yes.visited, ["reload"]);
  assert.doesNotMatch([...a.local.values()].join(), /Alice|alice/);
  assert.equal(cloud.uploads.length, before);
});

test("a readable copy sent back by the server is refused", async t => {
  const cloud = server(t), a = await member(cloud, ALICE, "Fictional Bakery"), real = cloud.call;
  cloud.call = async (email, path, init) => path === "/api/vault" && !init?.method
    ? Response.json({ revision: "swapped", data: { state: { version: 2, transactions: [], accounts: [] } } }) : real(email, path, init);
  const b = browser(cloud, ALICE, { local: a.local });
  await assert.rejects(b.open());
  assert.equal(b.questions.length, 0);
  assert.equal(b.state.transactions.length, 1);
});

test("banks, online lookups and AI are off in the hosted version", async t => {
  let asked = 0;
  const cloud = server(t, [ALICE], { ENABLE_BANKING_APP_ID: "x", ENABLE_BANKING_PRIVATE_KEY: "x", ENABLE_BANKING_REDIRECT_URI: "x",
    AI: { run: async () => { asked++; return {}; } } });
  for (const path of ["/api/banking/aspsps", "/api/banking/sessions", "/api/banking/callback?code=a"]) {
    assert.equal((await cloud.call(ALICE, path)).status, 403, path);
  }
  const post = (path, body) => cloud.call(ALICE, path, { method: "POST", body: JSON.stringify(body) });
  assert.equal((await post("/api/banking/connect", { aspspName: "x" })).status, 403);
  assert.equal((await post("/api/budget-focus", {})).status, 403);
  assert.equal((await post("/api/suggest-categories", {})).status, 403);
  const hosts = [], jwks = globalThis.fetch;
  globalThis.fetch = async (url, init) => { hosts.push(new URL(url).host); return jwks(url, init); };
  assert.equal((await post("/api/categorize", { allowExternal: true, items: [{ id: "1", merchant: "Zzyx Unknown 9" }] })).status, 200);
  assert.deepEqual(hosts.filter(h => h !== new URL(TEAM).host), []);
  assert.equal(asked, 0);
  const status = await (await cloud.call(ALICE, "/api/status")).json();
  assert.deepEqual([status.hosted, status.enableBankingEnabled, status.workersAiEnabled], [true, false, false]);
});

test("the hosted configuration is a separate Worker with no bank, AI or public address", t => {
  const cwd = mkdtempSync(join(tmpdir(), "koffers-hosted-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, "scripts"));
  for (const file of ["wrangler.jsonc", "scripts/configure.mjs"]) copyFileSync(new URL("../" + file, import.meta.url), join(cwd, file));
  const env = { KOFFERS_HOSTED: "true", KOFFERS_KV_ID: "b".repeat(32), CF_ACCESS_TEAM_DOMAIN: TEAM };
  const run = extra => spawnSync(process.execPath, ["scripts/configure.mjs"], { cwd, env: { ...env, ...extra }, encoding: "utf8" });
  assert.equal(run().status, 0);
  const config = JSON.parse(readFileSync(join(cwd, "wrangler.deploy.jsonc"), "utf8"));
  assert.equal(config.name, "koffers-beta");
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.vars, { REQUIRE_CF_ACCESS: "true", KOFFERS_HOSTED: "true", CF_ACCESS_TEAM_DOMAIN: TEAM });
  assert.equal(config.ai, undefined);
  for (const extra of [{ KOFFERS_AI: "true" }, { ENABLE_BANKING_APP_ID: "x" }, { ALLOWED_EMAILS: ALICE }, { KOFFERS_HOSTED: "yes" }]) {
    assert.notEqual(run(extra).status, 0, JSON.stringify(extra));
  }
});

test("one command opens both locks, then invites", async () => {
  const { manageMembers } = await import("../scripts/members.mjs");
  const rules = (...emails) => emails.map(email => ({ email: { email } }));
  const byGroup = id => [{ group: { id } }];
  const app = (policy, domain = "koffers-beta.chouket.be") => ({ domain, policies: [{ decision: "allow", include: rules(ALICE), exclude: [], ...policy }] });
  // `listed` never changes: the real list can be a minute late.
  const beta = ({ listed = [ALICE], group = { id: "g1", name: "Koffers beta", include: rules(ALICE) }, apps = [app({ include: byGroup("g1") })],
    signedIn = true, mail = true } = {}) => {
    const calls = [], s = { calls, group };
    const wrangler = args => {
      calls.push(args.join(" "));
      if (args.includes("namespace")) return JSON.stringify([{ id: "1", title: "koffers" }, { id: "2", title: "koffers-beta" }]);
      if (args[0] === "email" && !mail) throw new Error("plan");
      return args.includes("list") ? JSON.stringify(listed.map(email => ({ name: "member:" + email }))) : "";
    };
    const access = args => {
      if (!signedIn) throw new Error("not signed in");
      calls.push(args.join(" "));
      if (args[0] === "applications") return apps;
      if (args[1] === "list") return [{ id: "g0", name: "Koffers beta testers", include: [] }, s.group].filter(Boolean);
      return s.group = { id: "g1", ...JSON.parse(args.at(-1)) };
    };
    s.manage = (...args) => manageMembers(args, { wrangler, access });
    return s;
  };

  const s = beta();
  assert.deepEqual(s.manage("add", " " + BOB.toUpperCase()), { members: [ALICE, BOB], invitation: "sent" });
  assert.deepEqual(s.calls.slice(1, 3), ["rule-groups list --name Koffers beta", `kv key put member:${BOB} active --namespace-id 2 --remote`]);
  assert.match(s.calls.at(-1), new RegExp(`^email sending send .*--reply-to contact@chouket\\.be --to ${BOB} `));
  // Changes in a row, while the list still only shows Alice.
  const carol = "carol@example.org";
  assert.deepEqual(s.manage("add", carol).members, [ALICE, BOB, carol]);
  assert.deepEqual(s.manage("add", BOB).members, [ALICE, carol, BOB], "asked again, still there once");
  assert.deepEqual(s.manage("remove", ALICE), { members: [carol, BOB] });
  assert.ok(s.calls.includes(`kv key delete member:${ALICE} --namespace-id 2 --remote`));
  assert.deepEqual(s.manage("add", "dan@example.org").members, [carol, BOB, "dan@example.org"], "a removed member does not come back");

  // A new group starts from the list. Rules added by hand in Cloudflare stay.
  const first = beta({ group: null, listed: [ALICE, carol] });
  assert.deepEqual(first.manage("add", BOB).members, [ALICE, carol, BOB]);
  const country = [{ geo: { country_code: "BE" } }], domain = { email_domain: { domain: "example.org" } };
  const custom = beta({ group: { id: "g1", name: "Koffers beta", include: [domain, ...rules("Alice@Example.org")], require: country, exclude: [] } });
  assert.deepEqual(custom.manage("remove", ALICE).members, []);
  assert.deepEqual(custom.group, { id: "g1", name: "Koffers beta", include: [domain], exclude: [], require: country });
  const last = beta();
  assert.deepEqual(last.manage("remove", ALICE), { members: [] });
  assert.ok(!last.calls.some(call => call.includes("--body")), "an empty group is refused by Access");

  // No invitation while the door does not open for the group.
  const shut = { "not used": [app({})], "another group": [app({ include: byGroup("g0") })], "only excluded": [app({ exclude: byGroup("g1") })],
    "blocked": [app({ decision: "block", include: byGroup("g1") })], "another address": [app({ include: byGroup("g1") }, "koffers.chouket.be")], "no application": [] };
  for (const [why, apps] of Object.entries(shut)) for (const group of [null, undefined]) {
    const closed = beta({ apps, group });
    assert.throws(() => closed.manage("add", BOB), /does not let the group/, why);
    assert.deepEqual(closed.group.include, rules(ALICE, BOB));
    assert.ok(!closed.calls.some(call => call.startsWith("email")));
  }
  const out = beta({ signedIn: false });
  assert.throws(() => out.manage("add", BOB), /not signed in/);
  assert.ok(!out.calls.some(call => call.startsWith("kv key")), "nothing changed");
  const unsent = beta({ mail: false }).manage("add", BOB);
  assert.deepEqual(unsent.members, [ALICE, BOB]);
  assert.match(unsent.invitation, /https:\/\/koffers-beta\.chouket\.be[\s\S]*12 caractères/);

  assert.deepEqual(beta({ signedIn: false }).manage("list"), { members: [ALICE] });
  for (const bad of [["add", "nope"], ["add"], ["erase", ALICE], ["add", "--remote@x y"]]) {
    const none = beta();
    assert.throws(() => none.manage(...bad), /Use: npm run members/);
    assert.equal(none.calls.length, 0);
  }
  assert.throws(() => manageMembers(["list"], { wrangler: () => "[]" }), /koffers-beta/);
});

test("the beta is updated from merged code only, with settings looked up each time", async () => {
  const { deployBeta } = await import("../scripts/deploy-beta.mjs");
  const attempt = async ({ dirty = "", head = "abc", title = "koffers-beta", login = "https://team.cloudflareaccess.com/cdn-cgi/access/login/x?y=1" } = {}) => {
    const runs = [];
    const result = await deployBeta({
      run: (command, args, env) => {
        if (args[0] === "status") return dirty;
        if (args[0] === "rev-parse") return args[1] === "HEAD" ? head : "abc";
        runs.push([args.join(" "), env]);
        return "deployed";
      },
      wrangler: () => JSON.stringify([{ id: "wrong", title: "koffers" }, { id: "right", title }]),
      fetch: async () => ({ headers: new Headers(login ? { Location: login } : {}) })
    }).catch(error => error.message);
    return { result, commands: runs.map(([command]) => command).slice(1), env: runs[1]?.[1] };
  };
  const good = await attempt();
  assert.deepEqual([good.result, good.commands], ["deployed", ["scripts/configure.mjs", "wrangler deploy --config wrangler.deploy.jsonc"]]);
  assert.deepEqual([good.env.KOFFERS_HOSTED, good.env.KOFFERS_KV_ID, good.env.CF_ACCESS_TEAM_DOMAIN], ["true", "right", "https://team.cloudflareaccess.com"]);
  for (const [bad, reason] of [[{ head: "def" }, /merged code/], [{ dirty: " M public/app.js" }, /merged code/], [{ title: "other" }, /Nothing was deployed/], [{ login: "" }, /Nothing was deployed/]]) {
    const { result, commands } = await attempt(bad);
    assert.match(result, reason);
    assert.deepEqual(commands, []);
  }
});
