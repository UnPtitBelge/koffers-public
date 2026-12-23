import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/index.js";

const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const MINE = "eb_sessions:local-dev@koffers.local", OTHER = "eb_sessions:other@example.org";
const session = (id, bank, ...uids) => ({
  sessionId: id, aspsp: { name: bank, country: "BE" }, connectedAt: "2026-12-01T10:00:00.000Z",
  accounts: uids.map(uid => ({ uid, account_id: { iban: "BE00 FICTIONAL" }, name: "Jane Fictional" }))
});

// The real Worker, with a fictional Enable Banking. answers maps a session id to a status and error code.
function bankServer(t, { answers = {}, configured = true } = {}) {
  const kv = new Map([
    [MINE, JSON.stringify([session("s1", "Bank One", "u1", "u2"), session("s2", "Bank Two", "u3")])],
    [OTHER, JSON.stringify([session("s9", "Other Bank", "u9")])]
  ]);
  const env = {
    REQUIRE_CF_ACCESS: "false",
    ...(configured && {
      ENABLE_BANKING_APP_ID: "fictional-app", ENABLE_BANKING_PRIVATE_KEY: pem,
      ENABLE_BANKING_REDIRECT_URI: "http://localhost/api/banking/callback"
    }),
    KOFFERS_VAULT: {
      get: async (key, options) => kv.has(key) ? (options?.type === "json" ? JSON.parse(kv.get(key)) : kv.get(key)) : null,
      put: async (key, value) => { kv.set(key, value); },
      delete: async key => { kv.delete(key); }
    }
  };
  const closed = [], original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const id = String(url).split("/sessions/")[1];
    closed.push(init.method + " " + id);
    const [status, error] = answers[id] || [200];
    if (status === "offline") throw new Error("offline");
    return Response.json(error ? { message: "Private detail", code: status, error } : { message: "OK" }, { status });
  };
  t.after(() => { globalThis.fetch = original; });
  const send = (path, body) => worker.fetch(new Request("http://localhost" + path, {
    method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { Origin: "http://localhost" }
  }), env);
  return { kv, env, closed, send, ids: () => JSON.parse(kv.get(MINE) || "[]").map(s => s.sessionId) };
}

test("the connection list shows no bank account details", async t => {
  const { send } = bankServer(t);
  const res = await send("/api/banking/sessions"), text = await res.text();
  assert.deepEqual(JSON.parse(text).sessions, [
    { id: "s1", bank: "Bank One", connectedAt: "2026-12-01T10:00:00.000Z", uids: ["u1", "u2"] },
    { id: "s2", bank: "Bank Two", connectedAt: "2026-12-01T10:00:00.000Z", uids: ["u3"] }
  ]);
  assert.doesNotMatch(text, /Jane|BE00|Other Bank/);
});

test("disconnecting closes one connection at Enable Banking, then forgets it", async t => {
  const f = bankServer(t);
  const res = await f.send("/api/banking/disconnect", { id: "s1" });
  assert.equal(res.status, 200);
  assert.deepEqual(f.closed, ["DELETE s1"]);
  assert.deepEqual(f.ids(), ["s2"]);
  assert.deepEqual((await res.json()).sessions.map(s => s.id), ["s2"]);
});

test("a connection that ended earlier can be removed", async t => {
  for (const error of ["CLOSED_SESSION", "EXPIRED_SESSION", "REVOKED_SESSION", "SESSION_DOES_NOT_EXIST"]) {
    const f = bankServer(t, { answers: { s1: [400, error] } });
    assert.equal((await f.send("/api/banking/disconnect", { id: "s1" })).status, 200, error);
    assert.deepEqual(f.ids(), ["s2"], error);
  }
});

test("a connection stays listed when its end is not confirmed", async t => {
  for (const answer of [[500, "ASPSP_TIMEOUT"], [401, "UNAUTHORIZED_ACCESS"], [404, "OTHER"], ["offline"]]) {
    const f = bankServer(t, { answers: { s1: answer } });
    const res = await f.send("/api/banking/disconnect", { id: "s1" }), text = await res.text();
    assert.equal(res.status, 502, String(answer));
    assert.doesNotMatch(text, /Private detail/);
    assert.deepEqual(f.ids(), ["s1", "s2"], String(answer));
  }
  const off = bankServer(t, { configured: false });
  assert.equal((await off.send("/api/banking/disconnect", { id: "s1" })).status, 502);
  assert.deepEqual(off.ids(), ["s1", "s2"]);
});

test("nobody can disconnect another user's bank", async t => {
  const f = bankServer(t);
  for (const id of ["s9", "", null, { $ne: 1 }]) {
    assert.equal((await f.send("/api/banking/disconnect", { id })).status, 404);
  }
  assert.deepEqual(f.closed, []);
  assert.equal(JSON.parse(f.kv.get(OTHER)).length, 1);
});

test("disconnecting everything keeps only the connections that failed", async t => {
  const f = bankServer(t, { answers: { s2: [500, "ASPSP_ERROR"] } });
  const res = await f.send("/api/banking/disconnect", { all: true });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).failed, 1);
  assert.deepEqual(f.ids(), ["s2"]);
  assert.equal(JSON.parse(f.kv.get(OTHER)).length, 1);
});

test("a sync reads every page of a bank's history and keeps what it got when a page fails", async t => {
  const f = bankServer(t), asked = [];
  f.kv.set(MINE, JSON.stringify([session("s1", "Bank One", "u1", "u2", "u3")]));
  const pages = {
    u1: { "": [["a"], "k 1"], "k 1": [[], "k2"], k2: [["b"], null] },
    u2: { "": [["c"], "k1"], k1: null },
    u3: { "": [["d"], "again"], again: [["e"], "again"] }
  };
  globalThis.fetch = async url => {
    const { pathname, searchParams: query } = new URL(url), uid = pathname.split("/")[2];
    if (pathname.endsWith("/balances")) return Response.json({ balances: [] });
    asked.push({ uid, from: query.get("date_from"), key: query.get("continuation_key") || "" });
    const page = pages[uid][query.get("continuation_key") || ""];
    return page ? Response.json({ transactions: page[0].map(entry_reference => ({ entry_reference })), continuation_key: page[1] })
      : Response.json({ message: "Too many requests" }, { status: 429 });
  };
  const res = await f.send("/api/banking/sync", {});
  assert.equal(res.status, 200);
  const [one, two, three] = (await res.json()).accounts.map(a => a.transactions);
  const refs = r => r.transactions.map(x => x.entry_reference).join("");
  assert.deepEqual([refs(one), one.continuation_key], ["ab", null]);
  assert.deepEqual([refs(two), two.continuation_key], ["c", "k1"]);
  // A bank that never ends its history cannot keep the Worker busy.
  assert.deepEqual([asked.filter(a => a.uid === "u3").length, three.continuation_key], [20, "again"]);
  assert.deepEqual(asked.filter(a => a.uid === "u1").map(a => a.key), ["", "k 1", "k2"]);
  assert.equal(new Set(asked.map(a => a.from)).size, 1);
  assert.match(asked[0].from, /^\d{4}-\d\d-\d\d$/);

  pages.u1[""] = null;
  assert.equal((await f.send("/api/banking/sync", {})).status, 429);
});

// The production client. respond answers each request it makes.
function browser(respond, answers = []) {
  const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");
  const messages = [], questions = [], requests = [];
  const context = vm.createContext({
    crypto, TextEncoder, TextDecoder, atob, btoa, messages, setTimeout: () => 1, clearTimeout() {},
    fetch: async (path, init = {}) => { requests.push((init.method || "GET") + " " + path); return respond(path, init); },
    document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, confirm: text => { questions.push(text); return answers.shift() ?? true; } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
    renderAll = () => {}; showToast = text => messages.push(text);
    edgeStatus = { ok: true, kvEnabled: true, enableBankingEnabled: true };
    base = "r1";
    state.accounts = [{ id: "a", uid: "u1", balance: 5 }, { id: "b", uid: "u3" }, { id: "c", uid: "u2" }];
    state.transactions = [{ id: "t", accountId: "a", amount: -4 }];
    globalThis.api = { get state() { return state; }, get sessions() { return bankSessions; },
      set sessions(value) { bankSessions = value; }, resetVault, disconnectBank };
  })();`), context);
  context.api.sessions = [{ id: "s1", bank: "Bank One", uids: ["u1", "u2"] }, { id: "s2", bank: "Bank Two", uids: ["u3", "u2"] }];
  return Object.assign(context.api, { messages, questions, requests });
}

test("disconnecting in the app keeps accounts and transactions", async () => {
  const b = browser(() => Response.json({ ok: true, failed: 0, sessions: [{ id: "s2", bank: "Bank Two", uids: ["u3", "u2"] }] }));
  await b.disconnectBank("s1");
  assert.match(b.questions[0], /Bank One/);
  assert.equal(b.state.transactions.length, 1);
  assert.equal(b.state.accounts[0].balance, 5);
  // u2 is still reachable through the other connection.
  assert.deepEqual([...b.state.accounts.map(a => a.uid)], [undefined, "u3", "u2"]);
  assert.deepEqual([...b.sessions.map(s => s.id)], ["s2"]);
});

test("the app never announces a disconnection that failed", async () => {
  for (const respond of [() => Response.json({ failed: 1, sessions: null }, { status: 502 }), () => { throw new Error("offline"); }]) {
    const b = browser(respond);
    await b.disconnectBank("s1");
    assert.match(b.messages.at(-1), /not confirmed/);
    assert.equal(b.sessions.length, 2);
    assert.equal(b.state.accounts[0].uid, "u1");
  }
});

test("a reset closes bank access first and asks before leaving any open", async () => {
  const reply = failed => (path) => path === "/api/vault"
    ? Response.json({ ok: true, revision: "r2" })
    : Response.json({ failed, sessions: [] }, { status: failed ? 502 : 200 });
  const ok = browser(reply(0));
  await ok.resetVault();
  assert.deepEqual(ok.requests, ["POST /api/banking/disconnect", "PUT /api/vault"]);
  assert.equal(ok.questions.length, 1);
  assert.equal(ok.state.accounts.length, 0);

  const kept = browser(reply(1), [true, false]);
  await kept.resetVault();
  assert.deepEqual(kept.requests, ["POST /api/banking/disconnect"]);
  assert.equal(kept.state.accounts.length, 3);

  const forced = browser(reply(1), [true, true]);
  await forced.resetVault();
  assert.equal(forced.state.accounts.length, 0);
});
