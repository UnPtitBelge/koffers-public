import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8");
const context = vm.createContext({ window: {} });
vm.runInContext(read("situation.js"), context);
const S = context.window.KoffersSituation;
const plain = value => JSON.parse(JSON.stringify(value));

// The real app closure, with browser storage stubbed.
function app(saved = null, fetch = async () => ({ ok: false })) {
  const context = vm.createContext({
    crypto, fetch,
    document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, confirm: () => true },
    localStorage: {
      getItem: key => key === "koffers_state_v2" ? saved : null,
      setItem: (_, value) => { saved = value; }, removeItem() {}
    },
    setTimeout: () => 1, clearTimeout() {}
  });
  vm.runInContext((read("situation.js") + read("app.js")).replace(/\}\)\(\);\s*$/, `
    renderAll = () => {}; showToast = () => {};
    globalThis.api = {
      get state() { return state; }, get conflict() { return conflict; },
      cloud(revision) { edgeStatus = { ok: true, kvEnabled: true }; base = revision; },
      hasMeaningfulState, saveState, reconcileVault, monthlyPlan, getCurrentMonthStats
    };
  })();`), context);
  return Object.assign(context.api, { saved: () => saved });
}

const shift = { id: "s1", date: "2026-03-10", minutes: 330, employer: "Café Test", rate: 13.5, student: true };

test("a vault from before the student view keeps every budget value", () => {
  const budget = { studies: "studying", tracking: "separate", studentHours: 9, hoursYtdPrior: 22, hoursQuota: 600, salary: 400 };
  const state = app(JSON.stringify({ version: 2, budget })).state;
  for (const [key, value] of Object.entries(budget)) assert.equal(state.budget[key], value);
  assert.deepEqual(plain(state.budget.shifts), []);
  assert.deepEqual(plain(state.budget.subscriptions), []);
  assert.equal(state.budget.officialHours, null);
  assert.equal(state.studiesAsked, false);
});

test("a vault holding only shifts, a balance or subscriptions is not empty", () => {
  for (const budget of [{ shifts: [shift] }, { officialHours: { date: "2026-03-01", remaining: 0 } },
    { subscriptions: [{ id: "a", name: "Music", cents: 1099, period: "month" }] }]) {
    const a = app(JSON.stringify({ version: 2, budget }));
    assert.equal(a.hasMeaningfulState(a.state), true, Object.keys(budget)[0]);
  }
});

test("malformed entries are dropped and valid ones survive a reload", () => {
  const budget = {
    shifts: [shift, null, { ...shift, id: "s2", minutes: 0 }, { ...shift, id: "s3", minutes: 1441 }, { ...shift, id: "s4", date: "2026-02-31" }],
    officialHours: { date: "2026-03-01", remaining: -4 },
    hoursOpening: { year: 2026, hours: 40 },
    subscriptions: [{ id: "a", name: "Music", cents: 1099, period: "month" }, { id: "b", name: "", cents: 5, period: "month" },
      { id: "c", name: "Cloud", cents: 1200, period: "week" }],
    dismissedCharges: ["key", 4]
  };
  const first = app(JSON.stringify({ version: 2, budget }));
  assert.deepEqual(plain(first.state.budget.shifts), [shift]);
  assert.equal(first.state.budget.officialHours, null);
  assert.deepEqual(plain(first.state.budget.hoursOpening), { year: 2026, hours: 40 });
  assert.deepEqual(first.state.budget.subscriptions.map(s => s.id).join(), "a");
  assert.deepEqual(plain(first.state.budget.dismissedCharges), ["key"]);
  first.saveState();
  assert.deepEqual(plain(app(first.saved()).state.budget), plain(first.state.budget));
});

test("a shift added on two devices raises a conflict and keeps the local one", async () => {
  const phone = { version: 2, budget: { shifts: [{ ...shift, id: "phone" }] } };
  const a = app(null, async () => Response.json({ revision: "new", data: { state: phone } }));
  a.cloud("old");
  a.state.budget.shifts.push({ ...shift, id: "laptop" });
  a.saveState();
  await a.reconcileVault();
  assert.equal(a.conflict, true);
  assert.equal(a.state.budget.shifts[0].id, "laptop");
});
