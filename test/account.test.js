import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = file => readFileSync(new URL("../public/" + file, import.meta.url), "utf8");
const KEY = "koffers_state_v2", LOGOUT = "/cdn-cgi/access/logout";

function browser({ setup = "", revision = "r1", answer = true, fail = false } = {}) {
  const local = new Map([[KEY, "{}"], ["koffers_scope", "all"], ["koffers_lang", "en"], ["koffers_vault_encrypted", "1"]]);
  const messages = [], questions = [], visited = [], deleted = [], requests = [];
  const context = vm.createContext({
    crypto, TextEncoder, TextDecoder, atob, btoa, messages, setTimeout: () => 1, clearTimeout() {},
    fetch: async (path, init = {}) => {
      requests.push((init.method || "GET") + " " + path);
      if (fail) throw new Error("offline");
      return Response.json({ data: { state: {} }, revision });
    },
    indexedDB: { open() {
      const open = { result: { close() {}, transaction() {
        const tx = { objectStore: () => ({ delete: key => { deleted.push(key); return {}; } }) };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      } } };
      queueMicrotask(() => open.onsuccess());
      return open;
    } },
    document: { getElementById: () => null, addEventListener() {} },
    location: { assign: to => visited.push(to), replace: to => visited.push(to) },
    window: { addEventListener() {}, confirm: text => { questions.push(text); return answer; } },
    localStorage: { getItem: k => local.get(k) ?? null, setItem: (k, v) => local.set(k, v), removeItem: k => local.delete(k) }
  });
  vm.runInContext((read("situation.js") + read("app.js")).replace(/\}\)\(\);\s*$/, `
    renderAll = () => {}; showToast = text => messages.push(text);
    edgeStatus = { ok: true, kvEnabled: true, authMode: "cf-access" };
    base = "r1"; syncDirty = false;
    state.transactions = [{ id: "t", merchant: "Fictional Bakery", amount: -4 }];
    ${setup}
    globalThis.api = { get state() { return state; }, saveState, persistLocal, flushCloudSyncOnExit, syncVaultToCloud, signOut, eraseBrowser };
  })();`), context);
  return Object.assign(context.api, { local, messages, questions, visited, deleted, requests });
}

test("erasing this browser removes its data and key, then signs out", async () => {
  const b = browser();
  await b.eraseBrowser();
  assert.deepEqual([...b.local.keys()], ["koffers_lang"]);
  assert.deepEqual(b.deleted, ["vault"]);
  assert.equal(b.state.transactions.length, 0);
  assert.deepEqual(b.visited, [LOGOUT]);
  assert.deepEqual(b.requests, ["GET /api/vault"]); // The online vault is only read.
  b.persistLocal();
  b.saveState();
  b.flushCloudSyncOnExit();
  await b.syncVaultToCloud(true);
  assert.equal(b.requests.length, 1, "an empty vault must never be uploaded");
  assert.equal(b.local.has(KEY), false, "nothing may be written back while the page closes");
});

test("erasing is refused while this browser holds the only copy of something", async () => {
  const cases = {
    "pending edits": { setup: "syncDirty = true;" },
    "a conflict": { setup: "conflict = true;" },
    "a running sync": { setup: "syncInFlight = true;" },
    "data never uploaded": { setup: "base = null;" },
    "locked with data never uploaded": { setup: "base = null; locked = { revision: 'r1', envelope: {} };" },
    "local storage only": { setup: "edgeStatus.kvEnabled = false;" },
    "no server": { setup: "edgeStatus.ok = false;" },
    "edits pending in another tab": { setup: `localStorage.setItem("${KEY}", '{"_sync":{"pending":true}}');` },
    "an online copy that changed": { revision: "r2" },
    "an unreachable server": { fail: true }
  };
  for (const [name, options] of Object.entries(cases)) {
    const b = browser(options);
    await b.eraseBrowser();
    assert.ok(b.local.has(KEY), name);
    assert.deepEqual([b.state.transactions.length, b.visited.length, b.deleted.length], [1, 0, 0], name);
    assert.equal(b.messages.length, 1, name);
  }
});

test("a locked browser without its own edits can be erased", async () => {
  const b = browser({ setup: "base = null; state.transactions = []; locked = { revision: 'r1', envelope: {} };" });
  await b.eraseBrowser();
  assert.equal(b.local.has(KEY), false);
  assert.deepEqual(b.visited, [LOGOUT]);
});

test("cancelling keeps everything", async () => {
  const b = browser({ answer: false });
  await b.eraseBrowser();
  b.signOut();
  assert.equal(b.questions.length, 2);
  assert.ok(b.local.has(KEY));
  assert.deepEqual(b.visited, []);
});

test("signing out warns about the readable copy and keeps it", () => {
  const b = browser();
  b.signOut();
  assert.match(b.questions[0], /readable copy/);
  assert.ok(b.local.has(KEY));
  assert.deepEqual(b.visited, [LOGOUT]);
});

test("security and backups live on the account page, banks stay on theirs", () => {
  const html = read("index.html");
  const section = id => html.slice(html.indexOf(`id="view-${id}"`)).split("</section>")[0];
  for (const id of ["vaultEncryption", "btnExportEncrypted", "btnImportEncrypted", "openGuide", "btnResetVault", "btnSignOut", "btnErase"]) {
    assert.ok(section("account").includes(`id="${id}"`), id);
    assert.equal(html.split(`id="${id}"`).length, 2, id + " must exist once");
  }
  for (const id of ["bankAccounts", "bankSessions", "bankDirectory", "csvFileInput"]) assert.ok(section("banks").includes(`id="${id}"`), id);
  assert.match(html, /<button[^>]*data-view="account"/);
});
