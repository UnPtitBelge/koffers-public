import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");
const passphrase = "correct horse";

function app() {
  const messages = [];
  let file = null;
  const context = vm.createContext({
    crypto, TextEncoder, TextDecoder, atob, btoa, Uint8Array,
    Blob: class { constructor(parts) { file = parts.join(""); } },
    URL: { createObjectURL: () => "blob:test" },
    document: {
      getElementById: id => id === "vaultPassphrase" ? { value: passphrase } : null,
      createElement: () => ({ click() {} }), addEventListener() {}
    },
    window: { addEventListener() {}, confirm: () => true },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout() {}, clearTimeout() {}
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
    renderAll = () => {}; saveState = () => {};
    showToast = msg => messages.push(msg);
    globalThis.api = { get state() { return state; }, exportEncryptedBackup, importEncryptedBackup };
    var messages = [];
    globalThis.messages = messages;
  })();`), context);
  return {
    get state() { return context.api.state; }, messages: context.messages,
    save: async () => { await context.api.exportEncryptedBackup(); return file; },
    restore: text => context.api.importEncryptedBackup({ text: async () => text })
  };
}

const b64 = bytes => Buffer.from(bytes).toString("base64");
async function derive(salt, iterations, usage) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, [usage]);
}

test("new backups derive their key with 600,000 iterations", async () => {
  const a = app();
  a.state.budget.salary = 1234;
  const saved = JSON.parse(await a.save());
  assert.equal(saved.format, "koffers-aes256gcm-v3");
  const bytes = text => Buffer.from(text, "base64");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(saved.iv) },
    await derive(bytes(saved.salt), 600000, "decrypt"), bytes(saved.ciphertext));
  assert.equal(JSON.parse(new TextDecoder().decode(plain)).budget.salary, 1234);
});

test("backups made before the change can still be restored", async () => {
  const a = app(), state = JSON.parse(JSON.stringify(a.state));
  state.budget.salary = 987;
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv },
    await derive(salt, 210000, "encrypt"), new TextEncoder().encode(JSON.stringify(state)));
  await a.restore(JSON.stringify({ format: "koffers-aes256gcm-v2", salt: b64(salt), iv: b64(iv), ciphertext: b64(cipher) }));
  assert.deepEqual([...a.messages], ["Encrypted backup restored."]);
  assert.equal(a.state.budget.salary, 987);
});

test("a backup with years of transactions can be saved and restored", async () => {
  const a = app();
  for (let i = 0; i < 8000; i++) {
    a.state.transactions.push({ id: "tx-" + i, date: "2026-12-01", merchant: "Café fictif " + i, amount: -4.5, category: "Dining & Cafés" });
  }
  const saved = await a.save(), b = app();
  await b.restore(saved);
  assert.equal(b.state.transactions.length, 8000);
  assert.equal(b.state.transactions[7999].merchant, "Café fictif 7999");
});

test("an encrypted backup restores shifts, the official balance, subscriptions and goals", async () => {
  const a = app(), kept = {
    shifts: [{ id: "s1", date: "2026-03-10", minutes: 330, employer: "Café Test", rate: 13.5, student: true }],
    officialHours: { date: "2026-03-12", remaining: 400 },
    subscriptions: [{ id: "a", name: "Music", cents: 1099, period: "month", nextDate: "", merchant: "", accountId: "", cancelledOn: "" }],
    goals: [{ id: "goal", name: "Trip", target: 900, saved: 100, by: "2027-05-01", hold: true },
      { id: "g2", name: "Laptop", target: 800, saved: 0, accountId: "acc", since: "2026-03-01" }]
  };
  kept.incomeDay = 25;
  Object.assign(a.state.budget, kept);
  const advice = { allowed: true, entries: [{ id: "h1", date: "2026-03-12", version: 1, scope: "personal", kind: "limit",
    subject: "Groceries", cents: 4300, decision: "refused" }] };
  a.state.advice = advice;
  a.state.categories = ["Pets"];
  a.state.rules = [{ keyword: "toutou", category: "Pets", learned: true }];
  a.state.refusals = [{ key: "toutou salon", category: "Pets" }];
  a.state.budget.envelopes.Pets = 25;
  const saved = await a.save(), b = app();
  await b.restore(saved);
  for (const [key, value] of Object.entries(kept)) assert.deepEqual(JSON.parse(JSON.stringify(b.state.budget[key])), value);
  assert.deepEqual(JSON.parse(JSON.stringify(b.state.advice)), advice);
  assert.deepEqual([...b.state.categories], ["Pets"]);
  assert.deepEqual(JSON.parse(JSON.stringify(b.state.rules)), a.state.rules);
  assert.deepEqual(JSON.parse(JSON.stringify(b.state.refusals)), [{ key: "toutou salon", category: "Pets" }]);
  assert.equal(b.state.budget.envelopes.Pets, 25);
});

test("a backup holding an own insurance category restores it as the built-in one", async () => {
  const a = app();
  a.state.categories = ["Assurances"];
  a.state.transactions = [{ id: "1", date: "2026-12-01", merchant: "Zyxwv", amount: -50, category: "Assurances" }];
  a.state.rules = [{ keyword: "zyxwv", category: "Assurances", learned: true }];
  a.state.budget.envelopes.Assurances = 60;
  const saved = await a.save(), b = app();
  await b.restore(saved);
  assert.deepEqual([[...b.state.categories], b.state.transactions[0].category, b.state.rules[0].category, b.state.budget.envelopes.Insurance],
    [[], "Insurance", "Insurance", 60]);
});

test("an encrypted backup keeps what to set aside and moves an own business category", async () => {
  const a = app();
  a.state.budget.setAside = { vat: 21, share: 30, accountId: "s" };
  a.state.categories = ["Frais pro"];
  a.state.transactions = [{ id: "1", date: "2026-12-01", merchant: "Zyxwv", amount: -50, category: "Frais pro" }];
  const saved = await a.save(), b = app();
  await b.restore(saved);
  assert.deepEqual(JSON.parse(JSON.stringify([b.state.budget.setAside, b.state.categories, b.state.transactions[0].category, b.state.transactions[0].isTransfer])),
    [{ vat: 21, share: 30, accountId: "s" }, [], "Business expenses", true]);
});
