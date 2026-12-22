import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker, { Vault } from "../src/index.js";

function fixture(legacy = null) {
  const db = new DatabaseSync(":memory:");
  const storage = {
    sql: { exec: (query, ...values) => db.prepare(query).all(...values.map(v =>
      v instanceof ArrayBuffer ? new Uint8Array(v) : v)) },
    transactionSync(fn) {
      db.exec("BEGIN");
      try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
    }
  };
  let queue = Promise.resolve();
  const ctx = { storage, blockConcurrencyWhile(fn) { return queue = queue.then(fn); } };
  const env = {
    REQUIRE_CF_ACCESS: "false",
    KOFFERS_VAULT: { get: async () => legacy, delete: async () => { legacy = null; } },
    VAULTS: { idFromName: name => name, get: () => new Vault(ctx, env) }
  };
  const send = (state, revision, reset = false) => {
    const headers = { Origin: "https://localhost", "X-Vault-User": "ignored" };
    if (revision) headers["If-Match"] = '"' + revision + '"';
    if (reset) headers["X-Vault-Reset"] = "1";
    return worker.fetch(new Request("https://localhost/api/vault", {
      method: state ? "PUT" : "GET", headers, body: JSON.stringify(state)
    }), env);
  };
  return { send, env, legacy: () => legacy };
}

const blank = { version: 2, transactions: [], accounts: [] };

test("K01 only one concurrent writer succeeds, even with identical client clocks", async () => {
  const { send } = fixture();
  const { revision } = await (await send()).json();
  const results = await Promise.all([10, 20].map(value => send({ ...blank, updatedAt: 1, value }, revision)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal((await send(blank)).status, 409);
  assert.equal((await send(blank, revision)).status, 409);
  const { data } = await (await send()).json();
  assert.equal(data.updatedBy, "local-dev@koffers.local");
  assert.ok([10, 20].includes(data.state.value));
});

test("K09 legacy KV import, multi-row UTF-8 round trip and revision-checked reset", async () => {
  const f = fixture({ state: { ...blank, value: 15 } });
  const first = await (await f.send()).json();
  assert.equal(first.data.state.value, 15);
  const large = { ...blank, text: "€".repeat(400000) };
  const saved = await (await f.send(large, first.revision)).json();
  assert.equal((await (await f.send()).json()).data.state.text, large.text);
  assert.equal((await f.send(blank, first.revision, true)).status, 409);
  assert.ok(f.legacy());
  assert.equal((await f.send(blank, saved.revision, true)).status, 200);
  assert.equal(f.legacy(), null);
  assert.deepEqual((await (await f.send()).json()).data.state, blank);
});

test("previews use only isolated SQLite, including on reset", async () => {
  const f = fixture({ state: { ...blank, value: 42 } });
  f.env.KOFFERS_PREVIEW = "true";
  const first = await (await f.send()).json();
  assert.equal(first.data, null);
  const write = await (await f.send({ ...blank, value: 7 }, first.revision)).json();
  assert.equal((await (await f.send()).json()).data.state.value, 7);
  assert.equal((await f.send(blank, write.revision, true)).status, 200);
  assert.equal(f.legacy().state.value, 42);
  delete f.env.KOFFERS_VAULT;
  assert.equal((await f.send()).status, 200);
  const get = path => worker.fetch(new Request("https://localhost/api/" + path), f.env);
  const status = await (await get("status")).json();
  assert.equal(status.preview, true);
  assert.equal(status.kvEnabled, true);
  assert.equal(status.enableBankingEnabled, false);
  assert.equal((await get("banking/aspsps")).status, 403);
  delete f.env.KOFFERS_PREVIEW;
  assert.equal((await f.send()).status, 503);
});

test("Wrangler preview keeps Access and the isolated vault without production bindings", async () => {
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  const preview = config.previews;
  assert.equal(preview.vars.REQUIRE_CF_ACCESS, "true");
  assert.equal(preview.vars.KOFFERS_PREVIEW, "true");
  assert.equal(preview.kv_namespaces, undefined);
  assert.equal(preview.ai, undefined);
  assert.equal(preview.migrations, undefined);
  assert.deepEqual(preview.durable_objects.bindings, [{ name: "VAULTS", class_name: "Vault" }]);
  assert.ok(config.migrations.some(m => m.new_sqlite_classes?.includes("Vault")));
  const res = await worker.fetch(new Request("https://localhost/api/status"), preview.vars);
  assert.equal(res.status, 503); // Missing preview AUD must fail closed.
});

test("dashboard HTML, scripts and styles must revalidate after deployment", async () => {
  const { env } = fixture();
  env.ASSETS = { fetch: () => new Response("asset", { headers: {
    "Cache-Control": "public, max-age=86400", ETag: '"version"'
  } }) };
  for (const path of ["/", "/app.js?v=test", "/styles.css?v=test"]) {
    const response = await worker.fetch(new Request("https://localhost" + path), env);
    assert.equal(response.headers.get("Cache-Control"), "private, no-cache, must-revalidate");
    assert.equal(response.headers.get("ETag"), '"version"');
  }
});

test("AI focus requires production Access and does not run on previews or local bypass", async () => {
  const { env } = fixture();
  let calls = 0;
  env.AI = { run() { calls++; } };
  for (const preview of ["true", "false"]) {
    const response = await worker.fetch(new Request("https://localhost/api/budget-focus", {
      method: "POST", headers: { Origin: "https://localhost" }, body: "{}"
    }), { ...env, KOFFERS_PREVIEW: preview });
    assert.equal(response.status, 403);
  }
  assert.equal(calls, 0);
});

test("AI focus accepts only consented enum signals and discards invented model output", async () => {
  const { prioritizeIdeas } = await import("../src/budgetFocus.js");
  const valid = { consent: true, goal: "save", signals: [
    { kind: "shortfall", priority: "high" }, { kind: "reserve", priority: "normal" }
  ] };
  let calls = 0, output = { kind: "shortfall", lens: "check" };
  const run = body => prioritizeIdeas({ json: async () => body }, { run: async (_, input) => {
    calls++;
    assert.deepEqual(JSON.parse(input.messages[1].content), { goal: valid.goal, signals: valid.signals });
    return { response: JSON.stringify(output) };
  } });
  for (const extra of [{ consent: false }, { merchant: "private" }, { goal: "free text" },
    { signals: [{ ...valid.signals[0], amount: 125 }] }, { signals: [] }]) {
    assert.equal((await run({ ...valid, ...extra })).status, 400);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await (await run(valid)).json(), output);
  for (output of [{ kind: "reserve", lens: "next" }, { kind: "unknown", lens: "check" },
    { kind: "shortfall", lens: "check", text: "untrusted" }]) {
    assert.equal((await run(valid)).status, 503);
  }
  output = null;
  assert.equal((await run(valid)).status, 503);
});

test("reset forgets the stored bank connections of this user only", async () => {
  const f = fixture(), mine = "eb_sessions:local-dev@koffers.local", other = "eb_sessions:other@example.org";
  const kv = new Map([[mine, [{ sessionId: "a" }]], [other, [{ sessionId: "b" }]]]);
  f.env.KOFFERS_VAULT = { get: async key => kv.get(key) ?? null, delete: async key => { kv.delete(key); } };
  const { revision } = await (await f.send()).json();
  const saved = await (await f.send({ ...blank, value: 1 }, revision)).json();
  assert.ok(kv.has(mine), "a normal save keeps the connections");
  assert.equal((await f.send(blank, revision, true)).status, 409);
  assert.ok(kv.has(mine), "a refused reset keeps the connections");
  assert.equal((await f.send(blank, saved.revision, true)).status, 200);
  assert.deepEqual([...kv.keys()], [other]);
});
