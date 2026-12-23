import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { classifyLocal } from "../src/categorizer.js";

const read = f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8");
const context = vm.createContext({ window: {} });
vm.runInContext(read("situation.js"), context);
const S = context.window.KoffersSituation;
const plain = value => JSON.parse(JSON.stringify(value));

// The real app closure, with browser storage stubbed.
function app(saved = null, fetch = async () => ({ ok: false }), now = null, elements = null) {
  let start;
  const clicks = [], confirms = [], toasts = [];
  const context = vm.createContext({
    toasts, crypto, fetch, URLSearchParams, AbortController, Option: class {},
    document: {
      getElementById: id => elements && elements[id], querySelectorAll: () => [], querySelector: () => ({}),
      addEventListener(name, fn) { if (name === "DOMContentLoaded") start = fn; else if (name === "click") clicks.push(fn); }
    },
    window: { addEventListener() {}, confirm: message => confirms.push(message) > 0 && !context.cancel, scrollTo() {}, location: { search: "" } },
    localStorage: {
      getItem: key => key === "koffers_state_v2" ? saved : null,
      setItem: (_, value) => { saved = value; }, removeItem() {}
    },
    setTimeout: () => 1, clearTimeout() {}
  });
  if (now) vm.runInContext(`Date = class extends Date { constructor(...a) { super(...(a.length ? a : ["${now}T12:00:00Z"])); } };`, context);
  vm.runInContext((read("situation.js") + read("app.js")).replace(/\}\)\(\);\s*$/, `
    const realRenderAll = renderAll; renderAll = () => {}; showToast = message => toasts.push(message);
    globalThis.api = {
      get state() { return state; }, get conflict() { return conflict; },
      cloud(revision) { edgeStatus = { ok: true, kvEnabled: true }; base = revision; },
      hasMeaningfulState, flexibleScenario, limitsFor, setLimit, renderBudget, renderOverview, guideSteps, applyGuideBudget, setScope(scope) { activeScope = scope; }, investedThisMonth, topCategories, personalPayments, subscriptionState, subscriptionListHtml, shiftListHtml, studentHoursUsed, selfEmployment, selfEmploymentHtml, budgetIdeas, spendingHistory, saveState, reconcileVault, monthlyPlan, getCurrentMonthStats, prepareCsv, commitCsv, mergeEnableBankingPayload, renderPlans, renderTransactions, renderIdeas, renderInvestments, ideaSignals, useRealRenderAll() { renderAll = realRenderAll; }
    };
  })();`), context);
  if (elements) start();
  // Clicks handled for the whole page.
  const click = dataset => clicks.forEach(fn => fn({ target: { closest: selector =>
    Object.keys(dataset).some(key => selector.includes("data-" + key.replace(/[A-Z]/g, c => "-" + c.toLowerCase()))) ? { dataset } : null } }));
  return Object.assign(context.api, { saved: () => saved, click, confirms, toasts, cancel() { context.cancel = true; } });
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

const sub = (more = {}) => ({ id: "a", name: "Music", cents: 1099, period: "month", nextDate: "", merchant: "Music BV", accountId: "", cancelledOn: "", ...more });
const paid = (date, cents = 1099, merchant = "Music BV") => ({ date, cents, merchant });
const subs = (subscriptions, payments = [], candidates = [], today = "2026-06-15", dismissedCharges = []) =>
  S.subscriptionSummary({ subscriptions, dismissedCharges }, payments, candidates, today);

test("totals add monthly amounts and a twelfth of yearly ones, without cancelled subscriptions", () => {
  const s = subs([sub(), sub({ id: "b", name: "Cloud", cents: 2400, period: "year" }), sub({ id: "c", name: "Gym", cents: 3000, cancelledOn: "2026-01-01" })]);
  assert.deepEqual([s.monthlyCents, s.yearlyCents], [1299, 15588]);
});

test("the next date follows the last payment and stays inside short months", () => {
  const next = (payments, today, more) => subs([sub(more)], payments, [], today).next?.date;
  assert.equal(next([paid("2026-05-28")], "2026-06-15"), "2026-06-28");
  assert.equal(next([paid("2026-01-31")], "2026-02-10"), "2026-02-28");
  assert.equal(next([paid("2026-01-31"), paid("2026-02-28")], "2026-03-10"), "2026-03-31");
  assert.equal(next([paid("2024-02-29", 1099)], "2025-01-10", { period: "year" }), "2025-02-28");
  assert.equal(next([paid("2026-04-10")], "2026-06-15"), "2026-07-10");
  assert.equal(next([], "2026-06-15"), undefined);
  assert.equal(next([], "2026-06-15", { nextDate: "2026-07-03" }), "2026-07-03");
  assert.equal(next([], "2026-08-15", { nextDate: "2026-07-31" }), "2026-08-31");
});

test("a price change of up to 20% is offered and never applied silently", () => {
  const list = [sub()];
  assert.deepEqual(plain(subs(list, [paid("2026-05-28"), paid("2026-06-12", 1199)]).changed), [{ id: "a", cents: 1199 }]);
  assert.equal(list[0].cents, 1099);
  assert.deepEqual(plain(subs(list, [paid("2026-06-12", 1400)]).changed), []);
});

test("a charge after cancellation is flagged, an earlier one is not", () => {
  const list = [sub({ cancelledOn: "2026-06-01" })];
  assert.deepEqual(plain(subs(list, [paid("2026-06-10")]).chargedAfterCancel), [{ id: "a", name: "Music", date: "2026-06-10", cents: 1099 }]);
  assert.equal(subs(list, [paid("2026-05-28")]).chargedAfterCancel.length, 0);
});

test("a double or late payment never changes the total", () => {
  const s = subs([sub()], [paid("2026-06-02"), paid("2026-06-02"), paid("2026-04-02")]);
  assert.equal(s.monthlyCents, 1099);
  assert.equal(s.next.date, "2026-07-02");
});

test("dismissed or confirmed charges are not offered again, but a new amount is", () => {
  const found = [{ merchant: "Music BV", cents: 1099 }, { merchant: "Rent", cents: 40000 }, { merchant: "Video", cents: 899 }];
  const names = (dismissed, candidates = found) => subs([sub()], [], candidates, "2026-06-15", dismissed).toConfirm.map(c => c.merchant).join();
  assert.equal(names([]), "Rent,Video");
  assert.equal(names([S.chargeKey("rent", 40000)]), "Video");
  assert.equal(names([S.chargeKey("Rent", 40000)], [{ merchant: "Rent", cents: 41000 }]), "Rent");
});

test("a subscription form accepts a comma and refuses an empty name or amount", () => {
  const form = { name: " Music ", amount: "10,99", period: "month", nextDate: "" };
  assert.deepEqual(plain(S.readSubscription(form)), { subscription: { name: "Music", cents: 1099, period: "month", nextDate: "" } });
  assert.equal(S.readSubscription({ ...form, name: " " }).error, "name");
  assert.equal(S.readSubscription({ ...form, amount: "0" }).error, "amount");
  assert.equal(S.readSubscription({ ...form, amount: "x" }).error, "amount");
});

test("real monthly charges become candidates and confirming them leaves the budget unchanged", () => {
  const a = app(JSON.stringify({ version: 2, budget: { salary: 900, survivalBaseline: 400 } }));
  const today = new Date();
  for (let back = 0; back < 4; back++) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
    a.state.transactions.push({ id: "t" + back, date, account: "A", accountId: "x", amount: -10.99, merchant: "Music BV", category: "Subscriptions", ownership: "personal" });
  }
  const before = plain([a.monthlyPlan(), a.getCurrentMonthStats()]);
  const [found] = a.subscriptionState().toConfirm;
  assert.deepEqual([found.merchant, found.cents], ["Music BV", 1099]);
  a.state.budget.subscriptions.push(sub());
  assert.equal(a.subscriptionState().toConfirm.length, 0);
  assert.equal(a.subscriptionState().monthlyCents, 1099);
  assert.deepEqual(plain([a.monthlyPlan(), a.getCurrentMonthStats()]), before);
});

test("a charge after cancellation becomes a priority", () => {
  const a = app(JSON.stringify({ version: 2, budget: { salary: 900, survivalBaseline: 400 } }));
  const day = offset => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
  a.state.transactions.push({ id: "t", date: day(2), account: "A", amount: -10.99, merchant: "Music BV", category: "Subscriptions", ownership: "personal" });
  a.state.budget.subscriptions.push(sub({ cancelledOn: day(10) }));
  const idea = a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory()).find(i => i.kind === "recurring");
  assert.equal(idea?.priority, 4);
  assert.match(idea.title, /cancel/i);
});

const TODAY_ORDER = "networth,month,history,accounts,priorities,recent";
const blocks = (budget = {}, scope = "personal", subscriptions = false, more = {}) =>
  S.overviewBlocks({ guide: "hidden", studiesAsked: true, holdings: [], ...more, budget: { studies: "studying", tracking: "off", ...budget } }, scope, { subscriptions, invests: false }).join();

test("a student sees the month, hours, subscriptions and investments before net worth", () => {
  assert.equal(blocks({ tracking: "shifts" }, "personal", true, { holdings: [{}] }),
    "month,hours,subscriptions,investments,priorities,accounts,recent,networth,history");
  assert.equal(blocks(), "month,subscriptions,priorities,accounts,recent,networth,history");
  assert.equal(blocks({ tracking: "shifts", independent: 500 }), "month,hours,subscriptions,priorities,accounts,recent,networth,history");
  assert.ok(blocks({ tracking: "separate" }).includes("hours"));
});

test("people who are not described and other account views keep today's order", () => {
  assert.equal(blocks({ studies: "notStudying" }), TODAY_ORDER);
  assert.equal(blocks({ studies: "notStudying" }, "personal", true), "networth,month,history,accounts,priorities,subscriptions,recent");
  assert.equal(blocks({ studies: "unspecified" }), TODAY_ORDER);
  for (const scope of ["my_share", "shared", "all"]) {
    assert.equal(blocks({ tracking: "shifts" }, scope, true), TODAY_ORDER);
    assert.equal(overview({ studies: "studying", tracking: "shifts", salary: 900 }, { scope, subscriptions: true }), TODAY_ORDER);
  }
});

const overview = (budget, { scope = "personal", subscriptions = false, holdings = [] } = {}) => {
  const a = app();
  const full = { ...a.state.budget, ...budget };
  return S.overviewBlocks({ guide: "hidden", studiesAsked: true, holdings, budget: full }, scope,
    { subscriptions, invests: false, income: a.monthlyPlan(full).sources.length > 0 }).join();
};

test("students and anyone with an income share one order, and the blocks depend on what they have", () => {
  const tail = "priorities,accounts,recent,networth,history";
  assert.equal(overview({ studies: "studying", tracking: "off" }), "month,subscriptions," + tail);
  assert.equal(overview({ studies: "studying", tracking: "shifts", hourlyRate: 14, hoursMonth: 20 }), "month,hours,income,subscriptions," + tail);
  assert.equal(overview({ studies: "notStudying", salary: 2200 }), "month,income," + tail);
  assert.equal(overview({ studies: "notStudying", salary: 2200 }, { subscriptions: true, holdings: [{}] }),
    "month,income,subscriptions,investments," + tail);
  assert.equal(overview({ studies: "notStudying", independent: 1500 }), "month,income," + tail);
  assert.equal(overview({ studies: "unspecified", fixedSupport: 600 }), "month,income," + tail);
  assert.equal(overview({ studies: "notStudying", hourlyRate: 14, hoursMonth: 0 }), TODAY_ORDER);
});

test("the study question appears once, and never over a new or unfinished guide", () => {
  const ask = more => blocks({ studies: "unspecified" }, "personal", false, { studiesAsked: false, ...more }).startsWith("studies,");
  assert.equal(ask({}), true);
  assert.equal(ask({ studiesAsked: true }), false);
  assert.equal(ask({ guide: "new" }), false);
  assert.equal(ask({ guide: "later", guideStep: "income" }), false);
  assert.equal(blocks({}, "personal", false, { studiesAsked: false }).includes("studies"), false);
});

test("older trackers show their total in the hours block", () => {
  const h = S.hoursSummary({ studies: "studying", tracking: "separate", studentHours: 20, hoursYtdPrior: 100, hoursQuota: 650 }, "2026-06-15");
  assert.deepEqual([h.left, h.loggedMinutes, h.monthMinutes, h.source], [530, 7200, 1200, "count"]);
});

test("invested this month and top categories use personal payments of this month only", () => {
  const a = app(JSON.stringify({ version: 2 })), date = new Date().toISOString().slice(0, 8) + "01";
  const pay = (amount, category, more) => a.state.transactions.push({ id: String(Math.random()), date, amount, category, merchant: "X", ownership: "personal", ...more });
  pay(-50, "Savings & Investing"); pay(-9, "Savings & Investing", { ownership: "shared" }); pay(-7, "Savings & Investing", { date: "2020-01-01" });
  pay(-30, "Groceries"); pay(-80, "Shopping"); pay(-10, "Travel"); pay(-5, "Healthcare");
  assert.equal(a.investedThisMonth(), 50);
  assert.deepEqual(plain(a.topCategories(a.getCurrentMonthStats())), [["Shopping", 80], ["Groceries", 30], ["Travel", 10]]);
});

test("the guide offers hours tracking to a student without any income source", () => {
  const a = app(), answers = { studies: "studying", trackHours: true, sources: {}, officialRemaining: "420.5" };
  const b = a.applyGuideBudget(a.state.budget, answers);
  assert.equal(b.tracking, "shifts");
  assert.equal(b.officialHours.remaining, 420.5);
  assert.ok(a.guideSteps(answers, b).includes("amounts"));
  assert.equal(a.applyGuideBudget(b, { ...answers, officialRemaining: "" }).officialHours.remaining, 420.5, "a blank answer keeps the balance");
  assert.equal(a.applyGuideBudget(b, { ...answers, trackHours: false }).tracking, "off");
});

test("the guide leaves non-students, older trackers and later answers alone", () => {
  const a = app();
  const worker = a.applyGuideBudget(a.state.budget, { studies: "notStudying", trackHours: true, sources: { salary: true }, salary: 2000, officialRemaining: "10" });
  assert.deepEqual([worker.tracking, worker.officialHours], ["off", null]);
  assert.equal(a.guideSteps({ studies: "notStudying", sources: {} }, worker).includes("amounts"), false);
  const old = { ...a.state.budget, studies: "studying", tracking: "hourly", hoursMonth: 20, hoursYtdPrior: 100, hourlyRate: 10 };
  const kept = a.applyGuideBudget(old, { studies: "studying", trackHours: true, sources: { hourlyRate: true }, hourlyRate: 10, hoursMonth: 20 });
  assert.deepEqual([kept.tracking, kept.hoursYtdPrior], ["hourly", 100]);
  const student = a.applyGuideBudget(a.state.budget, { studies: "studying", trackHours: true, sources: {} });
  assert.equal(a.applyGuideBudget(student, { essentials: ["300"] }).tracking, "shifts");
});

test("no gap is shown before the user has logged any hours to compare", () => {
  assert.equal(hours({ officialHours: { date: "2026-06-01", remaining: 420 } }).gap, null);
});

test("hours already worked are confirmed before the first shift, even when one was carried over", () => {
  const moved = S.startShifts({ studies: "studying", ...S.cleanSituation() }, 140, 2026);
  assert.equal(S.asksOpening(moved), true);
  assert.equal(S.asksOpening({ ...moved, shifts: [worked("2026-06-03", 5)] }), false);
});

test("a new plan at the same company is not a charge on the cancelled one", () => {
  const list = [sub({ cents: 1499, cancelledOn: "2026-06-01" }), sub({ id: "b", cents: 1299 })];
  const s = subs(list, [paid("2026-06-10", 1299)]);
  assert.equal(s.chargedAfterCancel.length, 0);
  assert.equal(s.next.date, "2026-07-10");
});

test("two subscriptions of one company stay separate", () => {
  const payments = ["2026-03", "2026-04", "2026-05"].flatMap(m => [paid(m + "-05", 999), paid(m + "-09", 1099)]);
  const one = subs([sub({ cents: 999 })], payments, [{ merchant: "Music BV", cents: 999 }, { merchant: "Music BV", cents: 1099 }]);
  assert.deepEqual(plain(one.changed), []);
  assert.deepEqual(one.toConfirm.map(c => c.cents).join(), "1099");
  assert.deepEqual(plain(subs([sub({ cents: 999 }), sub({ id: "b", cents: 1099 })], payments).changed), []);
});

test("a manual name matches a bank label with punctuation, without offering it again", () => {
  const manual = [sub({ name: "Netflix", merchant: "" })];
  const s = subs(manual, [paid("2026-05-28", 1099, "NETFLIX.COM")], [{ merchant: "Netflix.com", cents: 1099 }]);
  assert.equal(s.next.date, "2026-06-28");
  assert.equal(s.toConfirm.length, 0);
  assert.equal(subs([sub({ name: "+++", merchant: "" })], [paid("2026-05-28")]).next, null);
});

test("the guide keeps shift tracking when it did not ask about it", () => {
  const a = app(), current = { ...a.state.budget, tracking: "shifts", shifts: [worked("2026-06-03", 5)] };
  const unasked = a.applyGuideBudget(current, { studies: "unspecified", trackHours: true, sources: { salary: true }, salary: 900 });
  assert.equal(unasked.tracking, "shifts");
  assert.equal(a.applyGuideBudget(current, { studies: "studying", trackHours: false, sources: {} }).tracking, "off");
});

test("a new price offer is hidden in privacy mode", () => {
  const a = app(), date = new Date().toISOString().slice(0, 10);
  a.state.budget.subscriptions.push(sub());
  a.state.transactions.push({ id: "t", date, account: "A", amount: -11.99, merchant: "Music BV", category: "Subscriptions", ownership: "personal" });
  const button = a.subscriptionListHtml(a.subscriptionState()).match(/<button[^>]*data-reprice-sub[^>]*>/)[0];
  assert.match(button, /class="[^"]*sensitive/);
});

test("the quota warning says where an official figure comes from", () => {
  const a = app(JSON.stringify({ version: 2, budget: { studies: "studying", tracking: "shifts", survivalBaseline: 1, salary: 900 } }));
  a.state.budget.officialHours = { date: new Date().toISOString().slice(0, 4) + "-01-01", remaining: 100 };
  const idea = a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory()).find(i => i.kind === "hours");
  assert.match(idea.detail, /100 .*left/);
  assert.doesNotMatch(idea.detail, /logged/);
});

test("the gap stays exact when the user's count passes the quota", () => {
  assert.equal(hours({ officialHours: { date: "2026-06-01", remaining: 20 }, hoursOpening: { year: 2026, hours: 708 } }).gap, -78);
});

test("an absurd subscription amount is refused", () => {
  assert.equal(S.readSubscription({ name: "Music", amount: "999999999999999999", period: "month" }).error, "amount");
});

// ---------- Student self-employment ----------
const own = (received, more = {}, today = "2026-06-15") =>
  S.selfEmployedSummary({ studies: "studying", independent: 0, ...more }, received, today);

test("self-employment thresholds concern only students with such an activity", () => {
  assert.equal(own(500000, { studies: "notStudying", independent: 300 }), null);
  assert.equal(own(500000, { studies: "unspecified" }), null);
  assert.equal(own(0), null);
  assert.equal(own(0, { independent: 300 }).incomeCents, 0);
});

test("an income equal to a threshold belongs to the higher band", () => {
  assert.equal(own(868703).band, "none");
  assert.equal(own(868704).band, "reduced");
  assert.equal(own(1737407).band, "reduced");
  assert.equal(own(1737408).band, "main");
});

test("only this year's costs count, and they never make income negative", () => {
  const costs = (year, cents) => own(100000, { selfEmployedCosts: { year, cents } });
  assert.equal(costs(2026, 150000).incomeCents, 0);
  assert.deepEqual([costs(2025, 40000).costsCents, costs(2025, 40000).incomeCents], [0, 100000]);
});

test("the projection adds planned income for the full months left only", () => {
  assert.equal(own(800000, { independent: 100.5 }).projectedCents, 800000 + 6 * 10050);
  assert.equal(own(800000, { independent: 1000 }).projectedBand, "reduced");
  assert.equal(own(800000, { independent: 1000 }, "2026-12-01").projectedCents, 800000);
});

test("a year without known amounts shows the income and no band or priority", () => {
  const s = own(2000000, {}, "2027-02-01");
  assert.deepEqual([s.incomeCents, s.thresholds, s.band, s.projectedBand], [2000000, null, null, null]);
  const a = student({}, "2027-02-01");
  a.state.transactions.push(income("2027-01-10", 20000));
  assert.equal(a.selfEmployment().incomeCents, 2000000);
  assert.equal(priority(a), undefined);
});

const income = (date, amount, more = {}) => ({ id: date + amount + JSON.stringify(more), date, amount, category: "Self-employment", merchant: "Client", ownership: "personal", ...more });
const student = (budget = {}, today = "2026-06-15") => app(JSON.stringify({ version: 2, budget: { studies: "studying", survivalBaseline: 1, salary: 900, ...budget } }), undefined, today);
const priority = (a, scope = "personal") => a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory(), scope).find(i => i.kind.startsWith("selfEmployed"));

test("only this year's own self-employment receipts up to today are counted", () => {
  const a = student();
  a.state.transactions.push(income("2026-01-02", 100.1), income("2026-06-15", 200.2),
    income("2026-03-01", 999, { ownership: "shared" }), income("2026-03-01", 999, { isTransfer: true }),
    income("2025-12-31", 999), income("2026-06-16", 999), income("2026-03-01", -999), income("2026-03-01", 999, { category: "Salary" }));
  assert.equal(a.selfEmployment().receivedCents, 30030);
});

test("a student without self-employment has no card and no priority", () => {
  const a = student();
  assert.equal(a.selfEmployment(), null);
  assert.equal(priority(a), undefined);
});

test("the Overview priority follows the band reached, then how close the next one is", () => {
  const level = (amount, independent = 0) => {
    const a = student({ independent });
    a.state.transactions.push(income("2026-02-01", amount));
    return priority(a)?.priority;
  };
  assert.equal(level(6949.63), undefined);
  assert.equal(level(6949.64), 3);
  assert.equal(level(5000, 1000), 3);
  assert.equal(level(8687.04), 4);
  assert.equal(level(17374.08), 4);
  const a = student({ independent: 2000 });
  assert.equal(priority(a).check, undefined);
  assert.equal(priority(a).target, "selfEmployedCard");
  assert.equal(priority(a, "all"), undefined);
});

test("costs survive a reload, bad ones are dropped, and planned income stays", () => {
  for (const bad of [{ year: "2026", cents: 100 }, { year: 2026, cents: 1.5 }, { year: 2026, cents: -1 }, 12]) {
    assert.equal(student({ selfEmployedCosts: bad }).state.budget.selfEmployedCosts, null, JSON.stringify(bad));
  }
  const a = student({ independent: 300 });
  const before = plain(a.monthlyPlan());
  a.state.budget.selfEmployedCosts = { year: 2026, cents: 5000 };
  assert.deepEqual(plain(a.monthlyPlan()), before);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.budget.selfEmployedCosts), { year: 2026, cents: 5000 });
  const only = app(JSON.stringify({ version: 2, budget: { selfEmployedCosts: { year: 2026, cents: 5000 } } }));
  assert.equal(only.hasMeaningfulState(only.state), true);
});

test("the card says what is left, when the second threshold is passed and when amounts are unknown", () => {
  const a = student();
  const html = (received, today) => a.selfEmploymentHtml(own(received, {}, today));
  assert.match(html(100000), /left before 8/);
  assert.match(html(900000), /left before 17/);
  assert.match(html(1800000), /is passed/);
  assert.doesNotMatch(html(1800000, "2027-01-05"), /bar-track|passed|threshold/);
});

// ---------- Lean months ----------
const TODAY = "2026-11-15";
const year2025 = ["01", "02", "03", "04", "05", "06"].map(m => "2025-" + m);
const incomes = (cents, more = {}) => ({ ...Object.fromEntries(year2025.map(m => [m, cents])), ...more });
const lean = (income, confirmed, today = TODAY) => plain(S.leanMonths(income, confirmed, today));

test("six confirmed months are needed, and an unconfirmed low month is never reported", () => {
  const income = incomes(100000, { "2025-07": 0 });
  assert.deepEqual(lean(income, year2025.slice(1)), { enough: false, confirmed: 5, months: [] });
  assert.deepEqual(lean(income, year2025), { enough: true, confirmed: 6, usualCents: 100000, months: [] });
});

test("a confirmed month without income counts as zero", () => {
  assert.deepEqual(lean(incomes(100000), [...year2025, "2025-07"]).months, [{ month: 7, cents: 0, years: [2025], dropPct: 100 }]);
});

test("two years of one calendar month are judged on their average", () => {
  const confirmed = [...year2025, "2024-08", "2025-08"];
  assert.deepEqual(lean(incomes(100000, { "2024-08": 20000, "2025-08": 100000 }), confirmed).months,
    [{ month: 8, cents: 60000, years: [2024, 2025], dropPct: 40 }]);
  assert.deepEqual(lean(incomes(100000, { "2024-08": 50000, "2025-08": 100000 }), confirmed).months, []);
});

test("70% of usual income is lean, 71% is not, and a usual income of zero reports nothing", () => {
  const confirmed = [...year2025, "2025-07"];
  assert.equal(lean(incomes(100000, { "2025-07": 70000 }), confirmed).months[0].dropPct, 30);
  assert.deepEqual(lean(incomes(100000, { "2025-07": 71000 }), confirmed).months, []);
  assert.deepEqual(lean({ "2025-07": 5000 }, confirmed).months, []);
});

test("lean months come in the order they return, starting with this month", () => {
  const usual = ["2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08"];
  const low = ["2025-02", "2025-11", "2025-12"];
  const income = Object.fromEntries(usual.map(m => [m, 100000]));
  assert.deepEqual(lean(income, [...usual, ...low]).months.map(m => m.month), [11, 12, 2]);
});

test("the current month and later ones are ignored", () => {
  const confirmed = [...year2025.slice(1), "2026-11", "2027-01"];
  assert.deepEqual(lean(incomes(100000), confirmed), { enough: false, confirmed: 5, months: [] });
});

const shares = () => {
  const a = app();
  Object.assign(a.state.budget, { salary: 1000.01, independent: 300.01, hourlyRate: 10, hoursMonth: 20 });
  const run = (percent, variable = { salary: true, independent: true }) =>
    a.flexibleScenario(a.monthlyPlan(), { suggestions: new Map() }, { spend: 0, discretionarySpend: 0, byCat: {} }, {}, variable, percent).income;
  return run;
};

test("one share for all and the same share per source give the same cents", () => {
  const run = shares();
  for (const percent of [0, 5, 50, 95, 100]) {
    assert.equal(run(percent), run({ salary: percent, independent: percent }), String(percent));
  }
  assert.equal(run(50), 85001); // 200.00 untouched + half of 1300.02
});

test("each variable source keeps its own share, and others are counted in full", () => {
  const run = shares();
  assert.equal(run({ salary: 0, independent: 100 }), 50001);
  assert.equal(run({ salary: 0 }), 50001);
  assert.equal(run({ salary: 100, independent: 100, hourlyRate: 0 }), 150002);
});

test("bad months and shares are dropped on load and valid ones survive a reload", () => {
  const budget = {
    confirmedMonths: ["2025-03", "2025-01", "2025-03", "2025-13", "2025-00", "2025-1", 202501, null],
    leanShares: { salary: 0, independent: 101, hourlyRate: 12.5, fixedSupport: "50", rent: 40 }
  };
  const first = app(JSON.stringify({ version: 2, budget }));
  assert.deepEqual(plain(first.state.budget.confirmedMonths), ["2025-01", "2025-03"]);
  assert.deepEqual(plain(first.state.budget.leanShares), { salary: 0 });
  assert.equal(first.hasMeaningfulState(first.state), true);
  first.saveState();
  assert.deepEqual(plain(app(first.saved()).state.budget), plain(first.state.budget));
  const months = app(JSON.stringify({ version: 2, budget: { confirmedMonths: ["2025-01"] } }));
  assert.equal(months.hasMeaningfulState(months.state), false);
});

// The whole page with its listeners, on stand-in elements for every id.
function page(state, fetch = async () => Response.json({ ok: true })) {
  const elements = {};
  for (const [, id] of read("index.html").matchAll(/\bid="([^"]+)"/g)) {
    elements[id] = {
      style: {}, value: "", options: [], children: [], handlers: {}, dataset: {}, classList: { toggle() {}, add() {}, contains: () => true },
      setAttribute() {}, add() {}, append() {}, before(...nodes) { this.preceded = nodes; }, focus() {}, scrollIntoView() {}, querySelectorAll: () => [],
      querySelector: () => ({ focus() {} }), addEventListener(event, fn) { this.handlers[event] = fn; }
    };
  }
  const a = app(JSON.stringify({ version: 2, ...state }), fetch, TODAY, elements);
  const fire = (id, event, dataset, more = {}) =>
    elements[id].handlers[event]({ target: { dataset, closest: () => ({ dataset }), ...more } });
  return Object.assign(a, { elements, fire });
}

const received = (month, amount, more = {}) => ({ id: month + amount, date: month + "-05", amount, category: "Salary", merchant: "Employer", ownership: "personal", ...more });

test("Complete months offers closed personal months and spots a lean one once six are ticked", () => {
  const months = ["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"];
  const a = page({ transactions: [
    ...months.slice(1).map(m => received(m, 1000)), received("2025-07", -20),
    received("2025-07", 900, { id: "moved", isTransfer: true }), received("2025-06", 5, { ownership: "shared" }),
    received("2024-10", 1000), received("2026-11", 1000)
  ], budget: { confirmedMonths: months.slice(1) } });
  a.renderBudget();
  const offered = [...a.elements.monthList.innerHTML.matchAll(/data-month="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(offered, [...months].reverse());
  assert.match(a.elements.leanMonths.innerHTML, /\(5 so far\)/);
  a.fire("monthList", "change", { month: "2025-07" }, { checked: true });
  assert.match(a.elements.leanMonths.innerHTML, /Possible lean months[\s\S]*July[\s\S]*100% below usual[\s\S]*seen once, in 2025/);
  assert.deepEqual(plain(app(a.saved()).state.budget.confirmedMonths), months);
  a.setScope("shared");
  a.renderBudget();
  assert.equal(a.elements.completeMonths.hidden, true);
});

test("a slider previews at once, saves on change and leaves the plan alone", () => {
  const a = page({ budget: { salary: 1000, hourlyRate: 10, hoursMonth: 40, survivalBaseline: 500,
    variableSources: { salary: true, hourlyRate: true } } });
  a.renderBudget();
  const before = plain(a.monthlyPlan());
  assert.equal(a.elements["leanShare-salary"].value, 100);
  assert.equal(a.elements["share-independent"].hidden, true);
  a.fire("variableControls", "input", { share: "hourlyRate" }, { value: "25" });
  assert.match(a.elements.variableNote.textContent, /10 projected hours/);
  assert.deepEqual(plain(a.state.budget.leanShares), {});
  a.fire("variableControls", "change", { share: "hourlyRate" }, { value: "25" });
  assert.deepEqual(plain(app(a.saved()).state.budget.leanShares), { hourlyRate: 25 });
  assert.deepEqual(plain(a.monthlyPlan()), before);
});

test("the half-pay priority sets the sliders to 50 without saving them", () => {
  const a = page({ budget: { salary: 800, hourlyRate: 10, hoursMonth: 40, survivalBaseline: 800, bufferBalance: 2400,
    variableSources: { hourlyRate: true }, leanShares: { hourlyRate: 80 } } });
  a.renderOverview();
  const index = a.elements.ovInsights.innerHTML.match(/data-idea="(\d)"[^>]*>Test half/)[1];
  a.fire("ovInsights", "click", { idea: index });
  a.renderBudget();
  assert.equal(a.elements["leanShare-hourlyRate"].value, 50);
  assert.deepEqual(plain(a.state.budget.leanShares), { hourlyRate: 80 });
});

const forecast = (subscriptions = [], payments = [], charges = [], today = TODAY) =>
  plain(S.billForecast(S.subscriptionSummary({ subscriptions }, payments, [], today).active, charges, today));
const listed = result => result.months.flatMap(m => m.items.map(i => `${i.date} ${i.name}${i.late ? " late" : ""}`));
const charge = (dates, paid = false, name = "Gym", cents = 2500) => ({ name, cents, dates, paid });

test("subscriptions are listed when due in the window, and cancelled ones never", () => {
  const result = forecast([
    sub({ id: "d", name: "Today", merchant: "", nextDate: TODAY }),
    sub({ id: "e", name: "End", merchant: "", nextDate: "2026-10-31" }),
    sub({ id: "y", name: "Yearly", merchant: "", period: "year", nextDate: "2027-01-15" }),
    sub({ id: "c", name: "Gone", merchant: "", nextDate: "2026-11-20", cancelledOn: "2026-11-01" })
  ]);
  assert.deepEqual(listed(result), ["2026-11-15 Today", "2026-11-30 End", "2026-12-15 Today", "2026-12-31 End"]);
});

test("a charge is reliable when its days stay 5 apart, and takes the median day", () => {
  const good = forecast([], [], [charge(["2026-10-08", "2026-09-05", "2026-08-03"], true)]);
  assert.deepEqual(listed(good), ["2026-12-05 Gym"]);
  const bad = forecast([], [], [charge(["2026-10-09", "2026-09-05", "2026-08-03"])]);
  assert.deepEqual([listed(bad), bad.unreliable], [[], 1]);
  const monthEnd = forecast([], [], [charge(["2026-08-31", "2026-09-30", "2026-10-31"])]);
  assert.deepEqual(listed(monthEnd), ["2026-11-30 Gym", "2026-12-31 Gym"]);
  assert.equal(forecast([], [], [charge(["2026-08-31", "2026-10-01", "2026-10-31"])]).unreliable, 1);
});

test("a passed date without payment is shown once and counted this month", () => {
  const result = forecast([sub()], [paid("2026-10-05")], [charge(["2026-08-10", "2026-09-10", "2026-10-10"])]);
  assert.deepEqual(listed(result), ["2026-11-05 Music late", "2026-11-10 Gym late", "2026-12-05 Music", "2026-12-10 Gym"]);
  assert.deepEqual(result.months.map(m => m.cents), [3599, 3599]);
  for (const m of result.months) assert.equal(m.cents, m.items.reduce((sum, i) => sum + i.cents, 0));
  // Without an earlier payment, a past date only rolls forward.
  assert.deepEqual(listed(forecast([sub({ nextDate: "2026-11-05" })])), ["2026-12-05 Music"]);
});

test("a bill paid this month is only expected next month", () => {
  const result = forecast([sub({ nextDate: "2026-11-20" })], [paid("2026-10-20"), paid("2026-11-12")]);
  assert.deepEqual(listed(result), ["2026-12-12 Music"]);
  const yearly = forecast([sub({ period: "year" })], [paid("2025-11-05"), paid("2026-11-05")]);
  assert.deepEqual(listed(yearly), []);
});

test("the forecast crosses from December into January", () => {
  const result = forecast([sub({ nextDate: "2026-12-28" })], [], [charge(["2026-09-02", "2026-10-02", "2026-11-02"], true)], "2026-12-15");
  assert.deepEqual(result.months.map(m => [m.month, m.cents]), [["2026-12", 1099], ["2027-01", 3599]]);
  assert.deepEqual(listed(result), ["2026-12-28 Music", "2027-01-02 Gym", "2027-01-28 Music"]);
});

test("the card lists a subscribed charge once, hides dismissed ones and leaves the plan alone", () => {
  const monthly = (merchant, amount, day) => ["08", "09", "10"].map(m => ({
    id: merchant + m, date: `2026-${m}-${day}`, amount: -amount, merchant, accountId: "acc", category: "Other", ownership: "personal" }));
  const state = {
    transactions: [...monthly("Music BV", 10.99, "20"), ...monthly("<Gym>", 25, "22"), ...monthly("Hidden", 8, "23")],
    budget: { salary: 1000, survivalBaseline: 500, dismissedCharges: ["hidden|800"],
      subscriptions: [sub()] }
  };
  const a = page(state);
  const before = plain([a.monthlyPlan(), a.limitsFor("personal"), a.getCurrentMonthStats(), a.state.budget, a.state.transactions]);
  a.renderBudget();
  const html = a.elements.billList.innerHTML;
  assert.equal(html.match(/>Music</g).length, 2); // once a month, never again as a detected charge
  assert.doesNotMatch(html, /Music BV|Hidden|<Gym>/);
  assert.match(html, /Rest of this month[^\n]*35,99[\s\S]*&lt;Gym&gt;[\s\S]*Next month[^\n]*35,99/);
  assert.deepEqual(plain([a.monthlyPlan(), a.limitsFor("personal"), a.getCurrentMonthStats(), a.state.budget, a.state.transactions]), before);
  a.setScope("shared");
  a.renderBudget();
  assert.equal(a.elements.billsCard.hidden, true);
  const empty = page({ budget: { salary: 1 } });
  empty.renderBudget();
  assert.match(empty.elements.billList.innerHTML, /Bills appear here once/);
});

const months = (hoursEach, which = ["2026-08", "2026-09", "2026-10"]) => which.map(m => worked(m + "-10", hoursEach));

test("worked hours need a shift in each of the last three closed months", () => {
  assert.equal(S.workedHours(months(30, ["2026-09", "2026-10", "2026-11"]), 40, TODAY), null);
  assert.equal(S.workedHours(months(30), 0, TODAY), null);
  assert.deepEqual(plain(S.workedHours([...months(30), worked("2026-10-11", 6, { student: false }), worked("2026-11-02", 90)], 40, TODAY)),
    { plannedMinutes: 2400, averageMinutes: 1920, months: ["2026-08", "2026-09", "2026-10"] });
});

test("reviewing planned hours is offered from a 10% difference and changes nothing", () => {
  const card = (hoursEach, more = {}) => {
    const a = page({ budget: { studies: "studying", tracking: "shifts", hoursMonth: 20, hourlyRate: 10, shifts: months(hoursEach), ...more } });
    a.renderBudget();
    return a;
  };
  const a = card(18);
  assert.match(a.elements.workedHours.innerHTML, /Planned: 20 h a month\. Worked: 18 h on average from August to October\.[\s\S]*20,00[\s\S]*less a month[\s\S]*data-review-hours/);
  const before = a.saved();
  a.fire("workedHours", "click", {});
  assert.equal(a.elements.profileSettings.open, true);
  assert.equal(a.saved(), before);
  assert.doesNotMatch(card(18.2).elements.workedHours.innerHTML, /data-review-hours/);
  assert.match(card(22).elements.workedHours.innerHTML, /more a month[\s\S]*data-review-hours/);
  assert.doesNotMatch(card(18, { hourlyRate: 0 }).elements.workedHours.innerHTML, /a month\.<\/p>\s*<p/);
});

// ---------- Variable bills, one-off purchases, calendar, goal deadline ----------
const debit = (date, amount, merchant = "Engie", category = "Utilities & Telecom", more = {}) =>
  ({ id: date + merchant + amount, date, amount: -amount, merchant, category, accountId: "acc", ownership: "personal", ...more });
const bills = (amounts, merchant, category) => amounts.map((n, i) => debit(`2026-${["08", "09", "10"][i]}-05`, n, merchant, category));
const found = transactions => plain(page({ transactions }).subscriptionState().toConfirm.map(c => [c.merchant, c.cents, c.variable ?? false]));

test("a bill that varies is proposed with its median, other patterns are not", () => {
  assert.deepEqual(found(bills([60, 75, 50])), [["Engie", 6000, true]]);
  assert.deepEqual(found(bills([60, 60, 60])), [["Engie", 6000, false]]);
  assert.deepEqual(found(bills([60, 200, 50])), []);
  assert.deepEqual(found([...bills([60, 75, 50]), debit("2026-10-20", 55)]), []);
  assert.deepEqual(found(bills([60, 75, 50], "Chez Test", "Dining & Cafés")), []);
  assert.deepEqual(found(bills([60, 75]).concat(debit("2026-11-05", 50))), []);
});

test("a proposed bill shows as approximate, is confirmed as variable and follows later amounts", () => {
  const a = page({ transactions: bills([60, 75, 50]), budget: { salary: 1000 } });
  a.renderBudget();
  assert.match(a.elements.subscriptionList.innerHTML, /varies, about [^<]*60,00/);
  assert.match(a.elements.billList.innerHTML, /about [^<]*60,00/);
  a.click({ confirmSub: "engie|variable" });
  assert.deepEqual(plain(a.state.budget.subscriptions.map(x => [x.cents, x.variable])), [[6000, true]]);
  assert.equal(app(a.saved()).state.budget.subscriptions[0].variable, true);
  a.state.transactions.push(debit("2026-11-05", 82));
  const summary = a.subscriptionState();
  assert.equal(summary.active[0].payments.length, 4);
  assert.deepEqual(plain([summary.changed, summary.toConfirm]), [[], []]);
  a.renderBudget();
  assert.doesNotMatch(a.elements.subscriptionList.innerHTML, /data-reprice-sub/);
  assert.match(a.elements.subscriptionList.innerHTML, /about [^<]*60,00[^<]* a month/);
  assert.match(a.elements.billList.innerHTML, /Next month · <span class="sensitive">about [^<]*60,00/);
});

test("a dismissed variable bill stays dismissed after a new amount", () => {
  const a = page({ transactions: bills([60, 75, 50]), budget: { dismissedCharges: ["engie|variable"] } });
  assert.deepEqual(plain(a.subscriptionState().toConfirm), []);
  a.state.transactions = bills([75, 50, 99]);
  assert.deepEqual(plain(a.subscriptionState().toConfirm), []);
});

test("a fixed subscription still gets its price offer beside a variable one of the same company", () => {
  const result = S.subscriptionSummary({ subscriptions: [sub({ id: "v", cents: 6000, variable: true }), sub()] },
    [paid("2026-11-02", 1199), paid("2026-11-03", 7000)], [], TODAY);
  assert.deepEqual(plain(result.changed), [{ id: "a", cents: 1199 }]);
  assert.deepEqual(plain(result.active[0].payments.map(x => x.cents)), [7000]);
});

test("the subscription form saves and removes the varying flag", () => {
  const a = page({ budget: { subscriptions: [sub()] } });
  Object.assign(a.elements.subModal, { showModal() {}, close() {} });
  const save = checked => {
    a.click({ sub: "a" });
    a.elements.uVariable.checked = checked;
    a.fire("subForm", "submit", {}, {});
  };
  a.elements.subForm.handlers.submit = (submit => () => submit({ preventDefault() {} }))(a.elements.subForm.handlers.submit);
  save(true);
  assert.equal(a.state.budget.subscriptions[0].variable, true);
  save(false);
  assert.equal("variable" in a.state.budget.subscriptions[0], false);
});

const dining = amounts => amounts.map((n, i) => debit(`2026-${["07", "08", "09", "10"][i]}-08`, n, "Chez Test", "Dining & Cafés"));

test("a one-off purchase counts in spending but not in benchmarks or recurring charges", () => {
  const transactions = [...dining([40, 42, 44, 300]), debit("2026-11-02", 500, "Chez Test", "Dining & Cafés"), ...bills([60, 75, 50])];
  const a = page({ transactions });
  const totals = () => plain([a.getCurrentMonthStats(), a.spendingHistory().windows.map(w => [w.spent, w.income])]);
  const before = totals();
  assert.equal(a.spendingHistory().suggestions.get("Dining & Cafés").limit, 43);
  for (const tx of [transactions[3], transactions[4], transactions[5]]) {
    a.fire("txLedgerBody", "click", {}, { closest: selector => selector === "[data-tx-oneoff]" ? { dataset: { txOneoff: tx.id } } : null });
  }
  assert.deepEqual(totals(), before);
  assert.equal(a.spendingHistory().suggestions.get("Dining & Cafés").limit, 42);
  assert.deepEqual(plain(a.spendingHistory().varying), []);
  assert.equal(a.personalPayments().some(x => x.cents === 50000), false);
  assert.equal(app(a.saved()).state.transactions.filter(tx => tx.oneOff).length, 3);
});

test("the one-off button is offered on counted purchases, and on excluded ones only to unset it", () => {
  const a = page({ transactions: [debit("2026-11-02", 5, "Counted"), debit("2026-11-02", 6, "Moved", "Shopping", { isTransfer: true }),
    debit("2026-11-02", 7, "Flagged", "Shopping", { isTransfer: true, oneOff: true }), debit("2026-11-02", -8, "Refund")] });
  a.renderTransactions();
  const shown = [...a.elements.txLedgerBody.innerHTML.matchAll(/data-tx-oneoff="([^"]+)" aria-pressed="(\w+)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(shown.sort(), [["2026-11-02Counted5", "false"], ["2026-11-02Flagged7", "true"]]);
});

// The Activity list, on screen or not, with the real renderAll behind it.
function activity(transactions, open = true) {
  const a = page({ transactions, guide: "complete" });
  const view = a.elements["view-transactions"], body = a.elements.txLedgerBody;
  let active = open;
  view.classList = { add() { active = true; }, toggle() {}, contains: () => active };
  const focused = [];
  const months = a.elements.txMonth;
  months.options = [{ value: "" }];
  months.add = option => months.options.push(option);
  body.insertAdjacentHTML = (_, html) => { body.innerHTML += html; };
  Object.defineProperty(body, "children", { get: () => ids().map(id => ({ querySelector: () => ({ focus: () => focused.push(id) }) })) });
  const ids = () => [...(body.innerHTML || "").matchAll(/data-tx-own="([^"]+)"/g)].map(m => m[1]);
  const type = value => { a.elements.txSearch.value = value; a.renderTransactions(); };
  const more = () => a.fire("btnTxMore", "click", {});
  a.useRealRenderAll();
  return Object.assign(a, { ids, type, more, focused });
}
// Newest first: "row 1" leads the list and "row 250" closes it.
const many = count => Array.from({ length: count }, (_, i) => ({ id: "r" + (i + 1), merchant: `Shop ${i + 1}.`, amount: -1,
  date: new Date(Date.UTC(2026, 10, 15) - i * 86400000).toISOString().slice(0, 10), category: "Groceries", ownership: "personal" }));

test("Activity shows 100 rows at a time and says how many are left", () => {
  for (const [count, rows, button] of [[0, 0, null], [99, 99, null], [100, 100, null], [101, 100, "Show 1 more"], [250, 100, "Show 100 more"]]) {
    const a = activity(many(count));
    a.renderTransactions();
    assert.equal(a.ids().length, rows, `${count} rows`);
    assert.equal(a.elements.txMore.hidden, !button, `${count} rows`);
    if (button) assert.equal(a.elements.btnTxMore.textContent, button);
  }
  const a = activity(many(250));
  a.renderTransactions();
  a.more();
  assert.equal(a.elements.txShown.textContent, "200 of 250 shown");
  assert.equal(a.elements.btnTxMore.textContent, "Show 50 more");
  a.more();
  assert.equal(a.ids().length, 250);
  assert.equal(new Set(a.ids()).size, 250);
  assert.equal(a.elements.btnTxMore.hidden, true);
  assert.deepEqual(a.focused, ["r101", "r201"]);
  const years = activity(many(1430));
  years.renderTransactions();
  assert.equal(years.elements.txShown.textContent, "100 of 1,430 shown");
});

test("Activity searches every transaction, not only the rows shown", () => {
  const a = activity(many(250));
  a.type("shop 240.");
  assert.deepEqual(a.ids(), ["r240"]);
  assert.equal(a.elements.txCount.textContent, "1 of 250 transactions");
  assert.equal(a.elements.txMore.hidden, true);
});

test("editing a row keeps the rows shown; changing filters or account view goes back to 100", () => {
  const a = activity(many(250));
  a.renderTransactions();
  a.more();
  for (const [kind, key] of [["transfer", "txTransfer"], ["oneoff", "txOneoff"], ["own", "txOwn"]]) {
    a.fire("txLedgerBody", "click", {}, { closest: s => s === `[data-tx-${kind}]` ? { dataset: { [key]: "r150" } } : null });
    assert.equal(a.ids().length, 200, kind);
  }
  a.fire("txLedgerBody", "change", {}, { closest: () => ({ dataset: { txCat: "r150" }, value: "Shopping" }) });
  assert.equal(a.ids().length, 200);
  a.fire("txLedgerBody", "click", {}, { closest: s => s === "[data-del-tx]" ? { dataset: { delTx: "r150" } } : null });
  assert.equal(a.ids().length, 200);
  a.type("shop");
  assert.equal(a.ids().length, 100);
  a.more();
  a.fire("scopeSwitcher", "click", { scope: "personal" });
  a.setScope("my_share");
  a.renderTransactions();
  assert.equal(a.ids().length, 100);
});

test("rows are built only while Activity is open, and Overview links open it filtered", () => {
  const rows = [...many(150), { id: "pay", merchant: "Employer", amount: 900, date: "2026-11-02", category: "Salary", ownership: "personal" }];
  const a = activity(rows, false);
  const totals = () => plain([a.getCurrentMonthStats(), a.monthlyPlan(), a.limitsFor()]);
  const before = totals();
  a.renderTransactions();
  assert.equal(a.ids().length, 0);
  assert.equal(a.elements.txMore.hidden, true);
  a.elements.txSearch.value = "shop 150.";
  a.fire("scopeSwitcher", "click", { scope: "personal" }); // runs renderAll
  assert.equal(a.ids().length, 0);
  a.fire("incomeLink", "click", {});
  assert.deepEqual(a.ids(), ["pay"]);

  const b = activity(rows, false);
  b.renderIdeas([{ title: "Over", detail: "", action: "View purchases", target: "activity", category: "Groceries" }]);
  b.fire("ovInsights", "click", { idea: "0" });
  assert.equal(b.elements.txCatFilter.value, "Groceries");
  assert.equal(b.ids().length, 15);
  assert.deepEqual(totals(), before);
});

test("re-importing a file or syncing a known line keeps the one-off flag", () => {
  const a = page({});
  const csv = "Date;Description;Amount\n05/11/2026;Laptop shop;-900,00";
  a.commitCsv(a.prepareCsv(csv));
  a.state.transactions[0].oneOff = true;
  assert.equal(a.prepareCsv(csv).pending.length, 0);
  const line = { entry_reference: "r1", booking_date: "2026-11-06", credit_debit_indicator: "DBIT",
    transaction_amount: { amount: "70.00" }, creditor: { name: "Bike shop" } };
  const bank = { uid: "u", transactions: { transactions: [line] } };
  a.mergeEnableBankingPayload([bank]);
  a.state.transactions[0].oneOff = true;
  a.mergeEnableBankingPayload([bank]);
  assert.deepEqual(plain(a.state.transactions.map(tx => tx.oneOff)), [true, true]);
});

const period = (from, to, more = {}) => ({ id: from + to, name: "Exams", kind: "exams", from, to, hoursPct: 100, limitsPct: 100, ...more });

test("a period weighs each month by the days it covers", () => {
  const over = [period("2026-11-21", "2026-12-10", { hoursPct: 0 })];
  assert.deepEqual([S.periodEffect(over, "2026-11").hoursPct, S.periodEffect(over, "2026-12").hoursPct], [67, 68]);
  const both = [period("2026-11-01", "2026-11-30", { hoursPct: 50, limitsPct: 80 }),
    period("2026-11-01", "2026-11-15", { name: "Season", hoursPct: 80, limitsPct: 130 })];
  assert.deepEqual(plain(S.periodEffect(both, "2026-11")), { hoursPct: 50, limitsPct: 105, names: ["Exams", "Season"] });
  assert.equal(S.periodEffect([period("2028-02-29", "2028-02-29", { hoursPct: 0 })], "2028-02").hoursPct, 97);
  assert.equal(S.periodEffect([period("2027-02-01", "2027-02-14", { hoursPct: 0 })], "2027-02").hoursPct, 50);
  assert.deepEqual(plain(S.periodEffect([], "2026-11")), { hoursPct: 100, limitsPct: 100, names: [] });
});

test("unusable periods are dropped on load, and a calendar alone is not an empty budget", () => {
  const good = period("2027-01-01", "2028-01-01");
  const periods = [good, null, period("2027-01-02", "2027-01-01"), period("2027-01-01", "2028-01-02"),
    period("2027-02-30", "2027-03-01"), period("2027-01-01", "2027-01-02", { hoursPct: 201 }),
    period("2027-01-01", "2027-01-02", { limitsPct: 1.5 }), period("2027-01-01", "2027-01-02", { kind: "holiday" }),
    period("2027-01-01", "2027-01-02", { name: " " })];
  const a = app(JSON.stringify({ version: 2, budget: { periods, goal: { by: "2027-13-01", hold: "yes" } } }));
  assert.deepEqual(plain(a.state.budget.periods), [good]);
  assert.deepEqual(plain(a.state.budget.goals), []);
  assert.equal(a.hasMeaningfulState(a.state), true);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.budget), plain(a.state.budget));
});

test("a period is added, checked, edited and removed from its dialog", () => {
  const a = page({ budget: { periods: [period("2026-01-05", "2026-01-23", { name: "<Old>" })] } });
  Object.assign(a.elements.periodModal, { showModal() {}, close() {} });
  const submit = () => a.elements.periodForm.handlers.submit({ preventDefault() {} });
  a.click({ period: "new" });
  Object.assign(a.elements.pName, { value: "June" });
  a.elements.pFrom.value = "2027-06-01";
  a.elements.pTo.value = "2027-05-01";
  submit();
  assert.match(a.elements.periodNotice.textContent, /end date/);
  a.elements.pTo.value = "2027-06-20";
  a.elements.pHours.value = "";
  submit();
  const added = a.state.budget.periods[1];
  assert.deepEqual([added.name, added.hoursPct, added.limitsPct], ["June", 100, 100]);
  a.renderBudget();
  assert.match(a.elements.periodList.innerHTML, /June[\s\S]*<details[\s\S]*Past \(1\)[\s\S]*&lt;Old&gt;/);
  a.click({ period: added.id });
  a.elements.pHours.value = "40";
  submit();
  assert.equal(app(a.saved()).state.budget.periods[1].hoursPct, 40);
  a.click({ period: added.id });
  a.elements.removePeriod.handlers.click();
  assert.equal(a.state.budget.periods.length, 1);
});

test("the calendar adjusts what is suggested and simulated, never what is stored", () => {
  const periods = [period("2026-11-01", "2026-11-30", { hoursPct: 60, limitsPct: 70 }),
    period("2026-12-01", "2026-12-31", { hoursPct: 25 })];
  const a = page({ transactions: [...dining([43, 43, 43, 43]), ...["08", "09", "10"].map(m => debit(`2026-${m}-02`, 100 + Number(m), "Colruyt", "Groceries"))],
    budget: { salary: 500, hourlyRate: 10, hoursMonth: 40, survivalBaseline: 300, variableSources: { hourlyRate: true }, periods } });
  const stored = () => plain([a.state.budget, a.monthlyPlan(), a.limitsFor("personal"), a.state.transactions]);
  const before = stored();
  a.renderBudget();
  assert.equal(a.elements["leanShare-hourlyRate"].value, 60);
  assert.match(a.elements.variableNote.textContent, /starts at 60% because of Exams/);
  const cards = a.elements.envelopesContainer.innerHTML;
  assert.match(cards, /43,00[^\n]*30,00[^\n]*during Exams[\s\S]*data-amount="30"/);
  assert.equal(cards.match(/during Exams/g).length, 1); // groceries are essential
  Object.assign(a.elements.planHours, { validity: { valid: true }, defaultValue: "20" });
  a.elements.planMonthly.validity = { valid: true };
  a.fire("planForm", "input", {}, { name: "planKind", value: "exams" });
  assert.equal(a.elements.planHours.value, "30");
  assert.match(a.elements.planNote.textContent, /from your calendar: Exams, 25%/);
  a.elements.planHours.value = "8";
  a.fire("planForm", "input", {}, { id: "planHours" });
  assert.equal(a.elements.planHours.value, "8");
  assert.doesNotMatch(a.elements.planNote.textContent, /calendar/);
  assert.deepEqual(stored(), before);
  Object.assign(a.elements.limitReview, { showModal() {}, close() {} });
  a.fire("envelopesContainer", "click", { proposal: "Dining & Cafés", amount: "30" });
  assert.match(a.elements.limitReason.textContent, /70%[\s\S]*Exams[\s\S]*43,00[\s\S]*30,00/);
  assert.deepEqual(stored(), before);
  a.elements.applyLimit.handlers.click();
  assert.equal(a.limitsFor("personal")["Dining & Cafés"], 30);
  a.fire("variableControls", "change", { share: "hourlyRate" }, { value: "90" });
  assert.equal(a.elements["leanShare-hourlyRate"].value, 90);
  assert.doesNotMatch(a.elements.variableNote.textContent, /because of/);
});

test("Overview names a period in progress or starting within 14 days", () => {
  const line = (from, to, scope = "personal") => {
    const a = page({ budget: { periods: [period(from, to)] } });
    a.setScope(scope);
    a.renderOverview();
    return [a.elements.ovPeriod.hidden, a.elements.ovPeriod.textContent];
  };
  assert.deepEqual(line("2026-11-20", "2026-11-30"), [false, "Exams from 20 to 30 November"]);
  assert.deepEqual(line("2026-11-29", "2026-12-04"), [false, "Exams from 29 November to 4 December"]);
  assert.equal(line("2026-11-30", "2026-12-04")[0], true);
  assert.equal(line("2026-11-01", "2026-11-14")[0], true);
  assert.equal(line("2026-11-20", "2026-11-30", "shared")[0], true);
});

test("the monthly amount needed counts from next month through the deadline", () => {
  assert.equal(S.monthlyNeed(10000, "2026-11-30", TODAY), 10000);
  assert.equal(S.monthlyNeed(10000, "2026-12-01", TODAY), 10000);
  assert.equal(S.monthlyNeed(10000, "2027-02-10", TODAY), 3334);
  assert.equal(S.monthlyNeed(10000, "2026-11-14", TODAY), null);
  assert.equal(S.monthlyNeed(0, "2027-02-10", TODAY), 0);
});

const goal = (id, more = {}) => ({ id, name: id, target: 1200, saved: 0, ...more });
const planned = (goals, more = {}) => {
  const a = page({ budget: { salary: 1000, survivalBaseline: 500, sweepBufferPct: 0, sweepInvestPct: 0, sweepAsidePct: 10, goals }, ...more });
  for (const id of ["planHours", "planMonthly"]) a.elements[id].validity = { valid: true };
  for (const id of ["goalTarget", "goalSaved"]) a.elements[id].validity = { valid: true };
  Object.assign(a.elements.goalModal, { showModal() {}, close() {} });
  a.renderPlans();
  a.renderBudget();
  return a;
};
const goalText = a => a.elements.goalList.innerHTML;
const contributions = a => a.elements.scenarioTotals.innerHTML.match(/Planned contributions<\/span><strong>([^<]+)/)[1];

test("kept goals raise what the lean-month test protects, only until they are met or past", () => {
  const trip = goal("Trip", { by: "2027-05-01" });
  const free = planned([trip]);
  assert.match(goalText(free), /takes [^ ]*200,00[^ ]* a month/);
  assert.match(contributions(free), /50,00/);
  const held = planned([{ ...trip, hold: true }]);
  assert.match(contributions(held), /200,00/);
  assert.match(held.elements.scenarioGoalNote.textContent, /for your goals/);
  assert.match(contributions(planned([{ ...trip, hold: true }, { ...trip, id: "b", target: 600, hold: true }])), /300,00/);
  assert.match(contributions(planned([{ ...trip, hold: true, target: 120 }])), /50,00/);
  assert.match(goalText(planned([{ ...trip, target: 200 }])), /is enough to have it by/);
  const past = planned([{ ...trip, hold: true, by: "2026-11-01" }]);
  assert.match(goalText(past), /has passed/);
  assert.match(contributions(past), /50,00/);
  const reached = planned([{ ...trip, hold: true, saved: 1200 }]);
  assert.match(goalText(reached), /Goal reached\./);
  assert.match(contributions(reached), /50,00/);
  assert.match(goalText(planned([goal("Trip")])), /About 24 months/);
  assert.match(goalText(planned([goal("A", { target: 100 }), goal("B", { target: 100, by: "2027-01-31" })])), /goals above come first/);
});

test("the single goal of an older vault becomes the first goal, once", () => {
  const load = budget => app(JSON.stringify({ version: 2, budget })).state.budget;
  assert.deepEqual(plain(load({ goal: { name: "", target: 0, saved: 0 } }).goals), []);
  assert.deepEqual(plain(load({ salary: 1 }).goals), []);
  assert.deepEqual(plain(load({ goal: { name: "Trip", target: 0, saved: 0 } }).goals), [{ id: "goal", name: "Trip", target: 0, saved: 0 }]);
  const old = { name: "Trip", target: 900, saved: 100, by: "2027-05-01", hold: true };
  const a = app(JSON.stringify({ version: 2, budget: { goal: old } }));
  assert.deepEqual(plain(a.state.budget.goals), [{ id: "goal", ...old }]);
  assert.equal("goal" in a.state.budget, false);
  assert.equal(a.hasMeaningfulState(a.state), true);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.budget), plain(a.state.budget));
  const amountOnly = app(JSON.stringify({ version: 2, budget: { goal: { saved: 40 } } }));
  amountOnly.saveState();
  assert.equal(app(amountOnly.saved()).state.budget.goals[0].saved, 40);
  assert.deepEqual(plain(load({ goals: [], goal: old }).goals), []);
});

test("unusable goals are cleaned on load", () => {
  const follow = { accountId: "s", since: "2026-01-01" };
  const goals = [null, goal("x", { name: " ", target: 0, saved: 50 }),
    goal("a", { name: "n".repeat(80), target: -1, saved: -5, by: "2027-13-01", hold: "yes", accountId: "s", since: "nope" }),
    goal("b", follow), goal("c", follow), goal("c"), ...Array.from({ length: 12 }, (_, i) => goal("g" + i))];
  const kept = S.cleanGoals({ goals });
  assert.equal(kept.length, 12);
  assert.deepEqual(plain(kept[0]), { id: "a", name: "n".repeat(60), target: 0, saved: 0 });
  assert.equal(kept[1].accountId, "s");
  assert.deepEqual(plain(kept[2]), { id: "c", name: "c", target: 1200, saved: 0 });
  assert.equal(kept[3].id, "g0");
});

test("a followed goal adds each transfer once, after its date and up to today", () => {
  const followed = { saved: 100, since: "2026-11-01" };
  const at = (date, cents) => ({ date, cents });
  const saved = (own, mirror) => S.goalSaved(followed, own, mirror, TODAY);
  assert.equal(saved([at("2026-11-02", 5000)], [at("2026-11-02", -5000)]), 15000, "recorded on both accounts");
  assert.equal(saved([], [at("2026-11-02", -5000)]), 15000, "only on the paying account");
  assert.equal(saved([at("2026-11-01", 900), at("2026-10-01", 900)], [at("2026-11-02", -5000)]), 15000, "nothing of its own after the date");
  assert.equal(saved([at("2026-11-02", -3000)], []), 7000, "withdrawal");
  assert.equal(saved([at("2026-11-02", -30000)], []), 0);
  assert.equal(saved([at("2026-11-01", 5000), at("2026-12-01", 5000)], [at("2026-11-01", -1), at("2026-12-01", -1)]), 10000);
});

test("only the followed account's transfers count, on a personal account that still exists", () => {
  const accounts = [{ id: "s", name: "Saving", bank: "Test", iban: "BE68 5390 0754 7034" }, { id: "c", name: "Daily", bank: "Test" }];
  const tx = (id, accountId, amount, more = {}) => ({ id, accountId, amount, date: "2026-11-10", category: "Internal Transfer", ...more });
  const paid = tx("p", "c", -50, { counterpartyIban: "BE68539007547034" });
  const trip = goal("Trip", { saved: 100, accountId: "s", since: "2026-11-01" });
  const row = (transactions, list = accounts) => goalText(planned([trip], { accounts: list, transactions }));
  assert.match(row([paid]), /150,00[\s\S]*From transfers to Test — Saving/);
  assert.match(row([paid, tx("o", "s", 50)]), /150,00/);
  assert.match(row([tx("o", "s", 50), tx("i", "s", 3, { category: "Salary" }), tx("f", "s", -1, { category: "Other" })]), /150,00/);
  assert.match(row([paid, tx("i", "s", 3, { category: "Salary" })]), /100,00/, "the account speaks for itself, and interest is no transfer");
  const shared = row([paid], [{ ...accounts[0], ownership: "shared" }, accounts[1]]);
  assert.match(shared, /100,00[\s\S]*is shared now/);
  assert.match(row([paid], [accounts[1]]), /100,00[\s\S]*no longer there/);
  const a = planned([], { accounts: [{ ...accounts[0], ownership: "shared" }, accounts[1]] });
  a.elements.addGoal.handlers.click();
  assert.doesNotMatch(a.elements.goalAccount.innerHTML, /value="s"/);
  assert.match(a.elements.goalAccount.innerHTML, /None, I update it myself[\s\S]*value="c"/);
});

test("the monthly amount serves goals in order and passes its remainder on", () => {
  const outlook = (goals, monthly = 10000) => plain(S.goalsOutlook(goals, monthly, TODAY));
  const goals = [{ target: 150, saved: 0 }, { target: 80, saved: 80 }, { target: 100, saved: 50, by: "2027-01-31" }];
  const [first, reached, last] = outlook(goals);
  // 150 takes a month and a half, so the last 50 are complete within month 2.
  assert.deepEqual([first.months, reached.months, last.months], [2, 0, 2]);
  assert.deepEqual([last.saved, last.left, last.percent, last.need, last.met], [5000, 5000, 50, 2500, true]);
  assert.equal(outlook([goals[0], goals[1], { ...goals[2], target: 200 }])[2].months, 3);
  assert.equal(outlook([goals[0], goals[1], { ...goals[2], target: 200 }])[2].met, false);
  assert.deepEqual(outlook(goals, 0).map(o => o.months), [null, 0, null]);
  assert.deepEqual(outlook([{ target: 0, saved: 20 }, goals[0]]).map(o => [o.months, o.left, o.met]), [[null, 0, null], [2, 15000, null]]);
  assert.deepEqual(outlook([goals[2], goals[0]]).map(o => o.months), [1, 2]);
  assert.equal(outlook([goals[0]])[0].months, 2, "without the goals before it");
});

test("goals are moved and removed with focus kept, and nothing else changes", () => {
  const a = planned([goal("a"), goal("b", { target: 100 }), goal("c")], { transactions: [received("2026-10", 1000)] });
  const stored = () => plain([a.monthlyPlan(), a.limitsFor("personal"), a.state.transactions]);
  const before = stored();
  const rows = () => [...goalText(a).matchAll(/<strong class="sensitive">([^<]+)/g)].map(m => m[1]);
  const moves = id => [...goalText(a).matchAll(/data-goal-action="(up|down)" data-id="([^"]+)"/g)].filter(m => m[2] === id).map(m => m[1]);
  assert.deepEqual([moves("a"), moves("b"), moves("c")], [["down"], ["up", "down"], ["up"]]);
  const focused = [];
  // The buttons that exist after the move: the one now first has no "up".
  a.elements.goalList.querySelectorAll = () => ["edit", "down", "remove"].map(goalAction =>
    ({ dataset: { goalAction, id: "b" }, focus: () => focused.push(goalAction) }));
  a.fire("goalList", "click", { goalAction: "up", id: "b" });
  a.renderPlans();
  assert.deepEqual(rows(), ["b", "a", "c"]);
  assert.deepEqual(focused, ["down"]);
  assert.match(goalText(a), /About 2 months[\s\S]*About 26 months/);
  a.fire("goalList", "click", { goalAction: "remove", id: "b" });
  a.renderPlans();
  assert.deepEqual(rows(), ["a", "c"]);
  assert.equal(a.confirms.length, 1);
  assert.match(goalText(a), /About 24 months/);
  assert.deepEqual(plain(app(a.saved()).state.budget.goals.map(g => g.id)), ["a", "c"]);
  assert.deepEqual(stored(), before);
});

test("the dialog adds and edits a goal, and a changed amount restarts the count", () => {
  const accounts = [{ id: "s", name: "Saving", bank: "Test" }];
  const a = planned([goal("Old", { saved: 100, accountId: "s", since: "2026-11-01" })],
    { accounts, transactions: [{ id: "t", accountId: "s", amount: 20, date: "2026-11-10", category: "Internal Transfer" }] });
  const el = a.elements, submit = () => el.goalForm.handlers.submit({ preventDefault() {} });
  a.fire("goalList", "click", { goalAction: "edit", id: "Old" });
  assert.equal(el.goalSaved.value, 120);
  el.goalName.value = "Renamed";
  submit();
  assert.deepEqual([a.state.budget.goals[0].saved, a.state.budget.goals[0].since], [100, "2026-11-01"]);
  a.fire("goalList", "click", { goalAction: "edit", id: "Old" });
  el.goalSaved.value = "300";
  submit();
  assert.deepEqual([a.state.budget.goals[0].saved, a.state.budget.goals[0].since], [300, TODAY]);
  el.addGoal.handlers.click();
  assert.doesNotMatch(el.goalAccount.innerHTML, /value="s"/, "one goal per account");
  submit();
  assert.match(el.goalNotice.textContent, /name or a goal amount/);
  el.goalName.value = "Laptop";
  el.goalTarget.value = "800";
  el.goalBy.value = "2027-05-01";
  el.goalHold.checked = true;
  submit();
  const added = app(a.saved()).state.budget.goals[1];
  assert.deepEqual(plain(added), { id: added.id, name: "Laptop", target: 800, saved: 0, by: "2027-05-01", hold: true });
});

test("the Goal plan names the first unfinished goal", () => {
  const a = planned([goal("Done", { saved: 1200 }), goal("Next")]);
  a.fire("planForm", "input", {}, { name: "planKind", value: "goal" });
  assert.match(a.elements.planStatus.textContent, /Next: [^:]*left to save, reached in 24 months/);
});

test("answering the guide again edits the first goal and keeps the second", () => {
  const a = planned([goal("a", { by: "2027-05-01", hold: true }), goal("b")]);
  const answer = values => plain(a.applyGuideBudget(a.state.budget, { goal: values }).goals);
  const [first, second] = answer({ name: "Trip", target: 200, saved: 10 });
  assert.deepEqual([first.name, first.target, first.saved, first.hold, second.id], ["Trip", 200, 10, true, "b"]);
  assert.deepEqual(answer({ name: "", target: "", saved: "" }), plain(a.state.budget.goals));
});

// ---------- Household plan ----------
const member = (id, name, cents, variable = false) => ({ id, name, cents, variable });
const home = (members, essentialsCents = 0, reserveCents = 0) => ({ members, essentialsCents, reserveCents });
const couple = home([member("a", "Alex", 90000), member("b", "Sam", 60000, true)], 100000, 20000);
const month = TODAY.slice(0, 7);
const sharedSpend = (amount, category = "Dining & Cafés") =>
  ({ id: category + amount, date: month + "-03", amount: -amount, category, merchant: "Bistro", ownership: "shared" });
// Amounts that appear nowhere else.
const personalPlan = { salary: 4321, survivalBaseline: 1234.56, bufferBalance: 9876, hourlyRate: 11, hoursMonth: 87,
  studies: "studying", tracking: "hourly", hoursQuota: 613, variableSources: { salary: true }, leanShares: { salary: 70 },
  limitsByScope: { personal: { "Dining & Cafés": 777 } } };

function householdPage(household, more = {}, budget = {}) {
  const a = page({ transactions: [sharedSpend(40)], budget: { ...personalPlan, household, ...budget }, ...more });
  for (const id of ["memberModal"]) Object.assign(a.elements[id], { showModal() {}, close() {} });
  for (const id of ["planHours", "planMonthly"]) a.elements[id].validity = { valid: true };
  return a;
}
const renderScope = (a, scope) => { a.setScope(scope); a.renderBudget(); a.renderPlans(); a.renderOverview(); return a; };

// What is on screen on Overview, Budget and Plans: elements whose card and parents are all shown.
function visible(a) {
  const stack = [], shown = {};
  const html = read("index.html"), body = html.slice(html.indexOf("<body"));
  for (const [, close, tag, attrs] of body.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s+[^\s=>\/]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    if (close) { stack.pop(); continue; }
    const id = attrs.match(/\sid="([^"]+)"/)?.[1];
    const node = { id, hidden: a.elements[id]?.hidden ?? /\shidden(\s|$)/.test(attrs) };
    if (id && stack.concat(node).some(n => n.id === "view-overview" || n.id === "view-budget" || n.id === "view-plans") && !stack.concat(node).some(n => n.hidden)) {
      const { textContent = "", innerHTML = "", value = "" } = a.elements[id];
      shown[id] = `${textContent} ${innerHTML} ${value}`;
    }
    if (!/^(input|br|hr|img|meta|link|path|circle|rect|source)$/.test(tag)) stack.push(node);
  }
  return shown;
}
const digits = shown => Object.values(shown).join(" ").replace(/(\d)[.,\s\u00a0\u202f](?=\d)/g, "$1");
const PERSONAL_AMOUNTS = /4321|123456|9876|613|777/;

test("a household plan splits contributions, reducing the reserve before anything is missing", () => {
  const plan = h => plain(S.householdPlan(h));
  assert.equal(S.householdPlan(home([], 100000, 5000)), null);
  const one = plan(home([member("a", "Alex", 90000)]));
  assert.deepEqual([one.totalIncome, one.toFun, one.shortfall, one.sources], [900, 900, 0, [["Alex", 90000, "a"]]]);
  const two = plan(couple);
  assert.deepEqual([two.totalIncome, two.baseline, two.toBuffer, two.toFun, two.shortfall], [1500, 1000, 200, 300, 0]);
  assert.deepEqual([two.toInvest, two.toAside, two.surplus], [0, 0, 500]);
  const tight = plan({ ...couple, essentialsCents: 140000 });
  assert.deepEqual([tight.toBuffer, tight.toFun, tight.shortfall], [100, 0, 0]);
  const short = plan({ ...couple, essentialsCents: 160001 });
  assert.deepEqual([short.toBuffer, short.toFun, short.shortfall, short.toBaseline], [0, 0, 100.01, 1500]);
});

test("unusable household entries are dropped, valid ones survive a reload and count as data", () => {
  const good = member("a", "Alex", 90000, true);
  const first = app(JSON.stringify({ version: 2, budget: { household: { essentialsCents: -5, reserveCents: 2000, members: [good, null,
    member("b", "Sam", -100), member("c", "Kim", 0), member("d", "Lee", 10.5), member("e", "  ", 100), { name: "No id", cents: 100 },
    { id: "f", name: "n".repeat(90), cents: 100, variable: "yes" }] } } }));
  assert.deepEqual(plain(first.state.budget.household),
    home([good, member("f", "n".repeat(80), 100)], 0, 2000));
  first.saveState();
  assert.deepEqual(plain(app(first.saved()).state.budget.household), plain(first.state.budget.household));
  for (const household of [home([good]), home([], 100), home([], 0, 100)]) {
    const a = app(JSON.stringify({ version: 2, budget: { household } }));
    assert.equal(a.hasMeaningfulState(a.state), true);
  }
  const empty = app();
  assert.deepEqual(plain(empty.state.budget.household), home([]));
  assert.equal(empty.hasMeaningfulState(empty.state), false);
});

test("Personal, My share and All are the same with or without a household plan", () => {
  const snapshot = (household, scope) => {
    const a = renderScope(householdPage(household), scope);
    return plain([a.monthlyPlan(), a.limitsFor("personal"),
      Object.fromEntries(Object.entries(a.elements).map(([id, e]) => [id, [e.innerHTML, e.textContent, e.value, e.hidden]]))]);
  };
  for (const scope of ["personal", "my_share", "all"]) {
    assert.deepEqual(snapshot(couple, scope), snapshot(home([]), scope), scope);
  }
  for (const scope of ["my_share", "all"]) {
    const shown = visible(renderScope(householdPage(couple), scope));
    assert.equal("householdCard" in shown, false);
    assert.equal("limitScenario" in shown || "openLeanTest" in shown || "planForm" in shown, false);
    assert.ok("sharedPlans" in shown);
    assert.ok("planCard" in shown && "reserveCard" in shown);
  }
});

test("the Shared view shows no personal amount, with or without a household plan", () => {
  for (const household of [home([]), home([], 100000, 20000), couple]) {
    const a = householdPage(household, { accounts: [{ id: "j", bank: "KBC", name: "Joint", type: "Checking", balance: 2000, ownership: "shared" }] });
    renderScope(a, "personal");
    const shown = visible(renderScope(a, "shared"));
    assert.ok("householdCard" in shown && "ovIncome" in shown && "ovInsights" in shown);
    for (const id of ["planCard", "reserveCard", "studentTracker", "periodsCard", "billsCard", "subscriptionsCard", "completeMonths", "leanMonths"]) {
      assert.equal(id in shown, false, id);
    }
    assert.doesNotMatch(digits(shown), PERSONAL_AMOUNTS);
  }
  const a = renderScope(householdPage(home([])), "shared");
  const shown = visible(a);
  assert.equal(shown.ovSafeNote.trim(), "Add a household plan in Budget to see what is left.");
  assert.equal("ovSafeToSpend" in shown || "ovSafeLabel" in shown || "ovRunwayPill" in shown, false);
  assert.equal(a.elements.incomeLabel.textContent, "Income");
  assert.match(digits(shown), /4000/);
  assert.ok("householdPrompt" in shown && "sharedPlans" in shown);
  assert.equal("reviewScenario" in shown || "planForm" in shown || "goalCard" in shown, false);
  renderScope(a, "personal");
  const back = visible(a);
  assert.ok("ovSafeToSpend" in back && "ovRunwayPill" in back && "planCard" in back && "studentTracker" in back);
  assert.equal("householdCard" in back, false);
});

test("Overview in the Shared view takes income, flexible money, shortfall and runway from the household plan", () => {
  const accounts = [{ id: "j", bank: "KBC", name: "Joint", type: "Checking", balance: 2500, ownership: "shared" }];
  const a = renderScope(householdPage(couple, { accounts }), "shared");
  assert.match(digits(visible(a)), /150000/);
  assert.match(a.elements.ovSafeToSpend.textContent, /260/);
  assert.equal(a.elements.ovRunwayPill.textContent, "2.5 months of essentials");
  assert.match(a.elements.householdSplit.innerHTML, /Essentials[\s\S]*Set aside[\s\S]*Flexible/);
  assert.equal(a.elements.householdShortfall.hidden, true);
  const short = renderScope(householdPage({ ...couple, essentialsCents: 170000 }), "shared");
  assert.match(short.elements.ovSafeNote.textContent, /200.*below your monthly essentials/);
  assert.equal(short.elements.householdShortfall.hidden, false);
  assert.match(short.elements.householdShortfall.textContent, /200.*short of the shared essentials/);
});

test("contributions are added, checked, edited and removed, and a removed person's slider is forgotten", () => {
  const a = householdPage(home([member("b", "Sam", 60000, true)], 50000));
  renderScope(a, "shared");
  const submit = () => a.elements.memberForm.handlers.submit({ preventDefault() {} });
  a.click({ member: "new" });
  assert.equal(a.elements.removeMember.hidden, true);
  a.elements.mAmount.value = "900";
  submit();
  assert.equal(a.elements.memberNotice.textContent, "Enter a name.");
  a.elements.mName.value = "Sam";
  a.elements.mAmount.value = "-1";
  submit();
  assert.match(a.elements.memberNotice.textContent, /above zero/);
  a.elements.mAmount.value = "900,50";
  a.elements.mVariable.checked = true;
  submit();
  const added = a.state.budget.household.members[1];
  assert.deepEqual([added.name, added.cents, added.variable], ["Sam", 90050, true]);

  // Two people with one name keep their own slider.
  a.renderBudget();
  a.fire("variableControls", "input", { memberShare: "b" }, { value: "0" });
  assert.match(a.elements.scenarioTotals.innerHTML.match(/Income counted<\/span><strong>([^<]+)/)[1], /900[.,]50/);
  assert.equal(a.elements.householdShares.innerHTML.match(/data-member-share=/g).length, 2);
  assert.deepEqual(plain(a.state.budget.leanShares), { salary: 70 });

  a.click({ member: "b" });
  a.elements.removeMember.handlers.click();
  a.renderBudget();
  assert.deepEqual(plain(a.state.budget.household.members.map(m => m.id)), [added.id]);
  assert.match(a.elements.scenarioTotals.innerHTML.match(/Income counted<\/span><strong>([^<]+)/)[1], /900[.,]50/);
  assert.doesNotMatch(a.elements.householdShares.innerHTML, /data-member-share="b"/);
  a.click({ member: added.id });
  a.elements.mName.value = "<Kim>";
  submit();
  a.renderBudget();
  assert.match(a.elements.memberList.innerHTML, /&lt;Kim&gt;/);
  assert.equal(app(a.saved()).state.budget.household.members[0].name, "<Kim>");

  Object.assign(a.elements.householdEssentials, { value: "812.34", validity: { valid: true } });
  a.elements.householdEssentials.handlers.input();
  Object.assign(a.elements.householdReserve, { value: "-3", validity: { valid: false } });
  a.elements.householdReserve.handlers.input();
  assert.deepEqual([a.state.budget.household.essentialsCents, a.state.budget.household.reserveCents], [81234, 0]);
});

test("shared and personal limits are reviewed and applied apart", () => {
  const caps = { "Dining & Cafés": 500 };
  const a = householdPage(couple, {}, { limitsByScope: { personal: caps, shared: caps }, leanShares: {} });
  renderScope(a, "shared");
  assert.equal(a.elements.reviewScenario.textContent, "Review shared limits");
  assert.equal(a.elements.reviewScenario.hidden, false);
  assert.match(a.elements.scenarioExplain.textContent, /Shared money set aside stays fixed/);
  const card = visible(a);
  assert.ok("limitScenario" in card && "openLeanTest" in card && "sharedPlans" in card);
  assert.equal("planForm" in card || "planResult" in card || "goalCard" in card, false);
  const planBefore = plain([a.state.budget.household, a.monthlyPlan()]);
  a.elements.reviewScenario.handlers.click();
  assert.match(a.confirms.at(-1), /shared limits[\s\S]*household plan/);
  assert.doesNotMatch(a.confirms.at(-1), /personal/);
  assert.equal(a.limitsFor("shared")["Dining & Cafés"], 300);
  assert.equal(a.limitsFor("personal")["Dining & Cafés"], 500);
  assert.deepEqual(plain([a.state.budget.household, a.monthlyPlan()]), planBefore);

  renderScope(a, "personal");
  assert.equal(a.elements.reviewScenario.textContent, "Review personal limits");
  a.setLimit("Dining & Cafés", 9000, "personal");
  a.elements.reviewScenario.handlers.click();
  assert.match(a.confirms.at(-1), /personal limits/);
  assert.notEqual(a.limitsFor("personal")["Dining & Cafés"], 9000);
  assert.equal(a.limitsFor("shared")["Dining & Cafés"], 300);
});

const html = read("index.html");
const inView = (view, id) => {
  const from = html.indexOf(`id="view-${view}"`), to = html.indexOf('<section class="view"', from);
  return html.slice(from, to < 0 ? undefined : to).includes(`id="${id}"`);
};
// Records where a link lands: the page title, the element scrolled to and whether it took focus.
function landing(a, id) {
  const seen = {};
  a.elements[id].scrollIntoView = () => { seen.scrolled = true; };
  a.elements[id].querySelector = () => ({ focus() { seen.focused = true; } });
  return () => [a.elements.pageTitle.textContent, seen.scrolled, seen.focused];
}

test("no id appears twice in the page", () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test("each priority link opens the page that holds its target and focuses it", () => {
  const pages = { limitScenario: ["plans", "Plans"], profileSettings: ["budget", "Budget"], studentTracker: ["budget", "Budget"],
    selfEmployedCard: ["budget", "Budget"], reserveCard: ["budget", "Budget"], subscriptionsCard: ["budget", "Budget"], historyDetails: ["budget", "Budget"] };
  for (const [target, [view, title]] of Object.entries(pages)) {
    const a = page({ guide: "hidden" });
    assert.equal(inView(view, target), true, target);
    const where = landing(a, target);
    a.renderIdeas([{ target, action: "Open", title: "", detail: "", priority: 1 }]);
    a.fire("ovInsights", "click", { idea: "0" });
    assert.deepEqual(where(), [title, true, true], target);
  }
  const over = page({ guide: "hidden", transactions: [{ id: "f", date: TODAY, amount: -900, category: "Dining & Cafés", merchant: "Bar", ownership: "personal" }],
    budget: { salary: 1000, survivalBaseline: 800 } });
  const ideas = over.budgetIdeas(over.monthlyPlan(), over.getCurrentMonthStats(), over.spendingHistory());
  assert.equal(ideas.find(i => i.kind === "flexible").target, "limitScenario");
});

test("the lean-month test sits on Plans, with a button on Budget and a way back to Complete months", () => {
  assert.equal(inView("plans", "limitScenario") && inView("budget", "openLeanTest") && inView("budget", "completeMonths"), true);
  const a = page({ guide: "hidden" });
  const test = landing(a, "limitScenario"), months = landing(a, "completeMonths");
  a.elements.openLeanTest.handlers.click();
  assert.deepEqual(test(), ["Plans", true, true]);
  a.fire("leanMonths", "click", {});
  assert.deepEqual(months(), ["Budget", true, true]);
  assert.equal(a.elements.historyDetails.open, true);
});

test("the projection starts from the planned investment, keeps a typed amount and can return to the plan", () => {
  const a = page({ guide: "hidden", budget: { salary: 2000, survivalBaseline: 1000, sweepBufferPct: 20, sweepInvestPct: 30 } });
  const field = a.elements.simMonthly, note = a.elements.simPlanNote;
  field.defaultValue = "150";
  a.renderInvestments();
  assert.deepEqual([field.value, note.hidden], ["300", true]);
  field.value = "450";
  field.handlers.input();
  a.renderInvestments();
  assert.deepEqual([field.value, note.hidden], ["450", false]);
  assert.match(a.elements.simPlanText.textContent, /Your plan invests .*300.* a month/);
  a.elements.simReset.handlers.click();
  assert.deepEqual([field.value, note.hidden], ["300", true]);
  a.state.budget.sweepInvestPct = 40;
  a.renderInvestments();
  assert.equal(field.value, "400");

  const none = page({ guide: "hidden" });
  none.elements.simMonthly.defaultValue = "150";
  none.renderInvestments();
  assert.deepEqual([none.elements.simMonthly.value, none.elements.simPlanNote.hidden], ["150", true]);
});

test("See growth in Invest carries the new monthly total, capped at the flexible budget", () => {
  const a = page({ guide: "hidden", budget: { salary: 2000, survivalBaseline: 1000, sweepBufferPct: 20, sweepInvestPct: 30 } });
  for (const id of ["planHours", "planMonthly"]) a.elements[id].validity = { valid: true };
  for (const [monthly, total] of [["25", "325"], ["9999", "800"]]) {
    a.elements.planMonthly.value = monthly;
    a.fire("planForm", "input", {}, { name: "planKind", value: "growth" });
    assert.equal(a.elements.growthLink.hidden, false);
    a.elements.growthLink.handlers.click({ currentTarget: a.elements.growthLink });
    a.renderInvestments(); // The harness stubs renderAll, which switching pages runs.
    assert.equal(a.elements.pageTitle.textContent, "Investments");
    assert.equal(a.elements.simMonthly.value, total);
    assert.equal(a.elements.simPlanNote.hidden, false);
  }
  a.fire("planForm", "input", {}, { name: "planKind", value: "safety" });
  assert.equal(a.elements.growthLink.hidden, true);
});

test("Budget follows one reading order, with student hours right after the limits", () => {
  const order = ["planCard", "openLeanTest", "periodsCard", "billsCard", "subscriptionsCard", "studentTracker", "selfEmployedCard", "setAsideCard",
    "reserveCard", "monthlyCard", "historyDetails", "btnRecatAllBudget"].map(id => html.indexOf(`id="${id}"`));
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  for (const [studies, before] of [["studying", "periodsCard"], ["notStudying", "reserveCard"]]) {
    const a = page({ guide: "hidden", budget: { studies } });
    a.renderBudget();
    assert.deepEqual(a.elements[before].preceded, [a.elements.studentTracker, a.elements.selfEmployedCard, a.elements.setAsideCard], studies);
  }
});

// ---------- Month by month ----------
const totals = (income, essential = 0, flexible = 0, more = {}) => ({ incomeCents: income, essentialCents: essential, flexibleCents: flexible, oneOffCents: 0, records: 1, ...more });
const summary = (months, confirmed, today = TODAY) => plain(S.monthlySummary(months, confirmed, today));

test("a ticked month without records is zero, an unticked one is missing, a partial one never enters an estimate", () => {
  const result = summary({ "2026-09": totals(100, 10, 10), "2026-08": totals(200, 20, 20), "2026-07": totals(900000, 1, 1) },
    ["2026-10", "2026-09", "2026-08"]);
  const [oct, sep, , jul, jun] = result.months;
  assert.deepEqual(oct, { month: "2026-10", coverage: "complete", incomeCents: 0, essentialCents: 0, flexibleCents: 0, savingCents: 0 });
  assert.equal(sep.savingCents, 80);
  assert.equal(jul.coverage, "partial");
  assert.deepEqual(jun, { month: "2026-06", coverage: "missing", incomeCents: null, essentialCents: null, flexibleCents: null, savingCents: null });
  assert.deepEqual(result.medianIncome, { cents: 100, months: ["2026-10", "2026-09", "2026-08"] });
});

test("estimates need three complete months and average the middle two of an even number", () => {
  const months = { "2026-10": totals(100, 10), "2026-09": totals(200, 20), "2026-08": totals(400, 30), "2026-07": totals(800, 50) };
  const two = summary(months, ["2026-10", "2026-09"]);
  for (const key of ["medianIncome", "medianEssential", "medianSaving", "incomeVariation"]) assert.equal(two[key], null, key);
  assert.equal(summary(months, ["2026-10", "2026-09", "2026-08"]).medianIncome.cents, 200);
  const four = summary(months, Object.keys(months));
  assert.equal(four.medianIncome.cents, 300);
  assert.equal(four.medianEssential.cents, 25);
  assert.equal(four.medianSaving.cents, 275);
  assert.deepEqual(four.incomeVariation, { pct: 233, months: Object.keys(months) });
});

test("a median income of zero gives no variation, and saving can be negative", () => {
  const months = { "2026-10": totals(0, 500), "2026-09": totals(0, 300), "2026-08": totals(900, 100) };
  const result = summary(months, Object.keys(months));
  assert.equal(result.incomeVariation, null);
  assert.equal(result.medianSaving.cents, -300);
  assert.equal(result.medianSaving.savingWithoutOneOffsCents, undefined);
});

test("only the twelve closed months count, also across a new year", () => {
  const months = { "2027-01": totals(1), "2026-01": totals(2), "2025-12": totals(3) };
  const result = summary(months, Object.keys(months), "2027-01-10");
  assert.equal(result.months.length, 12);
  assert.equal(result.months[0].month, "2026-12");
  assert.equal(result.months[11].month, "2026-01");
  assert.equal(result.months[11].incomeCents, 2);
  assert.deepEqual(result.completeMonths, ["2026-01"]);
});

test("net worth takes the last dated personal snapshot of each month", () => {
  const snap = (date, value, scope = "personal") => ({ label: "x", date, value, scope });
  assert.deepEqual(plain(S.netWorthByMonth([snap("2026-09-20", 30), snap("2026-09-02", 10), snap("2026-09-20", 40),
    snap("2026-09-25", 99, "shared"), { label: "old", value: 5, scope: "personal" }, snap("2026-08-01", 0)], "personal")),
  { "2026-09": 40, "2026-08": 0 });
});

const buy = (id, cents, date = "2026-10-05", category = "Shopping") => ({ id, cents, date, category });
const unusual = (purchases, dismissed = []) => plain(S.unusualPurchases(purchases, dismissed, TODAY)).map(p => p.id);

test("a purchase is proposed from €100 and three times the usual one, among at least five", () => {
  const usual = [1, 2, 3, 4].map(n => buy("u" + n, 4000, "2026-09-0" + n));
  assert.deepEqual(unusual([...usual.slice(1), buy("big", 90000)]), []);
  assert.deepEqual(unusual([...usual, buy("edge", 12000)]), ["edge"]);
  assert.deepEqual(unusual([...usual, buy("below", 11999)]), []);
  const cheap = [1, 2, 3, 4].map(n => buy("c" + n, 1000));
  assert.deepEqual(unusual([...cheap, buy("hundred", 10000)]), ["hundred"]);
  assert.deepEqual(unusual([...cheap, buy("under", 9999)]), []);
  assert.deepEqual(unusual([...usual, buy("edge", 12000)], ["edge"]), []);
  assert.deepEqual(unusual([...usual, buy("now", 90000, "2026-11-02")]), []);
  assert.deepEqual(unusual([...usual, buy("old", 90000, "2025-10-31")]), []);
});

test("at most five exceptional purchases are proposed, newest first", () => {
  const usual = Array.from({ length: 20 }, (_, n) => buy("u" + n, 1000));
  const big = [1, 2, 3, 4, 5, 6].map(n => buy("b" + n, 20000, `2026-0${n}-10`));
  assert.deepEqual(unusual([...usual, ...big]), ["b6", "b5", "b4", "b3", "b2"]);
});

const spent = (id, date, amount, category = "Shopping", more = {}) => ({ id, date, amount, category, merchant: "Shop <b>", ownership: "personal", ...more });
const ledger = () => ["2026-08", "2026-09", "2026-10"].flatMap(m => [
  received(m, 1000), spent("rent" + m, m + "-02", -400, "Kot / Housing"), spent("a" + m, m + "-03", -20), spent("b" + m, m + "-04", -20)
]).concat(spent("big", "2026-10-09", -500), spent("moved", "2026-07-09", -50, "Shopping", { isTransfer: true }),
  spent("ours", "2026-06-09", -50, "Shopping", { ownership: "shared" }));

test("the card shows each month, its coverage and estimates with their months", () => {
  const a = page({ transactions: ledger(), budget: { confirmedMonths: ["2026-08", "2026-09", "2026-10"] },
    netWorthHistory: [{ label: "30 Oct", date: "2026-10-30", scope: "personal", value: 1234 }] });
  a.renderBudget();
  const body = () => a.elements.monthlyBody.innerHTML.replace(/[\u00a0\u202f]/g, " ");
  assert.match(body(), /Usual income<\/span>\s*<strong class="sensitive">1 000,00 €/);
  assert.match(body(), /Based on 3 complete months: October 2026, September 2026, August 2026/);
  assert.equal(body().match(/Based on 3 complete months/g).length, 1);
  assert.match(body(), /half are lower[\s\S]*Based on 3/);
  const [newest, older] = body().split("<details><summary>Show 9 older months</summary>");
  assert.equal(newest.match(/<th scope="row">/g).length, 3);
  assert.match(older, /<thead>/);
  const rows = body().split(/<tr>(?=<th scope="row">)/).slice(1);
  assert.equal(rows.length, 12);
  assert.match(rows[0], /October 2026[\s\S]*Complete[\s\S]*1 000,00 €[\s\S]*400,00 €[\s\S]*60,00 €[\s\S]*1 234,00 €/);
  assert.match(rows[1], /Not recorded/);
  assert.match(rows[3], /To confirm/); // July holds only an excluded transfer.
  assert.match(rows[4], /No records/); // June is shared only.
  assert.doesNotMatch(rows[4], /€/);
  a.setScope("shared");
  a.renderBudget();
  assert.equal(a.elements.monthlyCard.hidden, true);
});

test("under three complete months the card points to Complete months", () => {
  const a = page({ transactions: ledger(), budget: { confirmedMonths: ["2026-09", "2026-10"] } });
  a.renderBudget();
  assert.match(a.elements.monthlyBody.innerHTML, /Confirm at least 3 complete months[\s\S]*data-complete-months/);
  assert.doesNotMatch(a.elements.monthlyBody.innerHTML, /Usual/);
  a.fire("monthlyBody", "click", { completeMonths: "" });
  assert.equal(a.elements.historyDetails.open, true);
  a.fire("monthList", "change", { month: "2026-08" }, { checked: true });
  assert.match(a.elements.monthlyBody.innerHTML, /Usual income/);
});

test("more than three months are folded, and a ticked month without records can be unticked", () => {
  const a = page({ transactions: ledger(), budget: { confirmedMonths: ["2026-05", "2026-08", "2026-09", "2026-10"] } });
  a.renderBudget();
  assert.match(a.elements.monthlyBody.innerHTML, /<details><summary>Based on 4 complete months<\/summary>/);
  assert.match(a.elements.monthList.innerHTML, /data-month="2026-05" checked/);
});

test("marking or dismissing an exceptional purchase leaves the plan, limits and transactions alone", () => {
  const state = { transactions: ledger(), budget: { salary: 900, envelopes: { Shopping: 80 }, confirmedMonths: ["2026-08", "2026-09", "2026-10"] } };
  const a = page(state);
  a.renderBudget();
  assert.match(a.elements.monthlyBody.innerHTML, /data-unusual-oneoff="big"[\s\S]*data-usual="big"/);
  assert.match(a.elements.monthlyBody.innerHTML, /Shop &lt;b&gt;/);
  assert.doesNotMatch(a.elements.monthlyBody.innerHTML, /Without one-off/);
  const kept = x => plain({ plan: x.monthlyPlan(), limits: x.limitsFor(), transactions: x.state.transactions.map(({ oneOff, ...t }) => t) });
  const before = kept(a);
  a.fire("monthlyBody", "click", { usual: "big" });
  a.renderBudget();
  assert.doesNotMatch(a.elements.monthlyBody.innerHTML, /data-usual/);
  const again = app(a.saved(), undefined, TODAY);
  assert.deepEqual(plain(again.state.budget.usualPurchases), ["big"]);
  assert.equal(again.hasMeaningfulState({ budget: again.state.budget }), true);
  assert.deepEqual(kept(a), before);

  const b = page(state);
  b.fire("monthlyBody", "click", { unusualOneoff: "big" });
  b.renderBudget();
  assert.doesNotMatch(b.elements.monthlyBody.innerHTML, /data-usual/);
  assert.match(b.elements.monthlyBody.innerHTML.replace(/[\u00a0\u202f]/g, " "), /Without one-off purchases: 560,00 €/);
  assert.equal(b.state.transactions.find(t => t.id === "big").oneOff, true);
  assert.deepEqual(kept(b), before);
});

test("dismissed ids are cleaned on load and dropped once their transaction is gone", () => {
  assert.deepEqual(plain(S.cleanSituation({ usualPurchases: ["a", 3, "", "a", null] }).usualPurchases), ["a"]);
  const a = app(JSON.stringify({ version: 2, transactions: [spent("here", "2026-10-01", -1)], budget: { usualPurchases: ["here", "gone"] } }));
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.budget.usualPurchases), ["here"]);
});

test("a new net worth snapshot records its Brussels date", () => {
  const a = page({ guide: "hidden", netWorthHistory: [] });
  a.fire("btnLogSnapshot", "click", {});
  assert.equal(a.state.netWorthHistory[0].date, TODAY);
  assert.ok(a.state.netWorthHistory[0].label);
});

// ---------- Recommendation history ----------
const answer = (over = {}) => ({ id: "a1", date: TODAY, version: 1, scope: "personal", kind: "limit", subject: "Dining & Cafés",
  cents: 5000, decision: "refused", ...over });
const priorityAnswer = (over = {}) => answer({ kind: "priority", subject: "reserve", cents: null, level: "normal", ...over });
const advised = () => ({
  guide: "hidden",
  budget: { salary: 1000, survivalBaseline: 500, sweepBufferPct: 45, sweepInvestPct: 30,
    envelopes: { Groceries: 10, "Dining & Cafés": 10, Shopping: 10 } },
  transactions: [
    ...["2026-08", "2026-09", "2026-10"].map(m => spent(m, m + "-10", -43, "Dining & Cafés")),
    spent("g", "2026-11-02", -60, "Groceries"), spent("d", "2026-11-03", -40, "Dining & Cafés"),
    spent("s", "2026-11-04", -30, "Shopping")
  ]
});
function advicePage(state = advised()) {
  const a = page(state);
  for (const id of ["limitReview", "planReview"]) Object.assign(a.elements[id], { showModal() {}, close() {} });
  return a;
}
const titles = a => {
  a.renderOverview();
  return [...a.elements.ovInsights.innerHTML.matchAll(/<strong>([^<]*)<\/strong>/g)].map(m => m[1]);
};
const suggested = a => {
  a.renderBudget();
  return a.elements.envelopesContainer.innerHTML.includes('data-proposal="Dining &amp; Cafés"');
};
const decline = a => a.fire("envelopesContainer", "click", { decline: "Dining & Cafés", amount: "43" });
const applySuggested = a => {
  a.fire("envelopesContainer", "click", { proposal: "Dining & Cafés", amount: "43" });
  a.fire("applyLimit", "click", {});
};
const comparePlan = a => {
  a.elements.planMonthly.value = "100";
  a.fire("reviewPlan", "click", {});
  a.fire("applyPlan", "click", {});
};

test("without permission no answer is stored, and a refusal lasts until the page reloads", () => {
  const a = advicePage();
  assert.equal(a.state.advice.allowed, false);
  assert.equal(suggested(a), true);
  decline(a);
  assert.equal(suggested(a), false);
  assert.equal(a.toasts.at(-1), "Hidden for now. Allow the recommendation history in My account to remember it.");
  const [first] = titles(a);
  a.fire("ovInsights", "click", { refuse: "0" });
  assert.equal(titles(a).includes(first), false);
  assert.equal(a.saved().includes(first), false);
  applySuggested(a);
  assert.equal(suggested(a), true, "accepting clears the refusal");
  a.fire("reviewScenario", "click", {});
  comparePlan(a);
  assert.deepEqual(plain(JSON.parse(a.saved()).advice), { allowed: false, entries: [] });

  const b = advicePage();
  decline(b);
  b.saveState();
  assert.equal(suggested(advicePage(JSON.parse(b.saved()))), true);
});

test("with permission each answer is stored without merchants, records, balances or typed text", () => {
  const state = { ...advised(), advice: { allowed: true } };
  state.budget.envelopes["Dining & Cafés"] = 900; // Room for the lean-month test to lower.
  const a = advicePage(state);
  a.fire("reviewScenario", "click", {});
  decline(a);
  applySuggested(a);
  a.renderOverview();
  a.fire("ovInsights", "click", { refuse: "0" });
  comparePlan(a);
  const entries = JSON.parse(a.saved()).advice.entries;
  assert.deepEqual([...new Set(entries.map(e => `${e.kind} ${e.decision}`))],
    ["scenario accepted", "limit refused", "limit accepted", "priority refused", "plan accepted"]);
  for (const e of entries) {
    assert.deepEqual(Object.keys(e).sort(), ["cents", "date", "decision", "id", "kind", "scope", "subject", "version",
      ...(e.kind === "priority" ? ["level"] : [])].sort());
  }
  assert.equal(entries.filter(e => e.kind === "scenario").length, new Set(entries.filter(e => e.kind === "scenario").map(e => e.subject)).size);
  assert.deepEqual(entries.filter(e => e.kind === "limit").map(e => e.cents), [4300, 4300]);
  assert.equal(entries.at(-1).subject, "safety");
  assert.equal(entries.at(-1).cents, 10000);
  assert.doesNotMatch(JSON.stringify(entries), /merchant|balance|Bar/);
  assert.equal(suggested(a), true);
  assert.match(a.elements.adviceList.innerHTML, /Plan: Safety[\s\S]*Accepted[\s\S]*class="sensitive"/);
});

test("a refused limit stays hidden within 20% of the refused amount, for that category and view only", () => {
  const hides = (over, entries = [answer()]) => S.adviceHides(entries,
    { kind: "limit", subject: "Dining & Cafés", scope: "personal", cents: 5000, ...over }, TODAY);
  assert.deepEqual([3999, 4000, 6000, 6001].map(cents => hides({ cents })), [false, true, true, false]);
  assert.equal(hides({ subject: "Shopping" }), false);
  assert.equal(hides({ scope: "shared" }), false);
  assert.equal(hides({}, [answer(), answer({ kind: "scenario", decision: "accepted" })]), false);
  const a = advicePage({ ...advised(), advice: { allowed: true, entries: [answer({ cents: 3584 })] } });
  assert.equal(suggested(a), false, "43 is within 20% of 35.84");
  assert.equal(suggested(advicePage({ ...advised(), advice: { allowed: true, entries: [answer({ cents: 3583 })] } })), true);
});

test("a refused priority returns after 90 days, or when it turns urgent", () => {
  const hides = (date, urgency, level = "normal") => S.adviceHides([priorityAnswer({ date, level })],
    { kind: "priority", subject: "reserve", scope: "personal", urgency }, TODAY);
  assert.equal(hides("2026-08-18", 2), true, "89 days");
  assert.equal(hides("2026-08-17", 2), false, "90 days");
  assert.equal(hides(TODAY, 4), false);
  assert.equal(hides(TODAY, 4, "high"), true);
  assert.equal(S.adviceHides([priorityAnswer()], { kind: "priority", subject: "reserve", scope: "shared", urgency: 2 }, TODAY), false);
});

test("hiding a priority lets the next one take its place, and the AI signals carry nothing from the history", () => {
  const a = advicePage({ ...advised(), advice: { allowed: true } });
  const before = titles(a);
  assert.deepEqual(before, ["Groceries over limit", "Reserve below your target"]);
  a.fire("ovInsights", "click", { refuse: "0" });
  const after = titles(a);
  assert.equal(after.length, before.length);
  assert.equal(after.includes(before[0]), false);
  const signals = a.ideaSignals(a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory()));
  for (const signal of signals) assert.deepEqual(Object.keys(signal), ["kind", "priority"]);
});

test("a shortfall has no refuse button and cannot be hidden by a stored entry", () => {
  const a = advicePage({ guide: "hidden", budget: { salary: 100, survivalBaseline: 500 },
    advice: { allowed: true, entries: [priorityAnswer({ subject: "shortfall", level: "high" })] } });
  assert.equal(titles(a)[0], "Essentials exceed planned income");
  assert.doesNotMatch(a.elements.ovInsights.innerHTML, /data-refuse/);
  assert.deepEqual(plain(a.state.advice.entries), []);
});

test("the history is capped, cleaned on load and survives a reload", () => {
  const valid = [answer(), priorityAnswer({ id: "a2", subject: "limit|Shopping" }), answer({ id: "a3", kind: "plan", subject: "goal" })];
  const bad = [null, "x", answer({ kind: "tip" }), answer({ subject: "Night shop" }), priorityAnswer({ subject: "setup" }),
    priorityAnswer({ subject: "limit|Night shop" }), priorityAnswer({ level: "low" }), answer({ kind: "plan", subject: "luck" }),
    answer({ cents: 0 }), answer({ date: "2026-02-31" }), answer({ decision: "maybe" }), answer({ scope: "x" })];
  const a = app(JSON.stringify({ version: 2, advice: { allowed: true, entries: [...bad, ...valid.map(e => ({ ...e, merchant: "Bar" }))] } }));
  assert.deepEqual(plain(a.state.advice.entries), valid);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.advice), { allowed: true, entries: valid });

  const full = advicePage({ ...advised(), advice: { allowed: true, entries: Array.from({ length: 200 }, (_, i) => answer({ id: "n" + i })) } });
  applySuggested(full);
  assert.equal(full.state.advice.entries.length, 200);
  assert.equal(full.state.advice.entries[0].id, "n1");
  assert.equal(S.cleanAdvice({ entries: Array.from({ length: 201 }, () => answer()) }, ["Dining & Cafés"]).entries.length, 200);
});

test("turning the history off asks what to do with it, and entries can be removed", () => {
  const state = { ...advised(), advice: { allowed: true, entries: [answer(), answer({ id: "a2", subject: "Shopping" })] } };
  const a = advicePage(state);
  a.fire("adviceList", "click", { advice: "a2" });
  assert.deepEqual(plain(a.state.advice.entries.map(e => e.id)), ["a1"]);
  a.fire("adviceAllowed", "change", {}, { checked: false });
  assert.deepEqual(plain(a.state.advice), { allowed: false, entries: [] });
  assert.match(a.confirms.at(-1), /Cancel to keep it/);

  const b = advicePage(state);
  b.cancel();
  b.fire("adviceAllowed", "change", {}, { checked: false });
  assert.equal(b.state.advice.allowed, false);
  assert.equal(b.state.advice.entries.length, 2);
  assert.equal(suggested(b), true, "kept entries have no effect while off");
  assert.deepEqual([b.elements.adviceHistory.hidden, b.elements.adviceOff.hidden], [false, false]);
  b.fire("adviceList", "click", { advice: "a2" });
  b.fire("adviceDelete", "click", {});
  assert.deepEqual(plain(b.state.advice.entries.map(e => e.id)), ["a1"]);

  assert.equal(b.confirms.at(-1), "Delete the recommendation history?");
  const c = advicePage(state);
  c.fire("adviceDelete", "click", {});
  assert.deepEqual(plain(c.state.advice), { allowed: true, entries: [] });
});

test("a refusal at the first self-employment threshold does not hide the second", () => {
  const a = student({ independent: 100 });
  a.state.advice.allowed = true;
  a.state.transactions.push(income("2026-02-01", 9000));
  assert.equal(priority(a).kind, "selfEmployed");
  a.state.advice.entries.push(priorityAnswer({ subject: "selfEmployed", level: "high" }));
  assert.equal(priority(a), undefined);
  a.state.transactions.push(income("2026-03-01", 9000));
  assert.equal(priority(a).kind, "selfEmployedMain");
});

// ---------- Check of the suggestions ----------
// Cents per closed month before TODAY, newest (October 2026) first.
const back = amounts => Object.fromEntries(amounts.flatMap((cents, i) => cents === null ? [] : [[new Date(Date.UTC(2026, 9 - i, 1)).toISOString().slice(0, 7), cents]]));
const closedBack = count => Object.keys(back(Array(count).fill(1)));
const check = (amounts, confirmed = closedBack(12), today = TODAY) => plain(S.checkPredictions({ Groceries: back(amounts) }, confirmed, today));

test("a past prediction uses the suggestion rule and never its own or a later month", () => {
  const amounts = [1000, 5000, 4000, 4200, 4100, 3900, 4000, 4050, 4000, 3000, 4000, 4000];
  assert.deepEqual(plain(S.suggestLimit([31000, 4220, 3900, 0, 0, 0])), { limit: 43, count: 3 });
  assert.equal(S.suggestLimit([0, 0, 1, 1, 1, 1]), null, "nothing in the last two months");
  // Only October has a target; its prediction must not move with October.
  const only = (changed) => {
    const cents = back(changed);
    return S.suggestLimit(closedBack(7).slice(1).map(m => cents[m] || 0)).limit;
  };
  assert.equal(only(amounts), only([999999, ...amounts.slice(1)]));
  // Every target from three back: newer months do not change its errors.
  const older = closedBack(12).slice(2);
  assert.deepEqual(check(amounts, older).categories, check([999999, 888888, ...amounts.slice(2)], older).categories);
});

test("a pair needs the month and the one before it complete; zero in a complete month is real", () => {
  const amounts = Array(12).fill(1000);
  assert.equal(check(amounts).categories.Groceries.months, 6);
  const gap = closedBack(12).filter(m => m !== "2026-09");
  assert.equal(check(amounts, gap).categories.Groceries.months, 4, "neither September nor October, whose guess is September");
  // The six months behind a prediction need no confirmation.
  assert.equal(check(amounts, closedBack(4)).categories.Groceries.months, 3);
  const zero = check([0, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]).categories.Groceries;
  assert.deepEqual([zero.months, zero.benchmarkCents, zero.simpleCents], [6, 167, 167]);
});

test("errors less than 5% apart count as the same", () => {
  // With €100 everywhere else the prediction is €100: the errors differ by September's distance to it.
  const run = (september, october) =>
    check([october, september, 10000, 10000, 10000, 10000, 10000, 10000, 10000], closedBack(4)).categories.Groceries;
  assert.equal(run(10000, 20000).better, "same", "equal errors");
  const under = run(14900, 105100);
  assert.deepEqual([under.benchmarkCents, under.simpleCents, under.better], [33333, 31700, "same"], "4.9%");
  const exact = run(10600, 21400);
  assert.deepEqual([exact.benchmarkCents, exact.simpleCents, exact.better], [4000, 3800, "simple"], "5%");
  assert.equal(run(9000, 20000).better, "benchmark");
});

test("a gap under €1 on average is rounding, not a winner", () => {
  const fixed = checked({}, Array(12).fill(1199));
  assert.match(shown(fixed), /Both were about as close/);
  assert.doesNotMatch(limits(fixed), /closer recently/);
  // Three pairs, so a €3 gap between the sums is exactly €1 on average.
  const better = september => check([10600, september, 10000, 10000, 10000, 10000, 10000, 10000, 10000], closedBack(4)).categories.Groceries.better;
  assert.equal(better(10300), "simple");
  assert.equal(better(10299), "same");
});

test("revisions name the month that entered and the one that left, also across a year", () => {
  const months = { "2026-12": 6200, "2026-11": 6000, "2026-10": 5000, "2026-09": 4000, "2026-08": 4000, "2026-07": 4000, "2026-06": 3800 };
  const result = plain(S.checkPredictions({ Groceries: months, Shopping: {} }, [], "2027-01-10"));
  assert.deepEqual(result.revisions, [{ category: "Groceries", before: 40, after: 45,
    entered: { month: "2026-12", cents: 6200 }, left: { month: "2026-06", cents: 3800 } }]);
  assert.deepEqual(result.categories, {});
  assert.equal(result.missingMonths, 4);
});

test("the missing complete months are the fewest that give three pairs", () => {
  const missing = confirmed => check([], confirmed).missingMonths;
  assert.equal(missing([]), 4);
  assert.equal(missing(closedBack(2)), 2);
  assert.equal(missing(closedBack(7).filter((_, i) => i % 2 === 0)), 2);
  assert.equal(missing(closedBack(4)), 0);
});

const history = (amounts, category = "Dining & Cafés") => Object.entries(back(amounts)).map(([m, cents]) => spent(category + m, m + "-10", -cents / 100, category));
const checked = (more = {}, amounts = Array(12).fill(4300)) => advicePage({ guide: "hidden",
  budget: { envelopes: { "Dining & Cafés": 10 }, confirmedMonths: closedBack(12) }, transactions: history(amounts), ...more });
const shown = a => {
  a.renderBudget();
  return a.elements.predictionBody.innerHTML.replace(/[\u00a0\u202f]/g, " ");
};
const limits = a => a.elements.envelopesContainer.innerHTML.replace(/[\u00a0\u202f]/g, " ");

test("the block shows both errors, ignores one-off purchases and leaves suggestions alone", () => {
  const a = checked();
  assert.match(shown(a), /Dining &amp; Cafés: off by 0,00 € on average over 6 months\. Repeating last month’s amount: off by 0,00 €\. Both were about as close\./);
  const before = [shown(a), plain([...a.spendingHistory().suggestions])];
  a.state.transactions.push(spent("one", "2026-10-02", -900, "Dining & Cafés", { oneOff: true }),
    spent("two", "2026-05-02", -900, "Dining & Cafés", { oneOff: true }));
  assert.deepEqual([shown(a), plain([...a.spendingHistory().suggestions])], before);
});

test("a note appears on the suggestion when last month's amount was closer", () => {
  const a = checked({}, [8000, 8000, 8000, 8000, 8000, 4000, 4000, 4000, 4000, 4000, 4000, 4000]);
  assert.match(shown(a), /Repeating last month’s amount was closer\./);
  assert.match(limits(a), /Last month’s amount was closer recently/);
  assert.match(limits(a), /data-amount="80"/);
  a.fire("monthList", "change", { month: "2026-10" }, { checked: false });
  for (const month of closedBack(5)) a.fire("monthList", "change", { month }, { checked: false });
  assert.doesNotMatch(limits(a), /closer recently/);
  assert.match(a.elements.predictionBody.innerHTML, /still missing for a comparison: 2\.[\s\S]*data-complete-months/);
  a.fire("predictionBody", "click", { completeMonths: "" });
  assert.equal(a.elements.historyDetails.open, true);
});

test("a category without enough history says so", () => {
  const a = checked({}, [4300, 4300]);
  assert.match(shown(a), /No category has enough past spending/);
  assert.doesNotMatch(a.elements.predictionBody.innerHTML, /data-complete-months/);
});

test("at most six categories are listed, the highest spending first", () => {
  const names = ["Groceries", "Shopping", "Dining & Cafés", "Transportation", "Healthcare", "Subscriptions", "Kot / Housing"];
  const a = checked({ budget: { envelopes: Object.fromEntries(names.map(n => [n, 0])), confirmedMonths: closedBack(12) },
    transactions: names.flatMap((n, i) => history(Array(12).fill((i + 1) * 100), n)) });
  const text = shown(a);
  assert.equal(text.match(/off by 0,00 € on average/g).length, 6);
  assert.doesNotMatch(text, /Groceries:/);
  assert.ok(text.indexOf("Kot / Housing") < text.indexOf("Shopping"));
});

// August to October set the suggestion at 43; May to July were lower, so it changed from a month ago.
const revised = [5500, 5500, 5500, 4300, 4300, 4300, 4300, 4300];
const refusedAt = (cents, allowed = true) => checked({ advice: { allowed, entries: [answer({ date: "2026-10-03", cents })] } }, revised);

test("a refused suggestion is hidden at 20% with its revision, and shown with its note at 21%", () => {
  const free = checked({}, revised);
  assert.match(shown(free), /suggested 43,00 € → 49,00 €: October \(55,00 €\) replaced April \(43,00 €\)/);
  assert.doesNotMatch(limits(free), /You refused/);

  const at20 = checked({ advice: { allowed: true, entries: [answer({ cents: 6125 })] } }, revised);
  assert.doesNotMatch(shown(at20), /suggested/);
  assert.doesNotMatch(limits(at20), /data-proposal/);

  const at21 = refusedAt(4050);
  assert.match(shown(at21), /suggested 43,00 €/);
  assert.match(limits(at21), /You refused 40,50 € in October\. New amount: 49,00 €\./);

  const off = refusedAt(4050, false);
  shown(off);
  assert.doesNotMatch(limits(off), /You refused/);
});

test("the refusal note compares the amount shown after the calendar adjustment", () => {
  const a = refusedAt(9800);
  a.state.budget.periods.push(period("2026-11-01", "2026-11-30", { limitsPct: 50 }));
  shown(a);
  assert.match(limits(a), /You refused 98,00 € in October\. New amount: 25,00 €\./);
});

test("an accepted limit shows its outcome once the following month is over and complete", () => {
  const accepted = (date, confirmed = closedBack(12), allowed = true) => shown(checked({
    budget: { envelopes: { "Dining & Cafés": 10 }, confirmedMonths: confirmed },
    advice: { allowed, entries: [answer({ date, cents: 4300, decision: "accepted" })] } }));
  assert.match(accepted("2026-09-20"), /Accepted limits[\s\S]*limit 43,00 € accepted in September: 43,00 € spent in October\./);
  assert.doesNotMatch(accepted("2026-10-20"), /Accepted limits/, "November is not over");
  assert.doesNotMatch(accepted("2026-09-20", closedBack(12).slice(1)), /Accepted limits/, "October not confirmed");
  assert.doesNotMatch(accepted("2026-09-20", closedBack(12), false), /Accepted limits/);
  assert.match(accepted("2025-12-20"), /accepted in December 2025: 43,00 € spent in January\./);
});

test("category names keep letters and lose anything that could become markup", () => {
  assert.equal(S.cleanCategoryName("  Santé\n  &  bien-être  "), "Santé & bien-être");
  assert.equal(S.cleanCategoryName('<b>"Pets"|\u0007</b>'), "bPets/b");
  for (const raw of ["x", "a".repeat(31), "<>", "constructor", 7, null]) assert.equal(S.cleanCategoryName(raw), "", String(raw));
  assert.deepEqual(plain(S.cleanCategories(["Pets", "pets", "shopping", "<", "Dons"], ["Shopping"])), ["Pets", "Dons"]);
  assert.equal(S.cleanCategories(Array.from({ length: 30 }, (_, i) => "Cat " + i)).length, 20);
});

const unsorted = (id, merchant, more) => ({ id, date: "2026-11-02", merchant, amount: -20, category: "Other", ownership: "personal", ...more });

// Activity with the suggestion dialog. `answers` gives the server's answer for each name it knows.
async function suggest(answers, state = {}, respond) {
  const bodies = [];
  const a = page({ transactions: [unsorted("1", "Toutou Salon"), unsorted("2", "TOUTOU SALON"),
    unsorted("3", "Virement instantané Maison du Chien"), unsorted("4", "Moved away", { isTransfer: true })], ...state },
    async (url, init) => {
      if (url !== "/api/suggest-categories") return Response.json({ ok: true });
      const body = JSON.parse(init.body);
      bodies.push(body);
      const given = respond?.(body, bodies.length, init);
      if (given) return given;
      return Response.json({ results: body.names.flatMap(({ name }, item) => {
        const [category, confirmed = false] = [answers[name] ?? []].flat();
        return category ? [{ item, category, confirmed }] : [];
      }) });
    });
  const dialog = a.elements.categoryReview;
  dialog.showModal = () => {};
  const open = () => a.fire("btnSuggestCategories", "click", {});
  open();
  const groups = a.elements.categoryGroups;
  const accepts = new Map();
  groups.querySelector = selector => accepts.get(selector) ?? accepts.set(selector, { disabled: false }).get(selector);
  const press = dataset => groups.handlers.click({ target: { closest: () => ({ dataset }) } });
  const ask = () => a.elements.askCategories.handlers.click({});
  return Object.assign(a, {
    bodies, ask, open,
    accept: (i = 0) => press({ acceptCategory: String(i) }), refuse: (i = 0) => press({ refuseCategory: String(i) }),
    tick: (row, checked) => groups.handlers.change({ target: { dataset: { row }, checked } }),
    acceptButton: (i = 0) => groups.querySelector(`[data-accept-category="${i}"]`),
    rename: (value, i = 0) => groups.handlers.input({ target: { dataset: { categoryName: String(i) }, value } }),
    status: () => a.elements.categoryStatus.textContent,
    blocks: () => [...groups.innerHTML.matchAll(/role="group" aria-label="([^"]*)"/g)].map(m => m[1]),
    row: id => a.state.transactions.find(t => t.id === id)
  });
}
const spendTotals = a => plain([a.getCurrentMonthStats().spend, a.getCurrentMonthStats().discretionarySpend, a.getCurrentMonthStats().excluded]);
const both = { "Toutou Salon": "Pets", "Maison du Chien": "Pets" };
const unknownShops = (count, name = i => "Zz " + String.fromCharCode(97 + i).repeat(4)) =>
  Array.from({ length: count }, (_, i) => unsorted(String(i), name(i)));
const sentNames = body => body.names.map(n => n.name);

test("only ticked merchant names and category names are sent, after the button", async () => {
  const a = await suggest({});
  assert.deepEqual(a.bodies, []);
  assert.match(a.elements.categoryNames.innerHTML, /Toutou Salon[\s\S]*2 transactions[\s\S]*Maison du Chien[\s\S]*1 transaction/);
  assert.doesNotMatch(a.elements.categoryNames.innerHTML, /Moved away|Virement/);
  const tick = (merchant, checked) => a.elements.categoryNames.handlers.change({ target: { dataset: { merchant }, checked } });
  tick("0", false);
  tick("1", false);
  assert.equal(a.elements.askCategories.disabled, true);
  tick("1", true);
  await a.ask();
  assert.deepEqual(a.bodies, [{ names: [{ name: "Maison du Chien", not: [] }], categories: [], lang: "en", consent: true }]);
  assert.equal(a.status(), "1 name without a suggestion. It stays in Other.");
});

test("amounts written inside a merchant name are neither shown, sent nor learned", async () => {
  const labels = ["Toutou 12,50 EUR", "Toutou 1 234,56 €", "TOUTOU 45 euros 05/12/2026", "Toutou BE68 5390 0754 7034", "Virement Toutou 539-0075470-34"];
  const a = await suggest({ Toutou: "Pets" }, { transactions: labels.map((merchant, i) => unsorted(String(i), merchant)) });
  await a.ask();
  assert.deepEqual(sentNames(a.bodies[0]), ["Toutou"]);
  assert.match(a.elements.categoryNames.innerHTML, /Toutou<\/span> · 5 transactions/);
  a.accept();
  assert.ok(a.state.transactions.every(t => t.category === "Pets"));
  assert.deepEqual(plain(a.state.rules.filter(r => r.category === "Pets").map(r => r.keyword)), ["toutou"]);
});

test("confirmed rows come first, each with its mark, under the map credit", async () => {
  const a = await suggest({ "Toutou Salon": "Pets", "Maison du Chien": ["pets", true] });
  await a.ask();
  const html = a.elements.categoryGroups.innerHTML;
  assert.deepEqual(a.blocks(), ["Pets"]);
  assert.match(html, /Maison du Chien[\s\S]*1 transaction <small>Confirmed on OpenStreetMap[\s\S]*Toutou Salon[\s\S]*2 transactions <small>To check/);
  assert.match(html, /href="https:\/\/www\.openstreetmap\.org\/copyright"[^>]*>Map data © OpenStreetMap contributors/);
});

test("nothing changes before Accept, which keeps the totals and teaches one rule per merchant", async () => {
  const a = await suggest(both);
  await a.ask();
  assert.deepEqual(plain(a.state.categories), []);
  assert.equal(a.row("1").category, "Other");
  // Moved elsewhere between the proposal and Accept.
  Object.assign(a.row("2"), { category: "Groceries", catSource: "learned" });
  const before = spendTotals(a);
  a.accept();
  assert.deepEqual(plain(a.state.categories), ["Pets"]);
  assert.equal(a.state.budget.envelopes.Pets, 0);
  assert.deepEqual(["1", "2", "3", "4"].map(id => a.row(id).category), ["Pets", "Groceries", "Pets", "Other"]);
  assert.deepEqual([a.row("1").catSource, a.row("1").isTransfer], ["learned", false]);
  assert.deepEqual(plain(a.state.rules.filter(r => r.category === "Pets").map(r => r.keyword).sort()), ["maison du chien", "toutou salon"]);
  assert.equal(a.toasts.at(-1), "2 transaction(s) moved to Pets.");
  assert.equal(a.status(), "All suggestions are handled.");
  assert.deepEqual(spendTotals(a), before);
  // A later import of the same merchants gets the category.
  a.commitCsv(a.prepareCsv("Date,Merchant,Amount\n03/11/2026,Virement instantané Maison du Chien,-9\n03/11/2026,Virement instantané Someone,-9"));
  assert.deepEqual(plain(a.state.transactions.slice(0, 2).map(t => [t.merchant.includes("Chien"), t.category]).sort()), [[false, "Other"], [true, "Pets"]]);
  // It survives a reload, and removing it leaves no trace.
  const b = page(JSON.parse(a.saved()));
  assert.deepEqual(plain(b.state.categories), ["Pets"]);
  assert.equal(b.setLimit("Pets", 40, "personal"), true);
  b.state.budget.envelopes.Pets = 30;
  b.elements.ownCategoryList.handlers.click({ target: { closest: () => ({ dataset: { delCategory: "Pets" } }) } });
  assert.match(b.confirms.at(-1), /Remove the category Pets\?/);
  assert.doesNotMatch(JSON.stringify([b.state.categories, b.state.transactions, b.state.rules, b.state.budget]), /Pets/);
  assert.deepEqual([b.state.transactions.find(t => t.id === "1").category, b.state.transactions.find(t => t.id === "1").catSource], ["Other", "fallback"]);
});

test("one wrong merchant of five is unticked, stays in Other and is asked again with the refusal", async () => {
  const names = ["Zz aaaa", "Zz bbbb", "Zz cccc", "Zz dddd", "Zz eeee"];
  const a = await suggest(Object.fromEntries(names.map(n => [n, "Pets"])), { transactions: unknownShops(5) });
  await a.ask();
  const before = spendTotals(a);
  a.tick("0:4", false);
  assert.equal(a.acceptButton().disabled, false);
  a.accept();
  assert.deepEqual(plain(a.state.transactions.map(t => t.category)), ["Pets", "Pets", "Pets", "Pets", "Other"]);
  assert.equal(a.state.rules.filter(r => r.category === "Pets").length, 4);
  assert.equal(a.state.rules.some(r => r.keyword === "zz eeee"), false);
  assert.deepEqual(spendTotals(a), before);
  assert.deepEqual(plain(a.state.refusals), [{ key: "zz eeee", category: "Pets" }]);
  a.open();
  await a.ask();
  assert.deepEqual(a.bodies.at(-1).names, [{ name: "Zz eeee", not: ["Pets"] }]);
  assert.equal(a.bodies.length, 2);
});

test("nothing can be accepted with every row unticked", async () => {
  const a = await suggest(both);
  await a.ask();
  a.tick("0:0", false);
  a.tick("0:1", false);
  assert.equal(a.acceptButton().disabled, true);
  a.accept();
  assert.deepEqual([plain(a.state.categories), a.row("1").category, plain(a.state.refusals)], [[], "Other", []]);
});

test("answers are kept: a name is only sent again after its answer was refused", async () => {
  const a = await suggest(both);
  await a.ask();
  a.open();
  await a.ask();
  assert.equal(a.bodies.length, 1);
  assert.deepEqual(a.blocks(), ["Pets"]);
  a.refuse();
  assert.deepEqual(plain(a.state.refusals.map(r => [r.key, r.category])), [["toutou salon", "Pets"], ["maison du chien", "Pets"]]);
  a.open();
  await a.ask();
  assert.deepEqual(a.bodies[1].names.map(n => n.not), [["Pets"], ["Pets"]]);
});

test("names go five at a time, and the same new category from two requests makes one block", async () => {
  const transactions = unknownShops(7);
  const answers = Object.fromEntries(transactions.map((t, i) => [t.merchant, i === 6 ? "pets" : "Pets"]));
  const progress = [];
  const a = await suggest(answers, { transactions }, () => { progress.push(a.status()); });
  await a.ask();
  assert.deepEqual(a.bodies.map(b => [b.names.length, plain(b.categories)]), [[5, []], [2, ["Pets"]]]);
  assert.deepEqual(progress, ["Checked 0 of 7 names…", "Checked 5 of 7 names…"]);
  assert.deepEqual(a.blocks(), ["Pets"]);
  assert.equal(a.status(), "");
});

test("one failed request keeps the other answers", async () => {
  const transactions = unknownShops(11);
  const a = await suggest(Object.fromEntries(transactions.map(t => [t.merchant, "Pets"])), { transactions },
    (body, count) => count === 2 ? new Response(null, { status: 503 }) : null);
  await a.ask();
  assert.equal(a.bodies.length, 3);
  assert.equal(a.elements.categoryGroups.innerHTML.match(/data-row=/g).length, 6);
  assert.equal(a.status(), "5 names without a suggestion. They stay in Other.");
});

test("closing half way sends nothing more and changes nothing", async () => {
  let release, signal;
  const a = await suggest({}, { transactions: unknownShops(11) }, (body, count, init) => {
    signal = init.signal;
    return new Promise(resolve => { release = () => resolve(Response.json({ results: [{ item: 0, category: "Pets", confirmed: true }] })); });
  });
  const before = a.saved();
  const asking = a.ask();
  a.elements.categoryReview.handlers.close();
  assert.equal(signal.aborted, true);
  release();
  await asking;
  assert.equal(a.bodies.length, 1);
  assert.equal(a.elements.categoryGroups.innerHTML ?? "", "");
  assert.equal(a.saved(), before);
});

test("a proposal can be renamed, matched to a translated name, refused or blocked", async () => {
  const answers = { "Toutou Salon": "Pets", "Maison du Chien": "Dons" };
  const renamed = await suggest(answers);
  await renamed.ask();
  renamed.rename("  Animals ");
  renamed.accept();
  renamed.refuse();
  assert.deepEqual(plain(renamed.state.categories), ["Animals"]);
  assert.deepEqual([renamed.row("1").category, renamed.row("3").category], ["Animals", "Other"]);
  assert.equal(renamed.status(), "All suggestions are handled.");

  // Unticked after a rename: neither name is proposed to that merchant again.
  const partly = await suggest(both);
  await partly.ask();
  partly.tick("0:1", false);
  partly.rename("Animals");
  partly.accept();
  assert.deepEqual(plain(partly.state.refusals), [{ key: "maison du chien", category: "Pets" }, { key: "maison du chien", category: "Animals" }]);

  const a = await suggest(answers);
  await a.ask();
  for (const [typed, message] of [["<>", /2 to 30/], ["income", /cannot be used/], ["Other", /cannot be used/]]) {
    a.rename(typed);
    a.accept();
    assert.match(a.status(), message, typed);
  }
  assert.equal(a.row("1").category, "Other");
  a.rename("healthcare");
  a.accept();
  assert.deepEqual([a.row("1").category, plain(a.state.categories)], ["Healthcare", []]);

  const full = await suggest(answers, { categories: Array.from({ length: 20 }, (_, i) => "Cat " + i) });
  await full.ask();
  full.accept();
  assert.match(full.status(), /20 categories/);
  assert.equal(full.row("1").category, "Other");
});

test("a name already existing in French is used instead of a copy", async () => {
  const french = vm.runInNewContext(read("fr.js") + ";window.KOFFERS_FR", { window: {} });
  assert.equal(french["Healthcare"] !== "Healthcare", true);
  const fr = vm.createContext({ crypto, document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, KOFFERS_FR: french }, localStorage: { getItem: k => k === "koffers_lang" ? "fr" : null, setItem() {} },
    setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext((read("situation.js") + read("app.js")).replace(/\}\)\(\);\s*$/, `
    renderAll = saveState = () => {}; showToast = () => {};
    globalThis.api = { acceptCategory, get state() { return state; } };
  })();`), fr);
  fr.api.state.transactions.push(unsorted("1", "Toutou Salon"));
  assert.equal(fr.api.acceptCategory(french["Healthcare"].toUpperCase(), new Set(["toutou salon"])), "");
  assert.deepEqual([fr.api.state.transactions[0].category, plain(fr.api.state.categories)], ["Healthcare", []]);
});

test("a malicious name from the AI never reaches the page as markup", async () => {
  const a = await suggest({ "Toutou Salon": "<img src=x onerror=alert(1)>" });
  await a.ask();
  assert.doesNotMatch(a.elements.categoryGroups.innerHTML, /<img/);
  a.rename('<img src=x onerror=alert(1)>');
  a.accept();
  a.renderBudget();
  a.renderTransactions();
  assert.doesNotMatch(a.state.categories.join(), /[<>"]/);
  assert.doesNotMatch(a.elements.ownCategoryList.innerHTML + a.elements.rulesBody.innerHTML, /<img/);
});

test("when every request fails it says that nothing changed", async () => {
  const a = await suggest({}, {}, () => new Response(null, { status: 503 }));
  let focused = 0;
  a.elements.closeCategories.focus = () => { focused++; };
  const asking = a.ask();
  assert.deepEqual([a.elements.categoryNamesStep.hidden, focused, a.status()], [true, 1, "Checked 0 of 2 names…"]);
  await asking;
  assert.equal(a.elements.categoryNamesStep.hidden, false);
  assert.equal(a.status(), "No suggestion available right now. Nothing changed.");
  assert.equal(a.elements.askCategories.disabled, false);
});

const learned = a => plain(a.state.rules.filter(r => r.learned));

// Imports labels and returns the category each one gets from the rules.
const imported = (a, labels) => {
  a.commitCsv(a.prepareCsv("Date,Merchant,Amount\n" + labels.map((label, i) => `0${i + 1}/11/2026,${label},-7`).join("\n")));
  return Object.fromEntries(a.state.transactions.filter(t => labels.includes(t.merchant)).map(t => [t.merchant, t.category]));
};

test("accepting a name with a number learns it with the number, as whole words", async () => {
  const a = await suggest({ Auto: "Transportation" }, { transactions: [unsorted("1", "Auto 5")] });
  await a.ask();
  assert.deepEqual(sentNames(a.bodies[0]), ["Auto"]);
  a.accept();
  assert.deepEqual(learned(a), [{ keyword: "auto 5", category: "Transportation", learned: true }]);
  const others = ["Autogrill Wavre", "Auto 55", "Autoveiligheid", "Carauto 5"];
  const got = imported(a, ["AUTO 5 IXELLES 12/12", ...others]);
  assert.equal(got["AUTO 5 IXELLES 12/12"], "Transportation");
  assert.deepEqual(others.map(label => got[label]), others.map(() => "Other"));
  const rules = plain(a.state.rules);
  assert.equal(classifyLocal({ merchant: "AUTO 5 IXELLES 12/12", amount: -7, userRules: rules }).matchedKeyword, "auto 5");
  for (const merchant of others) assert.notEqual(classifyLocal({ merchant, amount: -7, userRules: rules })?.source, "user_rule", merchant);
});

test("a manual change learns the number too, also when a date follows it", () => {
  for (const label of ["Auto 5", "Auto 5 12/12/2026"]) {
    const a = page({ transactions: [unsorted("1", label)] });
    a.fire("txLedgerBody", "change", {}, { closest: () => ({ dataset: { txCat: "1" }, value: "Transportation" }) });
    assert.deepEqual(learned(a), [{ keyword: "auto 5", category: "Transportation", learned: true }], label);
  }
});

test("amounts and dates stay out of a learned rule, which matches whole words", async () => {
  const a = await suggest({ Toutou: "Pets" }, { transactions: [unsorted("1", "Toutou 12,50 EUR"), unsorted("2", "Toutou 45 euros 05/12/2026")] });
  await a.ask();
  a.accept();
  assert.deepEqual(learned(a), [{ keyword: "toutou", category: "Pets", learned: true }]);
  const got = imported(a, ["Toutou 99.00 EUR", "Toutou Salon", "Toutoune"]);
  assert.deepEqual([got["Toutou 99.00 EUR"], got["Toutou Salon"], got.Toutoune], ["Pets", "Pets", "Other"]);
  const rules = plain(a.state.rules);
  assert.equal(classifyLocal({ merchant: "Toutoune", amount: -7, userRules: rules }), null);
  assert.equal(app(a.saved()).state.rules.find(r => r.keyword === "toutou").learned, true);
});

test("a name with one long word is learned whole", () => {
  const a = page({ transactions: [unsorted("1", "Shop & Go")] });
  a.fire("txLedgerBody", "change", {}, { closest: () => ({ dataset: { txCat: "1" }, value: "Transportation" }) });
  assert.deepEqual(learned(a), [{ keyword: "shop & go", category: "Transportation", learned: true }]);
  const got = imported(a, ["SHOP & GO 7.20 EUR 03/02/2027", "Night Shop"]);
  assert.deepEqual([got["SHOP & GO 7.20 EUR 03/02/2027"], got["Night Shop"]], ["Transportation", "Other"]);
  const rules = plain(a.state.rules);
  assert.equal(classifyLocal({ merchant: "SHOP & GO 7,20 EUR 03/02/2027", amount: -7, userRules: rules }).matchedKeyword, "shop & go");
  assert.notEqual(classifyLocal({ merchant: "Night Shop", amount: -7, userRules: rules })?.source, "user_rule");
});

test("a learned name leaves out the trailing country code", () => {
  const label = "BCMC * ZYXWV 1040 BE";
  const a = page({ transactions: [unsorted("1", label)] });
  a.fire("txLedgerBody", "change", {}, { closest: () => ({ dataset: { txCat: "1" }, value: "Transportation" }) });
  assert.deepEqual(learned(a), [{ keyword: "zyxwv", category: "Transportation", learned: true }]);
  const later = [label, "ZYXWV 99.00 EUR 14/01", "Achat Zyxwv 03/02/2027"];
  const got = imported(a, later);
  assert.deepEqual(later.map(l => got[l]), later.map(() => "Transportation"));
  const rules = plain(a.state.rules);
  for (const merchant of later) assert.equal(classifyLocal({ merchant, amount: -7, userRules: rules }).matchedKeyword, "zyxwv", merchant);
});

test("a rule typed by the user still matches inside a longer word", () => {
  const a = page({ transactions: [], rules: [{ keyword: "bakkerij", category: "Groceries" }] });
  assert.equal(imported(a, ["Dorpsbakkerij"]).Dorpsbakkerij, "Groceries");
  assert.equal(classifyLocal({ merchant: "Dorpsbakkerij", amount: -7, userRules: plain(a.state.rules) }).source, "user_rule");
});

test("refusals survive a reload, malformed ones are dropped and removing the category removes them", () => {
  const good = { key: "toutou", category: "Pets" };
  const a = page({ categories: ["Pets"], refusals: [good, { ...good }, null, "x", { key: "", category: "Pets" }, { key: "k".repeat(81), category: "Pets" },
    { key: "a", category: "x" }, { key: "a", category: "c".repeat(31) }, { key: 1, category: "Pets" }, { key: "b", category: "Groceries", extra: 1 }] });
  assert.deepEqual(plain(a.state.refusals), [good, { key: "b", category: "Groceries" }]);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.refusals), [good, { key: "b", category: "Groceries" }]);
  const many = S.cleanRefusals(Array.from({ length: 205 }, (_, i) => ({ key: "m" + i, category: "Pets" })));
  assert.deepEqual([many.length, many[0].key, many.at(-1).key], [200, "m5", "m204"]);
  a.elements.ownCategoryList.handlers.click({ target: { closest: () => ({ dataset: { delCategory: "Pets" } }) } });
  assert.deepEqual(plain(a.state.refusals), [{ key: "b", category: "Groceries" }]);
});

test("a vault holding only own categories is not empty", () => {
  const a = app(JSON.stringify({ version: 2, categories: ["Pets"] }));
  assert.equal(a.hasMeaningfulState(a.state), true);
  assert.equal(a.state.guide, "hidden");
});

// ---------- INSURANCE ----------
const policy = (id, merchant, more) => ({ id, date: "2026-10-12", amount: -50, merchant, category: "Insurance", ownership: "personal", ...more });
const lists = a => plain([a.state.categories, a.state.transactions.map(t => t.category), a.state.rules.map(r => r.category),
  a.state.refusals.map(r => r.category), a.state.budget.envelopes.Insurance, a.state.budget.limitsByScope?.shared?.Insurance]);
const ownInsurance = (name, envelopes, shared) => ({
  categories: [name, "Pets"],
  transactions: [policy("1", "Zyxwv", { category: name }), policy("2", "Toutou", { category: "Pets" })],
  rules: [{ keyword: "zyxwv", category: name, learned: true }],
  refusals: [{ key: "toutou", category: name }],
  advice: { allowed: true, entries: [{ id: "h1", date: "2026-10-01", version: 1, scope: "personal", kind: "limit", subject: name, cents: 5000, decision: "accepted" }] },
  budget: { salary: 900, envelopes: { Pets: 10, ...envelopes }, limitsByScope: { shared } }
});

test("an own insurance category becomes the built-in one with everything it holds", () => {
  for (const name of ["Assurances", "verzekering", "insurance"]) {
    const vault = ownInsurance(name, { [name]: 60 }, { [name]: 25 });
    const a = app(JSON.stringify({ version: 2, ...vault }));
    assert.deepEqual(lists(a), [["Pets"], ["Insurance", "Pets"], ["Insurance"], ["Insurance"], 60, 25], name);
    assert.equal(Object.hasOwn(a.state.budget.envelopes, name), false);
    assert.equal(Object.hasOwn(a.state.budget.limitsByScope.shared, name), false);
    assert.deepEqual(plain(a.state.advice.entries), []);
    assert.deepEqual([a.state.budget.salary, a.state.budget.envelopes.Pets], [900, 10]);
    a.saveState();
    const saved = a.saved();
    const again = app(saved);
    again.saveState();
    assert.deepEqual({ ...JSON.parse(again.saved()), updatedAt: 0 }, { ...JSON.parse(saved), updatedAt: 0 });
  }
});

test("the own limit wins over a built-in one, an empty one does not erase it", () => {
  const limit = (own, builtin) => {
    const a = app(JSON.stringify({ version: 2, ...ownInsurance("Assurances", { Assurances: own, Insurance: builtin }, { Assurances: own, Insurance: builtin }) }));
    return lists(a).slice(4);
  };
  assert.deepEqual(limit(60, 40), [60, 60]);
  assert.deepEqual(limit(0, 40), [40, 40]);
});

test("a vault without an own insurance category keeps its categories and limits", () => {
  const budget = { envelopes: { Pets: 10 }, limitsByScope: { shared: { Pets: 5 } } };
  const a = app(JSON.stringify({ version: 2, categories: ["Pets"], refusals: [{ key: "x", category: "Assurances" }], budget }));
  assert.deepEqual(plain([a.state.categories, a.state.refusals.map(r => r.category), a.state.budget.limitsByScope]), [["Pets"], ["Assurances"], budget.limitsByScope]);
  assert.equal(Object.hasOwn(a.state.budget.envelopes, "Insurance"), false);
});

test("an accepted premium lowers the money left before the migration only", () => {
  // "Verzekerd" is not in the list: it stands for the own category before it was migrated.
  const stats = ["Verzekerd", "Assurances"].map(name => {
    const a = app(JSON.stringify({ version: 2, categories: [name], transactions: [policy("1", "Zyxwv", { category: name, date: TODAY })] }), undefined, TODAY);
    return [a.getCurrentMonthStats().spend, a.getCurrentMonthStats().discretionarySpend];
  });
  assert.deepEqual(stats, [[50, 50], [50, 0]]);
});

test("insurance is essential month by month and gets no flexible limit", () => {
  const months = ["2026-08", "2026-09", "2026-10"];
  const a = page({ transactions: months.flatMap(m => [received(m, 1000), policy("p" + m, "Ethias", { date: m + "-02" })]),
    budget: { confirmedMonths: months, envelopes: { Insurance: 80, Shopping: 100 } } });
  a.renderBudget();
  assert.match(a.elements.monthlyBody.innerHTML.replace(/[\u00a0\u202f]/g, " "), /Usual essentials<\/span>\s*<strong class="sensitive">50,00 €/);
  const scenario = a.flexibleScenario(a.monthlyPlan(), a.spendingHistory(TODAY), a.getCurrentMonthStats(), a.limitsFor(), {}, 100);
  assert.deepEqual(plain(scenario.rows.map(r => r.category)), ["Shopping"]);
});

test("sorting again moves a catalog premium out of housing without changing any total", async () => {
  const moved = (id, merchant, catSource) => policy(id, merchant, { date: TODAY, category: "Kot / Housing", catSource });
  const a = page({ transactions: [moved("1", "Ethias", "be_brand_catalog"), moved("2", "Ethias", "learned"),
    { ...moved("3", "Ethias"), manualInclusion: true }] }, async (url, init) => Response.json(url !== "/api/categorize" ? { ok: true }
    : { results: JSON.parse(init.body).items.map(item => ({ id: item.id, ...classifyLocal(item) })) }));
  const before = spendTotals(a);
  a.fire("btnSmartSortLedger", "click", {});
  await new Promise(setImmediate);
  assert.deepEqual(plain(a.state.transactions.map(t => t.category)), ["Insurance", "Kot / Housing", "Kot / Housing"]);
  assert.deepEqual(spendTotals(a), before);
});

test("a transfer between own accounts naming insurance stays out of spending", async () => {
  const debit = (id, merchant) => policy(id, merchant, { date: TODAY, category: "Other", catSource: "fallback" });
  const a = page({ transactions: [debit("1", "Virement interne assurance"), debit("2", "Ethias")] },
    async (url, init) => Response.json(url !== "/api/categorize" ? { ok: true }
      : { results: JSON.parse(init.body).items.map(item => ({ id: item.id, ...classifyLocal(item) })) }));
  a.fire("btnSmartSortLedger", "click", {});
  await new Promise(setImmediate);
  assert.deepEqual(plain(a.state.transactions.map(t => [t.category, t.isTransfer])), [["Internal Transfer", true], ["Insurance", false]]);
  assert.deepEqual(spendTotals(a), [50, 0, 50]);
});

test("every name of insurance typed as a new category is the built-in one", async () => {
  for (const name of ["Insurance", "insurances", "Assurance", "ASSURANCES", "verzekering", "Verzekeringen"]) {
    const a = await suggest({ "Toutou Salon": "Pets" });
    await a.ask();
    a.rename(name);
    a.accept();
    assert.deepEqual([a.row("1").category, plain(a.state.categories)], ["Insurance", []], name);
  }
});

test("a premium that varies is still proposed as a monthly bill", () => {
  const payments = [["2026-08-01", 5000], ["2026-09-01", 5200], ["2026-10-01", 5100]].map(([date, cents]) => ({ date, cents, category: "Insurance" }));
  assert.equal(S.variableCharge(payments, ["2026-08", "2026-09", "2026-10"]), 5100);
});

// ---------- Until the next income ----------
const pay = (date, cents = 200000, merchant = "Employer SA", category = "Salary") => ({ date, cents, merchant, category });
const closed = (day, ...rest) => ["08", "09", "10"].map(m => pay(`2026-${m}-${day}`, ...rest));
const due = (payments, today = "2026-11-15", day = null) => plain(S.nextIncome(payments, day, today));

test("a typed day wins, includes today and stays inside short months", () => {
  const on = (day, today) => due([], today, day).date;
  assert.deepEqual(due(closed("28"), "2026-11-15", 20), { date: "2026-11-20", name: "", late: false });
  assert.equal(on(15, "2026-11-15"), "2026-11-15");
  assert.equal(on(16, "2026-11-15"), "2026-11-16");
  assert.equal(on(31, "2026-11-15"), "2026-11-30");
  assert.equal(on(31, "2027-02-01"), "2027-02-28");
  assert.equal(on(3, "2026-12-31"), "2027-01-03");
});

test("a regular income is found on the 28th to 31st, and interest is ignored", () => {
  const monthEnd = [pay("2026-08-28"), pay("2026-09-30"), pay("2026-10-31"), ...closed("20", 200, "Bank interest", "Income")];
  assert.deepEqual(due(monthEnd), { date: "2026-11-30", name: "Employer SA", late: false });
  assert.equal(due(closed("20", 200, "Bank interest", "Income")).name, "Bank interest", "on its own it is the only income");
});

test("of two incomes the earlier one wins, and the largest payment of a month counts", () => {
  const both = [...closed("28"), ...closed("02", 1000, "Employer SA", "Salary"), ...closed("20", 50000, "Parents", "Allowance / Support")];
  assert.deepEqual(due(both), { date: "2026-11-20", name: "Parents", late: false });
});

test("a missing month, spread days, refunds and spending categories are not income", () => {
  assert.equal(due(closed("28").slice(1)), null);
  assert.equal(due([pay("2026-08-05"), pay("2026-09-15"), pay("2026-10-05")]), null);
  assert.equal(due(closed("28", 5000, "Web shop", "Shopping")), null);
});

test("an income is next month once received, today when a little late, then reported as late", () => {
  const usual = closed("05");
  assert.deepEqual(due([...usual, pay("2026-11-04")]), { date: "2026-12-05", name: "Employer SA", late: false });
  assert.deepEqual(due(usual, "2026-11-08"), { date: "2026-11-08", name: "Employer SA", late: false });
  assert.deepEqual(due(usual, "2026-11-10"), { date: "2026-11-10", name: "Employer SA", late: false });
  assert.deepEqual(due(usual, "2026-11-15"), { date: "2026-11-05", name: "Employer SA", late: true });
  assert.equal(due([...usual, ...closed("25", 80000, "Parents", "Income")]).name, "Parents", "another is still due this month");
  assert.equal(due([...usual, ...closed("10", 80000, "Parents", "Income"), pay("2026-11-10", 80000, "Parents", "Income")]).late, true);
});

const bill = (date, cents, late = false) => ({ name: "Bill", date, cents, late });
const forecasted = (...items) => ({ months: [{ items }], unreliable: 0 });
const until = (date, forecast, everyday = null, flexible = null, today = "2026-11-15") =>
  S.untilIncome({ date, name: "", late: date < today }, forecast, everyday, flexible, today);

test("bills up to and including the income day are counted, late ones too", () => {
  const u = until("2026-11-20", forecasted(bill("2026-11-03", 100, true), bill("2026-11-18", 1000), bill("2026-11-20", 2000), bill("2026-11-21", 4000)), 2000);
  assert.deepEqual([u.days, u.billCents, u.bills.length, u.afterCents], [5, 3100, 3, -1100]);
  assert.deepEqual([until("2026-11-20", forecasted()).billCents, until("2026-11-20", forecasted()).afterCents], [0, null]);
  assert.equal(until("2026-11-05", forecasted(bill("2026-11-15", 700))).billCents, 700, "due today, the late income is not there yet");
  const rent = S.billForecast([], [{ name: "Rent", cents: 45000, dates: ["2026-08-01", "2026-09-01", "2026-10-01"], paid: true }], "2026-11-28");
  assert.equal(until("2026-12-05", rent, 50000, null, "2026-11-28").billCents, 45000);
});

test("the amount a day covers the days left in the month and is never negative", () => {
  const per = (flexible, today = "2026-11-15") => until("2026-12-05", forecasted(), null, flexible, today).perDayCents;
  assert.equal(per(16000), 1000);
  assert.equal(per(1700, "2026-11-30"), 1700);
  assert.equal(per(0), 0);
  assert.equal(per(-500), 0);
  assert.equal(per(null), null);
});

test("the income day is cleaned on load and survives a reload", () => {
  for (const bad of [0, 32, 1.5, "5", null]) assert.equal(app(JSON.stringify({ version: 2, budget: { incomeDay: bad } })).state.budget.incomeDay, null, String(bad));
  const a = app(JSON.stringify({ version: 2, budget: { incomeDay: 25 } }));
  assert.equal(a.hasMeaningfulState(a.state), true);
  a.saveState();
  assert.equal(app(a.saved()).state.budget.incomeDay, 25);
  for (const bad of ["0", "32", "1.5", "text", ""]) assert.equal(S.readDay(bad), null, bad);
});

const account = (balance, more = {}) => ({ id: "a" + balance + JSON.stringify(more), bank: "KBC", name: "Everyday", type: "Checking", balance, ...more });
const overviewPage = (budget = {}, state = {}) => {
  const a = page({ transactions: [], ...state, budget: { salary: 900, survivalBaseline: 400, ...budget } });
  a.renderOverview();
  return Object.assign(a, { text: () => a.elements.ovNextIncome.innerHTML });
};

test("the block gives the date, the bills and what is left, without changing the plan", () => {
  const rent = ["08", "09", "10"].map(m => ({ id: "r" + m, date: `2026-${m}-18`, amount: -36.49, merchant: "Gym", category: "Healthcare", accountId: "x", account: "A" }));
  const wages = ["08", "09", "10"].map(m => ({ id: "w" + m, date: `2026-${m}-28`, amount: 900, merchant: "Employer <b>", category: "Salary" }));
  const transfers = ["08", "09", "10"].map(m => ({ id: "o" + m, date: `2026-${m}-16`, amount: 900, merchant: "Me", category: "Income", isTransfer: true }));
  const a = overviewPage({}, { transactions: [...rent, ...wages, ...transfers], accounts: [account(12.49),
    account(5000, { type: "Savings" }), account(5000, { ownership: "shared" })] });
  const before = plain([a.monthlyPlan(), a.getCurrentMonthStats(), a.limitsFor("personal"), a.state.transactions]);
  a.renderOverview();
  assert.match(a.text(), /Employer &lt;b&gt;<\/span>, around 28 November \(in 13 days\)/);
  assert.match(a.text(), /^<p class="insight-item warn">/, "the shortage comes first");
  assert.doesNotMatch(a.text(), /a day/);
  assert.match(a.text(), /Bills expected before then: .*36[.,]49.*\(1\)/);
  assert.match(a.text(), /24[.,]00.*short on your everyday accounts/);
  assert.equal(a.elements.incomeDayForm.hidden, true);
  assert.deepEqual(plain([a.monthlyPlan(), a.getCurrentMonthStats(), a.limitsFor("personal"), a.state.transactions]), before);
});

test("the block words a typed day, unknown balances, a used-up month and a shortfall", () => {
  const today = overviewPage({ incomeDay: 15 }, { accounts: [account(null), account(10, { type: "Savings" })] });
  assert.match(today.text(), /kpi-value mono sensitive">7,81[^<]*<\/div>\s*<div class="muted">a day until 30 November<\/div>/);
  assert.match(today.text(), /Next income: 15 November \(today\)/);
  assert.match(today.text(), /No known bill before then/);
  assert.doesNotMatch(today.text(), /Everyday accounts|around/);
  assert.match(overviewPage({ incomeDay: 16 }, { accounts: [account(100)] }).text(), /tomorrow[\s\S]*Everyday accounts after these bills: .*100[.,]00/);
  const spent = overviewPage({ incomeDay: 16 }, { transactions: [{ id: "s", date: "2026-11-02", amount: -900, merchant: "Shop", category: "Shopping" }] });
  assert.match(spent.text(), /Nothing left to spend freely until 30 November/);
  assert.doesNotMatch(overviewPage({ incomeDay: 16, survivalBaseline: 1200 }).text(), /a day|spend freely/);
  const late = overviewPage({}, { transactions: ["08", "09", "10"].map(m => ({ id: m, date: `2026-${m}-05`, amount: 900, merchant: "Employer", category: "Salary" })) });
  assert.match(late.text(), /Income expected around 5 November, not seen yet\./);
});

test("the field in the block, in Budget and in the guide save the same day", () => {
  const a = overviewPage();
  assert.equal(a.elements.incomeDayForm.hidden, false);
  let reported = 0;
  Object.assign(a.elements.ovIncomeDay, { value: "32", reportValidity: () => { reported++; } });
  a.elements.incomeDayForm.handlers.submit({ preventDefault() {} });
  assert.deepEqual([reported, a.state.budget.incomeDay], [1, null]);
  a.elements.ovIncomeDay.value = "25";
  a.elements.incomeDayForm.handlers.submit({ preventDefault() {} });
  assert.equal(app(a.saved()).state.budget.incomeDay, 25);
  const budget = value => a.elements.bIncomeDay.handlers.change({ target: { value, validity: { badInput: value === null } } });
  for (const bad of ["0", "32", "1.5", null]) budget(bad);
  assert.equal(a.state.budget.incomeDay, 25);
  assert.equal(a.toasts.length, 4);
  budget("7");
  assert.equal(app(a.saved()).state.budget.incomeDay, 7);
  budget("");
  assert.equal(a.state.budget.incomeDay, null);
  const guide = (incomeDay, sources = { salary: true }) => a.applyGuideBudget({ ...a.state.budget, incomeDay: 7 }, { sources, salary: 900, incomeDay }).incomeDay;
  assert.equal(guide("12"), 12);
  assert.equal(guide(""), null);
  assert.equal(guide("", {}), 7, "not asked without a source");
});

test("the amount a day is the smaller of the plan and what the accounts allow until the income", () => {
  const u = (everyday, flexible = 16000, date = "2026-11-20") => {
    const r = until(date, forecasted(bill(date, 1000)), everyday, flexible);
    return [r.perDayCents, r.limited, r.afterCents];
  };
  assert.deepEqual(u(3500), [500, true, 2500]);
  assert.deepEqual(u(6000), [1000, false, 5000], "both limits equal");
  assert.deepEqual(u(1000), [0, true, 0]);
  assert.deepEqual(u(999), [null, false, -1]);
  assert.deepEqual(u(3500, 16000, "2026-11-15"), [1000, false, 2500], "income today");
  assert.deepEqual(u(3500, 16000, "2026-11-05"), [1000, false, 2500], "late income");
  assert.equal(until("2026-11-05", forecasted(bill("2026-11-10", 9000)), 100, 16000).perDayCents, null, "late with a shortage");
  for (const date of ["2026-11-15", "2026-11-05"]) {
    assert.deepEqual(u(1000, 16000, date), [0, true, 0], `${date}: the bills take everything`);
    assert.deepEqual(u(1400, 16000, date), [400, true, 400], `${date}: less left than the plan allows`);
    assert.equal(S.untilIncome({ date, name: "" }, forecasted(bill(date, 1000)), 3500, 16000, "2026-11-15", 2100).perDayCents, 400, `${date}: 21 euros still to set aside`);
  }
  const none = S.untilIncome(null, forecasted(bill("2026-11-30", 1000), bill("2026-12-01", 5000)), 4200, 16000, "2026-11-15");
  assert.deepEqual([none.billCents, none.perDayCents, none.limited], [1000, 200, true]);
});

test("a small payment far from the usual day is not the income, a smaller pay on it is", () => {
  const usual = closed("28");
  assert.equal(due([...usual, pay("2026-11-05", 3000)]).date, "2026-11-28");
  assert.equal(due([...usual, pay("2026-11-05", 100000)], "2026-11-15").date, "2026-12-28", "half the usual amount, paid early");
  assert.equal(due([...usual, pay("2026-11-28", 80000)], "2026-11-29").date, "2026-12-28");
});

test("without a date the block runs to the end of the month and asks for the day under it", () => {
  const rent = ["08", "09", "10"].map(m => ({ id: m, date: `2026-${m}-18`, amount: -50, merchant: "Gym", category: "Healthcare", accountId: "x", account: "A" }));
  const a = overviewPage({}, { transactions: rent, accounts: [account(130)] });
  assert.equal(a.elements.ovNextTitle.textContent, "Until the end of the month");
  assert.equal(a.elements.incomeDayForm.hidden, false);
  assert.match(a.text(), /5,00[\s\S]*limited by your everyday accounts[\s\S]*Bills expected by 30 November: .*50,00[\s\S]*after these bills: .*80,00/);
  assert.match(overviewPage({}, { transactions: rent, accounts: [account(20)] }).text(), /30,00.*short on your everyday accounts for the bills expected by 30 November/);
  assert.equal(overviewPage({ salary: 0, independent: 900 }).elements.incomeDayForm.hidden, true);
  const unknown = overviewPage({}, { transactions: rent, accounts: [account(20), account(null)] });
  assert.doesNotMatch(unknown.text(), /short|Everyday accounts|limited/);
  assert.match(unknown.text(), /a day until/);
});

// ---------- SELF-EMPLOYED ----------
const move = (id, date, amount, category = "Self-employment", more = {}) =>
  ({ id, date, amount, category, merchant: "Studio Test", ownership: "personal", accountId: "c", ...more });
const fund = (id, date, amount, more) => move(id, date, amount, "Business expenses", { merchant: "Liantis", ...more });
const bank = (id, type, more) => ({ id, type, bank: "Test", name: id, ownership: "personal", balance: 100, ...more });

test("receiving 3,000 and paying 890 of contributions gives 2,110 of income and no spending", () => {
  const rows = month => [move(month + "in", month + "-05", 3000), fund(month + "out", month + "-10", -890)];
  const a = page({ transactions: [...rows("2026-11"), ...rows("2026-10")] });
  const stats = a.getCurrentMonthStats();
  assert.deepEqual([stats.income, stats.spend, stats.discretionarySpend, stats.excluded, stats.excludedCount], [2110, 0, 0, 890, 1]);
  a.renderOverview();
  assert.match(a.elements.ovIncome.textContent.replace(/\s/g, " "), /2.?110,00/);
  a.renderBudget();
  const month = a.elements.monthlyBody.innerHTML.replace(/\s/g, " ");
  assert.match(month, /2.?110,00/);
  assert.doesNotMatch(month, /3.?000,00|890,00/);
});

test("a refund adds back, a month can end below zero, and a payment marked Counted is ordinary spending", () => {
  const stats = (...rows) => {
    const s = app(JSON.stringify({ version: 2, transactions: rows }), undefined, TODAY).getCurrentMonthStats();
    return [s.income, s.spend];
  };
  assert.deepEqual(stats(fund("1", TODAY, -890), fund("2", TODAY, 90)), [-800, 0]);
  assert.deepEqual(stats(move("1", TODAY, 1000), fund("2", TODAY, -890, { isTransfer: false, manualInclusion: true })), [1000, 890]);
  const a = page({ transactions: [fund("1", TODAY, -890)] });
  a.renderOverview();
  assert.match(a.elements.ovIncome.textContent, /-/);
});

test("transfers, investments and other totals do not change with the category", () => {
  const a = app(JSON.stringify({ version: 2, transactions: [move("1", TODAY, 1000, "Salary"), move("2", TODAY, -40, "Groceries"),
    move("3", TODAY, -200, "Internal Transfer"), move("4", TODAY, -100, "Savings & Investing"), move("5", TODAY, 30, "Internal Transfer")] }), undefined, TODAY);
  const s = a.getCurrentMonthStats();
  assert.deepEqual([s.income, s.spend, s.discretionarySpend, s.excluded, s.excludedCount], [1000, 40, 0, 330, 3]);
});

test("sorting again moves an old Salary debit of a social fund, whatever the profile", async () => {
  for (const studies of ["studying", "notStudying", "unspecified"]) {
    const old = (id, amount) => move(id, TODAY, amount, "Salary", { merchant: "Liantis", catSource: "be_brand_catalog" });
    const a = page({ budget: { studies }, transactions: [old("1", -890), old("2", 2000)] },
      async (url, init) => Response.json(url !== "/api/categorize" ? { ok: true }
        : { results: JSON.parse(init.body).items.map(item => ({ id: item.id, ...classifyLocal(item) })) }));
    a.fire("btnSmartSortLedger", "click", {});
    await new Promise(setImmediate);
    assert.deepEqual(plain(a.state.transactions.map(t => [t.category, t.isTransfer])), [["Business expenses", true], ["Salary", false]], studies);
    assert.equal(a.getCurrentMonthStats().income, 1110);
  }
});

test("an own business category becomes the built-in one, without its limit", () => {
  for (const name of ["Frais pro", "Beroepskosten", "Professional costs", "business expenses"]) {
    const a = app(JSON.stringify({ version: 2, categories: [name, "Pets"],
      transactions: [move("1", TODAY, -50, name, { isTransfer: false }), move("2", TODAY, -20, name, { isTransfer: false, manualInclusion: true })],
      rules: [{ keyword: "zyxwv", category: name, learned: true }], refusals: [{ key: "zyxwv", category: name }],
      budget: { envelopes: { Pets: 10, [name]: 60 }, limitsByScope: { shared: { [name]: 25 } } } }));
    const b = a.state.budget;
    assert.deepEqual(plain([a.state.categories, a.state.transactions.map(t => [t.category, t.isTransfer]), a.state.rules[0].category,
      a.state.refusals[0].category, b.envelopes.Pets, b.limitsByScope.shared]),
    [["Pets"], [["Business expenses", true], ["Business expenses", false]], "Business expenses", "Business expenses", 10, {}], name);
    assert.equal([name, "Business expenses"].some(key => Object.hasOwn(b.envelopes, key)), false, name);
    a.saveState();
    const again = app(a.saved());
    again.saveState();
    assert.deepEqual({ ...JSON.parse(again.saved()), updatedAt: 0 }, { ...JSON.parse(a.saved()), updatedAt: 0 });
  }
});

test("a business name typed as a new category is refused", async () => {
  for (const name of ["Frais pro", "Business costs", "Beroepskosten"]) {
    const a = await suggest({ "Toutou Salon": "Pets" });
    await a.ask();
    a.rename(name);
    a.accept();
    assert.deepEqual([a.row("1").category, plain(a.state.categories)], ["Other", []], name);
  }
});

const aside = (received, { moved = null, vat = 21, share = 30, today = "2026-11-15" } = {}) =>
  plain(S.setAsideSummary({ received: received.map(([date, cents]) => ({ date, cents })), moved, settings: { vat, share, accountId: "" }, today }));

test("VAT and share are taken from what the quarter received, in cents", () => {
  const s = aside([["2026-10-01", 200000], ["2026-11-15", 220000], ["2026-09-30", 999], ["2026-11-16", 999]],
    { moved: { own: [{ date: "2026-10-02", cents: 99025 }, { date: "2026-10-03", cents: -50000 }], mirror: [] } });
  assert.deepEqual([s.receivedCents, s.vatCents, s.shareCents, s.neededCents, s.movedCents, s.missingCents],
    [420000, 72893, 104132, 177025, 99025, 78000]);
  for (const [vat, expected] of [[0, 0], [6, 566], [12, 1072], [21, 1736]]) assert.equal(aside([["2026-10-01", 10005]], { vat }).vatCents, expected, `${vat}%`);
  assert.equal(aside([["2026-10-01", 10005]], { share: 0 }).shareCents, 0);
  const over = aside([["2026-10-01", 1000]], { moved: { own: [{ date: "2026-10-02", cents: 5000 }], mirror: [] } });
  assert.equal(over.missingCents, 0);
  assert.equal(aside([]).receivedCents, 0);
  assert.deepEqual(aside([]).deadlines.map(d => [d.kind, d.date]), [["contributions", "2026-12-31"], ["vat", "2027-01-25"]]);
});

test("a transfer counts once, and money taken out of the account is ignored", () => {
  const moved = (own, mirror) => aside([["2026-10-01", 100000]], { moved: { own, mirror } }).movedCents;
  const both = { date: "2026-10-05", cents: 3000 };
  assert.equal(moved([both], [{ date: "2026-10-05", cents: -3000 }]), 3000);
  assert.equal(moved([], [{ date: "2026-10-05", cents: -3000 }, { date: "2026-10-06", cents: 1000 }]), 3000);
  assert.equal(moved([{ date: "2026-10-07", cents: -3000 }], []), 0);
  assert.equal(moved([], []), 0);
});

test("the previous quarter stays until the 25th, and only when it received something", () => {
  const rows = [["2026-09-30", 1], ["2026-10-01", 100], ["2026-12-31", 200], ["2027-01-01", 400]];
  const at = (today, vat = 21) => aside(rows, { today, vat });
  const dates = s => s.deadlines.map(d => d.date);
  assert.deepEqual([at("2026-12-31").receivedCents, at("2026-12-31").previous, dates(at("2026-12-31"))], [300, null, ["2026-12-31", "2027-01-25"]]);
  for (const today of ["2027-01-01", "2027-01-25"]) {
    const s = at(today);
    assert.deepEqual([s.receivedCents, s.previous.receivedCents, s.previous.from, s.previous.to, dates(s)],
      [400, 300, "2026-10-01", "2026-12-31", ["2027-01-25", "2027-03-31"]], today);
  }
  assert.deepEqual([at("2027-01-26").previous, dates(at("2027-01-26"))], [null, ["2027-03-31", "2027-04-25"]]);
  assert.deepEqual(dates(at("2027-01-10", 0)), ["2027-03-31"]);
  assert.deepEqual(dates(aside([], { today: "2027-01-10" })), ["2027-03-31", "2027-04-25"]);
  const leap = aside([["2028-02-29", 100], ["2028-03-31", 10], ["2028-04-01", 1]], { today: "2028-03-31" });
  assert.deepEqual([leap.from, leap.to, leap.receivedCents], ["2028-01-01", "2028-03-31", 110]);
});

test("malformed settings are dropped and valid ones keep a vault alive across a reload", () => {
  for (const setAside of [null, "x", { vat: 7, share: 30 }, { vat: "21", share: 30 }, { vat: 21, share: 81 }, { vat: 21, share: -1 }, { vat: 21, share: 2.5 }, { vat: 21 }]) {
    assert.equal(app(JSON.stringify({ version: 2, budget: { setAside } })).state.budget.setAside, null, JSON.stringify(setAside));
  }
  const a = app(JSON.stringify({ version: 2, budget: { setAside: { vat: 0, share: 0, accountId: 5 } } }));
  assert.equal(a.hasMeaningfulState(a.state), true);
  a.saveState();
  assert.deepEqual(plain(app(a.saved()).state.budget.setAside), { vat: 0, share: 0, accountId: "" });
});

const selfPage = (more = {}, accounts = [bank("c", "Checking"), bank("s", "Savings", { name: "Tax pot", iban: "BE68539007547034" })]) => page({
  accounts, transactions: [move("in", "2026-11-03", 4200), move("joint", "2026-11-03", 999, "Self-employment", { accountId: "j", ownership: "shared" }),
    move("out", "2026-11-04", -990.25, "Internal Transfer", { counterpartyIban: "BE68539007547034" }),
    move("in2", "2026-11-04", 990.25, "Internal Transfer", { accountId: "s" }),
    fund("cost", "2026-11-05", -100, { accountId: "s", merchant: "Coolblue" })], budget: { studies: "notStudying", ...more } });
const asideText = a => (a.renderOverview(), a.elements.ovSetAside.innerHTML.replace(/\s/g, " "));
const hasNoBareAmount = html => assert.doesNotMatch(html.replace(/<(\w+) class="[^"]*sensitive[^"]*">.*?<\/\1>/g, ""), /€/);

test("the block shows what is missing for the quarter, hides amounts in privacy mode and survives a gone account", () => {
  const settings = { vat: 21, share: 30, accountId: "s" };
  const html = asideText(selfPage({ setAside: settings }));
  assert.match(html, /780,00[\s\S]*4.?200,00 € received · VAT 728,93 € · contributions and tax 1.?041,32 €[\s\S]*990,25 € already set aside/);
  assert.match(html, /by 31 December[\s\S]*VAT for October to December: by 25 January/);
  assert.doesNotMatch(html, /Tax pot/);
  hasNoBareAmount(html);
  for (const accounts of [[bank("c", "Checking")], [bank("c", "Checking"), bank("s", "Savings", { ownership: "shared" })]]) {
    const gone = asideText(selfPage({ setAside: settings }, accounts));
    assert.match(gone, /1.?770,25[\s\S]*Choose an account to follow/);
    assert.doesNotMatch(gone, /already set aside/);
  }
});

test("saving the settings changes only the settings, and Budget recomputes on change", () => {
  const a = selfPage();
  a.renderOverview();
  assert.equal(a.elements.ovSetAsideForm.hidden, false);
  assert.match(a.elements.ovAsideAccount.innerHTML, /Tax pot/);
  assert.match(read("index.html"), /id="ovAsideAccount" class="sensitive"[\s\S]*id="bAsideAccount" class="sensitive"/);
  const untouched = () => plain([a.monthlyPlan(), a.limitsFor(), a.state.transactions, a.getCurrentMonthStats()]);
  const before = untouched();
  Object.assign(a.elements.ovAsideVat, { value: "21" });
  Object.assign(a.elements.ovAsideShare, { value: "30" });
  Object.assign(a.elements.ovAsideAccount, { value: "s" });
  a.elements.ovSetAsideForm.handlers.submit({ preventDefault() {} });
  assert.deepEqual(plain(app(a.saved()).state.budget.setAside), { vat: 21, share: 30, accountId: "s" });
  assert.deepEqual(untouched(), before);
  assert.match(asideText(a), /780,00/);
  assert.equal(a.elements.ovSetAsideForm.hidden, true);
  a.renderBudget();
  assert.deepEqual([a.elements.setAsideCard.hidden, a.elements.bAsideVat.value, a.elements.bAsideShare.value, a.elements.bAsideAccount.value], [false, "21", 30, "s"]);
  a.elements.bAsideVat.value = "0";
  a.elements.bSetAsideForm.handlers.change();
  assert.match(asideText(a), /269,75/);
});

test("the block and its card stay in the Personal view and need self-employment", () => {
  const a = selfPage();
  a.setScope("all");
  a.renderOverview();
  a.renderBudget();
  assert.deepEqual([a.elements.blockSetAside.hidden, a.elements.setAsideCard.hidden], [true, true]);
  const none = page({ transactions: [move("old", "2026-06-30", 100)], budget: { salary: 900, setAside: { vat: 21, share: 30 } } });
  none.renderOverview();
  none.renderBudget();
  assert.deepEqual([none.elements.blockSetAside.hidden, none.elements.setAsideCard.hidden], [true, true]);
  for (const state of [{ budget: { independent: 1500 } }, { transactions: [move("q3", "2026-07-01", 100)] }]) {
    const some = page(state);
    some.renderOverview();
    assert.equal(some.elements.blockSetAside.hidden, false);
  }
});

test("the block comes after this month and hours, before the next income", () => {
  const order = budget => blocks(budget, "personal", false, {}).split(",");
  const withAside = (budget, income) => S.overviewBlocks({ guide: "hidden", studiesAsked: true, holdings: [], budget }, "personal", { aside: true, income }).slice(0, 4).join();
  assert.equal(withAside({ studies: "notStudying" }, true), "month,aside,income,priorities");
  assert.equal(withAside({ studies: "studying", tracking: "shifts" }, true), "month,hours,aside,income");
  assert.equal(withAside({ studies: "notStudying" }, false), "month,aside,priorities,accounts");
  assert.equal(order({ studies: "notStudying" }).includes("aside"), false);
});

test("a payment for the business from a followed account does not change its goal", () => {
  const goal = { id: "g", name: "Trip", target: 100, saved: 10, accountId: "s", since: "2026-11-01" };
  const a = page({ accounts: [bank("s", "Savings")], budget: { goals: [goal] },
    transactions: [move("t", "2026-11-04", 50, "Internal Transfer", { accountId: "s" }), fund("f", "2026-11-05", -40, { accountId: "s" })] });
  a.renderPlans();
  assert.match(a.elements.goalList.innerHTML.replace(/\s/g, " "), /60,00 €/);
});

const paidTo = (date, cents, payee = "Liantis", chosen = false) => ({ date, cents, payee, chosen });
const settle = (today, { received = [["2026-10-05", 100000]], paid = [], own = [] } = {}) => plain(S.setAsideSummary({
  received: received.map(([date, cents]) => ({ date, cents })), moved: { own, mirror: [] }, paid, settings: { vat: 0, share: 30, accountId: "s" }, today }));

test("contributions and tax paid from another account are settled, other costs are not", () => {
  const s = settle("2026-12-20", { own: [{ date: "2026-12-01", cents: 1000 }], paid: [paidTo("2026-12-10", 500), paidTo("2026-12-15", 700),
    paidTo("2026-12-01", 800, "Liantis", true), paidTo("2026-12-02", 100, "SPF Finances TVA"), paidTo("2026-12-02", 200, "FOD Financien"),
    paidTo("2026-12-02", 300, "MINFIN"), paidTo("2026-12-02", 400, "BTW Q3"), paidTo("2026-12-03", 120000, "Coolblue laptop"),
    paidTo("2026-12-03", 900, "SPF Justice"), paidTo("2026-12-03", 900, "Group Spirit")] });
  assert.deepEqual([s.movedCents, s.paidCents, s.missingCents], [1000, 2200, 26800]);
  // The deadline tells what the fund received, from any account.
  assert.deepEqual(s.deadlines[0].paid, { cents: 2000, date: "2026-12-15" });
  assert.equal(settle("2026-12-20", { paid: [paidTo("2026-12-10", 99000)] }).missingCents, 0);
});

test("until the 25th, what is settled first covers the quarter just ended, except a fund payment", () => {
  const received = [["2026-10-05", 100000], ["2027-01-02", 100000]];
  const at = (today, more) => {
    const s = settle(today, { received, ...more });
    return [s.previous?.missingCents ?? null, s.movedCents, s.paidCents, s.missingCents];
  };
  // December misses 100 euros.
  const moved = [{ date: "2026-12-01", cents: 20000 }];
  assert.deepEqual(at("2027-01-20", { own: moved, paid: [paidTo("2027-01-20", 15000, "SPF Finances TVA")] }), [0, 0, 5000, 25000]);
  assert.deepEqual(at("2027-01-10", { own: [...moved, { date: "2027-01-10", cents: 25000 }] }), [0, 15000, 0, 15000]);
  assert.deepEqual(at("2027-01-10", { own: moved, paid: [paidTo("2027-01-05", 15000)] }), [10000, 0, 15000, 15000]);
  assert.deepEqual(at("2027-01-26", { own: [...moved, { date: "2027-01-10", cents: 25000 }] }), [null, 25000, 0, 5000]);
});

const fromEveryday = (more = {}) => fund("paid", "2026-11-10", -890, more);
const withPaid = (rows, setAside = { vat: 21, share: 30, accountId: "s" }) => {
  const a = selfPage({ setAside });
  a.state.transactions.push(...rows);
  return asideText(a);
};

test("a fund already paid is no longer asked for", () => {
  const html = withPaid([fromEveryday()]);
  assert.match(html, /Everything is set aside[\s\S]*990,25 € already set aside · 890,00 € already paid/);
  assert.match(html, /Social contributions: <span class="sensitive">890,00 €<\/span> paid on 10 November/);
  hasNoBareAmount(html);
  // From the chosen account: its money was counted when it came in.
  assert.match(withPaid([fromEveryday({ accountId: "s" })]), /780,00[\s\S]*990,25 € already set aside<[\s\S]*paid on 10 November/);
  const unfollowed = withPaid([fromEveryday()], { vat: 21, share: 30, accountId: "" });
  assert.match(unfollowed, /<p class="sensitive">890,00 € already paid<\/p>[\s\S]*Choose an account/);
  // VAT lands in Taxes & Fines on its own. A fine there is not a payment to the ministry.
  const taxes = [["v", -300, "SPF Finances TVA"], ["a", -100, "SPF Justice"]].map(([id, amount, merchant]) => move(id, "2026-11-12", amount, "Taxes & Fines", { merchant }));
  assert.match(withPaid(taxes), /480,00[\s\S]*990,25 € already set aside · 300,00 € already paid/);
});

test("the amount a day leaves out what is still to set aside, only when an account is chosen", () => {
  const next = (accountId, balance) => {
    const a = selfPage({ setAside: { vat: 21, share: 30, accountId }, independent: 9000 },
      [bank("c", "Checking", { balance }), bank("s", "Savings")]);
    a.state.transactions[3].accountId = "s";
    a.renderOverview();
    return a.elements.ovNextIncome.innerHTML.replace(/\s/g, " ");
  };
  // 780 to set aside out of 1,080: 300 over the 16 days left of November.
  const chosen = next("s", 1080);
  assert.match(chosen, />18,75 €<[\s\S]*limited by your everyday accounts[\s\S]*1.?080,00 €<\/span>, of which <span class="sensitive">780,00 €<\/span> to set aside/);
  hasNoBareAmount(chosen);
  const unchosen = next("", 1080);
  assert.match(unchosen, />67,50 €</);
  assert.doesNotMatch(unchosen, /to set aside/);
  const small = next("s", 500);
  assert.match(small, /Nothing left to spend freely[\s\S]*of which <span class="sensitive">500,00 €/);
  assert.doesNotMatch(small, /short on your everyday/);
});

test("spending history takes business payments off income, not into spending", () => {
  const a = app(JSON.stringify({ version: 2, transactions: [move("1", "2026-11-01", 3000), fund("2", "2026-11-02", -890)] }));
  for (const w of a.spendingHistory(TODAY).windows) assert.deepEqual([w.income, w.spent], [211000, 0], `${w.days}`);
});

test("without a chosen account, a contribution typed by hand with no account is settled", () => {
  const html = withPaid([fromEveryday({ accountId: undefined })], { vat: 21, share: 30, accountId: "" });
  assert.match(html, /890,00 € already paid/);
});

test("a Checking account chosen to set aside is not an everyday account", () => {
  const next = accounts => {
    const a = selfPage({ setAside: { vat: 21, share: 30, accountId: "s" }, independent: 9000 }, accounts);
    a.renderOverview();
    return a.elements.ovNextIncome.innerHTML.replace(/\s/g, " ");
  };
  const pot = more => bank("s", "Checking", more);
  assert.match(next([bank("c", "Checking", { balance: 1080 }), pot({ balance: null })]), /after these bills: <span class="sensitive">1.?080,00 €/);
  assert.match(next([bank("c", "Checking", { balance: 1080 }), pot({ balance: 5000 })]), /after these bills: <span class="sensitive">1.?080,00 €/);
  assert.doesNotMatch(next([pot({ balance: 5000 })]), /Everyday accounts after/);
});

test("the guide explains net self-employment with that field only", () => {
  const a = page({ guide: "hidden" });
  const labels = {};
  for (const id of ["gSalary", "gIndependent", "gRate", "gHours", "gSupport", "gGoalMonthly"]) {
    labels[id] = {};
    a.elements[id].closest = () => labels[id];
  }
  for (const checked of [false, true]) {
    a.elements["g-independent"].checked = checked;
    a.elements.guide.handlers.input({ target: {} });
    assert.equal(labels.gIndependent.hidden, !checked);
  }
  // Inside the field's label, so it hides with it.
  assert.match(read("index.html"), /id="gIndependent"[^>]*aria-describedby="gIndependentHint"[^>]*><small[^>]*id="gIndependentHint"[^<]*<\/small><\/label>/);
});

test("the former housing label typed as a new category is the built-in one", async () => {
  for (const name of ["Kot / Logement", "Kot / Wonen"]) {
    const a = await suggest({ "Toutou Salon": "Pets" });
    await a.ask();
    a.rename(name);
    a.accept();
    assert.deepEqual([a.row("1").category, plain(a.state.categories)], ["Kot / Housing", []], name);
  }
});
