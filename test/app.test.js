import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import worker from "../src/index.js";

const source = ["situation.js", "app.js"].map(f => readFileSync(new URL("../public/" + f, import.meta.url), "utf8")).join("\n");

// Run the production closure with browser IO stubbed, without publishing test globals.
function app(fetch = async () => ({ ok: false }), saved = null) {
  const timers = new Set(), messages = [];
  const context = vm.createContext({
    crypto, fetch, messages, TextDecoder,
    document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, confirm: () => true },
    localStorage: {
      getItem: key => key === "koffers_state_v2" ? saved : null,
      setItem: (_, value) => { saved = value; }, removeItem() {}
    },
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn)
  });
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `
    renderAll = renderOverview = () => {};
    showToast = msg => messages.push(msg);
    globalThis.api = {
      get state() { return state; },
      setScope(scope) { activeScope = scope; },
      cloud(revision) { edgeStatus = { ok: true, kvEnabled: true }; base = revision; },
      get dirty() { return syncDirty; },
      get conflict() { return conflict; },
      budgetIdeas, ideaSignals, spendingHistory, limitsFor, setLimit, portfolioReturn, calcPortfolioTotal, ledgerRows, prepareCsv, statementText, commitCsv, mergeEnableBankingPayload, getCurrentMonthStats, belgianDate,
      flexibleScenario, planOutlook, planChange, firstSteps, guideNeeded, setupUnfinished, guideSteps, applyGuideBudget, addAccount, studentHoursUsed, autoCategorize, detectOwnAccountTransfers, monthlyPlan, runSmartCategorizeBatch,
      learnRuleFromEdit, logSnapshot, scopedHistory, saveState, reconcileVault, syncVaultToCloud, resetVault
    };
  })();`), context);
  return Object.assign(context.api, { timers, messages, saved: () => saved });
}

test("K02/K04/K05 quoted CSV, repeated purchases, account boundaries and invalid dates", () => {
  const a = app();
  const csv = 'Date,Merchant,Amount,Account\r\n' +
    '29/02/2024,"Cafe, ""City""","-12,50",A\r\n'.repeat(2) +
    '29/02/2024,"Cafe, ""City""","-12,50",B\n' +
    '31/02/2024,Shop,-8,A\nbad,Shop,-4,B\n01/12/2026,Shop,9err,A';
  a.commitCsv(a.prepareCsv(csv));
  a.commitCsv(a.prepareCsv(csv));
  assert.equal(a.state.transactions.length, 3);
  assert.equal(a.state.transactions[0].account, "B");
  assert.ok(a.state.transactions.every(t => t.amount === -12.5 && t.merchant === 'Cafe, "City"' && t.date === "2024-02-29"));
  a.commitCsv(a.prepareCsv('Datum;Omschrijving;Bedrag\n22/12/2026;"Line 1;\nLine 2";-1.234,56'));
  assert.equal(a.state.transactions[0].amount, -1234.56);
});

test("K03/K06 equal unrelated payments count, full IBAN matches respect manual inclusion", () => {
  const a = app(), date = a.belgianDate();
  const debit = { date, accountId: "a", amount: -50, merchant: "Grocer" };
  a.state.accounts.push({ id: "b", rawIban: "BE12345678901234" });
  a.state.transactions.push(debit, { date, accountId: "b", amount: 50, merchant: "Employer" });
  assert.equal(a.detectOwnAccountTransfers(), 0);
  assert.equal(a.getCurrentMonthStats().spend, 50);
  debit.counterpartyIban = "BE12345678901234";
  assert.equal(a.detectOwnAccountTransfers(), 1);
  assert.equal(a.getCurrentMonthStats().spend, 0);
  Object.assign(debit, { manualInclusion: true, isTransfer: false });
  a.detectOwnAccountTransfers();
  assert.equal(a.getCurrentMonthStats().spend, 50);
});

test("K02/K07/K08 PSD2 references, payer names and absent vs zero balances", () => {
  const a = app();
  const tx = { booking_date: "2026-01-03", transaction_amount: { amount: "20.00" },
    credit_debit_indicator: "CRDT", debtor: { name: "Employer" }, creditor: { name: "Me" } };
  const bank = { uid: "a", transactions: { transactions: ["1","2"].map(entry_reference => ({ ...tx, entry_reference })) } };
  a.state.accounts.push({ id: "linked", uid: "a", balance: 99 });
  a.mergeEnableBankingPayload([bank, { ...bank, uid: "b" }]);
  assert.equal(a.state.accounts[0].balance, 99);
  assert.equal(a.state.accounts[1].balance, null);
  bank.balances = { balances: [{ balance_amount: { amount: "0.00" } }] };
  a.mergeEnableBankingPayload([bank]);
  assert.equal(a.state.accounts[0].balance, 0);
  assert.equal(a.state.transactions.length, 4);
  assert.ok(a.state.transactions.every(t => t.merchant === "Employer"));
});

test("K11 sweeps stay nonnegative and conserve cents", () => {
  const a = app();
  for (const pct of [0, 25, 45, 50, 100]) {
    for (let cents = 1; cents <= 200; cents++) {
      Object.assign(a.state.budget, { fixedSupport: cents / 100, sweepBufferPct: pct, sweepInvestPct: 50 });
      const { toBuffer, toInvest, toFun } = a.monthlyPlan();
      assert.ok(Math.min(toBuffer, toInvest, toFun) >= 0);
      assert.equal(Math.round((toBuffer + toInvest + toFun) * 100), cents);
    }
  }
});

test("K12 Belgian calendar rolls over in both winter and summer", () => {
  const a = app();
  assert.equal(a.belgianDate(new Date("2026-11-30T23:01Z")), "2026-12-01");
  assert.equal(a.belgianDate(new Date("2026-06-30T22:01Z")), "2026-07-01");
});

test("K13/K15 scoped history retains cents without attributing legacy snapshots", () => {
  const a = app();
  a.state.accounts.push({ balance: 42.37 });
  a.state.netWorthHistory.push({ label: "legacy", value: 100 });
  a.logSnapshot();
  assert.equal(a.scopedHistory()[0].value, 42.37);
  a.setScope("shared");
  assert.equal(a.scopedHistory().length, 0);
  assert.equal(a.state.netWorthHistory.length, 2);
});

test("K14 delayed categorization cannot change manual edits", async () => {
  const a = app(async () => Response.json({ results: [{ id: "1", category: "Shopping", source: "catalog" }] }));
  const tx = { id: "1", merchant: "Market", amount: -5 };
  a.state.transactions.push(tx);
  const sorting = a.runSmartCategorizeBatch([tx]);
  Object.assign(tx, { category: "Groceries", catSource: "learned" });
  await sorting;
  assert.equal(tx.category, "Groceries");
});

test("K09/K10 failed reset retains local state and failed writes stop retrying", async () => {
  const a = app(async () => new Response(null, { status: 503 }));
  a.cloud("r1");
  a.state.accounts.push({ balance: 80 });
  a.saveState();
  await a.syncVaultToCloud();
  assert.equal(a.timers.size, 0);
  assert.equal(a.dirty, true);
  await a.resetVault();
  assert.equal(a.state.accounts[0].balance, 80);
  assert.match(a.messages.at(-1), /could not be confirmed/);
});

test("K01 conflicting offline edits survive reload until explicit resolution", async () => {
  const a = app();
  a.cloud("old");
  a.state.budget.hoursMonth = 77;
  a.saveState();
  const b = app(async () => Response.json({ revision: "new", data: { state: { version: 2, budget: { hoursMonth: 20 } } } }), a.saved());
  await b.reconcileVault();
  assert.equal(b.conflict, true);
  assert.equal(b.state.budget.hoursMonth, 77);
  await b.reconcileVault(true);
  assert.equal(b.state.budget.hoursMonth, 20);
  assert.equal(b.dirty, false);
});

test("K01 edits made in flight get a second write with the newly acknowledged revision", async () => {
  const versions = [];
  const a = app(async (_, { headers, body }) => {
    versions.push([headers["If-Match"], JSON.parse(body).budget.hoursMonth]);
    return Response.json({ ok: true, revision: "r" + (versions.length + 1) });
  });
  a.cloud("r1");
  a.state.budget.hoursMonth = 10;
  a.saveState();
  const writing = a.syncVaultToCloud();
  a.state.budget.hoursMonth = 20;
  a.saveState();
  await writing;
  assert.equal(a.timers.size, 1);
  await a.syncVaultToCloud();
  assert.deepEqual(versions, [['"r1"', 10], ['"r2"', 20]]);
  assert.equal(a.dirty, false);
});

test("K06 real ledger click changes both the rendered row and the dashboard", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const elements = {};
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
    elements[id] = {
      style: {}, value: "", options: [], handlers: {}, setAttribute() {},
      dataset: {}, classList: { toggle() {}, contains: () => true }, add(option) { this.options.push(option); },
      addEventListener(event, fn) { this.handlers[event] = fn; }, querySelectorAll: () => [],
      children: [], append() {}, before() {}
    };
  }
  let start;
  const date = app().belgianDate();
  const tx = { id: "x", merchant: "Test", date, amount: -50, category: "Internal Transfer", isTransfer: true };
  vm.runInNewContext(source, {
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    document: {
      getElementById: id => elements[id], querySelectorAll: () => [],
      addEventListener(name, fn) { if (name === "DOMContentLoaded") start = fn; }
    },
    localStorage: {
      getItem: key => key === "koffers_state_v2" ? JSON.stringify({ version: 2, transactions: [tx] }) : null,
      setItem() {}
    },
    window: { addEventListener() {}, location: { search: "" } },
    URLSearchParams, fetch: async () => Response.json({ ok: true })
  });
  start();
  const ledger = elements.txLedgerBody;
  assert.match(ledger.innerHTML, /Excluded/);
  assert.match(elements.ovSpend.textContent, /^0,/);
  ledger.handlers.click({ target: { closest: s => s === "[data-tx-transfer]" ? { dataset: { txTransfer: "x" } } : null } });
  assert.match(ledger.innerHTML, /Counted/);
  assert.match(elements.ovSpend.textContent, /^50,/);
});

test("K07 correcting the payer on a legacy PSD2 row does not double income", () => {
  const a = app();
  a.state.accounts.push({ id: "linked", uid: "a" });
  a.state.transactions.push({
    id: "ebtx-ref-12-0", accountId: "linked", amount: 25, merchant: "Me",
    date: "2026-02-01", category: "Allowance / Support", catSource: "learned"
  });
  const credit = {
    booking_date: "2026-02-01", transaction_amount: { amount: "25.00" },
    entry_reference: "ref-12", credit_debit_indicator: "CRDT",
    debtor: { name: "Parent" }, creditor: { name: "Me" }
  };
  a.mergeEnableBankingPayload([{ uid: "a", transactions: { transactions: [credit] } }]);
  assert.equal(a.state.transactions.length, 1);
  assert.equal(a.state.transactions[0].merchant, "Parent");
  assert.equal(a.state.transactions[0].category, "Allowance / Support");
});

const bankLine = (entry_reference, date, amount, name, more = { booking_date: date, value_date: date }) => ({
  entry_reference, credit_debit_indicator: "DBIT", transaction_amount: { amount }, creditor: { name }, ...more
});

test("a bank that only sends transaction_date keeps its real dates", () => {
  const a = app();
  const lines = [
    bankLine("r1", "", "5.00", "Cafe", { booking_date: null, value_date: null, transaction_date: "2026-11-23" }),
    bankLine("r2", "2026-11-30", "6.00", "Shop", { booking_date: "2026-11-30", value_date: "2026-11-29", transaction_date: "2026-11-28" }),
    bankLine("r3", "", "7.00", "Undated", {})
  ];
  a.mergeEnableBankingPayload([{ uid: "a", bank: "Bank", transactions: { transactions: lines } }]);
  assert.deepEqual([...a.state.transactions.map(t => t.date)].sort(), ["2026-11-23", "2026-11-30"]);
  assert.match(a.messages.at(-1), /2 new tx.*1 invalid rows skipped\.$/);
});

test("a sync repairs the dates and copies left by the first bank import", () => {
  const a = app(), dated = date => ({ booking_date: null, value_date: null, transaction_date: date });
  const lines = {
    one: [bankLine("B1", "", "3.00", "Cafe", dated("2026-12-01")), bankLine("B2", "", "3.00", "Cafe", dated("2026-12-05")),
      bankLine("B3", "", "40.00", "Shoes", dated("2026-12-07"))],
    two: [bankLine("K1", "2026-11-09", "20.00", "Desk"), bankLine("K2", "2026-11-09", "21.00", "Chair"), bankLine("K3", "2026-11-10", "22.00", "Lamp")]
  };
  const payload = [
    { uid: "u1", bank: "Bank One", iban: "BE11111111111111", transactions: { transactions: lines.one } },
    { uid: "u2", bank: "Bank Two", iban: "BE22222222222222", transactions: { transactions: lines.two } }
  ];
  // The first import saved no account, used the sync day when it found no date, and dropped equal purchases (B2).
  const first = (ref, n, account, date, amount, merchant, more) => ({ id: `ebtx-${ref}-${n}`, date, account, merchant, category: "Shopping", amount: -amount, isTransfer: false, ...more });
  const copy = (ref, date, amount, merchant, more) => ({ id: "ebtx-copy" + ref, bankRef: ref, accountId: "eb-u2", account: "Bank Two", ownership: "personal", date, merchant, category: "Shopping", amount: -amount, isTransfer: false, ...more });
  a.state.accounts.push({ id: "eb-u1", uid: "u1", bank: "Renamed", ownership: "personal" }, { id: "eb-u2", uid: "u2", bank: "Bank Two", ownership: "personal" });
  a.state.transactions.push(
    copy("K1", "2026-11-09", 20, "Desk"), copy("K2", "2026-11-09", 21, "Chair", { category: "Travel", catSource: "learned" }), copy("K3", "2026-11-10", 22, "Lamp"),
    first("B1", 0, "Bank One", "2026-12-21", 3, "Cafe", { category: "Travel", catSource: "learned" }), first("B3", 1, "Bank One", "2026-12-21", 40, "Shoes"),
    first("K1", 2, "Bank Two", "2026-11-09", 20, "Desk", { isTransfer: true, manualInclusion: true }),
    first("K2", 3, "Bank Two", "2026-11-09", 21, "Chair", { oneOff: true, category: "Groceries", catSource: "learned" }),
    first("K3", 4, "Bank Two", "2026-11-10", 22, "Lamp", { ownership: "shared" }),
    // Not from this bank answer: same reference elsewhere, same reference with another amount, a manual row.
    first("B1", 5, "Bank Three", "2026-12-21", 3, "Cafe"), first("K3", 6, "Bank Two", "2026-12-21", 99, "Other"),
    { id: "tx-1", date: "2026-12-21", account: "Bank One", merchant: "Cafe", amount: -3 }
  );
  a.state.budget.usualPurchases = ["ebtx-K1-2"];
  a.mergeEnableBankingPayload(payload);
  const byRef = ref => a.state.transactions.filter(t => t.bankRef === ref);
  assert.deepEqual(["B1", "B2", "B3", "K1", "K2", "K3"].map(ref => byRef(ref).map(t => t.date).join()),
    ["2026-12-01", "2026-12-05", "2026-12-07", "2026-11-09", "2026-11-09", "2026-11-10"]);
  assert.equal(byRef("B1")[0].accountId, "eb-u1");
  assert.equal(new Set(a.state.transactions.map(t => t.id)).size, a.state.transactions.length);
  assert.equal(byRef("B1")[0].category, "Travel");
  assert.deepEqual([byRef("K1")[0].isTransfer, byRef("K1")[0].manualInclusion], [true, true]);
  assert.deepEqual([byRef("K2")[0].oneOff, byRef("K2")[0].category], [true, "Travel"]);
  assert.equal(byRef("K3")[0].ownership, "shared");
  assert.deepEqual([...a.state.budget.usualPurchases], ["ebtx-copyK1"]);
  assert.deepEqual([...a.state.transactions.filter(t => !t.bankRef).map(t => t.id)], ["ebtx-B1-5", "ebtx-K3-6", "tx-1"]);
  assert.match(a.messages.at(-1), / 1 new tx.* 2 dates corrected, 3 duplicates removed\.$/);

  const settled = JSON.stringify(a.state.transactions);
  a.mergeEnableBankingPayload(payload);
  assert.equal(JSON.stringify(a.state.transactions), settled);
  assert.match(a.messages.at(-1), / 0 new tx.*skipped\.$/);
});

test("a corrected bank date is followed, a reused reference never moves a date", () => {
  const a = app(), sync = (...transactions) => a.mergeEnableBankingPayload([{ uid: "a", bank: "Bank", transactions: { transactions } }]);
  sync(bankLine("r1", "2026-11-20", "6.00", "Shop"));
  sync(bankLine("r1", "2026-11-21", "6.00", "Shop"));
  assert.match(a.messages.at(-1), /1 dates corrected/);
  for (const amount of ["6.00", "9.00"]) sync(bankLine("r1", "2026-11-21", "6.00", "Shop"), bankLine("r1", "2026-10-21", amount, "Shop"));
  sync(bankLine("r1", "2026-10-21", "9.00", "Shop"));
  assert.deepEqual([...a.state.transactions.map(t => t.date)], ["2026-11-21"]);
  assert.doesNotMatch(a.messages.at(-1), /corrected/);
});

test("a first-import row stays untouched unless a single account can own it", () => {
  const old = (more = {}) => ({ id: "ebtx-7-0", date: "2026-11-09", account: "Bank", merchant: "Desk", category: "Travel", catSource: "learned", amount: -20, isTransfer: false, oneOff: true, ...more });
  const line = (date, name = "Desk") => bankLine("7", date, "20.00", name);
  const undated = date => ({ ...line(null), booking_date: null, value_date: null, transaction_date: date });
  // Two accounts at one bank share the reference and the amount. Each list is what one account sends.
  const sync = (row, ...accounts) => {
    const a = app();
    a.state.transactions.push(row);
    a.mergeEnableBankingPayload(accounts.map((transactions, i) => ({ uid: "u" + i, bank: "Bank", transactions: { transactions } })));
    return { a, left: a.state.transactions.find(t => t.id === row.id), rows: a.state.transactions.filter(t => t.bankRef), message: a.messages.at(-1) };
  };
  const untouched = [
    ["identical in both accounts", old(), [line("2026-11-09")], [line("2026-11-09")]],
    ["only another account's date is known", old(), [], [line("2026-11-20")]],
    ["only another account's shop is known", old(), [], [line("2026-11-09", "Chair")]],
    ["no bank date, two accounts, one line seen", old({ date: "2026-12-21" }), [undated("2026-11-09")], []],
    ["no bank date, two accounts, both lines seen", old({ date: "2026-12-21" }), [undated("2026-11-09")], [undated("2026-11-20")]]
  ];
  for (const [name, row, ...accounts] of untouched) {
    const before = JSON.stringify(row), r = sync(row, ...accounts);
    assert.equal(JSON.stringify(r.left), before, name);
    assert.equal(r.rows.length, accounts.flat().length, name);
    assert.ok(r.rows.every(t => !t.oneOff && t.catSource !== "learned"), name);
    assert.match(r.message, /1 older rows may be duplicates/, name);
    assert.doesNotMatch(r.message, /corrected/, name);
  }
  // The date or the shop proves which of the two accounts owns the row, whatever their order.
  for (const other of [line("2026-11-20"), line("2026-11-09", "Chair")]) {
    for (const owner of [0, 1]) {
      const r = sync(old(), ...(owner ? [[other], [line("2026-11-09")]] : [[line("2026-11-09")], [other]]));
      assert.equal(r.left, undefined);
      assert.deepEqual([...r.rows.filter(t => t.oneOff).map(t => t.accountId)], ["eb-u" + owner]);
      assert.equal(r.rows.length, 2);
      assert.doesNotMatch(r.message, /may be duplicates/);
    }
  }
});

test("a sync says when a bank's older transactions are missing", () => {
  const a = app(), bank = { uid: "a", bank: "Bank One", transactions: { transactions: [bankLine("r1", "2026-11-30", "6.00", "Shop")] } };
  a.mergeEnableBankingPayload([bank]);
  assert.doesNotMatch(a.messages.at(-1), /older/);
  bank.transactions.continuation_key = "next";
  a.mergeEnableBankingPayload([bank]);
  assert.match(a.messages.at(-1), /Some older transactions could not be loaded: Bank One\./);
});

test("Activity combines month, search, account and category without reordering saved data", () => {
  const a = app();
  const rows = [
    { date: "2026-06-02", merchant: "Market", accountId: "a", category: "Groceries" },
    { date: "2025-06-02", merchant: "Market", accountId: "a", category: "Groceries" },
    { date: "2026-06-03", merchant: "Market", accountId: "b", category: "Groceries" },
    { date: "2026-06-04", merchant: "Market", accountId: "a", category: "Shopping" },
    { date: "2026-06-05", merchant: "Bakery", accountId: "a", category: "Groceries" }
  ];
  const filters = { month: "2026-06", q: "mark", cat: "Groceries", acctF: "ID:a" };
  assert.deepEqual(a.ledgerRows(rows, filters), [rows[0]]);
  assert.equal(a.ledgerRows(rows, { ...filters, month: "2026-07" }).length, 0);
  assert.equal(a.ledgerRows(rows, { cat: "ALL", acctF: "ALL" })[0], rows[4]);
  assert.equal(rows[0].date, "2026-06-02");
});

test("Portfolio distinguishes return on cost from an estimated calendar-year return", () => {
  const { portfolioReturn } = app();
  const fallback = portfolioReturn(120, 100, {});
  assert.equal(fallback.label, "Return on cost");
  assert.equal(fallback.percent, 20);
  assert.equal(portfolioReturn(120, 0, {}).percent, null);
  const ytd = portfolioReturn(151, 100, { ytdStartValue: 100, ytdNetContributions: 40 });
  assert.equal(ytd.label, "Estimated YTD return");
  assert.equal(ytd.percent, 100 * 11 / 120);
});

test("Shared accounts exclude personal positions without deleting holdings", () => {
  const a = app();
  a.state.holdings.push({ shares: 1.5, price: 20 });
  a.setScope("shared");
  assert.equal(a.calcPortfolioTotal(), 0);
  a.setScope("personal");
  assert.equal(a.calcPortfolioTotal(), 30);
});

test("CSV review never writes or categorizes remotely until confirmed and rejects stale previews", () => {
  const a = app();
  const csv = readFileSync(new URL("../samples/belgian-bank-sample.csv", import.meta.url), "utf8");
  const review = a.prepareCsv(csv + "\nbad;Test;Demo;NaN");
  assert.equal(review.pending.length, 3);
  assert.equal(review.invalid, 1);
  assert.equal(a.state.transactions.length, 0);
  assert.equal(a.saved(), null);
  assert.equal(a.dirty, false);
  assert.equal(a.commitCsv(review), true);
  assert.equal(a.commitCsv(review), false);
  const duplicate = a.prepareCsv(csv);
  assert.equal(duplicate.skipped, 3);
  assert.equal(a.commitCsv(duplicate), false);
  const more = a.prepareCsv(csv.replace("850,00", "860,00"));
  a.saveState();
  assert.equal(a.commitCsv(more), false);
  assert.equal(a.state.transactions.length, 3);
});

test("CSV destination is explicit and preview cannot update existing counterparties", () => {
  const a = app();
  a.state.accounts.push({ id: "joint", bank: "Demo", name: "Home", ownership: "shared", balance: 100 });
  const csv = "Date;Merchant;Amount;Counterparty IBAN\n01/06/2026;Cafe;-5;";
  assert.equal(a.prepareCsv(csv, "sample", "missing"), null);
  assert.ok(a.commitCsv(a.prepareCsv(csv, "sample", "joint")));
  const tx = a.state.transactions[0];
  assert.equal(tx.ownership, "shared");
  assert.equal(tx.accountId, "joint");
  assert.equal(a.prepareCsv(csv + "BE68539007547034", "sample", "joint").skipped, 1);
  assert.equal(tx.counterpartyIban, "");
  assert.equal(a.state.accounts[0].balance, 100);
});

// The titles are those of real exports. The people and payments are invented.
const STATEMENTS = {
  "Belfius in French, criteria above the titles": ["Date de comptabilisation à partir de;;;;;;;;;;;;;;\nMontant à partir de;;;;;;;;;;;;;;\nNom contrepartie contient;;;;;;;;;;;;;;\nDernier solde;1.617,97 EUR;;;;;;;;;;;;;\nDate/heure du dernier solde;03/12/2026 11:59:02;;;;;;;;;;;;;\n;;;;;;;;;;;;;;\n" +
    "Compte;Date de comptabilisation;Numéro d'extrait;Numéro de transaction;Compte contrepartie;Nom contrepartie contient;Rue et numéro;Code postal et localité;Transaction;Date valeur;Montant;Devise;BIC;Code pays;Communications\n" +
    "BE68 5390 0754 7034;01/12/2026;00012;85;BE62 5100 0754 7061;Boulangerie Dupré;;;VIREMENT VERS Boulangerie Dupré;02/12/2026;-1.052,18;EUR;;;Merci\n" +
    "BE68 5390 0754 7034;03/12/2026;00012;86;;;;;PAIEMENT PAR CARTE   CAFE DU COIN   NAMUR;03/12/2026;-4,50;EUR;;;",
    [["2026-12-01", "Boulangerie Dupré", -1052.18, "BE62510007547061"], ["2026-12-03", "PAIEMENT PAR CARTE CAFE DU COIN NAMUR", -4.5, ""]]],
  "KBC in French, with the holder's own name": ["Numéro de compte;Nom de la rubrique;Nom;Devise;Numéro de l'extrait;Date;Description;Valeur;Montant;Solde;crédit;débit;numéro de compte contrepartie;BIC contrepartie;Nom contrepartie;Adresse contrepartie;communication structurée;Communication libre\n" +
    "BE68539007547034;;Lina Test;EUR; 02026003;4/01/2026;VIREMENT EUROPEEN;04/01/2026;49,00;1289,43;49,00;;BE62 5100 0754 7061;ARSPBE11;Papa et maman;;;Bon mois\n" +
    "BE68539007547034;;Lina Test;EUR; 02026003;05/01/2026;ACHAT COLRUYT NAMUR;05/01/2026;-12,00;1277,43;;-12,00;;;;;;",
    [["2026-01-04", "Papa et maman", 49, "BE62510007547061"], ["2026-01-05", "ACHAT COLRUYT NAMUR", -12, ""]]],
  "BNP Paribas Fortis, with a refused payment": ["Nº de séquence;Date d'exécution;Date valeur;Montant;Devise du compte;Numéro de compte;Type de transaction;Contrepartie;Nom de la contrepartie;Communication;Détails;Statut;Motif du refus\n" +
    "2026-1;13/01/2026;13/01/2026;-5,30;EUR;BE68539007547034;Virement en euros;BE62510007547061;TELENET;321;details;Accepté;\n" +
    "2026-2;14/01/2026;14/01/2026;-99,00;EUR;BE68539007547034;Virement en euros;BE62510007547061;TELENET;322;details;Refusé;Solde insuffisant",
    [["2026-01-13", "TELENET", -5.3, "BE62510007547061"]]],
  "ING, with the name inside the text and a notice": ["Rekeningnummer;Naam van de rekening;Rekening tegenpartij;Omzetnummer;Boekingsdatum;Valutadatum;Bedrag;Munteenheid;Omschrijving;Detail van de omzet;Bericht\n" +
    "BE68539007547034;LINA TEST;BE62510007547061;1;18/11/2026;18/11/2026;100,00;EUR;Overschrijving in euro          ;Overschrijving in euro (SEPA)     Van: PAPA TEST       STRAAT 1     1000 BRUSSEL;\n" +
    "BE68539007547034;LINA TEST;;2;20/11/2026;20/11/2026;-52,30;EUR;Betaling Bancontact       20/11/26 - 7.27 uur - FIETSEN PIET       1000 - BRUSSEL - BEL;;\n" +
    "BE68539007547034;LINA TEST;;3;21/11/2026;21/11/2026;0,00;EUR;Kostenafrekening nr. 119479293      ;Bewijsstuk in bijlage;",
    [["2026-11-18", "PAPA TEST", 100, "BE62510007547061"], ["2026-11-20", "FIETSEN PIET", -52.3, ""]]],
  "Crelan": ["Date;Montant;Solde apres operation;Devise;Contrepartie;Compte contrepartie;Type d'operation;Communication;Compte donneur d'ordre\n" +
    "03/02/2026;-5.95;2100.50;EUR;STORE A;;Paiement Bancontact;STORE A 03-02-2026 12:06;BE68 5390 0754 7034",
    [["2026-02-03", "STORE A", -5.95, ""]]],
  "Triodos, with quotes and commas": ['"Date","Account","Amount","CounterpartyAccount","BIC","CounterpartyName","Address","TransactionType","Communication","Balance"\n' +
    '"21-05-26","BE68539007547034","-1.074,74","BE62510007547061","GEBABEBB","Electrabel"," ","SCTIB","321/5678","687,24"',
    [["2026-05-21", "Electrabel", -1074.74, "BE62510007547061"]]]
};

for (const [bank, [csv, expected]] of Object.entries(STATEMENTS)) test(`a statement is read as the bank gives it: ${bank}`, () => {
  const a = app(), review = a.prepareCsv(csv);
  assert.deepEqual(JSON.parse(JSON.stringify(review.pending.map(t => [t.date, t.merchant, t.amount, t.counterpartyIban]))), expected);
  assert.equal(review.invalid, 0);
  assert.ok(review.pending.every(t => t.account.replaceAll(" ", "") === "BE68539007547034"));
  a.commitCsv(review);
  assert.deepEqual([a.prepareCsv(csv).pending.length, a.prepareCsv(csv).skipped], [0, expected.length]);
});

test("a statement imported by an earlier version is not imported twice under its new name", () => {
  const [csv] = STATEMENTS["ING, with the name inside the text and a notice"], [bnp] = STATEMENTS["BNP Paribas Fortis, with a refused payment"];
  // The old reader took the number of the other account for ING, and the currency for the account of BNP.
  const old = [["2026-11-18", "BE62510007547061", 100, "BE68539007547034"], ["2026-11-20", "Imported Transaction", -52.3, "BE68539007547034"], ["2026-01-13", "TELENET", -5.3, "EUR"]];
  const a = app();
  a.state.transactions.push(...old.map(([date, merchant, amount, account], i) => ({ id: "csv-" + i, date, merchant, amount, account, ownership: "personal", category: "Other" })));
  assert.deepEqual([a.prepareCsv(csv).pending.length, a.prepareCsv(csv).skipped], [0, 2]);
  assert.deepEqual([a.prepareCsv(bnp).pending.length, a.prepareCsv(bnp).skipped], [0, 1]);
});

test("an old label never hides a new payment behind another one of the same amount", () => {
  const csv = "Date;Description;Montant;Nom contrepartie\n01/12/2026;Autre;-5,00;Boulangerie\n01/12/2026;Autre;-5,00;";
  const known = count => {
    const a = app();
    for (let i = 0; i < count; i++) a.state.transactions.push({ id: "csv-" + i, date: "2026-12-01", merchant: "Autre", amount: -5, account: "Belgian CSV", ownership: "personal", category: "Other" });
    const review = a.prepareCsv(csv);
    return [review.pending.map(t => t.merchant).join(), review.skipped];
  };
  assert.deepEqual(known(0), ["Boulangerie,Autre", 0]);
  assert.deepEqual(known(1), ["Boulangerie", 1]);
  assert.deepEqual(known(2), ["", 2], "both came from an earlier version");
});

test("accents survive the old Windows encoding", () => {
  const a = app(), text = "Date;Libellé;Montant\n01/12/2026;Café Zoé;-3,50";
  for (const bytes of [Buffer.from(text, "latin1"), Buffer.from(text), Buffer.from("\uFEFF" + text)]) {
    assert.equal(a.prepareCsv(a.statementText(bytes)).pending[0].merchant, "Café Zoé");
  }
});

test("Dashboard shortcuts match monthly income, spending and excluded rows", () => {
  const a = app();
  const date = a.belgianDate();
  const rows = [
    { date, amount: 900 },
    { date, amount: -23 },
    { date, amount: 10, isTransfer: true },
    { date, amount: -12, category: "Internal Transfer" },
    { date: "2001-01-01", amount: -18 }
  ];
  a.state.transactions.push(...rows);
  const stats = a.getCurrentMonthStats();
  const sum = flow => a.ledgerRows(rows, { month: date.slice(0, 7), flow })
    .reduce((n, row) => n + Math.abs(row.amount), 0);
  assert.equal(sum("income"), stats.income);
  assert.equal(sum("spending"), stats.spend);
  assert.equal(sum("excluded"), stats.excluded);
});

test("Adaptive limits ignore open months, outliers, excluded transfers and unrelated views", () => {
  const a = app();
  const add = (date, amount, extra = {}) => a.state.transactions.push({
    date, amount, merchant: "Market", category: "Groceries", ownership: "personal", ...extra
  });
  const read = () => a.spendingHistory("2026-02-20").suggestions.get("Groceries");
  add("2025-11-02", -39);
  add("2025-12-01", -42.20);
  add("2026-02-01", -900);
  add("2026-01-03", -1200, { isTransfer: true });
  add("2026-01-02", -300, { ownership: "shared" });
  add("2025-07-12", -300);
  assert.equal(read(), undefined);
  add("2026-01-02", -310);
  assert.equal(read().limit, 43);
  add("2025-10-12", -40);
  assert.equal(read().limit, 42);
  assert.equal(read().count, 4);
  assert.equal(a.spendingHistory("2026-05-15").suggestions.size, 0);
  assert.equal(a.dirty, false);
  assert.equal(a.saved(), null);
});

test("History uses inclusive day windows, excludes future entries and weights a shared charge", () => {
  const a = app();
  a.state.accounts.push({ id: "s", ownership: "shared", sharePct: 25 });
  for (const date of ["2026-01-31", "2026-01-02", "2026-01-01", "2026-02-01", "2025-01-31"]) {
    a.state.transactions.push({ date, merchant: "Store", amount: -12, accountId: "s" });
  }
  a.state.transactions.push({ date: "2026-01-31", amount: 10, accountId: "s" });
  const history = scope => a.spendingHistory("2026-01-31", scope).windows;
  assert.equal(history("personal")[0].spent, 0);
  assert.equal(history("my_share")[0].spent, 600);
  assert.equal(history("my_share")[0].income, 250);
  assert.equal(history("shared")[0].spent, 2400);
  assert.equal(history("all")[1].spent, 3600);
  assert.equal(history("all")[2].spent, 3600);
});

test("Recurring hints require three consecutive months with one matching debit per account", () => {
  const a = app();
  const add = (month, accountId) => a.state.transactions.push({
    date: "2026-" + month + "-08", merchant: "Example", amount: -12.50, accountId, category: "Subscriptions"
  });
  const read = () => a.spendingHistory("2026-05-01").recurring;
  add("02", "a"); add("03", "a"); add("04", "b");
  assert.equal(read().length, 0);
  add("04", "a");
  assert.equal(read()[0].cents, 1250);
  add("04", "a");
  assert.equal(read().length, 0);
});

test("Scoped limits persist over legacy defaults, including explicit zero", () => {
  const a = app();
  a.state.budget.envelopes.Groceries = 80;
  assert.equal(a.setLimit("Groceries", -1), false);
  assert.equal(a.setLimit("Groceries", 0, "shared"), true);
  assert.equal(a.setLimit("Groceries", 95), true);
  const reopened = app(undefined, a.saved());
  assert.equal(reopened.limitsFor("shared").Groceries, 0);
  assert.equal(reopened.limitsFor("personal").Groceries, 95);
  assert.equal(reopened.limitsFor("my_share").Groceries, 80);
  assert.equal(reopened.limitsFor("all").Groceries, 80);
});

test("Mixed employment uses independent income sources and only selected student hours", () => {
  const a = app();
  const b = a.state.budget;
  assert.equal(a.studentHoursUsed(b), null);
  Object.assign(b, { studies: "studying", tracking: "separate", studentHours: 9, hoursYtdPrior: 22,
    hourlyRate: 15.23, hoursMonth: 14.75, salary: 1200, independent: 175.15, fixedSupport: 100 });
  a.state.transactions.push({ date: a.belgianDate(), amount: 1200, category: "Salary" });
  assert.equal(a.monthlyPlan().totalIncome, 1699.79);
  assert.equal(a.studentHoursUsed(b), 31);
  b.tracking = "hourly";
  assert.equal(a.studentHoursUsed(b), 36.75);
  b.studies = "notStudying";
  assert.equal(a.studentHoursUsed(b), null);
  assert.equal(a.monthlyPlan().totalIncome, 1699.79);
  a.saveState();
  const reopened = app(undefined, a.saved());
  assert.equal(reopened.monthlyPlan().totalIncome, 1699.79);
  assert.equal(reopened.studentHoursUsed(reopened.state.budget), null);
});

test("Existing hourly budgets retain their tracker and income without inferring studies", () => {
  const a = app(undefined, JSON.stringify({ version: 2, budget: {
    hourlyRate: 15, hoursMonth: 60, hoursYtdPrior: 100, fixedSupport: 300
  } }));
  assert.equal(a.state.budget.studies, "unspecified");
  assert.equal(a.studentHoursUsed(a.state.budget), 160);
  assert.equal(a.monthlyPlan().totalIncome, 1200);
  assert.equal(a.autoCategorize("Unknown payment", 50), "Income");
});

test("Incoming payments distinguish salary, student pay, support and unknown income", async () => {
  const { classifyMerchantIntelligent } = await import("../src/categorizer.js");
  for (const [merchant, expected] of [["Payroll", "Salary"], ["Jobstudent salaris", "Student Paycheck"],
    ["Famiris", "Allowance / Support"], ["Unknown payment", "Income"]]) {
    const result = await classifyMerchantIntelligent({ merchant, amount: 50 }, {}, [], { allowExternal: false });
    assert.equal(result.category, expected);
  }
});

test("Lean month protects planned allocations and keeps the original profile untouched", () => {
  const a = app();
  Object.assign(a.state.budget, { salary: 800, hourlyRate: 10, hoursMonth: 40, survivalBaseline: 800 });
  const plan = a.monthlyPlan();
  const stats = { spend: 845, discretionarySpend: 25, byCat: { Shopping: 25 } };
  const caps = { Shopping: 100, Groceries: 200 };
  const run = percent => a.flexibleScenario(plan, { suggestions: new Map() }, stats, caps, { hourlyRate: true }, percent);
  assert.equal(run(100).protectedCents, 30000);
  assert.equal(run(100).essential, 82000);
  assert.equal(run(100).balance, 5500);
  assert.equal(run(100).rows.length, 1);
  assert.equal(run(100).rows[0].proposed, 8000);
  assert.equal(run(50).income, 100000);
  assert.equal(run(50).balance, -14500);
  assert.equal(run(50).applicable, false);
  assert.equal(run(0).income, 80000);
  assert.equal(a.monthlyPlan().totalIncome, 1200);
  assert.equal(a.dirty, false);
});

test("Combined flexible room respects cent rounding, overspent caps and uncapped purchases", () => {
  const a = app();
  const history = { suggestions: new Map([["Subscriptions", { limit: 50 }]]) };
  const stats = { spend: 50, discretionarySpend: 50, byCat: { Shopping: 20, Travel: 30 } };
  const caps = { Shopping: 10, Subscriptions: 0, "Dining & Cafés": 50 };
  for (let room = 0; room < 150; room++) {
    const plan = { totalIncome: 50 + room / 100, baseline: 0, toBuffer: 0, toInvest: 0, sources: [] };
    const result = a.flexibleScenario(plan, history, stats, caps, {}, 100);
    assert.equal(result.rows[0].proposed, 1000);
    assert.equal(result.rows.reduce((sum, r) => sum + Math.max(0, r.proposed - r.used), 0), room);
    assert.equal(result.applicable, room >= 2);
    assert.ok(result.rows.every(r => r.proposed <= r.ceiling));
  }
});

test("A mixed profile scales only the sources explicitly marked as variable", () => {
  const a = app();
  Object.assign(a.state.budget, { salary: 1000, independent: 300, hourlyRate: 12, hoursMonth: 20,
    fixedSupport: 50, variableSources: { independent: true, hourlyRate: true }, studies: "studying" });
  a.saveState();
  const b = app(undefined, a.saved());
  const run = () => b.flexibleScenario(b.monthlyPlan(), b.spendingHistory(), b.getCurrentMonthStats(), b.limitsFor(),
    b.state.budget.variableSources, 50);
  assert.equal(run().income, 132000);
  b.state.budget.studies = "notStudying";
  assert.equal(run().income, 132000);
  assert.equal(run().variableCents, 54000);
});

test("Priorities preserve essentials, deduplicate limit breaches and keep raw data local", () => {
  const a = app();
  Object.assign(a.state.budget, { salary: 600, survivalBaseline: 800, tracking: "hourly", hoursMonth: 600 });
  const stats = { spend: 450, discretionarySpend: 450, byCat: { Shopping: 150, Subscriptions: 300 } };
  const history = { recurring: [{ merchant: "Private shop", cents: 1100 }], suggestions: new Map() };
  Object.assign(a.state.budget.envelopes, { Shopping: 100, Subscriptions: 200 });
  const ideas = a.budgetIdeas(a.monthlyPlan(), stats, history);
  assert.equal(ideas.length, 3);
  assert.equal(ideas[0].kind, "shortfall");
  assert.equal(ideas.filter(i => i.kind === "limit").length, 1);
  assert.equal(ideas.find(i => i.kind === "limit").category, "Subscriptions");
  assert.doesNotMatch(JSON.stringify(a.ideaSignals(ideas)), /[0-9]|Private|Subscriptions|Shopping/);
  const shared = a.budgetIdeas(a.monthlyPlan(), stats, history, "shared");
  assert.ok(shared.every(i => !["shortfall", "hours", "reserve"].includes(i.kind)));
});

test("Repeat payments stop triggering an unmatched reminder after a matching debit", () => {
  const a = app();
  const add = month => a.state.transactions.push({ date: "2026-" + month + "-04", amount: -12,
    merchant: "Music", accountId: "a", category: "Subscriptions" });
  ["01","02","03"].forEach(add);
  const unmatched = () => a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(),
    a.spendingHistory("2026-04-15")).some(i => i.kind === "recurring");
  assert.equal(unmatched(), true);
  add("04");
  assert.equal(unmatched(), false);
});

test("A lower variable income is an explicit scenario, never an edit to the plan", () => {
  const a = app();
  Object.assign(a.state.budget, { salary: 800, hoursMonth: 40, hourlyRate: 10,
    variableSources: { hourlyRate: true }, survivalBaseline: 800, bufferBalance: 2400 });
  const ideas = a.budgetIdeas(a.monthlyPlan(), a.getCurrentMonthStats(), a.spendingHistory());
  assert.equal(ideas[0].kind, "variable");
  assert.equal(ideas[0].impact, 100);
  assert.equal(a.state.budget.hoursMonth, 40);
  assert.equal(a.dirty, false);
});

function planningApp(extra) {
  const a = app();
  // €800 + 40 h at €10 less €800 essentials leaves €400: 180 reserve, 120 investing, 100 flexible.
  Object.assign(a.state.budget, { salary: 800, hourlyRate: 10, hoursMonth: 40, survivalBaseline: 800,
    bufferBalance: 500, ...extra });
  a.look = choice => a.planOutlook(a.monthlyPlan(), a.state.budget, choice);
  a.at = (choice, month) => ({ ...a.look(choice).points.find(p => p.month === month) });
  return a;
}

test("Current plan accumulates planned contributions over 3, 6 and 12 months without returns", () => {
  const a = planningApp();
  assert.deepEqual(a.at({ kind: "current" }, 3), { month: 3, reserve: 104000, invested: 36000, saved: 0, uncovered: 0 });
  assert.equal(a.at({ kind: "current" }, 6).reserve, 158000);
  assert.deepEqual(a.at({ kind: "current" }, 12), { month: 12, reserve: 266000, invested: 144000, saved: 0, uncovered: 0 });
});

test("Each strategy moves flexible money to its own destination", () => {
  const a = planningApp();
  assert.equal(a.at({ kind: "safety", monthly: 25 }, 12).reserve, 266000 + 30000);
  assert.equal(a.at({ kind: "growth", monthly: 25 }, 12).invested, 144000 + 30000);
  assert.equal(a.at({ kind: "economy", monthly: 25 }, 12).saved, 30000);
  assert.equal(a.at({ kind: "goal", monthly: 25 }, 12).saved, 30000);
  assert.equal(a.look({ kind: "growth", monthly: 25 }).flexible, 7500);
});

test("A plan cannot move more than the flexible budget", () => {
  const a = planningApp();
  const result = a.look({ kind: "safety", monthly: 1000 });
  assert.equal(result.moved, 10000);
  assert.equal(result.flexible, 0);
  assert.equal(a.look({ kind: "safety", monthly: -50 }).moved, 0);
});

test("Exam hours reduce only the first simulated month and never touch the tracker", () => {
  const a = planningApp({ studies: "studying", tracking: "hourly", hoursYtdPrior: 100 });
  const exams = { kind: "exams", hours: 20 };
  assert.equal(a.look(exams).loss, 20000);
  for (const month of [3, 6, 12]) {
    assert.equal(a.at({ kind: "current" }, month).reserve - a.at(exams, month).reserve, 20000);
  }
  assert.equal(a.look({ kind: "exams", hours: 90 }).loss, 40000);
  assert.equal(a.studentHoursUsed(a.state.budget), 140);
  assert.equal(a.state.budget.hoursMonth, 40);
  assert.equal(a.dirty, false);
});

test("An empty reserve reports the uncovered gap instead of going negative", () => {
  const a = planningApp({ bufferBalance: 0 });
  const point = a.at({ kind: "exams", hours: 40 }, 3);
  // Month 1: 180 deposit less 400 lost pay leaves 220 uncovered.
  assert.equal(point.uncovered, 22000);
  assert.equal(point.reserve, 36000);
  a.state.budget.survivalBaseline = 1300;
  assert.deepEqual(a.at({ kind: "current" }, 3), { month: 3, reserve: 0, invested: 0, saved: 0, uncovered: 30000 });
});

test("The low estimate halves only sources marked variable and counts lost exam hours once", () => {
  const a = planningApp({ variableSources: { hourlyRate: true }, bufferBalance: 5000 });
  assert.equal(a.at({ kind: "current" }, 3).reserve - a.at({ kind: "current", retained: 50 }, 3).reserve, 60000);
  const exams = { kind: "exams", hours: 20 };
  // Month 1 keeps half of the remaining €200, months 2 and 3 half of €400.
  assert.equal(a.at(exams, 3).reserve - a.at({ ...exams, retained: 50 }, 3).reserve, 50000);
  a.state.budget.variableSources = {};
  assert.equal(a.at({ kind: "current", retained: 50 }, 3).reserve, 554000);
});

test("Applying a plan moves only its own share and the budget then matches the simulation", () => {
  for (const [kind, key] of [["safety", "toBuffer"], ["growth", "toInvest"], ["economy", "toAside"], ["goal", "toAside"]]) {
    const a = planningApp();
    const before = a.monthlyPlan(), simulated = a.look({ kind, monthly: 25 });
    const change = a.planChange(kind, 25);
    assert.equal(a.monthlyPlan().toFun, 100, "the preview changes nothing");
    Object.assign(a.state.budget, change.shares);
    const after = a.monthlyPlan();
    assert.equal(Math.round((after[key] - before[key]) * 100), 2500);
    assert.equal(after.toFun, 75);
    assert.equal(after.toBuffer + after.toInvest + after.toAside + after.toFun, 400);
    assert.deepEqual(a.at({ kind: "current" }, 12), { ...simulated.points[2] });
  }
});

test("Plans without a monthly move cannot be applied", () => {
  const a = planningApp();
  assert.equal(a.planChange("exams", 25), null);
  assert.equal(a.planChange("safety", 0), null);
  a.state.budget.survivalBaseline = 1300;
  assert.equal(a.planChange("safety", 25), null);
});

test("Applying more than the flexible budget stops at zero flexible money and keeps other shares", () => {
  const a = planningApp({ sweepBufferPct: 80, sweepInvestPct: 15 });
  Object.assign(a.state.budget, a.planChange("safety", 1000).shares);
  assert.equal(a.monthlyPlan().toFun, 0);
  assert.equal(a.monthlyPlan().toInvest, 60);
  assert.equal(a.planChange("growth", 25), null);
});

test("Money set aside survives a reload and stays protected in a lean month", () => {
  const a = planningApp({ sweepAsidePct: 10 });
  a.saveState();
  const b = app(undefined, a.saved());
  assert.equal(b.monthlyPlan().toAside, 40);
  assert.equal(b.monthlyPlan().toFun, 60);
  const lean = b.flexibleScenario(b.monthlyPlan(), { suggestions: new Map() }, { spend: 0, discretionarySpend: 0, byCat: {} }, {}, {}, 100);
  assert.equal(lean.protectedCents, 34000);
});

test("Applying a plan keeps the exact amount for uneven incomes", () => {
  for (const salary of [829.2, 1234.56, 2999.99, 5417.33]) {
    const a = planningApp({ salary, hourlyRate: 15.23 });
    const before = a.monthlyPlan(), { after } = a.planChange("goal", 25);
    assert.equal(after.toAside, 25);
    assert.equal(after.toBuffer, before.toBuffer);
    assert.equal(after.toInvest, before.toInvest);
  }
});

test("The guide opens only for a confirmed empty vault", () => {
  const a = app();
  assert.equal(a.guideNeeded(), false, "cloud state is still unknown");
  a.cloud(null);
  assert.equal(a.guideNeeded(), false, "cloud vault not read yet");
  a.cloud("r1");
  assert.equal(a.guideNeeded(), true);
  a.state.budget.salary = 100;
  assert.equal(a.guideNeeded(), false);
  a.state.budget.salary = 0;
  a.state.guide = "hidden";
  a.saveState();
  const reopened = app(undefined, a.saved());
  reopened.cloud("r1");
  assert.equal(reopened.guideNeeded(), false, "skipping is remembered");
});

test("Existing vaults never see the first-launch guide", () => {
  const used = app(undefined, JSON.stringify({ version: 2, transactions: [{ id: "x", date: "2026-01-01", amount: -5 }] }));
  assert.equal(used.state.guide, "hidden");
  const blank = app(undefined, JSON.stringify({ version: 2 }));
  assert.equal(blank.state.guide, "new");
});

test("First steps follow what the user has actually set up", () => {
  const a = app();
  const done = () => a.firstSteps().map(s => s.done).join();
  assert.equal(done(), "false,false,false,false");
  Object.assign(a.state.budget, { salary: 1000, survivalBaseline: 800 });
  assert.equal(done(), "true,false,false,false");
  a.state.accounts.push({ id: "a" });
  a.state.transactions.push({ id: "t" });
  a.setLimit("Shopping", 50);
  assert.equal(done(), "true,true,true,true");
});

test("Guide answers fill the budget, clear unticked income and keep other settings", () => {
  const a = planningApp({ independent: 200 });
  const b = a.applyGuideBudget(a.state.budget, { studies: "studying", trackHours: true, survivalBaseline: 700,
    sources: { hourlyRate: true }, salary: 900, hourlyRate: 14, hoursMonth: 50, independent: 200, fixedSupport: 0 });
  assert.equal(b.salary, 0);
  assert.equal(b.independent, 0);
  assert.equal(b.hourlyRate * b.hoursMonth, 700);
  assert.equal(b.tracking, "shifts");
  assert.equal(b.bufferBalance, 500);
  assert.equal(a.state.budget.salary, 800, "nothing changes before saving");
  const worker = a.applyGuideBudget(b, { studies: "notStudying", trackHours: true, sources: { salary: true }, salary: 2000, survivalBaseline: 700 });
  assert.equal(worker.tracking, "off");
  assert.equal(worker.hoursMonth, 0);
});

test("The guide adds up essentials and only asks what applies", () => {
  const a = planningApp(), sources = { salary: true };
  const b = a.applyGuideBudget(a.state.budget, { studies: "studying", sources, salary: 1500, essentials: ["500.10", "200.20", "", "-5", "x"] });
  assert.equal(b.survivalBaseline, 700.3);
  const all = a.guideSteps({ sources }, b);
  assert.deepEqual([...all], ["welcome", "income", "amounts", "essentials", "accounts", "split", "goal", "limits", "start"]);
  assert.equal(a.guideSteps({ sources: {} }, b).includes("amounts"), false);
  assert.equal(a.guideSteps({ sources }, { ...b, survivalBaseline: 5000 }).includes("split"), false, "nothing is left to split");
});

test("The guide's split and goal always add up and never exceed what is left", () => {
  const a = planningApp();
  const base = a.applyGuideBudget(a.state.budget, { studies: "studying", sources: { salary: true }, salary: 1000, essentials: [700] });
  for (const split of ["balanced", "reserve", "free"]) {
    const b = a.applyGuideBudget(base, { split, goal: { name: " Trip ", target: 600, saved: 100, monthly: 50 } });
    const plan = a.monthlyPlan(b);
    assert.equal(Math.round((plan.toBuffer + plan.toInvest + plan.toAside + plan.toFun) * 100), 30000, split);
    assert.equal(plan.toAside, 50, split);
    assert.equal(b.goals[0].name, "Trip");
    assert.equal(b.salary, 1000, "answers that were not asked stay as they are");
    assert.equal(b.goals[0].target - b.goals[0].saved, plan.toAside * 10);
  }
  const greedy = a.monthlyPlan(a.applyGuideBudget(base, { split: "balanced", goal: { name: "", target: 600, saved: 0, monthly: 9999 } }));
  assert.equal(greedy.toFun, 0);
  assert.equal(greedy.toBuffer, 135);
  const kept = a.applyGuideBudget({ ...base, sweepBufferPct: 10, sweepInvestPct: 5 }, { split: "" });
  assert.equal(kept.sweepBufferPct, 10);
});

test("A guide left halfway resumes at the same step, until it is finished", () => {
  const a = app();
  a.state.guide = "started";
  a.state.guideStep = "accounts";
  a.state.budget.salary = 1000;
  a.saveState();
  const later = app(undefined, a.saved());
  assert.equal(later.guideNeeded(), false, "wait for the server");
  later.cloud("r1");
  assert.equal(later.guideNeeded(), true);
  assert.equal(later.state.guideStep, "accounts");
  later.state.guideStep = "";
  assert.equal(later.guideNeeded(), false);
  assert.equal(app(undefined, JSON.stringify({ version: 2, guideStep: "<b>" })).state.guideStep, "");
});

test("A postponed guide stays closed, keeps its step and remains one tap away", () => {
  const a = app();
  a.state.guide = "later";
  a.state.guideStep = "accounts";
  a.state.budget.salary = 1000;
  a.saveState();
  const later = app(undefined, a.saved());
  later.cloud("r1");
  assert.equal(later.guideNeeded(), false, "never reopen what was closed on purpose");
  assert.equal(later.state.guideStep, "accounts");
  assert.equal(later.setupUnfinished(), true);
  later.state.guideStep = "";
  assert.equal(later.setupUnfinished(), true, "essentials are still missing");
  later.state.budget.survivalBaseline = 500;
  assert.equal(later.setupUnfinished(), false);
});

test("An account added from the guide is personal and selected for import", () => {
  const a = app();
  const account = a.addAccount({ bank: "KBC", name: "Everyday", type: "Checking", balance: 12.5 });
  assert.equal(a.state.accounts.length, 1);
  assert.equal(account.ownership, "personal");
  assert.equal(account.sharePct, 100);
  assert.ok(account.id);
  assert.notEqual(a.addAccount({ bank: "KBC", name: "Savings", type: "Savings", balance: 1 }).id, account.id);
});

test("Online merchant lookup is off by default, including for existing vaults", async () => {
  const bodies = [];
  const a = app(async (_, init) => { bodies.push(JSON.parse(init.body)); return Response.json({ results: [] }); },
    JSON.stringify({ version: 2, transactions: [{ id: "1", merchant: "Market", amount: -5 }] }));
  await a.runSmartCategorizeBatch(a.state.transactions);
  a.state.merchantLookup = true;
  await a.runSmartCategorizeBatch(a.state.transactions);
  assert.deepEqual(bodies.map(b => b.allowExternal), [false, true]);
});

// The real Worker answers, without online lookup.
const sorter = (bodies = []) => async (path, init) => {
  bodies.push(JSON.parse(init.body));
  return worker.fetch(new Request("https://localhost" + path, { ...init, headers: { ...init.headers, Origin: "https://localhost" } }), { REQUIRE_CF_ACCESS: "false" });
};

test("sorting again replaces only categories nobody chose and that are known to be wrong", async () => {
  const bodies = [], a = app(sorter(bodies)), date = a.belgianDate();
  const row = (id, merchant, category, more) => ({ id, date, merchant, category, amount: -10, ownership: "personal", ...more });
  a.state.categories.push("Pets");
  a.state.transactions.push(
    row("ebtx-1", "Zyxwv", "Shopping"), row("csv-2", "Zyxwv", "Shopping", { catSource: "fallback" }),
    row("ebtx-3", "Transaction Zyxwv", "Shopping", { catSource: "be_brand_catalog" }),
    row("ebtx-4", "Zyxwv", "Savings & Investing", { catSource: "workers_ai", isTransfer: true }),
    row("ebtx-fine", "FOD Justitie", "Savings & Investing", { catSource: "workers_ai", isTransfer: true }),
    row("tx-6", "Zyxwv", "Shopping"), row("ebtx-7", "Zyxwv", "Shopping", { catSource: "learned" }),
    row("ebtx-8", "Zyxwv", "Internal Transfer", { catSource: "own_transfer", isTransfer: true }),
    row("ebtx-9", "Zyxwv", "Savings & Investing", { catSource: "workers_ai", manualInclusion: true, isTransfer: false }),
    row("ebtx-10", "Zyxwv", "Groceries", { catSource: "workers_ai" }));
  assert.equal(a.getCurrentMonthStats().spend, 70);
  await a.runSmartCategorizeBatch(a.state.transactions);
  assert.deepEqual([...a.state.transactions.map(t => t.category)], ["Other", "Other", "Other", "Other", "Taxes & Fines",
    "Shopping", "Shopping", "Internal Transfer", "Savings & Investing", "Groceries"]);
  assert.deepEqual(JSON.parse(JSON.stringify(a.state.transactions.slice(0, 4).map(t => [t.catSource, t.isTransfer]))), Array(4).fill(["fallback", false]));
  assert.equal(a.getCurrentMonthStats().spend, 90);
  assert.deepEqual([...bodies[0].categories], ["Pets"]);
});

test("a correction on an instant transfer teaches the name, not the payment words", () => {
  const a = app();
  assert.equal(a.autoCategorize("Zyxwv", -5), "Other");
  a.learnRuleFromEdit("Virement instantané Zyxwv Trading", "Travel");
  assert.equal(a.state.rules[0].keyword, "zyxwv trading");
  const count = a.state.rules.length;
  a.learnRuleFromEdit("Virement européen instantané", "Travel");
  assert.equal(a.state.rules.length, count);
});
