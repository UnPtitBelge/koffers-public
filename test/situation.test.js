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
      hasMeaningfulState, shiftListHtml, studentHoursUsed, budgetIdeas, spendingHistory, saveState, reconcileVault, monthlyPlan, getCurrentMonthStats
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

const worked = (date, hours, more = {}) => ({ id: date + hours, date, minutes: hours * 60, employer: "Café Test", rate: 10, student: true, ...more });
const hours = (budget, today = "2026-06-15") =>
  S.hoursSummary({ studies: "studying", tracking: "shifts", hoursQuota: 650, ...S.cleanSituation(budget), ...budget }, today);

test("without an official balance the quota minus the user's own count is the main figure", () => {
  const h = hours({ shifts: [worked("2026-05-02", 8), worked("2026-06-03", 5.5)], hoursOpening: { year: 2026, hours: 100 } });
  assert.equal(h.source, "count");
  assert.equal(h.left, 536.5);
  assert.equal(h.loggedMinutes, 113.5 * 60);
  assert.equal(h.monthMinutes, 330);
  assert.equal(h.payCents, 5500);
  assert.equal(h.gap, null);
  assert.equal(h.stale, false);
});

test("the official balance leads and later shifts are never subtracted from it", () => {
  const h = hours({ officialHours: { date: "2026-06-01", remaining: 500 }, shifts: [worked("2026-06-03", 8)] });
  assert.deepEqual([h.source, h.left, h.date], ["official", 500, "2026-06-01"]);
  assert.equal(h.gap, 142);
  assert.equal(h.stale, false);
});

test("a balance over 30 days old asks for a new check only after a student shift", () => {
  const officialHours = { date: "2026-05-15", remaining: 500 };
  assert.equal(hours({ officialHours, shifts: [worked("2026-05-20", 4)] }, "2026-06-14").stale, false);
  assert.equal(hours({ officialHours, shifts: [worked("2026-05-20", 4)] }).stale, true);
  assert.equal(hours({ officialHours, shifts: [worked("2026-05-20", 4, { student: false })] }).stale, false);
  assert.equal(hours({ officialHours }).stale, false);
});

test("a new year resets shifts, hours already worked and the official balance", () => {
  const h = hours({ shifts: [worked("2025-12-31", 8), worked("2026-01-01", 3)],
    hoursOpening: { year: 2025, hours: 300 }, officialHours: { date: "2025-12-30", remaining: 12 } }, "2026-01-01");
  assert.deepEqual([h.source, h.left, h.monthMinutes], ["count", 647, 180]);
});

test("other work counts in the month but not in the quota, and missing pay is reported", () => {
  const h = hours({ shifts: [worked("2026-06-01", 4), worked("2026-06-02", 6, { student: false }), worked("2026-06-03", 2, { rate: null })] });
  assert.deepEqual([h.left, h.monthMinutes, h.payCents, h.unpaid], [644, 720, 10000, 1]);
});

test("a balance of zero, or above the quota, stays readable", () => {
  assert.deepEqual([0, 700].map(remaining => {
    const h = hours({ officialHours: { date: "2026-06-01", remaining } });
    return [h.left, h.used];
  }), [[0, 650], [700, 0]]);
});

test("hours are only summarised for people who follow them", () => {
  assert.equal(hours({ tracking: "off" }), null);
  assert.equal(hours({ studies: "notStudying" }), null);
});

test("moving an older tracker to shifts never counts its hours twice", () => {
  for (const old of [{ tracking: "hourly", hoursMonth: 20, hoursYtdPrior: 100 }, { tracking: "separate", studentHours: 20, hoursYtdPrior: 100 }]) {
    const a = app(JSON.stringify({ version: 2, budget: { studies: "studying", hourlyRate: 10, ...old } }));
    const before = a.studentHoursUsed(a.state.budget), income = a.monthlyPlan().totalIncome;
    assert.equal(before, 120);
    a.state.budget = S.startShifts(a.state.budget, before, 2026);
    a.state.budget.shifts.push(worked("2026-06-03", 5));
    assert.equal(S.hoursSummary(a.state.budget, "2026-06-15").used, 125);
    assert.equal(a.monthlyPlan().totalIncome, income);
  }
});

test("the quota warning follows the official balance", () => {
  const a = app(JSON.stringify({ version: 2, budget: { studies: "studying", tracking: "shifts", survivalBaseline: 1, salary: 900 } }));
  const kinds = () => a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory()).map(i => i.kind);
  assert.ok(!kinds().includes("hours"));
  a.state.budget.officialHours = { date: new Date().toISOString().slice(0, 4) + "-01-01", remaining: 100 };
  assert.ok(kinds().includes("hours"));
});

const entry = (more = {}) => S.readShift({ date: "2026-06-03", hours: "5", minutes: "30", employer: " Café  Test ", rate: "12,50", student: true, ...more }, "2026-06-15");

test("a shift accepts hours, minutes and a pay written with a comma", () => {
  assert.deepEqual(plain(entry()), { shift: { date: "2026-06-03", minutes: 330, employer: "Café Test", rate: 12.5, student: true } });
  assert.equal(entry({ hours: "7,5", minutes: "" }).shift.minutes, 450);
  assert.equal(entry({ rate: "" }).shift.rate, null);
  assert.equal(entry({ hours: "24", minutes: "0" }).shift.minutes, 1440);
});

test("impossible shifts are refused with the field to correct", () => {
  for (const [change, error] of [[{ hours: "0", minutes: "0" }, "duration"], [{ hours: "-2" }, "duration"], [{ hours: "24", minutes: "1" }, "duration"],
    [{ hours: "abc" }, "duration"], [{ date: "2026-06-16" }, "date"], [{ date: "" }, "date"], [{ rate: "ten" }, "rate"], [{ rate: "-3" }, "rate"]]) {
    assert.deepEqual(plain(entry(change)), { error }, JSON.stringify(change));
  }
});

test("an identical shift is noticed, except when editing that same shift", () => {
  const one = { ...worked("2026-06-03", 5), id: "a" };
  assert.equal(S.sameShift([one], { ...one, id: "", employer: "café test" }), true);
  assert.equal(S.sameShift([one], one), false);
  assert.equal(S.sameShift([one], { ...one, id: "", minutes: 200 }), false);
});

test("a balance is read with a comma, and refuses text or a future date", () => {
  assert.deepEqual(plain(S.readBalance({ remaining: "238,5", date: "2026-06-12" }, "2026-06-15")), { balance: { date: "2026-06-12", remaining: 238.5 } });
  assert.deepEqual(plain(S.readBalance({ remaining: "", date: "2026-06-12" }, "2026-06-15")), { error: "remaining" });
  assert.deepEqual(plain(S.readBalance({ remaining: "5", date: "2026-07-01" }, "2026-06-15")), { error: "date" });
});

test("the shift list shows an employer's name as text and survives being emptied", () => {
  const a = app();
  const html = a.shiftListHtml([worked("2026-06-03", 5, { employer: "<img src=x onerror=1>" })]);
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img"));
  assert.ok(a.shiftListHtml([]).length > 0);
  assert.equal(hours({ shifts: [] }).left, 650);
});
