// The demo is the app itself with invented people. It has no server: the app gets its status here
// and no request leaves the page. Every load starts again from the same data.
(() => {
  const now = new Date(), today = now.getDate();
  // `back` months ago, on day `d` or the last day of a shorter month.
  const date = (back, d) => {
    const last = new Date(now.getFullYear(), now.getMonth() - back + 1, 0);
    last.setDate(Math.min(d, last.getDate()));
    return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
  };
  // One payment in each of the last three months, and this month once its day has come.
  const monthly = (d, merchant, amounts, category, more) => [0, 1, 2, 3].filter(back => back || d <= today)
    .map(back => ({ id: `${merchant}-${back}`, date: date(back, d), merchant, amount: Array.isArray(amounts) ? amounts[back % amounts.length] : amounts,
      category, ownership: "personal", account: "Compte à vue", accountId: "main", ...more }));
  const account = (balance, more) => ({ id: "main", bank: "Belfius", name: "Compte à vue", type: "Checking", ownership: "personal", balance, ...more });
  const savings = (balance, name = "Épargne") => account(balance, { id: "savings", name, type: "Savings" });

  const PEOPLE = {
    lina: {
      accounts: [account(396.4), savings(640)],
      budget: { studies: "studying", tracking: "hourly", hourlyRate: 14, hoursMonth: 32, hoursYtdPrior: 318, fixedSupport: 450, survivalBaseline: 640, sweepBufferPct: 20, sweepInvestPct: 0,
        bufferBalance: 640, envelopes: { "Dining & Cafés": 60, Groceries: 160 } },
      transactions: [
        monthly(3, "Papa et maman", 450, "Allowance / Support"), monthly(12, "Café du Parvis", [448, 420, 476], "Student Paycheck"),
        monthly(7, "Kot rue des Wallons", -390, "Kot / Housing"), monthly(5, "Mobile Vikings", -15, "Utilities & Telecom"),
        monthly(9, "Colruyt", [-41.2, -38.65, -44.1], "Groceries"), monthly(14, "Delhaize", [-27.35, -31.8], "Groceries"),
        monthly(20, "Lidl", [-22.9, -25.4], "Groceries"), monthly(8, "SNCB", -12.6, "Transportation"),
        monthly(13, "Spotify", -6.49, "Subscriptions"), monthly(15, "Friterie de la Place", [-9.5, -11], "Dining & Cafés"),
        monthly(18, "Bar du Campus", [-14.2, -18.7], "Dining & Cafés")
      ]
    },
    nadia: {
      accounts: [account(95)],
      budget: { studies: "notStudying", salary: 1950, fixedSupport: 340, survivalBaseline: 1900, sweepBufferPct: 20, sweepInvestPct: 0 },
      transactions: [
        monthly(27, "Employeur de Nadia", 1950, "Salary"), monthly(8, "Allocations familiales", 340, "Allowance / Support"),
        monthly(2, "Loyer", -940, "Kot / Housing"), monthly(11, "Colruyt", [-218.4, -196.75], "Groceries"),
        monthly(19, "Aldi", [-124.6, -138.2], "Groceries"), monthly(25, "Crèche Les Lutins", -180, "Other"),
        monthly(26, "Engie", -124, "Utilities & Telecom"), monthly(15, "STIB", -49, "Transportation")
      ]
    },
    claire: {
      accounts: [account(1240), savings(8200)],
      budget: { studies: "notStudying", salary: 2380, survivalBaseline: 1450, sweepBufferPct: 20, sweepInvestPct: 10, bufferBalance: 8200,
        goals: [{ id: "voyage", name: "Voyage au Portugal", target: 1200, saved: 480 }] },
      transactions: [
        monthly(25, "Employeur de Claire", 2380, "Salary"), monthly(1, "Loyer", -880, "Kot / Housing"),
        monthly(6, "Engie", -124, "Utilities & Telecom"), monthly(28, "Ethias", -46, "Insurance"),
        monthly(9, "Delhaize", [-86.3, -92.15], "Groceries"), monthly(21, "Colruyt", [-104.8, -97.4], "Groceries"),
        monthly(16, "Bistro du Marché", [-38, -52.5], "Dining & Cafés"), monthly(26, "Basic-Fit", -29.99, "Subscriptions")
      ]
    },
    sami: {
      accounts: [account(4350), savings(1400, "Provision TVA")],
      budget: { studies: "notStudying", independent: 1900, survivalBaseline: 1300, sweepBufferPct: 20, sweepInvestPct: 0,
        setAside: { vat: 21, share: 35, accountId: "savings" } },
      transactions: [
        monthly(5, "Studio Lumen", [1800, 2600, 900, 3100], "Self-employment"), monthly(1, "Loyer", -790, "Kot / Housing"),
        monthly(7, "Colruyt", [-131.2, -118.6], "Groceries"), monthly(17, "Delhaize", [-74.9, -88.3], "Groceries"),
        monthly(6, "Vers Provision TVA", -700, "Internal Transfer", { isTransfer: true }),
        monthly(6, "Du compte à vue", 700, "Internal Transfer", { isTransfer: true, account: "Provision TVA", accountId: "savings" }),
        monthly(12, "Adobe", -26.43, "Business expenses"), monthly(22, "Proximus", -45, "Utilities & Telecom")
      ]
    }
  };

  const asked = new URLSearchParams(location.search).get("personne");
  const person = Object.hasOwn(PEOPLE, asked) ? asked : "lina";
  const { transactions, ...state } = PEOPLE[person];
  localStorage.setItem("koffers_state_v2", JSON.stringify({ version: 2, guide: "hidden", studiesAsked: true, holdings: [], ...state, transactions: transactions.flat() }));
  localStorage.removeItem("koffers_scope");
  if (!localStorage.getItem("koffers_lang")) localStorage.setItem("koffers_lang", "fr");

  window.fetch = async url => url === "/api/status"
    ? Response.json({ ok: true, preview: true, authMode: "cf-access", user: "Démo", kvEnabled: false })
    : new Response(null, { status: 503 });

  document.addEventListener("DOMContentLoaded", () => {
    const select = document.getElementById("demoPerson");
    select.value = person;
    select.addEventListener("change", () => location.assign(`/demo?personne=${select.value}`));
  });
})();
