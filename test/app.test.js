import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

// Run the production closure with browser IO stubbed, without publishing test globals.
function app(fetch = async () => ({ ok: false }), saved = null) {
  const timers = new Set(), messages = [];
  const context = vm.createContext({
    crypto, fetch, messages,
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
      importCsvText, mergeEnableBankingPayload, getCurrentMonthStats, belgianDate,
      detectOwnAccountTransfers, calcStudentWaterfall, runSmartCategorizeBatch,
      logSnapshot, scopedHistory, saveState, reconcileVault, syncVaultToCloud, resetVault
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
  a.importCsvText(csv);
  a.importCsvText(csv);
  assert.equal(a.state.transactions.length, 3);
  assert.equal(a.state.transactions[0].account, "B");
  assert.ok(a.state.transactions.every(t => t.amount === -12.5 && t.merchant === 'Cafe, "City"' && t.date === "2024-02-29"));
  a.importCsvText('Datum;Omschrijving;Bedrag\n22/12/2026;"Line 1;\nLine 2";-1.234,56');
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
      const { toBuffer, toInvest, toFun } = a.calcStudentWaterfall();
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
      addEventListener(event, fn) { this.handlers[event] = fn; }
    };
  }
  let start;
  const date = app().belgianDate();
  const tx = { id: "x", merchant: "Test", date, amount: -50, category: "Internal Transfer", isTransfer: true };
  vm.runInNewContext(source, {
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
