import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import worker, { Vault } from "../src/index.js";

const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");
const PASS = "a long fictional phrase", SECRET = "Fictional Bakery";

// The production Worker and vault, with every request body and stored byte kept for inspection.
function server(kv = new Map()) {
  const db = new DatabaseSync(":memory:"), requests = [];
  const storage = {
    sql: { exec: (query, ...values) => db.prepare(query).all(...values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v)) },
    transactionSync(fn) { db.exec("BEGIN"); try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } }
  };
  let queue = Promise.resolve();
  const ctx = { storage, blockConcurrencyWhile: fn => queue = queue.then(fn) };
  const env = {
    REQUIRE_CF_ACCESS: "false",
    KOFFERS_VAULT: { get: async key => kv.get(key) ?? null, delete: async key => { kv.delete(key); } },
    VAULTS: { idFromName: name => name, get: () => new Vault(ctx, env) }
  };
  const self = {
    kv, requests, fail: null,
    async fetch(path, init = {}) {
      if (init.method === "PUT") requests.push(init.body);
      if (self.fail === "before" && init.method === "PUT") throw new Error("offline");
      const response = await worker.fetch(new Request("https://localhost" + path, {
        method: init.method, body: init.body, headers: { ...init.headers, Origin: "https://localhost" }
      }), env);
      if (self.fail === "after" && init.method === "PUT") throw new Error("lost answer");
      return response;
    },
    stored() {
      return db.prepare("SELECT bytes FROM vault ORDER BY part").all().map(r => Buffer.from(r.bytes).toString()).join("");
    }
  };
  return self;
}

function browser(cloud, local = new Map(), answer = true) {
  const messages = [], questions = [];
  const context = vm.createContext({
    crypto, TextEncoder, TextDecoder, atob, btoa, Uint8Array, fetch: (...args) => cloud.fetch(...args),
    messages, questions,
    document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, confirm: text => { questions.push(text); return answer; } },
    localStorage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k) },
    setTimeout: () => 1, clearTimeout() {}
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
    renderAll = () => {};
    showToast = msg => messages.push(msg);
    edgeStatus = { ok: true, kvEnabled: true };
    globalThis.api = {
      get state() { return state; }, get locked() { return Boolean(locked); }, get dirty() { return syncDirty; },
      get conflict() { return conflict; },
      saveState, reconcileVault, syncVaultToCloud, resetVault, enableVault, unlockVault, changeVaultPassphrase
    };
  })();`), context);
  return Object.assign(context.api, { local, messages, questions,
    spend(merchant) { context.api.state.transactions.push({ id: merchant, date: "2026-12-01", merchant, amount: -4 }); context.api.saveState(); } });
}

async function encryptedPair() {
  const cloud = server(), a = browser(cloud);
  await a.reconcileVault();
  a.spend(SECRET);
  await a.syncVaultToCloud(true);
  assert.ok(cloud.stored().includes(SECRET));
  assert.equal(await a.enableVault(PASS), true);
  return { cloud, a };
}

test("once encrypted, neither the storage nor any request holds readable data or the passphrase", async () => {
  const { cloud, a } = await encryptedPair();
  cloud.requests.length = 0;
  a.spend("Second " + SECRET);
  await a.syncVaultToCloud(true);
  assert.equal(a.dirty, false);
  assert.equal(cloud.requests.length, 1);
  for (const text of [cloud.stored(), ...cloud.requests]) {
    assert.doesNotMatch(text, /Fictional|transactions|merchant|fictional phrase/);
  }
});

test("every write uses a new nonce", async () => {
  const { cloud, a } = await encryptedPair();
  for (const name of ["x", "y"]) { a.spend(name); await a.syncVaultToCloud(true); }
  const ivs = cloud.requests.map(r => JSON.parse(r).iv).filter(Boolean);
  assert.equal(ivs.length, 3);
  assert.equal(new Set(ivs).size, 3);
});

test("turning encryption on removes the old readable KV copy", async () => {
  const key = "vault:local-dev@koffers.local", sessions = "eb_sessions:local-dev@koffers.local";
  const cloud = server(new Map([[key, { state: { version: 2, transactions: [], accounts: [] } }], [sessions, []]]));
  const a = browser(cloud);
  await a.reconcileVault();
  assert.ok(cloud.kv.has(key));
  assert.equal(await a.enableVault(PASS), true);
  assert.deepEqual([...cloud.kv.keys()], [sessions]);
});

test("a second browser stays locked until the right passphrase, then both exchange edits", async () => {
  const { cloud, a } = await encryptedPair(), b = browser(cloud);
  await b.reconcileVault();
  assert.equal(b.locked, true);
  assert.equal(b.state.transactions.length, 0);
  assert.equal(await b.unlockVault("not the right phrase"), false);
  assert.equal(b.locked, true);
  assert.equal(await b.unlockVault(PASS), true);
  assert.equal(b.locked, false);
  assert.equal(b.state.transactions[0].merchant, SECRET);
  b.spend("From B");
  await b.syncVaultToCloud(true);
  await a.reconcileVault();
  assert.equal(a.state.transactions.at(-1).merchant, "From B");
});

test("a locked browser never uploads its edits", async () => {
  const { cloud } = await encryptedPair(), b = browser(cloud), before = cloud.requests.length;
  await b.reconcileVault();
  b.spend("Local only");
  await b.syncVaultToCloud(true);
  await b.syncVaultToCloud(false);
  assert.equal(cloud.requests.length, before);
  assert.equal(b.dirty, true);
});

test("a browser that lost its key asks for the passphrase instead of sending readable data", async () => {
  const { cloud, a } = await encryptedPair(), before = cloud.requests.length;
  a.spend("Pending");
  const again = browser(cloud, a.local); // No IndexedDB here, so the key is gone after a reload.
  await again.syncVaultToCloud(true);
  assert.equal(cloud.requests.length, before);
  assert.equal(again.locked, true);
  assert.equal(await again.unlockVault(PASS), true);
  await again.syncVaultToCloud(true);
  assert.equal(again.state.transactions.at(-1).merchant, "Pending");
  assert.equal(again.dirty, false);
});

test("conflicting edits still need a decision when encrypted", async () => {
  const { cloud, a } = await encryptedPair(), b = browser(cloud);
  await b.reconcileVault();
  await b.unlockVault(PASS);
  a.spend("A edit"); await a.syncVaultToCloud(true);
  b.spend("B edit"); await b.syncVaultToCloud(true);
  assert.equal(b.conflict, true);
  assert.equal(b.state.transactions.at(-1).merchant, "B edit");
  await b.syncVaultToCloud(false);
  assert.equal(b.questions.length, 1);
  assert.equal(b.state.transactions.at(-1).merchant, "A edit");
});

test("interrupted activation leaves a usable vault whether or not the write arrived", async () => {
  for (const fail of ["before", "after"]) {
    const cloud = server(), a = browser(cloud);
    await a.reconcileVault();
    a.spend(SECRET);
    await a.syncVaultToCloud(true);
    cloud.fail = fail;
    assert.equal(await a.enableVault(PASS), fail === "after", fail);
    cloud.fail = null;
    a.spend("Later");
    await a.syncVaultToCloud(true);
    assert.equal(a.dirty, false, fail);
    assert.equal(cloud.stored().includes(SECRET), fail === "before");
  }
});

test("the server refuses readable or malformed data over an encrypted vault", async () => {
  const { cloud } = await encryptedPair();
  const { revision } = await (await cloud.fetch("/api/vault")).json();
  const put = body => cloud.fetch("/api/vault", { method: "PUT", body: JSON.stringify(body), headers: { "If-Match": `"${revision}"` } });
  const envelope = JSON.parse(cloud.requests.at(-1));
  assert.equal((await put({ version: 2, transactions: [], accounts: [] })).status, 409);
  assert.equal((await put({ ...envelope, transactions: [] })).status, 400);
  assert.equal((await put({ ...envelope, ciphertext: "not base64!" })).status, 400);
  assert.equal((await put({ ...envelope, format: "other" })).status, 400);
  assert.equal((await put(envelope)).status, 200);
});

test("a server that swaps in readable data is not trusted without a decision", async () => {
  const { cloud, a } = await encryptedPair();
  const honest = cloud.fetch;
  cloud.fetch = async (path, init = {}) => init.method === "PUT" ? honest(path, init)
    : Response.json({ data: { state: { version: 2, transactions: [], accounts: [] } }, revision: "swapped" });
  await a.reconcileVault();
  assert.equal(a.conflict, true);
  assert.equal(a.state.transactions[0].merchant, SECRET);
  const refusing = browser(cloud, a.local, false);
  await refusing.syncVaultToCloud(false);
  assert.match(refusing.questions[0], /no longer encrypted/);
  assert.equal(refusing.state.transactions[0].merchant, SECRET);
});

test("reset stays encrypted with the key and starts over without it", async () => {
  const { cloud, a } = await encryptedPair();
  await a.resetVault();
  assert.equal(a.state.transactions.length, 0);
  assert.equal(JSON.parse(cloud.stored()).state.version, 3);
  const b = browser(cloud);
  await b.reconcileVault();
  assert.equal(b.locked, true);
  await b.resetVault();
  assert.equal(b.locked, false);
  assert.equal(JSON.parse(cloud.stored()).state.version, 2);
  b.spend("Fresh start");
  await b.syncVaultToCloud(true);
  assert.equal(b.dirty, false);
});

test("short passphrases are refused and accents match however they were typed", async () => {
  const cloud = server(), a = browser(cloud), b = browser(cloud);
  await a.reconcileVault();
  assert.equal(await a.enableVault("too short"), false);
  assert.equal(await a.enableVault("caf\u00e9 fictif du matin"), true);
  await b.reconcileVault();
  assert.equal(await b.unlockVault("cafe\u0301 fictif du matin"), true);
});

const NEXT = "another fictional phrase";
const opens = async (cloud, passphrase) => {
  const fresh = browser(cloud);
  await fresh.reconcileVault();
  return fresh.unlockVault(passphrase);
};

test("changing the passphrase re-encrypts the vault and retires the old one", async () => {
  const { cloud, a } = await encryptedPair(), before = JSON.parse(cloud.stored()).state;
  assert.equal(await a.changeVaultPassphrase(PASS, NEXT), "changed");
  const after = JSON.parse(cloud.stored()).state;
  assert.notEqual(after.salt, before.salt);
  assert.notEqual(after.iv, before.iv);
  assert.doesNotMatch(cloud.requests.at(-1), /Fictional|fictional phrase|transactions/);
  assert.equal(await opens(cloud, PASS), false);
  assert.equal(await opens(cloud, NEXT), true);
  a.spend("Later");
  await a.syncVaultToCloud(true);
  assert.equal(a.dirty, false);
  assert.equal(await opens(cloud, NEXT), true);
});

test("a wrong, short or identical passphrase changes nothing", async () => {
  const { cloud, a } = await encryptedPair(), before = cloud.stored();
  assert.equal(await a.changeVaultPassphrase("not the right phrase", NEXT), "wrong");
  assert.equal(await a.changeVaultPassphrase(PASS, "too short"), "short");
  assert.equal(await a.changeVaultPassphrase(PASS, PASS), "same");
  assert.equal(cloud.stored(), before);
});

test("the passphrase cannot change over unsynced, locked, conflicting or unencrypted data", async () => {
  const { cloud, a } = await encryptedPair(), b = browser(cloud), before = cloud.stored();
  await b.reconcileVault();
  assert.equal(await b.changeVaultPassphrase(PASS, NEXT), "unsynced");
  assert.equal(cloud.stored(), before);

  await b.unlockVault(PASS);
  a.spend("A edit"); await a.syncVaultToCloud(true);
  const newer = cloud.stored();
  // b has not seen the edit from a.
  assert.equal(await b.changeVaultPassphrase(PASS, NEXT), "unsynced");
  assert.equal(cloud.stored(), newer);

  const plain = server(), c = browser(plain);
  await c.reconcileVault();
  assert.equal(await c.changeVaultPassphrase(PASS, NEXT), "unsynced");
});

test("an interrupted change says which passphrase works", async () => {
  for (const [fail, result, works, retired] of [["before", "unchanged", PASS, NEXT], ["after", "changed", NEXT, PASS]]) {
    const { cloud, a } = await encryptedPair();
    cloud.fail = fail;
    assert.equal(await a.changeVaultPassphrase(PASS, NEXT), result);
    cloud.fail = null;
    a.spend("Later");
    await a.syncVaultToCloud(true);
    assert.equal(a.dirty, false, fail);
    assert.equal(await opens(cloud, works), true, fail);
    assert.equal(await opens(cloud, retired), false, fail);
  }
});

test("a change with no answer at all is reported as unconfirmed and loses nothing", async () => {
  const { cloud, a } = await encryptedPair(), honest = cloud.fetch;
  let gone = false;
  cloud.fetch = async (path, init = {}) => {
    if (gone) throw new Error("offline");
    const res = await honest(path, init);
    if (init.method !== "PUT") return res;
    gone = true;
    throw new Error("lost answer");
  };
  assert.equal(await a.changeVaultPassphrase(PASS, NEXT), "unconfirmed");
  a.spend("Offline edit");
  cloud.fetch = honest;
  await a.syncVaultToCloud(true);
  await a.syncVaultToCloud(false);
  assert.equal(a.locked, true);
  assert.equal(await a.unlockVault(PASS), false);
  assert.equal(a.state.transactions.at(-1).merchant, "Offline edit");
  assert.equal(await a.unlockVault(NEXT), true);
});

test("another browser with pending edits locks, then decides after the new passphrase", async () => {
  const { cloud, a } = await encryptedPair(), b = browser(cloud, new Map(), false);
  await b.reconcileVault();
  await b.unlockVault(PASS);
  assert.equal(await a.changeVaultPassphrase(PASS, NEXT), "changed");
  const stored = cloud.stored();
  b.spend("B pending");
  await b.syncVaultToCloud(true);
  await b.syncVaultToCloud(false);
  assert.equal(cloud.stored(), stored);
  assert.equal(b.locked, true);
  assert.equal(await b.unlockVault(PASS), false);
  assert.equal(await b.unlockVault(NEXT), true);
  assert.equal(b.state.transactions.at(-1).merchant, "B pending");
  assert.equal(b.conflict, true);
  assert.equal(cloud.stored(), stored);
});
