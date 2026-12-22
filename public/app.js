(function () {
  "use strict";

  const STORAGE_KEY = "koffers_state_v2";
  const CATEGORIES = [
    "Student Paycheck",
    "Allowance / Support",
    "Kot / Housing",
    "Utilities & Telecom",
    "Groceries",
    "Transportation",
    "Dining & Cafés",
    "Study & Books",
    "Shopping",
    "Subscriptions",
    "Healthcare",
    "Travel",
    "Savings & Investing",
    "Internal Transfer"
  ];

  const ESSENTIAL_CATS = new Set([
    "Kot / Housing",
    "Utilities & Telecom",
    "Groceries",
    "Transportation",
    "Study & Books",
    "Healthcare"
  ]);

  const BELGIAN_BANKS = [
    { name: "KBC", aspsp: "KBC", type: "Retail Bank", auth: "KBC Mobile / itsme®" },
    { name: "CBC", aspsp: "CBC", type: "Retail Bank", auth: "CBC Mobile / itsme®" },
    { name: "KBC Brussels", aspsp: "KBC Brussels", type: "Retail Bank", auth: "KBC Brussels Mobile" },
    { name: "BNP Paribas Fortis", aspsp: "BNP Paribas Fortis", type: "Retail Bank", auth: "itsme® / Card Reader" },
    { name: "Belfius", aspsp: "Belfius", type: "Retail Bank", auth: "Belfius Mobile / itsme®" },
    { name: "ING Belgium", aspsp: "ING", type: "Retail Bank", auth: "ING Banking / itsme®" },
    { name: "Argenta", aspsp: "Argenta", type: "Retail & Savings", auth: "Argenta App / itsme®" },
    { name: "Crelan", aspsp: "Crelan", type: "Cooperative Bank", auth: "Crelan Sign / itsme®" },
    { name: "Keytrade Bank", aspsp: "Keytrade Bank", type: "Bank & Broker", auth: "Keytrade ID / itsme®" },
    { name: "Beobank", aspsp: "Beobank", type: "Retail & Cards", auth: "Beobank Mobile" },
    { name: "vdk bank", aspsp: "vdk bank", type: "Ethical Bank", auth: "itsme®" },
    { name: "Wise (BE)", aspsp: "Wise", type: "Multi-Currency", auth: "Wise App" },
    { name: "Bolero", aspsp: "Bolero", type: "Belgian ETF Broker", auth: "CSV / Manual Holdings" },
    { name: "DEGIRO", aspsp: "DEGIRO", type: "European Broker", auth: "CSV / Manual Holdings" },
    { name: "Curvo", aspsp: "Curvo", type: "Belgian Index App", auth: "Manual Holdings" }
  ];

  function createEmptyState() {
    return {
      version: 2,
      updatedAt: 0,
      accounts: [],
      holdings: [],
      portfolioMeta: {
        ytdStartValue: 0,
        ytdNetContributions: 0,
        ytdDividends: 0,
        targetAllocation: { Equities: 85, Bonds: 10, Cash: 5, Alternatives: 0 }
      },
      budget: {
        hourlyRate: 0,
        hoursMonth: 0,
        fixedSupport: 0,
        survivalBaseline: 0,
        sweepBufferPct: 45,
        sweepInvestPct: 30,
        bufferBalance: 0,
        targetRunwayMonths: 3,
        hoursYtdPrior: 0,
        hoursQuota: 650,
        envelopes: {
          "Groceries": 0,
          "Dining & Cafés": 0,
          "Transportation": 0,
          "Study & Books": 0,
          "Shopping": 0,
          "Subscriptions": 0
        }
      },
      rules: [
        { keyword: "delhaize", category: "Groceries" },
        { keyword: "colruyt", category: "Groceries" },
        { keyword: "carrefour", category: "Groceries" },
        { keyword: "albert heijn", category: "Groceries" },
        { keyword: "lidl", category: "Groceries" },
        { keyword: "aldi", category: "Groceries" },
        { keyword: "nmbs", category: "Transportation" },
        { keyword: "sncb", category: "Transportation" },
        { keyword: "stib", category: "Transportation" },
        { keyword: "mivb", category: "Transportation" },
        { keyword: "de lijn", category: "Transportation" },
        { keyword: "proximus", category: "Utilities & Telecom" },
        { keyword: "mobile vikings", category: "Utilities & Telecom" },
        { keyword: "scarlet", category: "Utilities & Telecom" },
        { keyword: "engie", category: "Utilities & Telecom" },
        { keyword: "bolero", category: "Savings & Investing" },
        { keyword: "curvo", category: "Savings & Investing" },
        { keyword: "degiro", category: "Savings & Investing" },
        { keyword: "spaarrekening", category: "Internal Transfer" },
        { keyword: "epargne", category: "Internal Transfer" }
      ],
      transactions: [],
      netWorthHistory: []
    };
  }

  let state = loadState();
  let edgeStatus = { ok: false, authMode: "local", kvEnabled: false, enableBankingEnabled: false, user: "" };
  let charts = { netWorth: null, alloc: null, proj: null };
  let selectedBank = null;
  let editingAccountId = null;
  let editingHoldingId = null;
  let activeScope = localStorage.getItem("koffers_scope") || "personal"; // "personal" | "my_share" | "shared" | "all"
  let syncTimer = null;
  let syncInFlight = false;
  let base = state._sync?.base || null;
  let syncDirty = Boolean(state._sync?.pending);
  delete state._sync;
  let conflict = false;
  let editNumber = 0;

  function migrateState(raw) {
    const base = createEmptyState();
    if (!raw || typeof raw !== "object") return base;
    return {
      ...base,
      ...raw,
      version: 2,
      updatedAt: Number(raw.updatedAt) || 0,
      portfolioMeta: { ...base.portfolioMeta, ...(raw.portfolioMeta || {}) },
      budget: {
        ...base.budget,
        ...(raw.budget || {}),
        envelopes: { ...base.budget.envelopes, ...((raw.budget && raw.budget.envelopes) || {}) }
      },
      accounts: Array.isArray(raw.accounts) ? raw.accounts.map((a) => ({
        ownership: "personal",
        sharePct: a.ownership === "shared" ? 50 : 100,
        sharedWith: "",
        rawIban: normalizeIban(a.rawIban || a.iban),
        customName: Boolean(a.customName),
        ...a
      })) : [],
      holdings: Array.isArray(raw.holdings) ? raw.holdings : [],
      rules: Array.isArray(raw.rules) ? raw.rules : base.rules,
      transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
      netWorthHistory: Array.isArray(raw.netWorthHistory) ? raw.netWorthHistory : []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return migrateState(JSON.parse(raw));
    } catch (_) {}
    return createEmptyState();
  }

  function setSyncButtonStatus(text) {
    const btn = document.getElementById("btnSyncCloud");
    if (btn) btn.textContent = text;
  }

  function hasMeaningfulBudget(b) {
    if (!b) return false;
    const keys = ["hourlyRate", "hoursMonth", "fixedSupport", "survivalBaseline", "bufferBalance", "hoursYtdPrior"];
    if (keys.some((k) => Number(b[k]) > 0)) return true;
    return Object.values(b.envelopes || {}).some((v) => Number(v) > 0);
  }

  function hasMeaningfulState(s) {
    if (!s) return false;
    return (
      (s.accounts && s.accounts.length > 0) ||
      (s.holdings && s.holdings.length > 0) ||
      (s.transactions && s.transactions.length > 0) ||
      hasMeaningfulBudget(s.budget)
    );
  }

  // Persist the base revision with the edits, but never export it or send it
  // as part of the vault. A pending edit survives offline reloads.
  function persistLocal() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...state, _sync: { base, pending: syncDirty }
    }));
  }

  function saveState() {
    state.updatedAt = Date.now();
    editNumber++;
    syncDirty = true;
    persistLocal();
    scheduleCloudSync();
  }

  function scheduleCloudSync() {
    if (!edgeStatus.ok || !edgeStatus.kvEnabled || !base || conflict || syncInFlight) return;
    clearTimeout(syncTimer);
    setSyncButtonStatus("Auto-saving…");
    syncTimer = setTimeout(() => syncVaultToCloud(true), 2000);
  }

  function flushCloudSyncOnExit() {
    if (syncDirty && base && !conflict && edgeStatus.kvEnabled && !syncInFlight) {
      void syncVaultToCloud(true, true);
    }
  }

  function markConflict() {
    conflict = true;
    clearTimeout(syncTimer);
    setSyncButtonStatus("Review conflict");
    showToast("Cloud and local edits differ. Export a backup before loading the cloud copy.");
  }

  async function reconcileVault(interactive = false) {
    const res = await fetch("/api/vault", { cache: "no-store" });
    if (!res.ok) throw new Error("Vault read failed");
    const { data, revision } = await res.json();
    if (!revision) throw new Error("Missing revision");
    const remote = data?.state;
    if (remote && remote.version !== 2) throw new Error("Unsupported vault version");
    const identical = remote && JSON.stringify(migrateState(remote)) === JSON.stringify(state);
    const localOnly = !base && (state.updatedAt || hasMeaningfulState(state));
    const diverged = (base && revision !== base && syncDirty) || (localOnly && remote);
    if (!identical && (diverged || (base && !remote && revision !== base))) {
      markConflict();
      if (!interactive || !remote || !window.confirm(
        "Replace this browser’s edits with the cloud copy? Cancel to keep local data and export an encrypted backup first."
      )) return false;
    }
    if (remote && (identical || revision !== base || !syncDirty)) {
      state = migrateState(remote);
      syncDirty = false;
    } else if (!remote && localOnly) {
      syncDirty = true;
    }
    base = revision;
    conflict = false;
    persistLocal();
    renderAll();
    setSyncButtonStatus("Sync Vault");
    return true;
  }

  async function putVault(snapshot, { reset = false, keepalive = false } = {}) {
    const headers = { "Content-Type": "application/json", "If-Match": '"' + base + '"' };
    if (reset) headers["X-Vault-Reset"] = "1";
    const res = await fetch("/api/vault", {
      method: "PUT", headers, body: JSON.stringify(snapshot), keepalive
    });
    if (res.status === 409) {
      markConflict();
      return false;
    }
    if (!res.ok) throw new Error("Vault write failed");
    const result = await res.json();
    if (!result.ok || !result.revision) throw new Error("Unconfirmed write");
    base = result.revision;
    return true;
  }

  async function syncVaultToCloud(silent = false, keepalive = false) {
    clearTimeout(syncTimer);
    if (syncInFlight) return;
    if (!edgeStatus.ok) return checkEdgeStatus();
    if (!edgeStatus.kvEnabled) {
      if (!silent) showToast("Saved locally. Cloud sync is disabled.");
      return;
    }
    syncInFlight = true;
    let saved = false;
    try {
      if (!base || conflict || (!silent && !syncDirty)) {
        if (!await reconcileVault(!silent)) return;
      }
      if (!syncDirty) return;
      const sent = editNumber;
      setSyncButtonStatus("Saving…");
      if (!await putVault(state, { keepalive })) return;
      syncDirty = sent !== editNumber;
      persistLocal();
      saved = true;
      setSyncButtonStatus("Synced ✓");
    } catch {
      setSyncButtonStatus("Retry Sync");
      if (!silent) showToast("Sync failed. Local edits retained. Click Retry Sync to retry.");
    } finally {
      syncInFlight = false;
      // Only a new edit during a successful write warrants another upload.
      if (saved && syncDirty) scheduleCloudSync();
    }
  }

  async function resetVault() {
    if (!edgeStatus.ok || syncInFlight || (edgeStatus.kvEnabled && (!base || conflict))) {
      showToast("Sync or resolve the vault conflict before resetting.");
      return;
    }
    const cloud = edgeStatus.kvEnabled;
    if (!window.confirm(cloud ? "Clear local and cloud financial data?" : "Clear local financial data only?")) return;
    clearTimeout(syncTimer);
    syncInFlight = true;
    const before = editNumber;
    const blank = createEmptyState();
    blank.updatedAt = Date.now();
    try {
      if (cloud && !await putVault(blank, { reset: true })) return;
      if (before !== editNumber) {
        // Never overwrite edits made during the request or upload them over a reset.
        base = null;
        persistLocal();
        markConflict();
        return;
      }
      state = blank;
      if (!cloud) base = null;
      syncDirty = false;
      localStorage.removeItem("koffers_state_v1");
      persistLocal();
      renderAll();
      showToast(cloud ? "Local and cloud vault reset." : "Local vault reset.");
    } catch {
      setSyncButtonStatus("Retry Sync");
      showToast("Reset could not be confirmed. Check the cloud copy before retrying.");
    } finally {
      syncInFlight = false;
    }
  }

  function fmtEUR(val) {
    const n = Number(val) || 0;
    return new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(n);
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), 3400);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }


  function normalizeIban(iban) {
    const clean = String(iban || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(clean) ? clean : "";
  }

  function extractIbanLast4(str) {
    const s = String(str || "").trim();
    const m = s.match(/(\d{4})\s*$/);
    return m ? m[1] : "";
  }

  function maskIbanDisplay(ibanOrMasked) {
    const raw = normalizeIban(ibanOrMasked);
    if (raw) return `${raw.slice(0, 4)} •••• •••• ${raw.slice(-4)}`;
    return String(ibanOrMasked || "").trim();
  }

  function derivePsd2AccountType(cashAccountType) {
    const t = String(cashAccountType || "").toUpperCase();
    if (t === "SVGS") return "Savings";
    if (t === "CARD") return "Card";
    return "Checking";
  }

  function derivePsd2AccountName(acc) {
    const rawName = String(acc.name || acc.product || acc.details || "").trim();
    const last4 = extractIbanLast4(acc.iban);
    const typeFallback = derivePsd2AccountType(acc.cashAccountType);
    // Avoid generic bank-only repeats or empty strings
    const base = rawName && rawName.toLowerCase() !== String(acc.bank || "").toLowerCase()
      ? rawName
      : `${typeFallback} Account`;
    if (last4 && !base.includes(last4)) {
      return `${base} ••${last4}`;
    }
    return base;
  }

  function formatAccountLabel(a, includeOwnership = false) {
    const last4 = extractIbanLast4(a.rawIban || a.iban);
    const nameHasLast4 = last4 && String(a.name || "").includes(last4);
    const ibanTag = last4 && !nameHasLast4 ? ` ••${last4}` : "";
    const base = `${a.bank} — ${a.name}${ibanTag}`;
    if (!includeOwnership) return base;
    const ownTag = a.ownership === "shared"
      ? `Shared ${a.sharePct || 50}%${a.sharedWith ? ` · ${a.sharedWith}` : ""}`
      : "Personal";
    return `${base} (${ownTag})`;
  }

  function getAccountForTx(tx) {
    if (tx.accountId) {
      const byId = state.accounts.find((a) => a.id === tx.accountId);
      if (byId) return byId;
    }
    if (tx.account) {
      const byName = state.accounts.find((a) =>
        a.bank === tx.account ||
        `${a.bank} — ${a.name}` === tx.account ||
        formatAccountLabel(a, false) === tx.account
      );
      if (byName) return byName;
    }
    return null;
  }

  function getTxOwnership(tx) {
    if (tx.ownership === "shared" || tx.ownership === "personal") return tx.ownership;
    const acc = getAccountForTx(tx);
    return acc?.ownership === "shared" ? "shared" : "personal";
  }

  function getTxWeight(tx, scope = activeScope) {
    const own = getTxOwnership(tx);
    if (scope === "personal") return own === "personal" ? 1 : 0;
    if (scope === "shared") return own === "shared" ? 1 : 0;
    if (scope === "all") return 1;
    // "my_share": 100% of personal + user's sharePct% of shared
    if (own === "personal") return 1;
    const acc = getAccountForTx(tx);
    const pct = acc ? (Number(acc.sharePct) || 50) : 50;
    return Math.min(1, Math.max(0, pct / 100));
  }

  function getAccountWeight(acc, scope = activeScope) {
    const own = acc.ownership === "shared" ? "shared" : "personal";
    if (scope === "personal") return own === "personal" ? 1 : 0;
    if (scope === "shared") return own === "shared" ? 1 : 0;
    if (scope === "all") return 1;
    if (own === "personal") return 1;
    return Math.min(1, Math.max(0, (Number(acc.sharePct) || 50) / 100));
  }

  function getVisibleAccounts(scope = activeScope) {
    return state.accounts.filter((a) => getAccountWeight(a, scope) > 0);
  }

  function getVisibleTransactions(scope = activeScope) {
    return state.transactions.filter((t) => getTxWeight(t, scope) > 0);
  }

  function calcPortfolioTotal(scope = activeScope) {
    // Investments (Bolero, DEGIRO, Curvo) are personal unless viewing Shared Only
    if (scope === "shared") return 0;
    return state.holdings.reduce((sum, h) => sum + (Number(h.shares) || 0) * (Number(h.price) || 0), 0);
  }

  function calcCashTotal(scope = activeScope) {
    return state.accounts.reduce((sum, a) => sum + (Number(a.balance) || 0) * getAccountWeight(a, scope), 0);
  }

  function calcNetWorth(scope = activeScope) {
    return calcCashTotal(scope) + calcPortfolioTotal(scope);
  }

  function belgianDate(at = new Date()) {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(at);
  }

  function monthPace() {
    const [year, month, day] = belgianDate().split("-").map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { day, days, pacePct: Math.round(day / days * 100) };
  }

  function scopedHistory() {
    // Older snapshots have no reliable scope. Preserve them in backups.
    return state.netWorthHistory.filter(h => h.scope === activeScope);
  }

  function logSnapshot() {
    const label = new Date().toLocaleDateString("fr-BE", {
      timeZone: "Europe/Brussels", month: "short", day: "numeric"
    });
    state.netWorthHistory.push({ label, scope: activeScope, value: Math.round(calcNetWorth() * 100) / 100 });
    saveState();
    renderOverview();
    showToast(`Logged net worth snapshot (${label}).`);
  }

  function isExcluded(tx) {
    return tx.isTransfer ?? ["Internal Transfer", "Savings & Investing"].includes(tx.category);
  }

  function getCurrentMonthStats(scope = activeScope) {
    const prefix = belgianDate().slice(0, 7);
    let income = 0, spend = 0, discretionarySpend = 0, excluded = 0, excludedCount = 0;
    const byCat = {};
    for (const tx of state.transactions) {
      if (!tx.date?.startsWith(prefix)) continue;
      const w = getTxWeight(tx, scope);
      if (w <= 0) continue;
      const amt = (Number(tx.amount) || 0) * w;
      if (isExcluded(tx)) {
        excluded += Math.abs(amt);
        excludedCount += 1;
        continue;
      }
      if (amt > 0) {
        income += amt;
      } else {
        const abs = Math.abs(amt);
        spend += abs;
        byCat[tx.category] = (byCat[tx.category] || 0) + abs;
        if (!ESSENTIAL_CATS.has(tx.category)) {
          discretionarySpend += abs;
        }
      }
    }
    return { income, spend, discretionarySpend, excluded, excludedCount, byCat };
  }

  function renderScopeBar() {
    document.querySelectorAll("#scopeSwitcher .scope-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === activeScope);
      btn.setAttribute("aria-pressed", String(btn.dataset.scope === activeScope));
    });
    const sharedCount = state.accounts.filter((a) => a.ownership === "shared").length;
    const personalCount = state.accounts.length - sharedCount;
    const labels = {
      personal: `${personalCount} personal account${personalCount === 1 ? "" : "s"}`,
      my_share: "Personal accounts and your portion of shared accounts",
      shared: "Shared accounts at full value",
      all: "All accounts at full value"
    };
    const el = document.getElementById("scopeSummaryText");
    if (el) el.textContent = labels[activeScope] || labels.personal;
  }

  function populateAccountSelects() {
    const csvSel = document.getElementById("csvTargetAccount");
    const txAcctFilter = document.getElementById("txAcctFilter");
    const tAcct = document.getElementById("tAccount");

    const acctOpts = state.accounts.map((a) =>
      `<option value="${escapeHtml(a.id)}">${escapeHtml(formatAccountLabel(a, true))}</option>`
    ).join("");

    if (csvSel) {
      const prev = csvSel.value;
      csvSel.innerHTML = acctOpts +
        `<option value="__personal__">Unlinked — Tag as Personal</option>` +
        `<option value="__shared__">Unlinked — Tag as Shared / Joint</option>`;
      if (prev && [...csvSel.options].some((o) => o.value === prev)) csvSel.value = prev;
    }

    if (tAcct) {
      const prev = tAcct.value;
      tAcct.innerHTML = acctOpts +
        `<option value="__personal__">Manual — Personal</option>` +
        `<option value="__shared__">Manual — Shared / Joint</option>`;
      if (prev && [...tAcct.options].some((o) => o.value === prev)) tAcct.value = prev;
    }

    if (txAcctFilter) {
      const prev = txAcctFilter.value;
      txAcctFilter.innerHTML =
        `<option value="ALL">All accounts</option>` +
        `<option value="OWN:personal">Personal Only</option>` +
        `<option value="OWN:shared">Shared Only</option>` +
        state.accounts.map((a) => `<option value="ID:${escapeHtml(a.id)}">${escapeHtml(formatAccountLabel(a, true))}</option>`).join("");
      if (prev && [...txAcctFilter.options].some((o) => o.value === prev)) txAcctFilter.value = prev;
    }
  }

  function calcStudentWaterfall() {
    const b = state.budget;
    const hourlyEarnings = Math.round((Number(b.hourlyRate) || 0) * (Number(b.hoursMonth) || 0) * 100) / 100;
    const support = Number(b.fixedSupport) || 0;
    const totalIncome = Math.round((hourlyEarnings + support) * 100) / 100;
    const baseline = Number(b.survivalBaseline) || 0;

    const bufPct = Math.min(100, Math.max(0, Number(b.sweepBufferPct) || 0));
    const invPct = Math.min(100 - bufPct, Math.max(0, Number(b.sweepInvestPct) || 0));
    const funPct = Math.max(0, 100 - bufPct - invPct);

    if (totalIncome <= baseline) {
      const shortfall = Math.round((baseline - totalIncome) * 100) / 100;
      return {
        hourlyEarnings,
        support,
        totalIncome,
        baseline,
        surplus: 0,
        shortfall,
        toBaseline: totalIncome,
        toBuffer: 0,
        toInvest: 0,
        toFun: 0,
        bufPct,
        invPct,
        funPct
      };
    }

    const surplus = Math.round((totalIncome - baseline) * 100) / 100;
    const cents = Math.round(surplus * 100);
    const bufferCents = Math.round(cents * bufPct / 100);
    const allocated = Math.round(cents * (bufPct + invPct) / 100);
    const toBuffer = bufferCents / 100;
    const toInvest = (allocated - bufferCents) / 100;
    const toFun = (cents - allocated) / 100;

    return {
      hourlyEarnings,
      support,
      totalIncome,
      baseline,
      surplus,
      shortfall: 0,
      toBaseline: baseline,
      toBuffer,
      toInvest,
      toFun,
      bufPct,
      invPct,
      funPct
    };
  }

  // ---------- NAVIGATION ----------
  const VIEW_META = {
    overview: ["Overview", "Your finances this month"],
    banks: ["Banks", "Connect an account, import a statement or manage backups."],
    budget: ["Budget", "Plan your income, essentials and spending limits."],
    investments: ["Investments", "Track your holdings and explore future growth."],
    transactions: ["Activity", "Find transactions and adjust what counts towards your budget."]
  };

  function switchView(viewId) {
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach(b => {
      const current = b.dataset.view === viewId;
      b.classList.toggle("active", current);
      if (current) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const target = document.getElementById(`view-${viewId}`);
    if (target) target.classList.add("active");
    const [t, s] = VIEW_META[viewId] || VIEW_META.overview;
    document.getElementById("pageTitle").textContent = t;
    document.getElementById("pageSubtitle").textContent = s;
    window.scrollTo(0, 0);
    document.getElementById("pageTitle").focus({ preventScroll: true });
    renderAll();
  }

  // ---------- RENDER OVERVIEW ----------
  function renderOverview() {
    const nw = calcNetWorth();
    const cash = calcCashTotal();
    const wf = calcStudentWaterfall();
    const stats = getCurrentMonthStats();

    document.getElementById("ovNetWorth").textContent = fmtEUR(nw);

    document.getElementById("ovMonthLabel").textContent = new Intl.DateTimeFormat("en-GB", {
      month: "short", year: "numeric", timeZone: "Europe/Brussels"
    }).format(new Date());
    const runwayMonths = wf.baseline > 0 ? cash / wf.baseline : 0;
    const runwayEl = document.getElementById("ovRunwayPill");
    if (wf.baseline > 0) {
      runwayEl.textContent = `${runwayMonths.toFixed(1)} months of essentials`;
      runwayEl.className = `pill ${runwayMonths >= state.budget.targetRunwayMonths ? "pill-pos" : "pill-warn"}`;
    } else {
      runwayEl.textContent = "Set monthly essentials in Budget";
      runwayEl.className = "pill pill-neutral";
    }

    const effectiveMonthIncome = Math.max(stats.income, wf.totalIncome);
    const safeToSpend = Math.max(0, wf.toFun - stats.discretionarySpend);

    document.getElementById("ovSafeToSpend").textContent = fmtEUR(safeToSpend);
    document.getElementById("ovSafeNote").textContent = wf.shortfall > 0
      ? `${fmtEUR(wf.shortfall)} below your monthly essentials.`
      : `${fmtEUR(wf.toFun)} planned · ${fmtEUR(stats.discretionarySpend)} spent`;
    document.getElementById("ovIncome").textContent = fmtEUR(effectiveMonthIncome);
    document.getElementById("ovSpend").textContent = fmtEUR(stats.spend);
    document.getElementById("ovExcluded").textContent = `${fmtEUR(stats.excluded)} (${stats.excludedCount} tx)`;

    // Accounts strip filtered by activeScope, with Ownership badges & inline Edit / Delete
    const visibleAccts = getVisibleAccounts(activeScope);
    const acctEl = document.getElementById("ovAccounts");
    const showPortfolioCard = activeScope !== "shared" && state.holdings.length > 0;
    if (!visibleAccts.length && !showPortfolioCard) {
      acctEl.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No accounts in this view. Add an account or change the filter above.</div>`;
    } else {
      const acctCards = visibleAccts.map((a) => {
        const isShared = a.ownership === "shared";
        const pct = Number(a.sharePct) || 50;
        const w = getAccountWeight(a, activeScope);
        const shownBal = (Number(a.balance) || 0) * w;
        const badge = isShared
          ? `<span class="pill pill-shared">Shared · ${pct}%${a.sharedWith ? ` (${escapeHtml(a.sharedWith)})` : ""}</span>`
          : `<span class="pill pill-personal">Personal</span>`;
        const subBal = a.balance != null && isShared && activeScope === "my_share"
          ? `<div class="muted mono sensitive">Your ${pct}% share (Full: ${fmtEUR(a.balance)})</div>`
          : "";
        return `
          <div class="account-tile ${isShared ? "is-shared" : ""}">
            <div class="account-top">
              <div>
                <div class="account-bank">${escapeHtml(a.bank)} · ${escapeHtml(a.type)}</div>
                <div class="account-name">${escapeHtml(a.name)}</div>
              </div>
              <div style="display:flex;gap:4px;">
                <button class="btn btn-sm" data-edit-acct="${escapeHtml(a.id)}">Edit</button>
                <button class="btn btn-sm btn-danger" aria-label="Remove account" data-del-acct="${escapeHtml(a.id)}">×</button>
              </div>
            </div>
            <div style="margin:6px 0 8px;">${badge}</div>
            <div class="account-iban mono">${escapeHtml(a.iban || "Manual / CSV")}</div>
            <div class="account-bal mono sensitive">${a.balance == null ? "Unavailable" : fmtEUR(shownBal)}</div>
            ${subBal}
          </div>
        `;
      }).join("");

      const portCard = showPortfolioCard ? `
        <div class="account-tile">
          <div class="account-bank">Portfolio · ${state.holdings.length} positions</div>
          <div class="account-name">Total Investments</div>
          <div style="margin:6px 0 8px;"><span class="pill pill-personal">Personal</span></div>
          <div class="account-iban mono">Holdings Value</div>
          <div class="account-bal mono sensitive">${fmtEUR(calcPortfolioTotal())}</div>
        </div>
      ` : "";
      acctEl.innerHTML = acctCards + portCard;
    }

    // Student Cash-Flow Insights
    const insights = [];
    if (wf.baseline === 0) {
      insights.push({
        cls: "",
        text: "Enter your hourly rate and monthly essentials to see how much you can spend."
      });
    } else if (wf.shortfall > 0) {
      insights.push({
        cls: "warn",
        text: `Income is <strong>${fmtEUR(wf.shortfall)}</strong> below your monthly essentials.`
      });
    } else {
      insights.push({
        cls: "good",
        text: `After essentials, <strong>${fmtEUR(wf.surplus)}</strong> remains. Your plan sets aside ${fmtEUR(wf.toBuffer)} for your reserve and ${fmtEUR(wf.toInvest)} for investing.`
      });
    }

    const totalHoursYtd = (Number(state.budget.hoursYtdPrior) || 0) + (Number(state.budget.hoursMonth) || 0);
    const quota = Number(state.budget.hoursQuota) || 0;
    if (quota > 0 && totalHoursYtd / quota >= 0.8) {
      insights.push({
        cls: "warn",
        text: `<strong>Student@work quota alert:</strong> You have logged ${totalHoursYtd} / ${quota} hours (${Math.round((totalHoursYtd / quota) * 100)}%). Double-check your remaining hours on studentatwork.be.`
      });
    }

    document.getElementById("ovInsights").innerHTML = insights
      .map((i) => `<div class="insight-item sensitive ${i.cls}">${i.text}</div>`)
      .join("");

    // Recent transactions filtered by activeScope
    const recent = [...getVisibleTransactions(activeScope)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
    document.getElementById("ovRecentTx").innerHTML = recent.length
      ? recent.map((tx) => {
          const own = getTxOwnership(tx);
          const w = getTxWeight(tx, activeScope);
          const amt = (Number(tx.amount) || 0) * w;
          const tag = own === "shared" ? `<span class="src-badge fallback">Shared</span>` : "";
          return `
            <tr>
              <td class="mono">${escapeHtml(tx.date)}</td>
              <td><strong>${escapeHtml(tx.merchant)}</strong>${tag}</td>
              <td><span class="pill pill-neutral">${escapeHtml(tx.category)}</span></td>
              <td class="num mono sensitive" style="color:${amt >= 0 ? "var(--sage)" : "var(--text)"};font-weight:600;">${fmtEUR(amt)}</td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="4" class="muted">No transactions in this account view yet.</td></tr>`;

    // Net Worth Chart
    const history = scopedHistory();
    const panel = document.getElementById("historyPanel");
    const toggle = document.getElementById("historyToggle");
    toggle.hidden = !history.length;
    if (toggle.hidden) panel.hidden = true;
    toggle.textContent = panel.hidden ? "History" : "Hide history";
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden && !window.Chart) {
      panel.querySelector(".chart-wrap").innerHTML = history.map(point =>
        `<div class="history-point"><span>${escapeHtml(point.label)}</span><strong>${fmtEUR(point.value)}</strong></div>`
      ).join("");
    }
    if (!panel.hidden && window.Chart) {
      const labels = [...history.map((h) => h.label), "Now"];
      const values = [...history.map((h) => h.value), Math.round(nw * 100) / 100];
      const ctx = document.getElementById("netWorthChart").getContext("2d");
      if (charts.netWorth) charts.netWorth.destroy();
      charts.netWorth = new Chart(ctx, {
        type: "line",
        data: {
          labels,
          datasets: [{
            label: "Net Worth (€)",
            data: values,
            borderColor: "#175A63",
            backgroundColor: "rgba(23, 90, 99, 0.12)",
            fill: true,
            tension: 0.35,
            borderWidth: 2.5,
            pointRadius: 4,
            pointBackgroundColor: "#175A63"
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { grid: { color: "#ECE8DF" }, ticks: { callback: (v) => `€${v}` } },
            x: { grid: { display: false } }
          }
        }
      });
    }
  }

  // ---------- RENDER BELGIAN BANKS ----------
  function renderBanks() {
    const q = (document.getElementById("bankSearch").value || "").toLowerCase();
    const list = BELGIAN_BANKS.filter((b) =>
      b.name.toLowerCase().includes(q) || b.type.toLowerCase().includes(q)
    );
    document.getElementById("ebStatusText").textContent = edgeStatus.enableBankingEnabled
      ? "Enable Banking PSD2 live credentials detected — click Connect to authenticate via itsme® / bank app."
      : "CSV Import active now. Add Enable Banking secrets on Cloudflare Workers whenever you want automatic PSD2 sync.";

    document.getElementById("bankDirectory").innerHTML = list.map((b) => {
      const isConnected = state.accounts.some((a) => a.bank.toLowerCase().includes(b.name.toLowerCase()));
      return `
        <div class="bank-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${escapeHtml(b.name)}</strong>
            <span class="pill ${isConnected ? "pill-pos" : "pill-neutral"}">${isConnected ? "Added" : "Ready"}</span>
          </div>
          <div class="muted">${escapeHtml(b.type)}</div>
          <div class="muted">SCA: ${escapeHtml(b.auth)}</div>
          <button class="btn btn-sm ${isConnected ? "" : "btn-primary"}" data-connect-bank="${escapeHtml(b.aspsp)}" data-bank-label="${escapeHtml(b.name)}">
            ${isConnected ? "Connect / Add Another" : "Connect"}
          </button>
        </div>
      `;
    }).join("");
  }

  // ---------- RENDER STUDENT BUDGET & HOURS ----------
  function renderBudget() {
    const b = state.budget;
    const wf = calcStudentWaterfall();

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val;
    };
    setVal("bHourlyRate", b.hourlyRate);
    setVal("bHoursMonth", b.hoursMonth);
    setVal("bFixedSupport", b.fixedSupport);
    setVal("bSurvivalBaseline", b.survivalBaseline);
    setVal("bSweepBuffer", wf.bufPct);
    setVal("bSweepInvest", wf.invPct);
    setVal("bSweepFun", wf.funPct);
    setVal("bBufferBalance", b.bufferBalance);
    setVal("bTargetRunwayMonths", b.targetRunwayMonths);
    setVal("bHoursYtdPrior", b.hoursYtdPrior);
    setVal("bHoursQuota", b.hoursQuota);

    const shareOf = (amt) => (wf.totalIncome > 0 ? `${((amt / wf.totalIncome) * 100).toFixed(1)}%` : "0.0%");
    const rows = [
      ["Essentials", wf.toBaseline],
      [`Reserve (${wf.bufPct}% of surplus)`, wf.toBuffer],
      [`Investing (${wf.invPct}% of surplus)`, wf.toInvest],
      [`Flexible spending (${wf.funPct}% remainder)`, wf.toFun]
    ];

    document.getElementById("allocatorBody").innerHTML = rows.map(([label, amt]) => `
      <tr>
        <td><strong>${escapeHtml(label)}</strong></td>
        <td class="num mono">${shareOf(amt)}</td>
        <td class="num mono sensitive">${fmtEUR(amt)}</td>
      </tr>
    `).join("") + `
      <tr style="background:var(--surface-soft);font-weight:700;">
        <td>Total income (${b.hoursMonth}h × ${fmtEUR(b.hourlyRate)} + ${fmtEUR(b.fixedSupport)} support)</td>
        <td class="num mono">100.0%</td>
        <td class="num mono sensitive">${fmtEUR(wf.totalIncome)}</td>
      </tr>
    `;

    const bufBox = document.getElementById("bufferCheckBox");
    if (wf.baseline === 0) {
      bufBox.className = "insight-item";
      bufBox.textContent = "Add your monthly essentials to see how much is left.";
    } else if (wf.shortfall > 0) {
      const canCover = (Number(b.bufferBalance) || 0) >= wf.shortfall;
      bufBox.className = `insight-item ${canCover ? "" : "warn"}`;
      bufBox.innerHTML = canCover
        ? `Your reserve can cover this month’s gap of <strong>${fmtEUR(wf.shortfall)}</strong>.`
        : `Your income falls short by <strong>${fmtEUR(wf.shortfall)}</strong>. Your reserve covers ${fmtEUR(b.bufferBalance)}.`;
    } else {
      bufBox.className = "insight-item good";
      bufBox.innerHTML = `After essentials, saving and investing, your plan leaves <strong>${fmtEUR(wf.toFun)}</strong> for flexible spending.`;
    }

    // Smoothing Buffer Progress
    const targetBuf = wf.baseline * (Number(b.targetRunwayMonths) || 3);
    const curBuf = Number(b.bufferBalance) || 0;
    const bufPctDone = targetBuf > 0 ? Math.min(100, (curBuf / targetBuf) * 100) : 0;
    document.getElementById("bufferProgressText").textContent = `${fmtEUR(curBuf)} / ${fmtEUR(targetBuf)}`;
    document.getElementById("bufferProgressBar").style.width = `${bufPctDone.toFixed(1)}%`;

    // Student@work Hours Quota Progress
    const usedHours = (Number(b.hoursYtdPrior) || 0) + (Number(b.hoursMonth) || 0);
    const quota = Number(b.hoursQuota) || 0;
    const hPct = quota > 0 ? Math.min(100, (usedHours / quota) * 100) : 0;
    const hRem = Math.max(0, quota - usedHours);
    document.getElementById("hoursQuotaText").textContent = `${usedHours} / ${quota} h (${hRem} h left)`;
    const hBar = document.getElementById("hoursQuotaBar");
    hBar.style.width = `${hPct.toFixed(1)}%`;
    hBar.className = `bar-fill ${hPct >= 95 ? "over" : hPct >= 80 ? "warn" : ""}`;

    // Envelopes with inline editable cap
    const stats = getCurrentMonthStats();
    const { day, days, pacePct } = monthPace();
    document.getElementById("paceLabel").textContent = `Day ${day}/${days} (${pacePct}% pace)`;

    document.getElementById("envelopesContainer").innerHTML = Object.entries(b.envelopes).map(([cat, cap]) => {
      const spent = stats.byCat[cat] || 0;
      const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
      const cls = cap > 0 && spent > cap ? "over" : cap > 0 && pct > pacePct + 12 ? "warn" : "";
      return `
        <div class="envelope">
          <div class="envelope-head">
            <span><strong>${escapeHtml(cat)}</strong></span>
            <span class="mono" style="display:flex;align-items:center;gap:6px;">
              <span class="sensitive">${fmtEUR(spent)}</span> / €
              <input type="number" class="inline-cap mono" data-env-cap="${escapeHtml(cat)}" value="${cap}" step="10" min="0" />
            </span>
          </div>
          <div class="bar-track">
            <div class="bar-fill ${cls}" style="width:${pct.toFixed(1)}%"></div>
            <div class="pace-marker" style="left:${pacePct}%" title="Today's expected pace (${pacePct}%)"></div>
          </div>
        </div>
      `;
    }).join("");

    // Rules
    document.getElementById("rulesBody").innerHTML = state.rules.map((r, idx) => `
      <tr>
        <td class="mono">${escapeHtml(r.keyword)}</td>
        <td><span class="pill pill-info">${escapeHtml(r.category)}</span></td>
        <td class="num"><button class="btn btn-sm" data-del-rule="${idx}">Remove</button></td>
      </tr>
    `).join("");
  }

  // ---------- RENDER INVESTMENTS ----------
  function renderInvestments() {
    const total = calcPortfolioTotal();
    const totalCost = state.holdings.reduce((s, h) => s + h.shares * h.cost, 0);
    const pnl = total - totalCost;
    const pnlPct = totalCost > 0 ? (pnl / totalCost) * 100 : 0;

    document.getElementById("invTotal").textContent = fmtEUR(total);
    document.getElementById("invGainLabel").textContent = totalCost > 0
      ? `Unrealized P&L: ${pnl >= 0 ? "+" : ""}${fmtEUR(pnl)} (${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%)`
      : "Add your ETFs or stocks to track unrealized P&L";

    const meta = state.portfolioMeta;
    const denom = meta.ytdStartValue + 0.5 * meta.ytdNetContributions;
    const dietz = denom > 0 ? ((total - meta.ytdStartValue - meta.ytdNetContributions) / denom) * 100 : pnlPct;
    document.getElementById("invDietz").textContent = `${dietz >= 0 ? "+" : ""}${dietz.toFixed(2)}%`;
    document.getElementById("invDecompLabel").textContent = total > 0
      ? `Cost basis: ${fmtEUR(totalCost)} · Market value: ${fmtEUR(total)}`
      : "No holdings recorded yet";

    const classTotals = { Equities: 0, Bonds: 0, Cash: 0, Alternatives: 0 };
    document.getElementById("holdingsBody").innerHTML = state.holdings.length
      ? state.holdings.map((h) => {
          const val = h.shares * h.price;
          classTotals[h.assetClass] = (classTotals[h.assetClass] || 0) + val;
          const w = total > 0 ? (val / total) * 100 : 0;
          return `
            <tr>
              <td><strong>${escapeHtml(h.ticker)}</strong><div class="muted">${escapeHtml(h.broker || "")}</div></td>
              <td><span class="pill pill-neutral">${escapeHtml(h.assetClass)}</span></td>
              <td class="num mono">${h.shares}</td>
              <td class="num mono">${fmtEUR(h.price)}</td>
              <td class="num mono sensitive"><strong>${fmtEUR(val)}</strong></td>
              <td class="num mono">${w.toFixed(1)}%</td>
              <td class="num" style="white-space:nowrap;">
                <button class="btn btn-sm" data-edit-holding="${escapeHtml(h.id)}">Edit</button>
                <button class="btn btn-sm btn-danger" aria-label="Remove holding" data-del-holding="${escapeHtml(h.id)}">×</button>
              </td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="7" class="muted">No holdings yet. Click <strong>+ Add Holding</strong> to add your Bolero, DEGIRO, or Curvo positions.</td></tr>`;

    const flags = [];
    if (total === 0) {
      flags.push(`<span class="pill pill-neutral">Waiting for first holding</span>`);
    } else {
      for (const [cls, target] of Object.entries(meta.targetAllocation)) {
        const curr = ((classTotals[cls] || 0) / total) * 100;
        const drift = curr - target;
        if (Math.abs(drift) >= 5) {
          flags.push(`<span class="pill pill-warn">${escapeHtml(cls)} ${drift > 0 ? "+" : ""}${drift.toFixed(1)} pts vs ${target}%</span>`);
        }
      }
      if (!flags.length) flags.push(`<span class="pill pill-pos">Within ±5 pt target band</span>`);
    }
    document.getElementById("invFlags").innerHTML = flags.join(" ");

    if (window.Chart) {
      const ctx = document.getElementById("allocChart").getContext("2d");
      if (charts.alloc) charts.alloc.destroy();
      const vals = Object.values(classTotals);
      charts.alloc = new Chart(ctx, {
        type: "doughnut",
        data: {
          labels: Object.keys(classTotals),
          datasets: [{
            data: vals.some((v) => v > 0) ? vals : [1, 0, 0, 0],
            backgroundColor: vals.some((v) => v > 0)
              ? ["#175A63", "#B25841", "#2E7D5B", "#B8741E"]
              : ["#E6E2D8", "#E6E2D8", "#E6E2D8", "#E6E2D8"],
            borderWidth: 2,
            borderColor: "#FFFFFF"
          }]
        },
        options: { responsive: true, maintainAspectRatio: false, cutout: "65%", plugins: { legend: { position: "bottom" } } }
      });
    }

    renderProjectionChart();
  }

  function renderProjectionChart() {
    if (!window.Chart) return;
    const startVal = calcPortfolioTotal();
    const monthly = Number(document.getElementById("simMonthly").value) || 0;
    const rate = (Number(document.getElementById("simRate").value) || 0) / 100;
    const years = Math.min(40, Math.max(1, Number(document.getElementById("simYears").value) || 15));

    const labels = [], totalSeries = [], contribSeries = [];
    let bal = startVal, contributed = startVal;
    for (let y = 0; y <= years; y++) {
      labels.push(`Yr ${y}`);
      totalSeries.push(Math.round(bal));
      contribSeries.push(Math.round(contributed));
      for (let m = 0; m < 12; m++) {
        bal = bal * (1 + rate / 12) + monthly;
        contributed += monthly;
      }
    }

    const ctx = document.getElementById("projChart").getContext("2d");
    if (charts.proj) charts.proj.destroy();
    charts.proj = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [
          { label: "Projected Portfolio (€)", data: totalSeries, borderColor: "#175A63", backgroundColor: "rgba(23, 90, 99, 0.12)", fill: true, tension: 0.3 },
          { label: "Total Contributed (€)", data: contribSeries, borderColor: "#B25841", borderDash: [5, 5], fill: false, tension: 0.1 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { ticks: { callback: (v) => `€${(v / 1000).toFixed(0)}k` } } } }
    });
  }

  // ---------- RENDER TRANSACTIONS LEDGER ----------
  function renderTransactions() {
    const q = (document.getElementById("txSearch").value || "").toLowerCase();
    const cat = document.getElementById("txCatFilter").value;
    const acctF = document.getElementById("txAcctFilter")?.value || "ALL";

    const rows = getVisibleTransactions(activeScope)
      .filter((t) => (!q || t.merchant.toLowerCase().includes(q) || (t.account || "").toLowerCase().includes(q)))
      .filter((t) => (!cat || cat === "ALL" || t.category === cat))
      .filter((t) => {
        if (!acctF || acctF === "ALL") return true;
        if (acctF.startsWith("OWN:")) return getTxOwnership(t) === acctF.slice(4);
        if (acctF.startsWith("ID:")) {
          const id = acctF.slice(3);
          const acc = getAccountForTx(t);
          return t.accountId === id || acc?.id === id;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    const optionsHtml = (selected) =>
      CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${c === selected ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");

    document.getElementById("txLedgerBody").innerHTML = rows.length
      ? rows.map((t) => {
          const own = getTxOwnership(t);
          const w = getTxWeight(t, activeScope);
          const shownAmt = (Number(t.amount) || 0) * w;
          const ownPill = own === "shared" ? "pill-shared" : "pill-personal";
          const ownLabel = own === "shared" ? "Shared" : "Personal";
          const shareNote = own === "shared" && activeScope === "my_share"
            ? `<div class="muted mono">${Math.round(w * 100)}% of ${fmtEUR(t.amount)}</div>`
            : "";
          return `
            <tr>
              <td class="mono">${escapeHtml(t.date)}</td>
              <td>
                <div>${escapeHtml(t.account || "Manual")}</div>
                <button class="pill ${ownPill}" style="border:none;cursor:pointer;margin-top:3px;" data-tx-own="${escapeHtml(t.id)}" title="Click to switch between Personal and Shared">${ownLabel}</button>
              </td>
              <td><strong>${escapeHtml(t.merchant)}</strong>${renderSourceBadge(t.catSource)}</td>
              <td><select aria-label="Category" data-tx-cat="${escapeHtml(t.id)}">${optionsHtml(t.category)}</select></td>
              <td>
                <button class="btn btn-sm ${isExcluded(t) ? "btn-primary" : ""}" data-tx-transfer="${escapeHtml(t.id)}">
                  ${isExcluded(t) ? "Excluded" : "Counted"}
                </button>
              </td>
              <td class="num mono sensitive" style="font-weight:700;color:${shownAmt >= 0 ? "var(--sage)" : "var(--text)"};">${fmtEUR(shownAmt)}${shareNote}</td>
              <td class="num"><button class="btn btn-sm btn-danger" aria-label="Remove transaction" data-del-tx="${escapeHtml(t.id)}">×</button></td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="7" class="muted">No transactions match this filter.</td></tr>`;
  }

  function renderAll() {
    renderScopeBar();
    populateAccountSelects();
    renderOverview();
    renderBanks();
    renderBudget();
    renderInvestments();
    renderTransactions();
  }

  // ---------- BELGIAN CSV IMPORTER ----------
  function csvRows(text) {
    const header = text.split(/\r?\n/, 1)[0].replace(/"(?:[^"]|"")*"/g, "");
    const delimiter = header.split(";").length >= header.split(",").length ? ";" : ",";
    const rows = [];
    let row = [], field = "", quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const c = text[i] ?? "\n";
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (c === delimiter || c === "\n" || c === "\r")) {
        row.push(field.trim());
        field = "";
        if (c !== delimiter) {
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else field += c;
    }
    return quoted ? null : rows;
  }

  function parseEuropeanAmount(str) {
    const s = String(str ?? "").trim().replace(/[€\s]/g, "");
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return Number(s.replaceAll(".", "").replace(",", "."));
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) return Number(s.replaceAll(",", ""));
    return /^[+-]?\d+([.,]\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
  }

  function normalizeDate(str) {
    const s = String(str || "").trim();
    const dm = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    const ym = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
    if (!dm && !ym) return null;
    const [year, month, day] = ym ? ym.slice(1) : [dm[3], dm[2], dm[1]];
    const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
    const instant = new Date(date + "T00:00:00Z");
    return Number.isFinite(+instant) && instant.toISOString().startsWith(date) ? date : null;
  }

  function autoCategorize(merchant, amount) {
    const lower = String(merchant || "").toLowerCase();
    for (const r of state.rules) {
      if (lower.includes(r.keyword.toLowerCase())) return r.category;
    }
    return amount > 0 ? "Student Paycheck" : "Shopping";
  }

  // Match each existing occurrence at most once per statement. Distinct bank
  // references take precedence over a coincident date, merchant and amount.
  function importMatcher() {
    const references = new Map(), buckets = new Map(), used = new Set();
    const account = t => t.accountId || [t.account, getTxOwnership(t)];
    const refKey = (t, ref) => JSON.stringify([account(t), String(ref)]);
    const key = t => JSON.stringify([account(t), t.date, t.merchant.trim().toLowerCase(), Number(t.amount).toFixed(2)]);
    for (const t of state.transactions) {
      // Older PSD2 imports embedded entry_reference in the row ID.
      const legacy = /^ebtx-(.+)-\d+$/.exec(t.id)?.[1];
      const ref = t.bankRef || legacy;
      if (ref) references.set(refKey(t, ref), t);
      const k = key(t);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(t);
    }
    return (candidate, previousMerchant) => {
      const ref = candidate.bankRef && refKey(candidate, candidate.bankRef);
      let match = (ref && references.get(ref)) || buckets.get(key(candidate))?.find(t =>
        !used.has(t) && (!ref || !t.bankRef)
      );
      // Without a bank ID only consider old PSD2 rows, never unrelated CSV entries.
      if (!match && !ref && previousMerchant && previousMerchant !== candidate.merchant) {
        const old = key({ ...candidate, merchant: previousMerchant });
        match = buckets.get(old)?.find(t => !used.has(t) && /^ebtx-.*-\d+$/.test(t.id) && !t.bankRef);
      }
      if (match) {
        used.add(match);
        if (ref) match.bankRef = candidate.bankRef;
        if (previousMerchant && match.merchant === previousMerchant && match.id?.startsWith("ebtx-")) {
          match.merchant = candidate.merchant;
        }
        if (!match.counterpartyIban) match.counterpartyIban = candidate.counterpartyIban;
      }
      if (ref) references.set(ref, match || candidate);
      return Boolean(match);
    };
  }

  function renderSourceBadge(src) {
    if (!src) return "";
    const map = {
      own_transfer: ["Own Transfer", "live"],
      user_rule: ["Rule", ""],
      learned: ["Learned", "live"],
      be_brand_catalog: ["BE Brand", ""],
      mcc: ["MCC", ""],
      osm_belgium: ["OSM BE", "live"],
      "osm_belgium (cached)": ["OSM BE", "live"],
      wikidata: ["Wikidata", "live"],
      "wikidata (cached)": ["Wikidata", "live"],
      workers_ai: ["Edge AI", "live"],
      fallback: ["Unmatched", "fallback"]
    };
    const [label, cls] = map[src] || [src, ""];
    return `<span class="src-badge ${cls}">${escapeHtml(label)}</span>`;
  }

  function cleanMerchantLocal(raw) {
    return String(raw || "")
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,28}\b/gi, " ")
      .replace(/\b\d{2}[\/\-.]\d{2}(?:[\/\-.]\d{2,4})?\b/g, " ")
      .replace(/\b\d{4,}\b/g, " ")
      .replace(/^(?:bancontact|bcmc|maestro|visa|mastercard|apple pay|google pay|payconiq|sepa|sumup|zettle|ccv|worldline)\s*[:\-*]?\s*/gi, "")
      .replace(/[*#|_/\\]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }


  /**
   * Auto-flags transfers between any of the user's own accounts (Personal <-> Personal
   * and Personal <-> Shared) as Internal Transfer so Personal + My Share never double-counts.
   * Require an actual counterparty IBAN, never just equal amounts.
   */
  function detectOwnAccountTransfers() {
    const ibanToAccount = new Map();
    for (const a of state.accounts) {
      const norm = normalizeIban(a.rawIban || a.iban);
      if (norm) ibanToAccount.set(norm, a);
    }

    let flagged = 0;

    // Exact counterparty IBAN match (or IBAN inside merchant/remittance text)
    for (const tx of state.transactions) {
      if (tx.catSource === "learned" || tx.manualInclusion) continue;
      const cpIban = normalizeIban(tx.counterpartyIban) || (() => {
        const m = String(tx.merchant || "").match(/\b([A-Z]{2}\d{2}[A-Z0-9]{10,28})\b/i);
        return m ? normalizeIban(m[1]) : "";
      })();
      if (cpIban && ibanToAccount.has(cpIban)) {
        const targetAcc = ibanToAccount.get(cpIban);
        if (!tx.accountId || targetAcc.id !== tx.accountId) {
          if (tx.category !== "Internal Transfer" || !tx.isTransfer) flagged++;
          tx.category = "Internal Transfer";
          tx.isTransfer = true;
          tx.catSource = "own_transfer";
        }
      }
    }

    return flagged;
  }

  async function runSmartCategorizeBatch(txList, { onlyUncertain = false, showFeedback = true } = {}) {
    const initialState = state;
    const ownFlagged = detectOwnAccountTransfers();
    const targets = txList.filter((t) => {
      if (t.manualInclusion || t.catSource === "own_transfer" || t.catSource === "learned") return false;
      if (!onlyUncertain) return true;
      return !t.catSource || t.catSource === "fallback";
    });
    if (!targets.length && ownFlagged > 0) {
      saveState();
      renderAll();
      if (showFeedback) showToast(`Auto-flagged ${ownFlagged} own/shared account transfer(s) as Internal Transfer.`);
      return;
    }
    if (!targets.length) {
      if (showFeedback) showToast("All transactions are already intelligently categorized.");
      return;
    }

    if (showFeedback) showToast(`Smart-sorting ${targets.length} transaction(s) via BE brand & place lookup…`);
    let updated = 0;

    // Process in chunks of 35 to stay inside Worker batch limits
    for (let i = 0; i < targets.length; i += 35) {
      if (initialState !== state) return;
      const chunk = targets.slice(i, i + 35);
      try {
        const res = await fetch("/api/categorize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: chunk.map((t) => ({ id: t.id, merchant: t.merchant, amount: t.amount, mcc: t.mcc || "" })),
            userRules: state.rules,
            allowExternal: true
          })
        });
        if (!res.ok) continue;
        const data = await res.json();
        for (const r of data.results || []) {
          const tx = state.transactions.find((t) => t.id === r.id);
          if (!tx || !chunk.includes(tx) || tx.manualInclusion || ["learned", "own_transfer"].includes(tx.catSource)) continue;
          if (r.category && (r.source !== "fallback" || !tx.category)) {
            tx.category = r.category;
            tx.catSource = r.source;
            tx.isTransfer = r.category === "Internal Transfer" || r.category === "Savings & Investing";
            updated++;
          } else if (!tx.catSource) {
            tx.catSource = "fallback";
          }
        }
      } catch (_) {
        // Offline fallback — keep local autoCategorize result
      }
    }

    if (initialState !== state) return;
    saveState();
    renderAll();
    if (showFeedback) showToast(`Smart Categorizer sorted ${updated} transaction(s).`);
  }

  function learnRuleFromEdit(merchant, category) {
    const cleaned = cleanMerchantLocal(merchant).toLowerCase();
    // Pick up to first 2 meaningful words (min 3 chars) as a clean reusable keyword
    const tokens = cleaned.split(/\s+/).filter((w) => w.length >= 3);
    if (!tokens.length) return;
    const kw = tokens.slice(0, 2).join(" ");
    const existing = state.rules.find((r) => r.keyword.toLowerCase() === kw);
    if (existing) {
      existing.category = category;
    } else {
      state.rules.unshift({ keyword: kw, category });
    }
  }

  function importCsvText(text, sourceLabel = "Belgian CSV") {
    const rows = csvRows(text);
    if (!rows || rows.length < 2) { showToast("Empty or malformed CSV."); return; }
    const headers = rows[0].map(h => h.toLowerCase());

    const idxDate = headers.findIndex((h) => h.includes("date") || h.includes("datum"));
    const idxAmt = headers.findIndex((h) => h.includes("amount") || h.includes("montant") || h.includes("bedrag"));
    const idxDesc = headers.findIndex((h) =>
      h.includes("merchant") || h.includes("desc") || h.includes("omschrijving") || h.includes("counterparty") || h.includes("nom") || h.includes("tegenpartij") || h.includes("communication")
    );
    const accountColumn = headers.findIndex(h =>
      !/tegen|counterparty|contrepartie/.test(h) && /account|rekening|compte|^iban$/.test(h));
    const idxAcct = accountColumn >= 0 ? accountColumn : headers.indexOf("bank");
    const idxCpIban = headers.findIndex(h => /tegenrekening|contrepartie|counterparty (account|iban)|beneficiary iban/.test(h));

    const duplicate = importMatcher();
    let imported = 0, skipped = 0, invalid = 0;
    for (const cols of rows.slice(1)) {
      const amount = parseEuropeanAmount(cols[idxAmt >= 0 ? idxAmt : 2]);
      const date = normalizeDate(cols[idxDate >= 0 ? idxDate : 0]);
      if (cols.length !== headers.length || !Number.isFinite(amount) || !date) { invalid++; continue; }
      const merchant = cols[idxDesc >= 0 ? idxDesc : 1] || "Imported Transaction";
      const targetSel = document.getElementById("csvTargetAccount")?.value || "__personal__";
      const matchedAcct = state.accounts.find((a) => a.id === targetSel);
      const account = matchedAcct ? formatAccountLabel(matchedAcct, false) : ((idxAcct >= 0 && cols[idxAcct]) ? cols[idxAcct] : sourceLabel);
      const ownership = matchedAcct ? (matchedAcct.ownership || "personal") : (targetSel === "__shared__" ? "shared" : "personal");
      const counterpartyIban = idxCpIban >= 0 ? normalizeIban(cols[idxCpIban]) : "";
      const category = autoCategorize(merchant, amount);
      const candidate = {
        id: "csv-" + crypto.randomUUID(),
        date,
        account,
        accountId: matchedAcct ? matchedAcct.id : null,
        ownership,
        counterpartyIban,
        merchant,
        category,
        amount,
        isTransfer: category === "Internal Transfer" || category === "Savings & Investing"
      };
      if (duplicate(candidate)) { skipped++; continue; }
      state.transactions.unshift(candidate);
      imported++;
    }
    saveState();
    renderAll();
    showToast(`Imported ${imported} transactions (${skipped} duplicates, ${invalid} invalid rows skipped).`);
    if (imported > 0) {
      runSmartCategorizeBatch(state.transactions.slice(0, imported), { showFeedback: false });
    }
  }

  // ---------- LIVE ENABLE BANKING MERGE ----------
  function mergeEnableBankingPayload(accountsList) {
    const duplicate = importMatcher();
    let addedTx = 0, missing = 0, invalid = 0;
    for (const acc of accountsList) {
      const balances = acc.balances?.balances || [];
      const preferred = balances.find(b => b.balance_type === "ITAV" || b.balance_type === "CLBD");
      const balVal = parseEuropeanAmount((preferred || balances[0])?.balance_amount?.amount);
      if (!Number.isFinite(balVal)) missing++;
      const rawIban = normalizeIban(acc.iban);
      const maskedIban = rawIban ? maskIbanDisplay(rawIban) : "PSD2 Account";
      const derivedName = derivePsd2AccountName(acc);
      const derivedType = derivePsd2AccountType(acc.cashAccountType);

      let linkedAcc = state.accounts.find((a) =>
        (acc.uid && a.uid === acc.uid) ||
        (rawIban && normalizeIban(a.rawIban || a.iban) === rawIban)
      );
      if (linkedAcc) {
        if (Number.isFinite(balVal)) linkedAcc.balance = balVal;
        if (rawIban) {
          linkedAcc.rawIban = rawIban;
          linkedAcc.iban = maskedIban;
        }
        // Upgrade old generic "PSD2 Linked Account" names automatically without overwriting user nicknames
        if (!linkedAcc.customName && (!linkedAcc.name || linkedAcc.name === "PSD2 Linked Account")) {
          linkedAcc.name = derivedName;
          linkedAcc.type = derivedType;
        }
        // Refresh account display name on existing linked transactions
        const lbl = formatAccountLabel(linkedAcc, false);
        for (const tx of state.transactions) {
          if (tx.accountId === linkedAcc.id) tx.account = lbl;
        }
      } else {
        linkedAcc = {
          id: `eb-${acc.uid}`,
          uid: acc.uid,
          bank: acc.bank || "Belgian Bank",
          name: derivedName,
          customName: false,
          iban: maskedIban,
          rawIban,
          type: derivedType,
          ownership: "personal",
          sharePct: 100,
          sharedWith: "",
          balance: Number.isFinite(balVal) ? balVal : null,
          connected: true
        };
        state.accounts.push(linkedAcc);
      }

      const acctLabel = formatAccountLabel(linkedAcc, false);
      const txs = acc.transactions?.transactions || [];
      for (const t of txs) {
        const rawAmt = parseEuropeanAmount(t.transaction_amount?.amount);
        const date = normalizeDate(t.booking_date) || normalizeDate(t.value_date);
        if (!date || !Number.isFinite(rawAmt)) { invalid++; continue; }
        const amount = t.credit_debit_indicator === "DBIT" ? -Math.abs(rawAmt) : Math.abs(rawAmt);
        const merchant =
          (t.credit_debit_indicator === "DBIT" ? t.creditor?.name : t.debtor?.name) ||
          (Array.isArray(t.remittance_information) ? t.remittance_information.join(" ") : "") ||
          "Bank Transaction";

        // Identify counterparty IBAN (whichever side isn't this account)
        const credIban = normalizeIban(t.creditor_account?.iban);
        const debtIban = normalizeIban(t.debtor_account?.iban);
        const counterpartyIban = (credIban && credIban !== rawIban)
          ? credIban
          : ((debtIban && debtIban !== rawIban) ? debtIban : "");

        const category = autoCategorize(merchant, amount);
        const candidate = {
          id: "ebtx-" + crypto.randomUUID(),
          bankRef: t.entry_reference || t.transaction_id || null,
          date,
          account: acctLabel,
          accountId: linkedAcc.id,
          ownership: linkedAcc.ownership || "personal",
          counterpartyIban,
          mcc: t.merchant_category_code || "",
          merchant,
          category,
          amount,
          isTransfer: category === "Internal Transfer" || category === "Savings & Investing"
        };
        if (duplicate(candidate, t.creditor?.name || t.debtor?.name)) continue;
        state.transactions.unshift(candidate);
        addedTx++;
      }
    }

    const ownFlagged = detectOwnAccountTransfers();
    saveState();
    renderAll();
    const xferNote = ownFlagged > 0 ? ` (${ownFlagged} own/shared transfer(s) auto-excluded)` : "";
    showToast(`Synced ${accountsList.length} live accounts & ${addedTx} new tx${xferNote}. ${missing} balances unavailable, ${invalid} invalid rows skipped.`);
    if (addedTx > 0) {
      runSmartCategorizeBatch(state.transactions.slice(0, addedTx), { showFeedback: false });
    }
  }

  // ---------- AES-256-GCM BACKUP ----------
  async function deriveAesKey(passphrase, salt) {
    const keyMat = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" },
      keyMat,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function exportEncryptedBackup() {
    const pass = document.getElementById("vaultPassphrase").value;
    if (!pass || pass.length < 8) { showToast("Enter a passphrase of at least 8 characters."); return; }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(pass, salt);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(state))));
    const payload = {
      format: "koffers-aes256gcm-v2",
      salt: btoa(String.fromCharCode(...salt)),
      iv: btoa(String.fromCharCode(...iv)),
      ciphertext: btoa(String.fromCharCode(...cipher))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `koffers-backup-${belgianDate()}.koffers.enc`;
    a.click();
    showToast("Encrypted backup downloaded.");
  }

  async function importEncryptedBackup(file) {
    const pass = document.getElementById("vaultPassphrase").value;
    if (!pass || pass.length < 8) { showToast("Enter your backup passphrase first."); return; }
    try {
      const payload = JSON.parse(await file.text());
      const toBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const key = await deriveAesKey(pass, toBytes(payload.salt));
      const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toBytes(payload.iv) }, key, toBytes(payload.ciphertext));
      state = migrateState(JSON.parse(new TextDecoder().decode(plainBuf)));
      delete state._sync;
      saveState();
      renderAll();
      showToast("Encrypted backup restored.");
    } catch (_) {
      showToast("Decryption failed — wrong passphrase or invalid file.");
    }
  }

  // ---------- CLOUDFLARE WORKER API ----------
  async function checkEdgeStatus() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("bank_connected") === "1") {
      showToast("Belgian bank authorized! Click Sync Live PSD2 Accounts.");
      history.replaceState({}, "", "/");
    } else if (params.get("bank_error")) {
      showToast(`Bank auth error: ${params.get("bank_error")}`);
      history.replaceState({}, "", "/");
    }

    try {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error("status failed");
      edgeStatus = await res.json();
      if (!edgeStatus.ok) throw new Error("Invalid status");
      const dot = document.getElementById("secDot");
      const label = document.getElementById("secLabel");
      const detail = document.getElementById("secDetail");
      if (edgeStatus.authMode === "cf-access") {
        dot.className = "dot";
        label.textContent = edgeStatus.preview ? "Preview · Test data only" : "Zero Trust Protected";
        detail.textContent = `${edgeStatus.user} · Cloud: ${edgeStatus.kvEnabled ? "On" : "Local"}`;
      } else {
        dot.className = "dot warn";
        label.textContent = "Local Dev Mode";
        detail.textContent = `CSP Active · Cloud: ${edgeStatus.kvEnabled ? "On" : "Local"}`;
      }
      if (edgeStatus.kvEnabled) {
        syncInFlight = true;
        try {
          await reconcileVault();
        } finally {
          syncInFlight = false;
        }
        if (syncDirty) scheduleCloudSync();
      }
      if (edgeStatus.brandCatalogCount) {
        const sub = document.getElementById("catEngineSubtitle");
        if (sub) {
          sub.textContent = `${edgeStatus.brandCatalogCount} Belgian/EU brands + live OpenStreetMap BE & Wikidata${edgeStatus.workersAiEnabled ? " + Workers AI" : ""} + auto-learning`;
        }
      }
      renderAll();
    } catch (_) {
      edgeStatus.ok = false;
      setSyncButtonStatus("Retry Sync");
      document.getElementById("secDot").className = "dot warn";
      document.getElementById("secLabel").textContent = "Offline / Local Storage";
      document.getElementById("secDetail").textContent = "Deploy to Cloudflare Workers for edge auth";
    }
  }

  // ---------- ACCOUNT MODAL ----------
  function syncOwnershipModalFields() {
    const isShared = document.getElementById("aOwnership").value === "shared";
    document.getElementById("aShareWrap").style.display = isShared ? "flex" : "none";
    document.getElementById("aSharedWithWrap").style.display = isShared ? "flex" : "none";
    if (!isShared) {
      document.getElementById("aSharePct").value = 100;
    } else if (Number(document.getElementById("aSharePct").value) === 100) {
      document.getElementById("aSharePct").value = 50;
    }
  }

  function openAccountModal(account = null) {
    editingAccountId = account ? account.id : null;
    document.getElementById("accountModalTitle").textContent = account ? "Edit Belgian Account" : "Add Belgian Account";
    document.getElementById("aBank").value = account ? account.bank : "";
    document.getElementById("aName").value = account ? account.name : "";
    document.getElementById("aType").value = account ? account.type : "Checking";
    document.getElementById("aBalance").value = account ? account.balance : 0;
    document.getElementById("aOwnership").value = account?.ownership === "shared" ? "shared" : "personal";
    document.getElementById("aSharePct").value = account?.ownership === "shared" ? (account.sharePct || 50) : 100;
    document.getElementById("aSharedWith").value = account?.sharedWith || "";
    document.getElementById("aIban").value = account ? (account.iban || "") : "";
    syncOwnershipModalFields();
    document.getElementById("accountModal").showModal();
  }

  function openHoldingModal(holding = null) {
    editingHoldingId = holding ? holding.id : null;
    document.getElementById("holdingModalTitle").textContent = holding ? `Edit ${holding.ticker}` : "Add Investment Holding";
    document.getElementById("hTicker").value = holding ? holding.ticker : "";
    document.getElementById("hClass").value = holding ? holding.assetClass : "Equities";
    document.getElementById("hShares").value = holding ? holding.shares : 1;
    document.getElementById("hPrice").value = holding ? holding.price : 100;
    document.getElementById("hCost").value = holding ? holding.cost : 100;
    document.getElementById("hBroker").value = holding ? (holding.broker || "") : "";
    document.getElementById("holdingModal").showModal();
  }

  // ---------- EVENTS & BOOTSTRAP ----------
  function populateSelects() {
    const ruleCat = document.getElementById("ruleCategory");
    const txCatFilter = document.getElementById("txCatFilter");
    const tCat = document.getElementById("tCategory");
    ruleCat.innerHTML = CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    tCat.innerHTML = ruleCat.innerHTML;
    txCatFilter.innerHTML = `<option value="ALL">All categories</option>` + ruleCat.innerHTML;
    document.getElementById("tDate").value = belgianDate();
  }

  function bindEvents() {
    document.querySelectorAll(".nav-btn").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.view))
    );
    document.querySelectorAll("[data-goto]").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.goto))
    );
    document.querySelectorAll("[data-close-modal]").forEach((btn) =>
      btn.addEventListener("click", () => document.getElementById(btn.dataset.closeModal).close())
    );

    document.getElementById("btnPrivacy").addEventListener("click", event => {
      const masked = document.body.classList.toggle("privacy-blur");
      event.currentTarget.setAttribute("aria-pressed", String(masked));
      event.currentTarget.title = masked ? "Show amounts" : "Hide amounts";
    });
    document.getElementById("btnSyncCloud").addEventListener("click", () => syncVaultToCloud(false));
    document.getElementById("btnQuickCsv").addEventListener("click", () => {
      switchView("banks");
      document.getElementById("csvFileInput").click();
    });

    document.getElementById("btnLogSnapshot").addEventListener("click", () => {
      document.getElementById("historyPanel").hidden = false;
      logSnapshot();
    });
    document.getElementById("historyToggle").addEventListener("click", () => {
      const panel = document.getElementById("historyPanel");
      panel.hidden = !panel.hidden;
      renderOverview();
    });

    // Accounts CRUD
    document.getElementById("btnOpenAddAccount").addEventListener("click", () => openAccountModal(null));
    document.getElementById("btnOpenAddAccountBanks").addEventListener("click", () => openAccountModal(null));

    document.getElementById("aOwnership").addEventListener("change", syncOwnershipModalFields);

    document.getElementById("scopeSwitcher").addEventListener("click", (e) => {
      const btn = e.target.closest(".scope-btn");
      if (!btn) return;
      activeScope = btn.dataset.scope;
      localStorage.setItem("koffers_scope", activeScope);
      renderAll();
    });

    document.getElementById("btnSaveAccount").addEventListener("click", () => {
      const bank = document.getElementById("aBank").value.trim();
      const name = document.getElementById("aName").value.trim() || "Account";
      const type = document.getElementById("aType").value;
      const balance = Number(document.getElementById("aBalance").value) || 0;
      const ownership = document.getElementById("aOwnership").value === "shared" ? "shared" : "personal";
      const sharePct = ownership === "shared" ? Math.min(100, Math.max(1, Number(document.getElementById("aSharePct").value) || 50)) : 100;
      const sharedWith = ownership === "shared" ? document.getElementById("aSharedWith").value.trim() : "";
      const ibanInput = document.getElementById("aIban").value.trim();
      const parsedRawIban = normalizeIban(ibanInput);
      const maskedIban = parsedRawIban ? maskIbanDisplay(parsedRawIban) : ibanInput;
      if (!bank) { showToast("Please enter a bank name."); return; }

      if (editingAccountId) {
        const acct = state.accounts.find((a) => a.id === editingAccountId);
        if (acct) {
          const rawIban = parsedRawIban || acct.rawIban || "";
          const iban = maskedIban || acct.iban || "";
          Object.assign(acct, { bank, name, customName: true, type, balance, ownership, sharePct, sharedWith, iban, rawIban });
          const newLbl = formatAccountLabel(acct, false);
          for (const tx of state.transactions) {
            if (tx.accountId === acct.id) {
              tx.ownership = ownership;
              tx.account = newLbl;
            }
          }
        }
      } else {
        state.accounts.push({
          id: `acc-${Date.now()}`,
          bank,
          name,
          customName: true,
          type,
          balance,
          ownership,
          sharePct,
          sharedWith,
          iban: maskedIban,
          rawIban: parsedRawIban,
          connected: true
        });
      }
      detectOwnAccountTransfers();
      saveState();
      document.getElementById("accountModal").close();
      renderAll();
      showToast(editingAccountId ? "Account updated." : "Account added.");
    });

    document.getElementById("ovAccounts").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-acct]");
      if (editBtn) {
        const acct = state.accounts.find((a) => a.id === editBtn.dataset.editAcct);
        if (acct) openAccountModal(acct);
        return;
      }
      const delBtn = e.target.closest("[data-del-acct]");
      if (delBtn && !window.confirm("Remove this account?")) return;
      if (delBtn) {
        state.accounts = state.accounts.filter((a) => a.id !== delBtn.dataset.delAcct);
        saveState();
        renderAll();
        showToast("Account removed.");
      }
    });

    // CSV & Banks
    document.getElementById("csvFileInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      importCsvText(await file.text(), file.name);
      e.target.value = "";
    });

    document.getElementById("bankSearch").addEventListener("input", renderBanks);

    document.getElementById("bankDirectory").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-connect-bank]");
      if (!btn) return;
      selectedBank = { aspsp: btn.dataset.connectBank, label: btn.dataset.bankLabel };
      document.getElementById("bankModalTitle").textContent = `Connect ${selectedBank.label}`;
      document.getElementById("bankModalDesc").textContent = edgeStatus.enableBankingEnabled
        ? `You will be redirected to ${selectedBank.label}'s official PSD2 Strong Customer Authentication (itsme® or mobile app) via Enable Banking. Consent is read-only and lasts 90 days.`
        : `Live PSD2 secrets are not configured yet. Click Continue to add a manual/CSV account card for ${selectedBank.label} with your real balance.`;
      document.getElementById("bankModal").showModal();
    });

    document.getElementById("btnConfirmBankConnect").addEventListener("click", async () => {
      if (!selectedBank) return;
      document.getElementById("bankModal").close();
      if (edgeStatus.enableBankingEnabled) {
        const res = await fetch("/api/banking/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ aspspName: selectedBank.aspsp })
        });
        const data = await res.json();
        if (data.url) { window.location.href = data.url; return; }
        showToast(data.error || "Could not start PSD2 auth.");
      } else {
        openAccountModal({ id: null, bank: selectedBank.label, name: "Student Account", type: "Checking", balance: 0, iban: "" });
        editingAccountId = null;
      }
    });

    document.getElementById("btnLiveSync").addEventListener("click", async () => {
      if (!edgeStatus.enableBankingEnabled) {
        showToast("Configure Enable Banking secrets on Cloudflare first (see README.md).");
        return;
      }
      const res = await fetch("/api/banking/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) showToast(data.error || "PSD2 sync failed.");
      else mergeEnableBankingPayload(data.accounts || []);
    });

    // Backup & Reset Vault
    document.getElementById("btnExportEncrypted").addEventListener("click", exportEncryptedBackup);
    document.getElementById("btnImportEncrypted").addEventListener("click", () => document.getElementById("encFileInput").click());
    document.getElementById("encFileInput").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) importEncryptedBackup(f);
      e.target.value = "";
    });

    document.getElementById("btnResetVault").addEventListener("click", resetVault);

    // Student Budget & Hours inputs
    const budgetFieldMap = {
      bHourlyRate: "hourlyRate",
      bHoursMonth: "hoursMonth",
      bFixedSupport: "fixedSupport",
      bSurvivalBaseline: "survivalBaseline",
      bSweepBuffer: "sweepBufferPct",
      bSweepInvest: "sweepInvestPct",
      bBufferBalance: "bufferBalance",
      bTargetRunwayMonths: "targetRunwayMonths",
      bHoursYtdPrior: "hoursYtdPrior",
      bHoursQuota: "hoursQuota"
    };
    Object.entries(budgetFieldMap).forEach(([elId, key]) => {
      document.getElementById(elId).addEventListener("input", () => {
        state.budget[key] = Number(document.getElementById(elId).value) || 0;
        saveState();
        renderBudget();
        renderOverview();
      });
    });

    // Editable Envelope Caps (updates progress bar in-place so typing never loses focus)
    document.getElementById("envelopesContainer").addEventListener("input", (e) => {
      const inp = e.target.closest("[data-env-cap]");
      if (!inp) return;
      const cat = inp.dataset.envCap;
      const cap = Math.max(0, Number(inp.value) || 0);
      state.budget.envelopes[cat] = cap;
      saveState();
      const envRow = inp.closest(".envelope");
      const bar = envRow?.querySelector(".bar-fill");
      if (bar) {
        const stats = getCurrentMonthStats();
        const spent = stats.byCat[cat] || 0;
        const { pacePct } = monthPace();
        const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
        const cls = cap > 0 && spent > cap ? "over" : cap > 0 && pct > pacePct + 12 ? "warn" : "";
        bar.style.width = `${pct.toFixed(1)}%`;
        bar.className = `bar-fill ${cls}`;
      }
    });

    // Rules
    // Live Merchant Lookup Tester
    document.getElementById("btnTestMerchant").addEventListener("click", async () => {
      const raw = document.getElementById("testMerchantInput").value.trim();
      if (!raw) return;
      const box = document.getElementById("testMerchantResult");
      box.className = "tester-result show";
      box.textContent = "Checking Belgian brand catalog, OpenStreetMap BE & Wikidata…";
      try {
        const res = await fetch("/api/categorize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ id: "test", merchant: raw, amount: -10 }],
            userRules: state.rules,
            allowExternal: true
          })
        });
        const data = await res.json();
        const r = data.results?.[0];
        if (!r) throw new Error("No result");
        const detail = r.detail ? ` — ${escapeHtml(r.detail)}` : "";
        box.innerHTML = `<strong>Cleaned:</strong> <span class="mono">${escapeHtml(r.cleanName)}</span> → <span class="pill pill-info">${escapeHtml(r.category)}</span> ${renderSourceBadge(r.source)}<div class="muted" style="margin-top:4px;">Confidence: ${Math.round((r.confidence || 0) * 100)}%${detail}</div>`;
      } catch (_) {
        const localCat = autoCategorize(raw, -10);
        box.innerHTML = `Offline fallback: <strong>${escapeHtml(localCat)}</strong> (deploy Worker to use live OSM/Wikidata lookup).`;
      }
    });

    document.getElementById("btnSmartSortLedger").addEventListener("click", () => {
      runSmartCategorizeBatch(state.transactions, { onlyUncertain: false, showFeedback: true });
    });

    document.getElementById("btnRecatAllBudget").addEventListener("click", () => {
      runSmartCategorizeBatch(state.transactions, { onlyUncertain: false, showFeedback: true });
    });

    document.getElementById("btnAddRule").addEventListener("click", () => {
      const kw = document.getElementById("ruleKeyword").value.trim();
      const cat = document.getElementById("ruleCategory").value;
      if (!kw) return;
      state.rules.push({ keyword: kw, category: cat });
      document.getElementById("ruleKeyword").value = "";
      saveState();
      renderBudget();
      showToast(`Rule added: "${kw}" → ${cat}`);
    });
    document.getElementById("rulesBody").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-del-rule]");
      if (!btn) return;
      state.rules.splice(Number(btn.dataset.delRule), 1);
      saveState();
      renderBudget();
    });

    // Holdings (Add / Edit + Curvo Quick Setup)
    document.getElementById("btnOpenAddHolding").addEventListener("click", () => openHoldingModal(null));

    document.getElementById("btnOpenCurvoModal").addEventListener("click", () => {
      const existingCurvo = state.holdings.filter((h) => String(h.broker || "").toLowerCase().includes("curvo"));
      if (existingCurvo.length) {
        const curCost = existingCurvo.reduce((s, h) => s + (Number(h.shares) || 0) * (Number(h.cost) || 0), 0);
        const curVal = existingCurvo.reduce((s, h) => s + (Number(h.shares) || 0) * (Number(h.price) || 0), 0);
        document.getElementById("cDeposited").value = curCost.toFixed(2);
        document.getElementById("cCurrentVal").value = curVal.toFixed(2);
      }
      document.getElementById("curvoModal").showModal();
    });

    document.getElementById("btnSaveCurvo").addEventListener("click", () => {
      const [profileName, eqPctStr, bdPctStr] = document.getElementById("cProfile").value.split("|");
      const eqPct = Number(eqPctStr) / 100;
      const bdPct = Number(bdPctStr) / 100;
      const deposited = Math.max(0, Number(document.getElementById("cDeposited").value) || 0);
      const currentVal = Math.max(0, Number(document.getElementById("cCurrentVal").value) || 0);

      // Replace prior Curvo legs cleanly so monthly updates never duplicate rows
      state.holdings = state.holdings.filter((h) => !String(h.id || "").startsWith("curvo-"));
      if (eqPct > 0) {
        state.holdings.push({
          id: `curvo-eq-${profileName.toLowerCase()}`,
          ticker: `CURVO ${profileName.toUpperCase()}${bdPct > 0 ? " (EQ)" : ""}`,
          name: `Curvo ${profileName} Equities`,
          assetClass: "Equities",
          shares: 1,
          price: Math.round(currentVal * eqPct * 100) / 100,
          cost: Math.round(deposited * eqPct * 100) / 100,
          broker: "Curvo (NNEK)"
        });
      }
      if (bdPct > 0) {
        state.holdings.push({
          id: `curvo-bd-${profileName.toLowerCase()}`,
          ticker: `CURVO ${profileName.toUpperCase()} (BONDS)`,
          name: `Curvo ${profileName} Bonds`,
          assetClass: "Bonds",
          shares: 1,
          price: Math.round(currentVal * bdPct * 100) / 100,
          cost: Math.round(deposited * bdPct * 100) / 100,
          broker: "Curvo (NNEK)"
        });
      }
      saveState();
      document.getElementById("curvoModal").close();
      renderAll();
      showToast(`Curvo ${profileName} portfolio saved (${fmtEUR(currentVal)}).`);
    });

    document.getElementById("btnSaveHolding").addEventListener("click", () => {
      const ticker = document.getElementById("hTicker").value.trim().toUpperCase();
      if (!ticker) return;
      const payload = {
        ticker,
        name: ticker,
        assetClass: document.getElementById("hClass").value,
        shares: Number(document.getElementById("hShares").value) || 0,
        price: Number(document.getElementById("hPrice").value) || 0,
        cost: Number(document.getElementById("hCost").value) || 0,
        broker: document.getElementById("hBroker").value.trim() || "Broker"
      };
      if (editingHoldingId) {
        const h = state.holdings.find((x) => x.id === editingHoldingId);
        if (h) Object.assign(h, payload);
      } else {
        state.holdings.push({ id: `h-${Date.now()}`, ...payload });
      }
      saveState();
      document.getElementById("holdingModal").close();
      renderAll();
      showToast(editingHoldingId ? `Updated ${ticker}.` : `Added holding ${ticker}.`);
    });

    document.getElementById("holdingsBody").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-holding]");
      if (editBtn) {
        const h = state.holdings.find((x) => x.id === editBtn.dataset.editHolding);
        if (h) openHoldingModal(h);
        return;
      }
      const delBtn = e.target.closest("[data-del-holding]");
      if (delBtn && !window.confirm("Remove this holding?")) return;
      if (!delBtn) return;
      state.holdings = state.holdings.filter((h) => h.id !== delBtn.dataset.delHolding);
      saveState();
      renderAll();
    });
    ["simMonthly", "simRate", "simYears"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderProjectionChart);
    });

    // Transactions
    document.getElementById("txSearch").addEventListener("input", renderTransactions);
    document.getElementById("txCatFilter").addEventListener("change", renderTransactions);
    document.getElementById("txAcctFilter").addEventListener("change", renderTransactions);
    const expense = document.getElementById("expense");
    const amountInput = document.getElementById("tAmount");
    const merchantInput = document.getElementById("tMerchant");
    function defaultCategory() {
      document.getElementById("tCategory").value = expense.checked ? "Shopping" : "Student Paycheck";
    }
    function newTransaction() {
      populateAccountSelects();
      amountInput.value = merchantInput.value = "";
      expense.checked = true;
      defaultCategory();
      document.getElementById("tDate").value = belgianDate();
      const account = document.getElementById("tAccount");
      const own = activeScope === "shared" ? "shared" : "personal";
      account.value = state.accounts.find(a => a.ownership === own)?.id || "__" + own + "__";
      document.getElementById("txModal").showModal();
      amountInput.focus();
    }
    expense.addEventListener("change", defaultCategory);
    document.getElementById("income").addEventListener("change", defaultCategory);
    document.getElementById("quickTx").addEventListener("click", newTransaction);
    document.getElementById("btnSaveTx").addEventListener("click", () => {
      const merchant = merchantInput.value.trim();
      merchantInput.value = merchant;
      if (!amountInput.reportValidity() || !merchantInput.reportValidity() ||
          !document.getElementById("tDate").reportValidity()) return;
      const category = document.getElementById("tCategory").value;
      const selVal = document.getElementById("tAccount").value;
      const matchedAcct = state.accounts.find((a) => a.id === selVal);
      const ownership = matchedAcct ? (matchedAcct.ownership || "personal") : (selVal === "__shared__" ? "shared" : "personal");
      state.transactions.unshift({
        id: `tx-${Date.now()}`,
        date: document.getElementById("tDate").value || belgianDate(),
        account: matchedAcct ? formatAccountLabel(matchedAcct, false) : (ownership === "shared" ? "Shared Manual" : "Personal Manual"),
        accountId: matchedAcct ? matchedAcct.id : null,
        ownership,
        merchant,
        category,
        amount: amountInput.valueAsNumber * (expense.checked ? -1 : 1),
        isTransfer: category === "Internal Transfer" || category === "Savings & Investing"
      });
      saveState();
      document.getElementById("txModal").close();
      renderAll();
      showToast("Transaction added.");
    });
    document.getElementById("txLedgerBody").addEventListener("change", (e) => {
      const sel = e.target.closest("[data-tx-cat]");
      if (!sel) return;
      const tx = state.transactions.find((t) => t.id === sel.dataset.txCat);
      if (tx) {
        delete tx.manualInclusion;
        tx.category = sel.value;
        tx.catSource = "learned";
        tx.isTransfer = tx.category === "Internal Transfer" || tx.category === "Savings & Investing";
        learnRuleFromEdit(tx.merchant, tx.category);
        saveState();
        renderAll();
        showToast(`Updated & learned rule for "${cleanMerchantLocal(tx.merchant)}" → ${tx.category}`);
      }
    });
    document.getElementById("txLedgerBody").addEventListener("click", (e) => {
      const ownBtn = e.target.closest("[data-tx-own]");
      if (ownBtn) {
        const tx = state.transactions.find((t) => t.id === ownBtn.dataset.txOwn);
        if (tx) {
          tx.ownership = getTxOwnership(tx) === "shared" ? "personal" : "shared";
          saveState();
          renderAll();
          showToast(`Tagged transaction as ${tx.ownership === "shared" ? "Shared" : "Personal"}.`);
        }
        return;
      }
      const trBtn = e.target.closest("[data-tx-transfer]");
      if (trBtn) {
        const tx = state.transactions.find((t) => t.id === trBtn.dataset.txTransfer);
        if (tx) {
          tx.isTransfer = !isExcluded(tx);
          tx.manualInclusion = true;
          saveState();
          renderAll();
        }
        return;
      }
      const delBtn = e.target.closest("[data-del-tx]");
      if (delBtn && !window.confirm("Remove this transaction?")) return;
      if (delBtn) {
        state.transactions = state.transactions.filter((t) => t.id !== delBtn.dataset.delTx);
        saveState();
        renderAll();
      }
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushCloudSyncOnExit();
  });
  window.addEventListener("pagehide", flushCloudSyncOnExit);

  document.addEventListener("DOMContentLoaded", () => {
    populateSelects();
    bindEvents();
    renderAll();
    checkEdgeStatus();
  });
})();
