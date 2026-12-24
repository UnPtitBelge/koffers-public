(function () {
  "use strict";

  const STORAGE_KEY = "koffers_state_v2";
  const Situation = window.KoffersSituation;

  // English is the source text. Stored values such as categories stay in English.
  const LANG = localStorage.getItem("koffers_lang") ||
    (typeof navigator !== "undefined" && (navigator.language || "").match(/^(fr|nl)\b/i)?.[1].toLowerCase()) || "en";
  const LOCALE = { fr: "fr-BE", nl: "nl-BE" }[LANG] || "en-GB";
  const TEXTS = { fr: window.KOFFERS_FR, nl: window.KOFFERS_NL }[LANG] || {};
  // Use it as a function or as a template tag. Values become {0}, {1}… in the lookup key.
  function L(text, ...values) {
    const key = Array.isArray(text) ? text.reduce((all, part, i) => all + `{${i - 1}}` + part) : String(text);
    const found = Object.hasOwn(TEXTS, key) ? TEXTS[key] : key;
    return Array.isArray(text) ? found.replace(/\{(\d)\}/g, (_, i) => {
      const value = String(values[i]);
      // One or two decimals only: "1.430" is a grouped Dutch count.
      return LANG !== "en" && /^-?\d+\.\d{1,2}$/.test(value) ? value.replace(".", ",") : value;
    }) : found;
  }

  function translatePage() {
    if (LANG === "en") return;
    document.documentElement.lang = LANG;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, text = node.data.trim().replace(/\s+/g, " ");
      if (text && L(text) !== text) node.data = node.data.replace(/\S[\s\S]*\S|\S/, () => L(text));
    }
    for (const el of document.querySelectorAll("[placeholder],[aria-label],[title]")) {
      for (const name of ["placeholder", "aria-label", "title"]) {
        if (el.hasAttribute(name)) el.setAttribute(name, L(el.getAttribute(name)));
      }
    }
    if (LANG === "nl") for (const link of document.querySelectorAll("[data-href-nl]")) link.href = link.dataset.hrefNl;
  }
  const GUIDE_STEPS = ["welcome", "income", "amounts", "essentials", "accounts", "split", "goal", "limits", "start"];
  const CATEGORIES = [
    "Income", "Salary", "Self-employment", "Student Paycheck",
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
    "Insurance",
    "Travel",
    "Taxes & Fines",
    "Other",
    "Savings & Investing",
    "Business expenses",
    "Internal Transfer"
  ];

  // Money kept or gone to the business: never personal spending.
  const EXCLUDED_CATEGORIES = ["Internal Transfer", "Savings & Investing", "Business expenses"];

  // Never proposed for an expense: income, money kept, and the absence of a category.
  const NOT_SPENDING = [
    "Income", "Salary", "Self-employment", "Student Paycheck", "Allowance / Support",
    ...EXCLUDED_CATEGORIES
  ];
  const allCategories = () => [...CATEGORIES, ...state.categories];

  const ESSENTIAL_CATS = new Set([
    "Kot / Housing",
    "Utilities & Telecom",
    "Groceries",
    "Transportation",
    "Study & Books",
    "Healthcare",
    "Insurance"
  ]);

  // Names an own category may have had for what is now built in.
  const ADOPTED_NAMES = {
    "Insurance": ["insurance", "insurances", "assurance", "assurances", "verzekering", "verzekeringen"],
    "Business expenses": ["business expenses", "business costs", "professional costs", "frais professionnels", "frais pro", "beroepskosten"],
    // The label shown before the student word was dropped from the French and Dutch display.
    "Kot / Housing": ["kot / logement", "kot / wonen"]
  };
  const builtinFor = (name) => Object.keys(ADOPTED_NAMES).find((builtin) => ADOPTED_NAMES[builtin].includes(name.toLowerCase()));

  // Moves what such an own category holds to the built-in one, without touching `raw`.
  function adoptBuiltins(raw) {
    const old = new Map(Situation.cleanCategories(raw.categories).map((name) => [name, builtinFor(name)]).filter(([, builtin]) => builtin));
    if (!old.size) return raw;
    const rename = (entry) => old.has(entry?.category) ? { ...entry, category: old.get(entry.category) } : entry;
    // What the user marked Counted or Excluded by hand stays so.
    const renameTransaction = (tx) => EXCLUDED_CATEGORIES.includes(old.get(tx?.category)) && !tx.manualInclusion
      ? { ...rename(tx), isTransfer: true } : rename(tx);
    const moveLimit = (limits) => {
      const moved = { ...limits };
      for (const [name, builtin] of old) {
        if (name === "Insurance" || !Object.hasOwn(moved, name)) continue;
        // The user's own limit wins, but an empty one does not erase a built-in limit. What is not spending takes none.
        if (!NOT_SPENDING.includes(builtin) && (Number(moved[name]) > 0 || !(Number(moved[builtin]) > 0))) moved[builtin] = moved[name];
        delete moved[name];
      }
      return moved;
    };
    const budget = raw.budget && { ...raw.budget, envelopes: moveLimit(raw.budget.envelopes) };
    if (budget?.limitsByScope) {
      budget.limitsByScope = Object.fromEntries(Object.entries(budget.limitsByScope).map(([scope, limits]) => [scope, moveLimit(limits)]));
    }
    return {
      ...raw,
      budget,
      categories: Situation.cleanCategories(raw.categories).filter((name) => !old.has(name)),
      transactions: Array.isArray(raw.transactions) ? raw.transactions.map(renameTransaction) : raw.transactions,
      rules: Array.isArray(raw.rules) ? raw.rules.map(rename) : raw.rules,
      refusals: Situation.cleanRefusals(raw.refusals).map(rename)
    };
  }

  const BELGIAN_BANKS = [
    { name: "KBC", aspsp: "KBC", type: L("Retail Bank"), auth: "KBC Mobile / itsme®" },
    { name: "CBC", aspsp: "CBC", type: L("Retail Bank"), auth: "CBC Mobile / itsme®" },
    { name: "KBC Brussels", aspsp: "KBC Brussels", type: L("Retail Bank"), auth: "KBC Brussels Mobile" },
    { name: "BNP Paribas Fortis", aspsp: "BNP Paribas Fortis", type: L("Retail Bank"), auth: "itsme® / Card Reader" },
    { name: "Belfius", aspsp: "Belfius", type: L("Retail Bank"), auth: "Belfius Mobile / itsme®" },
    { name: "ING Belgium", aspsp: "ING", type: L("Retail Bank"), auth: "ING Banking / itsme®" },
    { name: "Argenta", aspsp: "Argenta", type: L("Retail & Savings"), auth: "Argenta App / itsme®" },
    { name: "Crelan", aspsp: "Crelan", type: L("Cooperative Bank"), auth: "Crelan Sign / itsme®" },
    { name: "Keytrade Bank", aspsp: "Keytrade Bank", type: L("Bank & Broker"), auth: "Keytrade ID / itsme®" },
    { name: "Beobank", aspsp: "Beobank", type: L("Retail & Cards"), auth: "Beobank Mobile" },
    { name: "vdk bank", aspsp: "vdk bank", type: L("Ethical Bank"), auth: "itsme®" },
    { name: "Wise (BE)", aspsp: "Wise", type: L("Multi-Currency"), auth: "Wise App" },
    { name: "Bolero", aspsp: "Bolero", type: L("Belgian ETF Broker"), auth: "CSV / Manual Holdings" },
    { name: "DEGIRO", aspsp: "DEGIRO", type: L("European Broker"), auth: "CSV / Manual Holdings" },
    { name: "Curvo", aspsp: "Curvo", type: L("Belgian Index App"), auth: "Manual Holdings" }
  ];

  function createEmptyState() {
    return {
      version: 2,
      updatedAt: 0,
      // First-launch guide: "new", "started", "later" (closed on purpose) or "hidden".
      guide: "new",
      // Where to resume a guide left halfway, or empty.
      guideStep: "",
      // The "Are you studying?" card on Overview was answered or put aside.
      studiesAsked: false,
      // Sending unknown merchant names to outside services is opt-in.
      merchantLookup: false,
      // Category names the user accepted, next to the built-in ones.
      categories: [],
      // Categories refused for a merchant in the suggestions.
      refusals: [],
      // Recommendation history, kept only with permission.
      advice: Situation.cleanAdvice(),
      accounts: [],
      holdings: [],
      portfolioMeta: {
        ytdStartValue: 0,
        ytdNetContributions: 0,
        ytdDividends: 0,
        targetAllocation: { Equities: 85, Bonds: 10, Cash: 5, Alternatives: 0 }
      },
      budget: {
        studies: "unspecified",
        tracking: "off",
        studentHours: 0,
        salary: 0,
        independent: 0,
        hourlyRate: 0,
        hoursMonth: 0,
        fixedSupport: 0,
        survivalBaseline: 0,
        sweepBufferPct: 45,
        sweepInvestPct: 30,
        sweepAsidePct: 0,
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
        },
        ...Situation.cleanSituation()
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
  let charts = { netWorth: null, proj: null };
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
    raw = adoptBuiltins(raw);
    const categories = Situation.cleanCategories(raw.categories, CATEGORIES);
    const migrated = {
      ...base,
      ...raw,
      version: 2,
      updatedAt: Number(raw.updatedAt) || 0,
      guide: raw.guide || (hasMeaningfulState(raw) ? "hidden" : "new"),
      guideStep: GUIDE_STEPS.includes(raw.guideStep) ? raw.guideStep : "",
      categories,
      advice: Situation.cleanAdvice(raw.advice, [...CATEGORIES, ...categories]),
      refusals: Situation.cleanRefusals(raw.refusals),
      portfolioMeta: { ...base.portfolioMeta, ...(raw.portfolioMeta || {}) },
      budget: {
        ...base.budget,
        // Keep the old hours tracker for existing hourly plans without inferring student status.
        tracking: raw.budget?.hoursMonth || raw.budget?.hoursYtdPrior ? "hourly" : "off",
        ...(raw.budget || {}),
        ...Situation.cleanSituation(raw.budget),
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
    for (const name of categories) migrated.budget.envelopes[name] ??= 0;
    // Now held in budget.goals.
    delete migrated.budget.goal;
    return migrated;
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
    renderAccount();
  }

  function hasMeaningfulBudget(b) {
    if (!b) return false;
    const keys = ["salary", "independent", "studentHours", "hourlyRate", "hoursMonth", "fixedSupport", "survivalBaseline", "bufferBalance", "hoursYtdPrior", "incomeDay"];
    if (keys.some((k) => Number(b[k]) > 0)) return true;
    if (b.shifts?.length || b.subscriptions?.length || b.officialHours || b.hoursOpening || b.selfEmployedCosts) return true;
    if (b.usualPurchases?.length || b.setAside) return true;
    // cleanGoals also sees the single goal of a vault not yet migrated.
    if (b.periods?.length || Situation.cleanGoals(b).length) return true;
    if (b.household?.members?.length || b.household?.essentialsCents > 0 || b.household?.reserveCents > 0) return true;
    if (Object.keys(b.leanShares || {}).length) return true;
    return Object.values(b.envelopes || {}).some(v => Number(v) > 0) ||
      Object.values(b.limitsByScope || {}).some(limits => Object.values(limits).some(v => Number(v) > 0));
  }

  function hasMeaningfulState(s) {
    if (!s) return false;
    return (
      (s.accounts && s.accounts.length > 0) ||
      (s.holdings && s.holdings.length > 0) ||
      (s.transactions && s.transactions.length > 0) ||
      s.categories?.length > 0 ||
      s.refusals?.length > 0 ||
      hasMeaningfulBudget(s.budget)
    );
  }

  // ---------- ENCRYPTED ONLINE VAULT ----------
  // Once turned on, the Worker only receives { version: 3, format, salt, iv, ciphertext }.
  // The passphrase is never stored. This browser keeps a key that scripts cannot export.
  const VAULT_FORMAT = "koffers-vault-v1";
  const VAULT_FLAG = "koffers_vault_encrypted";
  const MIN_VAULT_PASSPHRASE = 12;
  let bankSessions = null; // null until the server has answered, false when it could not
  let vaultKey = null; // { key, salt }
  let locked = null; // { revision, envelope } while this browser cannot open the online vault

  // A separate entry, so another open tab learns about it before its next upload.
  const vaultEncrypted = () => localStorage.getItem(VAULT_FLAG) === "1";

  // A hosted instance serves several people and never receives readable data.
  const needsEncryption = () => Boolean(edgeStatus.ok && edgeStatus.hosted && edgeStatus.kvEnabled && base) &&
    !locked && !conflict && !vaultEncrypted();

  function setVaultEncrypted(on) {
    if (on) localStorage.setItem(VAULT_FLAG, "1");
    else {
      localStorage.removeItem(VAULT_FLAG);
      vaultKey = null;
      void keyStore("readwrite", store => store.delete("vault"));
    }
  }

  // Without IndexedDB the key lives in memory and the passphrase is asked again after a reload.
  function keyStore(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("koffers", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("keys");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("keys", mode);
        const request = action(tx.objectStore("keys"));
        tx.oncomplete = () => { open.result.close(); resolve(request.result); };
        tx.onabort = () => { open.result.close(); reject(tx.error); };
      };
    }).catch(() => null);
  }

  async function deriveVaultKey(passphrase, salt) {
    return { salt, key: await deriveAesKey(passphrase.normalize("NFC"), fromBase64(salt), BACKUP_FORMAT) };
  }

  async function rememberVaultKey(entry) {
    vaultKey = entry;
    await keyStore("readwrite", store => store.put(entry, "vault"));
  }

  async function sealVault(snapshot, { key, salt }) {
    // Read the state before the first await, so later edits cannot slip in half-way.
    const plain = new TextEncoder().encode(JSON.stringify(snapshot));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(VAULT_FORMAT) }, key, plain);
    return { version: 3, format: VAULT_FORMAT, salt, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(cipher)) };
  }

  async function openVault(envelope, { key }) {
    if (envelope.format !== VAULT_FORMAT) throw new Error("Unsupported vault format");
    const plain = await crypto.subtle.decrypt({
      name: "AES-GCM", iv: fromBase64(envelope.iv), additionalData: new TextEncoder().encode(VAULT_FORMAT)
    }, key, fromBase64(envelope.ciphertext));
    const opened = JSON.parse(new TextDecoder().decode(plain));
    if (opened.version !== 2) throw new Error("Unsupported vault version");
    return opened;
  }

  async function openWithSavedKey(envelope) {
    if (vaultKey?.salt !== envelope.salt) vaultKey = await keyStore("readonly", store => store.get("vault"));
    if (vaultKey?.salt !== envelope.salt) return null;
    return openVault(envelope, vaultKey).catch(() => null);
  }

  function lockVault(revision, envelope) {
    locked = { revision, envelope };
    clearTimeout(syncTimer);
    setSyncButtonStatus(L("Unlock vault"));
    renderVaultStatus();
  }

  async function reconcileNow(interactive) {
    syncInFlight = true;
    try {
      await reconcileVault(interactive);
    } finally {
      syncInFlight = false;
    }
    if (syncDirty) scheduleCloudSync();
  }

  async function unlockVault(passphrase) {
    const target = locked;
    if (!target || syncInFlight) return false;
    const entry = await deriveVaultKey(passphrase, target.envelope.salt);
    try {
      await openVault(target.envelope, entry);
    } catch {
      return false;
    }
    await rememberVaultKey(entry);
    setVaultEncrypted(true);
    locked = null;
    await reconcileNow(true).catch(() => setSyncButtonStatus(L("Retry Sync")));
    return true;
  }

  async function enableVault(passphrase) {
    if (passphrase.normalize("NFC").length < MIN_VAULT_PASSPHRASE) return false;
    // On a hosted instance the first upload is already encrypted, so edits may still be waiting.
    const waiting = () => syncDirty && !edgeStatus.hosted;
    if (!base || conflict || waiting()) await syncVaultToCloud(false);
    if (!edgeStatus.kvEnabled || !base || conflict || waiting() || syncInFlight || locked || vaultEncrypted()) return false;
    syncInFlight = true;
    const sent = editNumber;
    try {
      await rememberVaultKey(await deriveVaultKey(passphrase, toBase64(crypto.getRandomValues(new Uint8Array(16)))));
      if (await putVault(state, { seal: true })) {
        setVaultEncrypted(true);
        syncDirty = sent !== editNumber;
        persistLocal();
        setSyncButtonStatus(L("Synced ✓"));
      } else if (edgeStatus.hosted) await reconcileVault(); // Another browser may have chosen first.
    } catch {
      // The write may have arrived even when its answer did not. Ask the server.
      await reconcileVault().catch(() => setSyncButtonStatus(L("Retry Sync")));
    } finally {
      syncInFlight = false;
    }
    if (syncDirty) scheduleCloudSync();
    renderVaultStatus();
    return vaultEncrypted();
  }

  function renderVaultStatus() {
    const box = document.getElementById("vaultEncryption");
    if (!box) return;
    box.hidden = !edgeStatus.ok || !edgeStatus.kvEnabled;
    document.getElementById("vaultStatus").textContent = locked
      ? L("Encrypted. This browser needs your passphrase before it can sync.")
      : vaultEncrypted() ? L("On. The stored copy can only be read with your passphrase.")
      : L("Off. Your Cloudflare account can read the stored copy.");
    const button = document.getElementById("openVaultDialog");
    button.textContent = locked ? L("Unlock vault") : vaultEncrypted() ? L("Change passphrase") : L("Encrypt online vault");
  }

  // Returns "changed", "unchanged" or "unconfirmed" once a write was tried.
  // "short", "same", "wrong" and "unsynced" mean that nothing was sent.
  async function changeVaultPassphrase(current, next) {
    [current, next] = [current, next].map(p => p.normalize("NFC"));
    if (next.length < MIN_VAULT_PASSPHRASE) return "short";
    if (next === current) return "same";
    if (syncDirty) await syncVaultToCloud(true);
    if (!edgeStatus.ok || !edgeStatus.kvEnabled || !vaultEncrypted() || !base || conflict || locked || syncDirty || syncInFlight) return "unsynced";
    syncInFlight = true;
    const sent = editNumber;
    const readOnline = async () => {
      const res = await fetch("/api/vault", { cache: "no-store" });
      if (!res.ok) throw new Error("Vault read failed");
      return res.json();
    };
    const finish = async entry => {
      await rememberVaultKey(entry);
      syncDirty = sent !== editNumber;
      persistLocal();
      setSyncButtonStatus(L("Synced ✓"));
      return "changed";
    };
    try {
      const online = await readOnline().catch(() => null);
      const envelope = online?.data?.state;
      if (online?.revision !== base || envelope?.version !== 3) return "unsynced";
      // Check the passphrase against the stored copy, not only against this browser's key.
      try {
        await openVault(envelope, await deriveVaultKey(current, envelope.salt));
      } catch {
        return "wrong";
      }
      const entry = await deriveVaultKey(next, toBase64(crypto.getRandomValues(new Uint8Array(16))));
      try {
        return await putVault(state, { seal: true, sealWith: entry }) ? await finish(entry) : "unchanged";
      } catch {
        // The write may have arrived even when its answer did not. Ask the server which key it holds.
        const now = await readOnline().catch(() => null);
        if (!now?.data) return "unconfirmed";
        if (now.data.state.salt !== entry.salt) return "unchanged";
        base = now.revision;
        return await finish(entry);
      }
    } finally {
      syncInFlight = false;
      if (syncDirty) scheduleCloudSync();
      renderVaultStatus();
    }
  }

  let vaultMode = "enable"; // "enable", "start", "unlock" or "change". "start" cannot be skipped.

  function openVaultDialog() {
    const el = id => document.getElementById(id);
    if (el("vaultDialog").open) return;
    vaultMode = locked ? "unlock" : vaultEncrypted() ? "change" : edgeStatus.hosted ? "start" : "enable";
    const creating = vaultMode === "enable" || vaultMode === "start";
    el("vaultForm").reset();
    el("vaultError").textContent = "";
    const [title, intro, submit] = {
      unlock: [L("Unlock your online vault"), L("Enter the passphrase you chose. This browser will remember the key, not the passphrase."), L("Unlock")],
      change: [L("Change your vault passphrase"), L("Your online vault is encrypted again with the new passphrase. Your data does not change."), L("Change")],
      start: [L("Protect your data"), L("Choose a passphrase of at least 12 characters. Several unrelated words work well. Your data is encrypted in this browser before it goes online."), L("Continue")],
      enable: [L("Encrypt your online vault"), L("Choose a passphrase of at least 12 characters. Several unrelated words work well. You enter it once in each browser."), L("Encrypt")]
    }[vaultMode];
    el("vaultDialogTitle").textContent = title;
    el("vaultIntro").textContent = intro;
    el("vaultSubmit").textContent = submit;
    for (const node of document.querySelectorAll("[data-vault-modes]")) {
      node.hidden = !node.dataset.vaultModes.split(" ").includes(vaultMode);
    }
    el("vaultPassLabel").textContent = vaultMode === "change" ? L("Current passphrase") : L("Vault passphrase");
    el("vaultSavedLabel").textContent = vaultMode === "start" ? L("I stored this passphrase safely.") : creating
      ? L("I downloaded a backup and stored both passphrases safely.") : L("I stored the new passphrase safely.");
    el("vaultNext").required = vaultMode === "change";
    el("vaultRepeat").required = el("vaultSaved").required = vaultMode !== "unlock";
    el("vaultPass").minLength = creating ? MIN_VAULT_PASSPHRASE : 0;
    el("vaultNext").minLength = MIN_VAULT_PASSPHRASE;
    el("vaultPass").autocomplete = creating ? "new-password" : "current-password";
    el("vaultDialog").showModal();
    el("vaultPass").focus();
  }

  async function submitVaultDialog(event) {
    event.preventDefault();
    const el = id => document.getElementById(id);
    const mode = vaultMode, passphrase = el("vaultPass").value, next = el("vaultNext").value;
    if (mode !== "unlock" && (mode === "change" ? next : passphrase) !== el("vaultRepeat").value) {
      el("vaultError").textContent = L("The two passphrases differ.");
      return;
    }
    el("vaultSubmit").disabled = true;
    el("vaultError").textContent = L("Working…");
    try {
      let error;
      if (mode === "unlock") error = await unlockVault(passphrase) ? "" : L("Wrong passphrase.");
      else if (mode === "enable" || mode === "start") error = await enableVault(passphrase) ? "" : L("Encryption could not be turned on. Sync your vault, then try again.");
      else error = {
        changed: "",
        short: L("Use at least 12 characters."),
        same: L("The new passphrase is the same as the current one."),
        wrong: L("Wrong passphrase."),
        unsynced: L("Nothing changed. Sync your vault, then try again."),
        unchanged: L("Nothing changed. Your current passphrase still works. Try again."),
        unconfirmed: L("The change was not confirmed. Keep both passphrases. Once you are back online, Koffers asks for the new one only if the change went through.")
      }[await changeVaultPassphrase(passphrase, next)];
      el("vaultError").textContent = error;
      if (error && mode === "start" && locked) {
        el("vaultDialog").close();
        openVaultDialog();
        el("vaultError").textContent = L("You already chose a passphrase in another browser. Enter that one.");
      }
      if (error) return;
      el("vaultDialog").close();
      el("vaultForm").reset();
      showToast({ unlock: L("Online vault unlocked."), enable: L("Online vault encrypted."), start: L("Online vault encrypted."), change: L("Passphrase changed. Your other browsers will ask for it.") }[mode]);
      if (mode === "start" && guideNeeded()) openGuide();
    } finally {
      el("vaultSubmit").disabled = false;
    }
  }

  // Persist the base revision with the edits, but never export it or send it
  // as part of the vault. A pending edit survives offline reloads.
  let erased = false; // Set when this browser was erased. Nothing may be saved or uploaded after that.

  function persistLocal() {
    if (erased) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...state, _sync: { base, pending: syncDirty }
    }));
  }

  function saveState() {
    if (erased) return;
    if (state.budget.usualPurchases?.length) {
      const ids = new Set(state.transactions.map(t => t.id));
      state.budget.usualPurchases = state.budget.usualPurchases.filter(id => ids.has(id));
    }
    state.updatedAt = Date.now();
    editNumber++;
    syncDirty = true;
    persistLocal();
    scheduleCloudSync();
  }

  function scheduleCloudSync() {
    if (!edgeStatus.ok || !edgeStatus.kvEnabled || !base || conflict || locked || syncInFlight || needsEncryption()) return;
    clearTimeout(syncTimer);
    setSyncButtonStatus(L("Auto-saving…"));
    syncTimer = setTimeout(() => syncVaultToCloud(true), 2000);
  }

  function flushCloudSyncOnExit() {
    if (syncDirty && base && !conflict && !locked && !needsEncryption() && edgeStatus.kvEnabled && !syncInFlight) {
      void syncVaultToCloud(true, true);
    }
  }

  function markConflict() {
    conflict = true;
    clearTimeout(syncTimer);
    setSyncButtonStatus(L("Review conflict"));
    showToast(L("Cloud and local edits differ. Export a backup before loading the cloud copy."));
  }

  async function reconcileVault(interactive = false) {
    const res = await fetch("/api/vault", { cache: "no-store" });
    if (!res.ok) throw new Error("Vault read failed");
    const { data, revision } = await res.json();
    if (!revision) throw new Error("Missing revision");
    let remote = data?.state;
    if (remote && remote.version !== 3 && edgeStatus.hosted) throw new Error("Readable vault refused");
    if (remote?.version === 3) {
      const opened = await openWithSavedKey(remote);
      if (!opened) {
        lockVault(revision, remote);
        return false;
      }
      remote = opened;
      setVaultEncrypted(true);
    } else if (remote && vaultEncrypted()) {
      // Expected after a reset in a browser without the key. Otherwise the copy was swapped.
      markConflict();
      if (!interactive || !window.confirm(
        L("The online vault is no longer encrypted. This is normal only if you reset it from another browser. Turn encryption off here and use that copy?")
      )) return false;
      setVaultEncrypted(false);
    }
    locked = null;
    if (remote && remote.version !== 2) throw new Error("Unsupported vault version");
    const identical = remote && JSON.stringify(migrateState(remote)) === JSON.stringify(state);
    const localOnly = !base && (state.updatedAt || hasMeaningfulState(state));
    const diverged = (base && revision !== base && syncDirty) || (localOnly && remote);
    if (!identical && (diverged || (base && !remote && revision !== base))) {
      markConflict();
      if (!remote && edgeStatus.hosted) {
        if (!interactive || !window.confirm(
          L("The online vault is empty. This is normal only if you reset it from another browser. Erase this browser’s copy too and start over? Cancel to keep it and export a backup first.")
        )) return false;
        state = createEmptyState();
        syncDirty = false;
        setVaultEncrypted(false);
      } else if (!interactive || !remote || !window.confirm(
        L("Replace this browser’s edits with the cloud copy? Cancel to keep local data and export an encrypted backup first.")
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
    setSyncButtonStatus(L("Sync Vault"));
    return true;
  }

  async function putVault(snapshot, { reset = false, keepalive = false, seal = vaultEncrypted(), sealWith = vaultKey } = {}) {
    if (seal && !sealWith) throw new Error("Vault locked");
    if (edgeStatus.hosted && !seal && !reset) throw new Error("Refusing to upload readable data");
    const body = JSON.stringify(seal ? await sealVault(snapshot, sealWith) : snapshot);
    const headers = { "Content-Type": "application/json", "If-Match": '"' + base + '"' };
    if (reset) headers["X-Vault-Reset"] = "1";
    const res = await fetch("/api/vault", {
      method: "PUT", headers, body, keepalive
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
      if (!silent) showToast(L("Saved locally. Cloud sync is disabled."));
      return;
    }
    if (locked && silent) return;
    syncInFlight = true;
    let saved = false;
    try {
      if (!base || conflict || locked || (vaultEncrypted() && !vaultKey) || (!silent && !syncDirty)) {
        if (!await reconcileVault(!silent)) return;
      }
      if (needsEncryption()) return setSyncButtonStatus(L("Choose a passphrase"));
      if (!syncDirty) return;
      const sent = editNumber;
      setSyncButtonStatus(L("Saving…"));
      if (!await putVault(state, { keepalive })) return;
      syncDirty = sent !== editNumber;
      persistLocal();
      saved = true;
      setSyncButtonStatus(L("Synced ✓"));
    } catch {
      setSyncButtonStatus(L("Retry Sync"));
      if (!silent) showToast(L("Sync failed. Local edits retained. Click Retry Sync to retry."));
    } finally {
      syncInFlight = false;
      if ((locked || needsEncryption()) && !silent && document.getElementById("vaultDialog")) openVaultDialog();
      // Only a new edit during a successful write warrants another upload.
      if (saved && syncDirty) scheduleCloudSync();
    }
  }

  async function resetVault() {
    if (!edgeStatus.ok || syncInFlight || (edgeStatus.kvEnabled && !locked && (!base || conflict))) {
      showToast(L("Sync or resolve the vault conflict before resetting."));
      return;
    }
    const cloud = edgeStatus.kvEnabled;
    if (!window.confirm(cloud ? L("Clear local and cloud financial data and disconnect your banks?") : L("Clear local financial data only?"))) return;
    clearTimeout(syncTimer);
    syncInFlight = true;
    const before = editNumber, previous = base;
    // Once Koffers forgets a connection, it can no longer close it.
    const banks = cloud && !edgeStatus.preview && !edgeStatus.hosted ? await closeBanks({ all: true }) : null;
    if (banks && !banks.done && !window.confirm(
      L("Some bank connections could not be closed. If you continue, Koffers forgets them but access can stay valid for up to 90 days, unless you revoke it at your bank. Reset anyway?")
    )) {
      syncInFlight = false;
      banks.unlink();
      renderAll();
      return;
    }
    if (locked) base = locked.revision;
    const blank = createEmptyState();
    blank.updatedAt = Date.now();
    try {
      // Without the key, a reset is the only way to start over. It turns encryption off.
      if (cloud && !await putVault(blank, { reset: true, seal: vaultEncrypted() && !locked })) {
        base = previous;
        return;
      }
      if (locked) {
        locked = null;
        setVaultEncrypted(false);
      }
      if (before !== editNumber) {
        // Never overwrite edits made during the request or upload them over a reset.
        base = null;
        persistLocal();
        markConflict();
        return;
      }
      state = blank;
      sessionRefusals = [];
      bankSessions = [];
      if (!cloud) base = null;
      syncDirty = false;
      localStorage.removeItem("koffers_state_v1");
      persistLocal();
      renderAll();
      if (needsEncryption() && document.getElementById("vaultDialog")) openVaultDialog();
      showToast(cloud ? L("Local and cloud vault reset.") : L("Local vault reset."));
    } catch {
      base = previous;
      setSyncButtonStatus(L("Retry Sync"));
      showToast(L("Reset could not be confirmed. Check the cloud copy before retrying."));
    } finally {
      syncInFlight = false;
    }
  }

  function fmtEUR(val) {
    const n = Number(val) || 0;
    return new Intl.NumberFormat(LANG === "nl" ? "nl-BE" : "fr-BE", { style: "currency", currency: "EUR" }).format(n);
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
      ? L`Shared ${a.sharePct || 50}%${a.sharedWith ? ` · ${a.sharedWith}` : ""}`
      : L("Personal");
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
    const label = new Date().toLocaleDateString(LOCALE, {
      timeZone: "Europe/Brussels", month: "short", day: "numeric"
    });
    state.netWorthHistory.push({ label, date: belgianDate(), scope: activeScope, value: Math.round(calcNetWorth() * 100) / 100 });
    saveState();
    renderOverview();
    showToast(L`Logged net worth snapshot (${label}).`);
  }

  function isExcluded(tx) {
    return tx.isTransfer ?? EXCLUDED_CATEGORIES.includes(tx.category);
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
        // Unlike a transfer, this money is gone: it was never income to spend.
        if (tx.category === "Business expenses") income += amt;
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
      personal: personalCount === 1 ? L`${personalCount} personal account` : L`${personalCount} personal accounts`,
      my_share: L("Personal accounts and your portion of shared accounts"),
      shared: L("Shared accounts at full value"),
      all: L("All accounts at full value")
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
        `<option value="__personal__">${L("Unlinked — Tag as Personal")}</option>` +
        `<option value="__shared__">${L("Unlinked — Tag as Shared / Joint")}</option>`;
      if (prev && [...csvSel.options].some(o => o.value === prev)) csvSel.value = prev;
      else csvSel.value = getVisibleAccounts()[0]?.id || (activeScope === "shared" ? "__shared__" : "__personal__");
    }

    if (tAcct) {
      const prev = tAcct.value;
      tAcct.innerHTML = acctOpts +
        `<option value="__personal__">${L("Manual — Personal")}</option>` +
        `<option value="__shared__">${L("Manual — Shared / Joint")}</option>`;
      if (prev && [...tAcct.options].some((o) => o.value === prev)) tAcct.value = prev;
    }

    if (txAcctFilter) {
      const prev = txAcctFilter.value;
      txAcctFilter.innerHTML =
        `<option value="ALL">${L("All accounts")}</option>` +
        `<option value="OWN:personal">${L("Personal Only")}</option>` +
        `<option value="OWN:shared">${L("Shared Only")}</option>` +
        state.accounts.map((a) => `<option value="ID:${escapeHtml(a.id)}">${escapeHtml(formatAccountLabel(a, true))}</option>`).join("");
      if (prev && [...txAcctFilter.options].some((o) => o.value === prev)) txAcctFilter.value = prev;
    }
  }

  function studentHoursUsed(b) {
    if (b.tracking === "shifts") return Situation.hoursSummary(b, belgianDate())?.used ?? null;
    if (b.studies === "notStudying" || !["hourly", "separate"].includes(b.tracking)) return null;
    const current = b.tracking === "hourly" ? b.hoursMonth : b.studentHours;
    return (Number(b.hoursYtdPrior) || 0) + (Number(current) || 0);
  }

  const fmtHours = hours => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2, useGrouping: false }).format(hours);
  const fmtDay = date => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
  // In a sentence: a shortened month ends with a dot of its own.
  const fmtLongDay = date => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
  const fmtMonth = month => new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-01T00:00:00Z"));

  const fmtMonthName = month => new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" }).format(new Date(month + "-01T00:00:00Z"));

  function workedHoursHtml(b) {
    const h = Situation.workedHours(b.shifts, Number(b.hoursMonth), belgianDate());
    if (!h) return "";
    const difference = h.averageMinutes - h.plannedMinutes;
    const payCents = Math.round(Math.round((Number(b.hourlyRate) || 0) * 100) * difference / 60);
    const pay = !payCents ? "" : payCents < 0
      ? L`At your planned hourly rate, that is ${fmtEUR(-payCents / 100)} less a month.`
      : L`At your planned hourly rate, that is ${fmtEUR(payCents / 100)} more a month.`;
    return `<p>${L`Planned: ${fmtHours(h.plannedMinutes / 60)} h a month. Worked: ${fmtHours(h.averageMinutes / 60)} h on average from ${fmtMonthName(h.months[0])} to ${fmtMonthName(h.months[2])}.`}</p>
      ${pay ? `<p class="sensitive">${pay}</p>` : ""}
      ${Math.abs(difference) * 10 >= h.plannedMinutes ? `<button class="btn btn-sm" type="button" data-review-hours>${L("Review planned hours")}</button>` : ""}`;
  }

  // Shared by Overview and Budget, so both always show the same balance.
  function hoursHtml(h) {
    const share = h.quota > 0 ? Math.min(100, h.used / h.quota * 100) : 0;
    const month = h.monthMinutes
      ? h.payCents ? L`This month: ${fmtHours(h.monthMinutes / 60)} h, about ${fmtEUR(h.payCents / 100)}` : L`This month: ${fmtHours(h.monthMinutes / 60)} h`
      : L("No shift this month");
    const notes = [];
    if (h.unpaid && h.payCents) notes.push(L("Shifts without a pay rate are left out of the estimate."));
    if (h.gap) notes.push(L`${fmtHours(Math.abs(h.gap))} h apart from your own count. Employers may have reserved hours, a shift may be missing, or the balance may be older.`);
    if (h.stale) notes.push(L("This balance is over 30 days old. Check Student@work again."));
    return `<div class="kpi-value">${L`${fmtHours(h.left)} h left`}</div>
      <div class="muted">${h.source === "official" ? L`Student@work, ${fmtDay(h.date)}` : L("By your count")}</div>
      <div class="bar-track hours-bar"><div class="bar-fill ${share >= 95 ? "over" : share >= 80 ? "warn" : ""}" style="width:${share.toFixed(1)}%"></div></div>
      <div>${L`Your entries: ${fmtHours(h.loggedMinutes / 60)} of ${fmtHours(h.quota)} h`}</div>
      <div class="sensitive">${month}</div>
      ${notes.map(note => `<p class="muted hours-note">${note}</p>`).join("")}`;
  }

  function shiftListHtml(shifts) {
    if (!shifts.length) return `<p class="muted">${L("Your shifts will appear here.")}</p>`;
    const months = new Map();
    for (const s of [...shifts].sort((a, b) => b.date.localeCompare(a.date))) {
      const month = s.date.slice(0, 7);
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(s);
    }
    return [...months].map(([month, items], index) => `<details class="shift-month" ${index ? "" : "open"}>
      <summary>${escapeHtml(fmtMonth(month))} · ${L`${fmtHours(items.reduce((sum, s) => sum + s.minutes, 0) / 60)} h`}</summary>
      ${items.map(s => `<div class="shift-row">
        <span><strong>${fmtDay(s.date)} · ${L`${fmtHours(s.minutes / 60)} h`}</strong>
          <small class="sensitive">${[s.employer, s.rate ? fmtEUR(s.rate * s.minutes / 60) : "", s.student ? "" : L("Not student work")].filter(Boolean).map(escapeHtml).join(" · ")}</small></span>
        <button class="btn btn-sm" type="button" data-shift="${escapeHtml(s.id)}">${L("Edit")}</button>
        <button class="btn btn-sm btn-danger" type="button" data-del-shift="${escapeHtml(s.id)}" aria-label="${L("Remove shift")}">×</button>
      </div>`).join("")}</details>`).join("");
  }

  // What the user's own accounts received for self-employment.
  const selfEmploymentPayments = () => state.transactions.filter(tx => tx.date && tx.amount > 0 &&
    tx.category === "Self-employment" && !isExcluded(tx) && getTxWeight(tx, "personal") > 0)
    .map(tx => ({ date: tx.date, cents: Math.round(Number(tx.amount) * 100) }));

  function selfEmployment() {
    const today = belgianDate(), year = today.slice(0, 4);
    const received = selfEmploymentPayments().filter(p => p.date.startsWith(year) && p.date <= today)
      .reduce((sum, p) => sum + p.cents, 0);
    return Situation.selfEmployedSummary(state.budget, received, today);
  }

  // ---------- SET ASIDE ----------
  // Null when self-employment is neither planned nor recently received.
  function setAsideState() {
    const today = belgianDate(), received = selfEmploymentPayments(), since = Situation.quarter(today, 1).from;
    if (!(Number(state.budget.independent) > 0) && !received.some(p => p.date >= since && p.date <= today)) return null;
    const settings = state.budget.setAside;
    if (!settings) return { summary: null };
    const account = followedAccount(settings);
    // VAT and tax are sorted in Taxes & Fines. The summary keeps only payments to the ministry.
    const paid = state.transactions.filter(tx => tx.date && tx.amount < 0 && getTxWeight(tx, "personal") > 0 &&
      (tx.category === "Taxes & Fines" || tx.category === "Business expenses" && isExcluded(tx)))
      .map(tx => ({ date: tx.date, cents: Math.round(-tx.amount * 100), payee: String(tx.merchant || ""), chosen: Boolean(account) && tx.accountId === account.id }));
    return { account, summary: Situation.setAsideSummary({ received, moved: account && accountTransfers(account), paid, settings, today }) };
  }

  function setAsideHtml({ account, summary: s }) {
    const money = cents => fmtEUR(cents / 100);
    const months = q => [fmtMonthName(q.from.slice(0, 7)), fmtMonthName(q.to.slice(0, 7))];
    let late = "";
    if (s.previous?.missingCents) {
      const [first, last] = months(s.previous);
      late = `<p class="insight-item warn sensitive">${L`Still to set aside for ${first} to ${last}: ${money(s.previous.missingCents)}`}</p>`;
    }
    const settled = [
      account && (s.movedCents || !s.paidCents) && L`${money(s.movedCents)} already set aside`,
      s.paidCents && L`${money(s.paidCents)} already paid`
    ].filter(Boolean).join(" · ");
    const figures = !s.receivedCents ? `<p>${L("Nothing received for your self-employment this quarter.")}</p>`
      : `${s.missingCents ? `<div class="kpi-value mono sensitive">${money(s.missingCents)}</div><div class="muted">${L("to set aside for this quarter")}</div>`
        : `<p><strong>${L("Everything is set aside for this quarter.")}</strong></p>`}
        <p class="sensitive">${L`${money(s.receivedCents)} received · VAT ${money(s.vatCents)} · contributions and tax ${money(s.shareCents)}`}</p>
        ${settled ? `<p class="sensitive">${settled}</p>` : ""}
        ${account ? "" : `<p class="muted">${L("Choose an account to follow what you set aside.")}</p>`}`;
    const deadlines = s.deadlines.map(d => {
      const by = fmtLongDay(d.date);
      if (d.paid) {
        const amount = `<span class="sensitive">${money(d.paid.cents)}</span>`;
        return `<p>${L`Social contributions: ${amount} paid on ${fmtLongDay(d.paid.date)}`}</p>`;
      }
      if (d.kind === "contributions") return `<p>${L`Social contributions: on your fund’s account by ${by}`}</p>`;
      const [first, last] = months(d);
      return `<p>${L`VAT for ${first} to ${last}: by ${by}`}</p>`;
    }).join("");
    return late + figures + deadlines;
  }

  // The same three fields on Overview ("ov") and in Budget ("b").
  function fillSetAsideForm(prefix) {
    const field = name => document.getElementById(prefix + name), settings = state.budget.setAside;
    const accounts = state.accounts.filter(a => a.ownership !== "shared"), select = field("AsideAccount");
    const chosen = settings ? settings.accountId : select.value;
    select.innerHTML = `<option value="">${L("No account")}</option>` +
      accounts.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(formatAccountLabel(a, true))}</option>`).join("");
    select.value = accounts.some(a => a.id === chosen) ? chosen : "";
    if (!settings) return;
    field("AsideVat").value = String(settings.vat);
    if (document.activeElement !== field("AsideShare")) field("AsideShare").value = settings.share;
  }

  function saveSetAside(prefix) {
    const field = name => document.getElementById(prefix + name), share = field("AsideShare");
    // Nothing to save until a share is typed.
    if (!String(share.value).trim()) return false;
    const settings = Situation.cleanSetAside({ vat: Number(field("AsideVat").value), share: Number(share.value), accountId: field("AsideAccount").value });
    if (!settings) {
      share.reportValidity();
      return false;
    }
    state.budget.setAside = settings;
    saveState();
    renderAll();
    return true;
  }

  const bandText = band => band === "none" ? L("Below the first threshold: no contributions would be due.")
    : band === "reduced" ? L("Past the first threshold: reduced contributions would apply to the part above it.")
      : L("Past the second threshold: contributions would be like those of a full-time self-employed person.");

  function selfEmploymentHtml(s) {
    const money = cents => fmtEUR(cents / 100);
    const main = `<div class="kpi-value sensitive">${money(s.incomeCents)}</div>
      <div class="muted">${L`Estimated income for ${s.year}`}</div>
      <div class="muted sensitive">${L`${money(s.receivedCents)} received − ${money(s.costsCents)} professional costs`}</div>`;
    if (!s.thresholds) return main + `<p>${L("Koffers does not have this year’s amounts yet.")}</p>`;
    const next = s.thresholds.find(limit => s.incomeCents < limit);
    const progress = next
      ? `<div class="bar-track hours-bar" aria-hidden="true"><div class="bar-fill ${s.incomeCents >= 0.8 * next ? "warn" : ""}" style="width:${(s.incomeCents / next * 100).toFixed(1)}%"></div></div>
        <div class="sensitive">${L`${money(next - s.incomeCents)} left before ${money(next)}`}</div>`
      : `<p>${L`The second threshold of ${money(s.thresholds[1])} is passed.`}</p>`;
    return `${main}${progress}<p class="sensitive">${bandText(s.band)}</p>
      <p class="sensitive">${L`Projected to 31 December: ${money(s.projectedCents)}`}${s.projectedBand !== s.band ? `<br>${bandText(s.projectedBand)}` : ""}</p>`;
  }

  // Only the user's own outgoing payments. Transfers between accounts are not subscriptions.
  function personalPayments() {
    return state.transactions.filter(tx => tx.date && tx.amount < 0 && tx.oneOff !== true && !isExcluded(tx) && getTxWeight(tx, "personal") > 0)
      .map(tx => ({ date: tx.date, cents: Math.round(Math.abs(Number(tx.amount)) * 100), merchant: tx.merchant || "" }));
  }

  // The user's own incoming payments. Transfers between accounts are not income.
  function incomingPayments() {
    return state.transactions.filter(tx => tx.date && tx.amount > 0 && !isExcluded(tx) && getTxWeight(tx, "personal") > 0 &&
      tx.merchant !== "Imported Transaction")
      .map(tx => ({ date: tx.date, cents: Math.round(Number(tx.amount) * 100), merchant: tx.merchant || "", category: tx.category }));
  }

  const upcomingBills = subscriptions => Situation.billForecast(subscriptions.active,
    subscriptions.toConfirm.map(c => ({ ...c, name: c.merchant })), belgianDate());

  function subscriptionState(history = spendingHistory(belgianDate(), "personal")) {
    return Situation.subscriptionSummary(state.budget, personalPayments(), [...history.recurring, ...history.varying], belgianDate());
  }

  const about = (text, estimate) => estimate ? L`about ${text}` : text;
  const perPeriod = (cents, period, estimate) =>
    about(period === "year" ? L`${fmtEUR(cents / 100)} a year` : L`${fmtEUR(cents / 100)} a month`, estimate);

  function billListHtml({ months, unreliable }) {
    const row = ({ name, cents, date, late, about: estimate }) => `<div class="sub-row">
        <span class="sensitive"><strong>${escapeHtml(name)}</strong>
          <small>${late ? L`expected around ${fmtDay(date)}, not seen yet` : L`around ${fmtDay(date)}`}</small></span>
        <strong class="sensitive">${about(fmtEUR(cents / 100), estimate)}</strong>
      </div>`;
    const list = months.some(m => m.items.length)
      ? months.map((m, index) => `<h3 class="card-label">${index ? L("Next month") : L("Rest of this month")}${m.items.length ? ` · <span class="sensitive">${about(fmtEUR(m.cents / 100), m.items.some(i => i.about))}</span>` : ""}</h3>
        ${m.items.map(row).join("") || `<p class="muted">${L("Nothing expected")}</p>`}`).join("")
      : `<p class="muted">${L("Bills appear here once a subscription has a date or a charge repeats for three months.")}</p>`;
    return list + (unreliable ? `<p class="muted">${L`Regular charges without a reliable date, not listed: ${unreliable}.`}</p>` : "");
  }

  // Shared by Overview and Budget.
  function subscriptionTotalsHtml(s) {
    if (!s.active.length) return "";
    const estimate = s.active.some(a => a.sub.variable);
    return `<div class="kpi-value sensitive">${perPeriod(s.monthlyCents, "month", estimate)}</div>
      <div class="muted sensitive">${perPeriod(s.yearlyCents, "year", estimate)}</div>
      ${s.next ? `<div class="sensitive">${L`Next: ${escapeHtml(s.next.name)}, around ${fmtDay(s.next.date)}`}</div>` : ""}`;
  }

  function subscriptionListHtml(s) {
    const button = (attribute, id, label, extra = "") => `<button class="btn btn-sm ${extra}" type="button" ${attribute}="${escapeHtml(id)}">${label}</button>`;
    const late = s.chargedAfterCancel.map(c => `<p class="insight-item warn sensitive">${L`${escapeHtml(c.name)} charged ${fmtEUR(c.cents / 100)} on ${fmtDay(c.date)}, after you cancelled it.`}</p>`).join("");
    const found = s.toConfirm.length ? `<h3 class="card-label">${L("To confirm")}</h3>` + s.toConfirm.map(c => `<div class="sub-row">
        <span class="sensitive"><strong>${escapeHtml(c.merchant)}</strong><small>${c.variable ? L`varies, about ${fmtEUR(c.cents / 100)}` : perPeriod(c.cents, "month")}</small></span>
        <div>${button("data-confirm-sub", Situation.candidateKey(c), L("Confirm"))}
        ${button("data-dismiss-sub", Situation.candidateKey(c), L("Not a subscription"))}</div>
      </div>`).join("") : "";
    const active = s.active.map(({ sub, nextDate, newCents }) => `<div class="sub-row">
        <span class="sensitive"><strong>${escapeHtml(sub.name)}</strong>
          <small>${perPeriod(sub.cents, sub.period, sub.variable)}${nextDate ? " · " + L`around ${fmtDay(nextDate)}` : ""}</small></span>
        <div>${newCents ? button("data-reprice-sub", sub.id, L`Update to ${fmtEUR(newCents / 100)}`, "sensitive") : ""}
        ${button("data-sub", sub.id, L("Edit"))}
        ${button("data-cancel-sub", sub.id, L("I cancelled it"))}</div>
      </div>`).join("");
    const ended = state.budget.subscriptions.filter(sub => sub.cancelledOn);
    const cancelled = ended.length ? `<details class="shift-month"><summary>${L`Cancelled (${ended.length})`}</summary>${ended.map(sub => `<div class="sub-row">
        <span class="sensitive"><strong>${escapeHtml(sub.name)}</strong><small>${fmtDay(sub.cancelledOn)}</small></span>
        <div>${button("data-restore-sub", sub.id, L("Restore"))}
        <button class="btn btn-sm btn-danger" type="button" data-del-sub="${escapeHtml(sub.id)}" aria-label="${L("Remove subscription")}">×</button></div>
      </div>`).join("")}</details>` : "";
    return subscriptionTotalsHtml(s) + late + found + active + cancelled ||
      `<p class="muted">${L("Add a subscription, or import statements covering three full months to find them.")}</p>`;
  }

  function incomeSources(b) {
    const cents = n => Math.round(Math.max(0, Number(n) || 0) * 100);
    return [
      [L("Salary"), cents(b.salary), "salary"],
      [L("Self-employment"), cents(b.independent), "independent"],
      [L("Hourly work"), Math.round(cents(b.hourlyRate) * Math.max(0, Number(b.hoursMonth) || 0)), "hourlyRate"],
      [L("Support or other"), cents(b.fixedSupport), "fixedSupport"]
    ].filter(([, amount]) => amount > 0);
  }

  function monthlyPlan(b = state.budget) {
    const sources = incomeSources(b);
    const totalIncome = sources.reduce((sum, [, amount]) => sum + amount, 0) / 100;
    const baseline = Number(b.survivalBaseline) || 0;

    const bufPct = Math.min(100, Math.max(0, Number(b.sweepBufferPct) || 0));
    const invPct = Math.min(100 - bufPct, Math.max(0, Number(b.sweepInvestPct) || 0));
    const asidePct = Math.min(100 - bufPct - invPct, Math.max(0, Number(b.sweepAsidePct) || 0));
    // Applied plans keep four decimals to stay exact in cents. Fields show two.
    const funPct = Math.max(0, Math.round((100 - bufPct - invPct - asidePct) * 10000) / 10000);

    if (totalIncome <= baseline) {
      const shortfall = Math.round((baseline - totalIncome) * 100) / 100;
      return {
        sources,
        totalIncome,
        baseline,
        surplus: 0,
        shortfall,
        toBaseline: totalIncome,
        toBuffer: 0,
        toInvest: 0,
        toAside: 0,
        toFun: 0,
        bufPct,
        invPct,
        asidePct,
        funPct
      };
    }

    const surplus = Math.round((totalIncome - baseline) * 100) / 100;
    const cents = Math.round(surplus * 100);
    const bufferCents = Math.round(cents * bufPct / 100);
    const allocated = Math.round(cents * (bufPct + invPct) / 100);
    const toBuffer = bufferCents / 100;
    const toInvest = (allocated - bufferCents) / 100;
    const committed = Math.round(cents * (bufPct + invPct + asidePct) / 100);
    const toAside = (committed - allocated) / 100;
    const toFun = (cents - committed) / 100;

    return {
      sources,
      totalIncome,
      baseline,
      surplus,
      shortfall: 0,
      toBaseline: baseline,
      toBuffer,
      toInvest,
      toAside,
      toFun,
      bufPct,
      invPct,
      asidePct,
      funPct
    };
  }

  // ---------- NAVIGATION ----------
  const VIEW_META = {
    overview: [L("Overview"), L("Your finances this month")],
    banks: [L("Banks"), L("Connect an account or import a statement.")],
    budget: [L("Budget"), L("Your plan and your limits.")],
    plans: [L("Plans"), L("See what changes if something does.")],
    investments: [L("Investments"), L("See where your investments could go.")],
    account: [L("My account"), L("Your session, security, backups and preferences.")],
    transactions: [L("Activity"), L("Find transactions and adjust what counts towards your budget.")]
  };

  function switchView(viewId) {
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll("button[data-view]").forEach(b => {
      const current = b.dataset.view === viewId;
      b.classList.toggle("active", current);
      if (current) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    const target = document.getElementById(`view-${viewId}`);
    if (target) target.classList.add("active");
    document.querySelector(".scope-bar").hidden = viewId === "account";
    const [t, s] = VIEW_META[viewId] || VIEW_META.overview;
    document.getElementById("pageTitle").textContent = t;
    document.getElementById("pageSubtitle").textContent = s;
    window.scrollTo(0, 0);
    document.getElementById("pageTitle").focus({ preventScroll: true });
    renderAll();
  }

  function openSection(viewId, id) {
    switchView(viewId);
    const section = document.getElementById(id);
    if (section.tagName === "DETAILS") section.open = true;
    section.querySelector("h2[tabindex], summary, input, button")?.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  }

  // ---------- STUDENT SHIFTS ----------
  const belgianYear = () => Number(belgianDate().slice(0, 4));
  const currentOpening = b => b.hoursOpening?.year === belgianYear() ? b.hoursOpening.hours : 0;

  // Keep the hours of an older tracker. Shifts already entered come with their own starting point.
  function beginShifts() {
    const b = state.budget;
    if (b.tracking === "shifts") return;
    state.budget = b.shifts.length || b.hoursOpening ? { ...b, tracking: "shifts" } : Situation.startShifts(b, studentHoursUsed(b) || 0, belgianYear());
  }

  function bindShifts() {
    const el = id => document.getElementById(id);
    let editing = null, confirmed = "";
    const notice = (id, message) => { el(id).textContent = message; el(id).hidden = !message; };
    const changed = message => { saveState(); renderAll(); showToast(message); };

    function openShift(id) {
      const b = state.budget, shift = b.shifts.find(s => s.id === id);
      const last = [...b.shifts].sort((x, y) => x.date.localeCompare(y.date)).at(-1);
      editing = shift?.id || null;
      confirmed = "";
      el("shiftModalTitle").textContent = shift ? L("Edit shift") : L("Add shift");
      el("sDate").value = shift?.date || belgianDate();
      el("sDate").max = belgianDate();
      el("sHours").value = shift ? Math.floor(shift.minutes / 60) : "";
      el("sMinutes").value = shift ? shift.minutes % 60 : "";
      el("sEmployer").value = (shift || last)?.employer || "";
      const rate = shift ? shift.rate : last ? last.rate : b.hourlyRate;
      el("sRate").value = rate ? String(rate).replace(".", LANG === "en" ? "." : ",") : "";
      el("sStudent").checked = shift ? shift.student : true;
      el("employers").innerHTML = [...new Set(b.shifts.map(s => s.employer).filter(Boolean))].map(name => `<option value="${escapeHtml(name)}"></option>`).join("");
      // Asked once, so hours worked before Koffers are neither lost nor counted twice.
      el("sOpeningField").hidden = Boolean(shift) || !Situation.asksOpening(b);
      el("sOpening").value = fmtHours(b.tracking === "shifts" ? currentOpening(b) : studentHoursUsed(b) || 0).replace(/\s/g, "");
      notice("shiftNotice", "");
      el("shiftModal").showModal();
      el("sHours").focus();
    }

    el("shiftForm").addEventListener("submit", event => {
      event.preventDefault();
      const { shift, error } = Situation.readShift({
        date: el("sDate").value, hours: el("sHours").value, minutes: el("sMinutes").value,
        employer: el("sEmployer").value, rate: el("sRate").value, student: el("sStudent").checked
      }, belgianDate());
      const opening = el("sOpeningField").hidden ? null : Situation.decimal(el("sOpening").value || "0");
      if (error || (opening === null && !el("sOpeningField").hidden)) {
        notice("shiftNotice", error === "date" ? L("Choose a date up to today.")
          : error === "duration" ? L("Enter a duration of up to 24 hours.")
            : error === "rate" ? L("Enter the hourly pay as a number, or leave it empty.") : L("Enter the hours already worked as a number."));
        return el({ date: "sDate", duration: "sHours", rate: "sRate" }[error] || "sOpening").focus();
      }
      const candidate = { id: editing || crypto.randomUUID(), ...shift }, key = JSON.stringify(shift);
      if (confirmed !== key && Situation.sameShift(state.budget.shifts, candidate)) {
        confirmed = key;
        return notice("shiftNotice", L("You already entered this shift. Save again to keep both."));
      }
      if (opening !== null) state.budget = Situation.startShifts(state.budget, opening, belgianYear());
      else beginShifts();
      state.budget.shifts = [...state.budget.shifts.filter(s => s.id !== candidate.id), candidate];
      el("shiftModal").close();
      changed(L("Shift saved."));
    });

    el("workedHours").addEventListener("click", event => {
      if (!event.target.closest("[data-review-hours]")) return;
      el("profileSettings").open = true;
      el("bHoursMonth").focus();
      el("bHoursMonth").scrollIntoView({ block: "center" });
    });

    el("balanceForm").addEventListener("submit", event => {
      event.preventDefault();
      const { balance, error } = Situation.readBalance({ remaining: el("oRemaining").value, date: el("oDate").value }, belgianDate());
      if (error) {
        notice("balanceNotice", error === "date" ? L("Choose a date up to today.") : L("Enter the hours left as a number."));
        return el(error === "date" ? "oDate" : "oRemaining").focus();
      }
      beginShifts();
      state.budget.officialHours = balance;
      el("balanceModal").close();
      changed(L("Balance saved."));
    });
    el("btnClearBalance").addEventListener("click", () => {
      state.budget.officialHours = null;
      el("balanceModal").close();
      changed(L("Balance removed. Koffers uses your own count."));
    });
    el("bHoursOpening").addEventListener("change", event => {
      const hours = Situation.decimal(event.target.value.replace(/\s/g, "") || "0");
      if (hours === null) {
        event.target.value = fmtHours(currentOpening(state.budget));
        return showToast(L("Enter the hours already worked as a number."));
      }
      state.budget.hoursOpening = hours ? { year: belgianYear(), hours } : null;
      saveState();
      renderAll();
    });
    document.addEventListener("click", event => {
      const open = event.target.closest?.("[data-shift]"), remove = event.target.closest?.("[data-del-shift]");
      if (open) return openShift(open.dataset.shift);
      if (event.target.closest?.("[data-balance]")) {
        const saved = state.budget.officialHours;
        el("oRemaining").value = "";
        el("oDate").value = el("oDate").max = belgianDate();
        el("btnClearBalance").hidden = !saved;
        notice("balanceNotice", "");
        el("balanceModal").showModal();
        return el("oRemaining").focus();
      }
      if (remove && window.confirm(L("Remove this shift?"))) {
        state.budget.shifts = state.budget.shifts.filter(s => s.id !== remove.dataset.delShift);
        changed(L("Shift removed."));
      }
    });
  }

  // ---------- CALENDAR ----------
  const fmtDate = date => new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
  const PERIOD_LABELS = { exams: L("Exams"), semester: L("Semester"), season: L("Season") };

  // This month's version of a suggested limit, or null when the calendar leaves it alone.
  function periodLimit(category, limit) {
    if (activeScope !== "personal" || ESSENTIAL_CATS.has(category)) return null;
    const { limitsPct } = Situation.periodEffect(state.budget.periods, thisMonth());
    if (limitsPct === 100) return null;
    const { names } = Situation.periodEffect(state.budget.periods.filter(p => p.limitsPct !== 100), thisMonth());
    // Zero would remove the limit.
    return { amount: Math.max(1, Math.round(limit * limitsPct / 100)), pct: limitsPct, names: names.join(", ") };
  }

  function periodLineText(periods, today) {
    const format = options => date => new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
    const long = format({ day: "numeric", month: "long" }), day = format({ day: "numeric" });
    return Situation.nearPeriods(periods, today).map(p =>
      L`${p.name} from ${p.from.slice(0, 7) === p.to.slice(0, 7) ? day(p.from) : long(p.from)} to ${long(p.to)}`).join(" · ");
  }

  function periodListHtml(periods) {
    const today = belgianDate(), sorted = [...periods].sort((a, b) => a.from.localeCompare(b.from));
    const row = p => `<div class="sub-row">
        <span><strong>${escapeHtml(p.name)}</strong>
          <small>${PERIOD_LABELS[p.kind]} · ${fmtDate(p.from)} – ${fmtDate(p.to)}</small>
          <small>${L`Hours ${p.hoursPct}% · flexible spending ${p.limitsPct}%`}</small></span>
        <div><button class="btn btn-sm" type="button" data-period="${escapeHtml(p.id)}">${L("Edit")}</button></div>
      </div>`;
    const past = sorted.filter(p => p.to < today);
    return (sorted.filter(p => p.to >= today).map(row).join("") ||
        `<p class="muted">${L("Add exams, semesters or busy seasons to see how they affect a month.")}</p>`) +
      (past.length ? `<details class="shift-month"><summary>${L`Past (${past.length})`}</summary>${past.map(row).join("")}</details>` : "");
  }

  function bindCalendar() {
    const el = id => document.getElementById(id);
    let editing = null;
    const fields = { name: "pName", from: "pFrom", to: "pTo", hours: "pHours", limits: "pLimits" };
    const errors = { name: L("Enter a name."), from: L("Enter a start date."), to: L("Enter an end date on or after the start, at most 366 days later."),
      hours: L("Enter a whole percentage from 0 to 200."), limits: L("Enter a whole percentage from 0 to 200.") };
    const changed = message => { el("periodModal").close(); saveState(); renderAll(); showToast(message); };

    el("periodForm").addEventListener("submit", event => {
      event.preventDefault();
      const { period, error } = Situation.readPeriod({
        name: el("pName").value, kind: el("pKind").value, from: el("pFrom").value, to: el("pTo").value,
        hoursPct: el("pHours").value, limitsPct: el("pLimits").value
      });
      if (error) {
        el("periodNotice").textContent = errors[error];
        el("periodNotice").hidden = false;
        return el(fields[error]).focus();
      }
      const existing = state.budget.periods.find(p => p.id === editing);
      if (existing) Object.assign(existing, period);
      else state.budget.periods.push({ id: crypto.randomUUID(), ...period });
      changed(L("Period saved."));
    });
    el("removePeriod").addEventListener("click", () => {
      if (!window.confirm(L("Remove this period?"))) return;
      state.budget.periods = state.budget.periods.filter(p => p.id !== editing);
      changed(L("Period removed."));
    });
    document.addEventListener("click", event => {
      const button = event.target.closest?.("[data-period]");
      if (!button) return;
      const period = state.budget.periods.find(p => p.id === button.dataset.period);
      editing = period?.id || null;
      el("periodModalTitle").textContent = period ? L("Edit period") : L("Add period");
      el("pName").value = period?.name || "";
      el("pKind").value = period?.kind || "exams";
      el("pFrom").value = period?.from || "";
      el("pTo").value = period?.to || "";
      el("pHours").value = period?.hoursPct ?? 100;
      el("pLimits").value = period?.limitsPct ?? 100;
      el("removePeriod").hidden = !period;
      el("periodNotice").hidden = true;
      el("periodModal").showModal();
      el("pName").focus();
    });
  }

  // ---------- SUBSCRIPTIONS ----------
  function bindSubscriptions() {
    const el = id => document.getElementById(id);
    let editing = null;
    const find = id => state.budget.subscriptions.find(s => s.id === id);
    const changed = message => { saveState(); renderAll(); showToast(message); };

    function openSubscription(id) {
      const sub = find(id);
      editing = sub?.id || null;
      el("subModalTitle").textContent = sub ? L("Edit subscription") : L("Add subscription");
      el("uName").value = sub?.name || "";
      el("uAmount").value = sub ? (sub.cents / 100).toFixed(2).replace(".", LANG === "en" ? "." : ",") : "";
      el("uPeriod").value = sub?.period || "month";
      el("uNext").value = sub?.nextDate || "";
      el("uVariable").checked = sub?.variable === true;
      el("subNotice").hidden = true;
      el("subModal").showModal();
      el("uName").focus();
    }

    el("subForm").addEventListener("submit", event => {
      event.preventDefault();
      const { subscription, error } = Situation.readSubscription({
        name: el("uName").value, amount: el("uAmount").value, period: el("uPeriod").value, nextDate: el("uNext").value,
        variable: el("uVariable").checked
      });
      if (error) {
        el("subNotice").textContent = error === "name" ? L("Enter a name.") : L("Enter an amount above zero.");
        el("subNotice").hidden = false;
        return el(error === "name" ? "uName" : "uAmount").focus();
      }
      const existing = find(editing);
      if (existing) {
        delete existing.variable;
        Object.assign(existing, subscription);
      }
      else state.budget.subscriptions.push(Situation.cleanSubscription({ id: crypto.randomUUID(), ...subscription }));
      el("subModal").close();
      changed(L("Subscription saved."));
    });

    document.addEventListener("click", event => {
      const button = event.target.closest?.("[data-sub],[data-confirm-sub],[data-dismiss-sub],[data-reprice-sub],[data-cancel-sub],[data-restore-sub],[data-del-sub]");
      if (!button) return;
      const { sub, confirmSub, dismissSub, repriceSub, cancelSub, restoreSub, delSub } = button.dataset;
      if (sub) return openSubscription(sub);
      if (confirmSub) {
        const found = subscriptionState().toConfirm.find(c => Situation.candidateKey(c) === confirmSub);
        if (!found) return;
        state.budget.subscriptions.push(Situation.cleanSubscription({
          id: crypto.randomUUID(), name: found.merchant, merchant: found.merchant, cents: found.cents, period: "month",
          variable: found.variable
        }));
        return changed(L("Subscription saved."));
      }
      if (dismissSub) {
        state.budget.dismissedCharges.push(dismissSub);
        return changed(L("This charge will not be suggested again."));
      }
      if (repriceSub) {
        const update = subscriptionState().changed.find(c => c.id === repriceSub);
        if (update) find(repriceSub).cents = update.cents;
        return changed(L("Subscription saved."));
      }
      if (cancelSub) {
        find(cancelSub).cancelledOn = belgianDate();
        return changed(L("Marked as cancelled. Koffers will tell you if it is charged again."));
      }
      if (restoreSub) {
        find(restoreSub).cancelledOn = "";
        return changed(L("Subscription saved."));
      }
      if (delSub && window.confirm(L("Remove this subscription?"))) {
        state.budget.subscriptions = state.budget.subscriptions.filter(s => s.id !== delSub);
        changed(L("Subscription removed."));
      }
    });
  }

  // ---------- HOUSEHOLD PLAN ----------
  // Shared view only. Nothing here reads or changes the personal plan.
  const householdPlan = () => Situation.householdPlan(state.budget.household);

  function renderHousehold() {
    const el = id => document.getElementById(id);
    const { members, essentialsCents, reserveCents } = state.budget.household;
    el("memberList").innerHTML = members.map(m => `<div class="sub-row">
        <span><strong class="sensitive">${escapeHtml(m.name)}</strong>
          <small><span class="sensitive">${fmtEUR(m.cents / 100)}</span>${m.variable ? " · " + L("This amount varies") : ""}</small></span>
        <div><button class="btn btn-sm" type="button" data-member="${escapeHtml(m.id)}" aria-label="${L`Edit ${escapeHtml(m.name)}`}">${L("Edit")}</button></div>
      </div>`).join("") || `<p class="muted">${L("Add what each person puts into the shared accounts each month.")}</p>`;
    for (const [id, cents] of [["householdEssentials", essentialsCents], ["householdReserve", reserveCents]]) {
      const field = el(id);
      if (document.activeElement !== field) field.value = cents ? cents / 100 : "";
    }
    const plan = householdPlan();
    el("householdSummary").hidden = !plan;
    if (!plan) return;
    el("householdTotal").textContent = fmtEUR(plan.totalIncome);
    el("householdSplit").innerHTML = allocationBreakdown([
      [L("Essentials"), plan.toBaseline], [L("Set aside"), plan.toBuffer], [L("Flexible"), plan.toFun]
    ], plan.totalIncome);
    el("householdShortfall").hidden = !plan.shortfall;
    el("householdShortfall").textContent = plan.shortfall
      ? L`Contributions are ${fmtEUR(plan.shortfall)} short of the shared essentials.` : "";
  }

  function bindHousehold() {
    const el = id => document.getElementById(id);
    let editing = null;
    const members = () => state.budget.household.members;
    const changed = message => { el("memberModal").close(); saveState(); renderAll(); showToast(message); };

    el("memberForm").addEventListener("submit", event => {
      event.preventDefault();
      // A contribution is read like a monthly subscription: a name and an amount above zero.
      const { subscription, error } = Situation.readSubscription({ name: el("mName").value, amount: el("mAmount").value, variable: el("mVariable").checked });
      if (error) {
        el("memberNotice").textContent = error === "name" ? L("Enter a name.") : L("Enter an amount above zero.");
        el("memberNotice").hidden = false;
        return el(error === "name" ? "mName" : "mAmount").focus();
      }
      const member = { name: subscription.name, cents: subscription.cents, variable: subscription.variable === true };
      const existing = members().find(m => m.id === editing);
      if (existing) Object.assign(existing, member);
      else members().push({ id: crypto.randomUUID(), ...member });
      changed(L("Contribution saved."));
    });
    el("removeMember").addEventListener("click", () => {
      if (!window.confirm(L("Remove this contribution?"))) return;
      state.budget.household.members = members().filter(m => m.id !== editing);
      changed(L("Contribution removed."));
    });
    document.addEventListener("click", event => {
      const button = event.target.closest?.("[data-member]");
      if (!button) return;
      const member = members().find(m => m.id === button.dataset.member);
      editing = member?.id || null;
      el("memberModalTitle").textContent = member ? L("Edit contribution") : L("Add contribution");
      el("mName").value = member?.name || "";
      el("mAmount").value = member ? (member.cents / 100).toFixed(2).replace(".", LANG === "en" ? "." : ",") : "";
      el("mVariable").checked = member?.variable === true;
      el("removeMember").hidden = !member;
      el("memberNotice").hidden = true;
      el("memberModal").showModal();
      el("mName").focus();
    });
    for (const [id, key] of [["householdEssentials", "essentialsCents"], ["householdReserve", "reserveCents"]]) {
      const field = el(id);
      field.addEventListener("input", () => {
        const cents = Math.round((Number(field.value) || 0) * 100);
        if (!field.validity.valid || !Number.isSafeInteger(cents)) return;
        state.budget.household[key] = cents;
        saveState();
        renderBudget();
        renderOverview();
      });
      field.addEventListener("blur", () => {
        if (field.validity.valid) return;
        field.value = state.budget.household[key] / 100 || "";
        showToast(L("Outside the allowed range. Previous value restored."));
      });
    }
  }

  // ---------- FIRST-LAUNCH GUIDE ----------
  // A new browser looks empty until the cloud copy is read. Never open the guide before that.
  function guideNeeded() {
    return edgeStatus.ok && !conflict && (!edgeStatus.kvEnabled || Boolean(base)) &&
      (state.guide === "started" ? Boolean(state.guideStep) : state.guide === "new" && !hasMeaningfulState(state));
  }

  // The guide was left halfway, or the month was never described.
  const setupUnfinished = () => Boolean(state.guideStep) || !firstSteps()[0].done;

  function firstSteps() {
    const b = state.budget;
    const limits = [b.envelopes, ...Object.values(b.limitsByScope || {})].some(set => Object.values(set).some(v => Number(v) > 0));
    return [
      { title: L("Describe your month"), detail: L("Income and essentials"), target: "income", done: b.survivalBaseline > 0 && incomeSources(b).length > 0 },
      { title: L("Add an account"), detail: L("Name and current balance"), target: "accounts", done: state.accounts.length > 0 },
      { title: L("Add transactions"), detail: L("Statement or first expense"), target: "banks", done: state.transactions.length > 0 },
      { title: L("Set a goal or a limit"), detail: L("Compare plans or cap a category"), target: "goal", done: b.goals.some(g => g.target > 0) || limits }
    ];
  }

  function renderFirstSteps() {
    const steps = firstSteps();
    const left = steps.filter(s => !s.done).length;
    const card = document.getElementById("firstSteps");
    card.hidden = state.guide === "hidden" || !left;
    if (card.hidden) return;
    document.getElementById("setupResume").hidden = !setupUnfinished();
    document.getElementById("resumeGuide").textContent = state.guideStep ? L("Continue my setup") : L("Set up my budget");
    document.getElementById("firstStepsCount").textContent = L`${steps.length - left} of ${steps.length}`;
    document.getElementById("firstStepsList").innerHTML = steps.map(s => `<li class="${s.done ? "done" : ""}">
      <button type="button" data-step-target="${s.target}"><strong>${s.title}</strong><small>${s.done ? L("Done") : s.detail}</small></button></li>`).join("");
  }

  // Reserve and investment shares. Whatever is left, minus the goal, stays free.
  const SPLITS = { balanced: [45, 30], reserve: [65, 10], free: [25, 15] };

  // Skip the questions that do not apply.
  function guideSteps(answers, budget) {
    const plan = monthlyPlan(budget), sources = Object.values(answers.sources || {});
    return GUIDE_STEPS.filter(name => name === "amounts" ? answers.studies === "studying" || sources.some(Boolean) : name === "split" ? plan.surplus > 0 : true);
  }

  // Returns a new budget and only changes what was answered. Unticked sources are cleared so they never count twice.
  function applyGuideBudget(budget, answers) {
    const amount = n => Math.max(0, Number(n) || 0);
    const next = { ...budget };
    if (answers.sources) {
      const on = answers.sources;
      const asked = answers.studies === "studying" || (on.hourlyRate && answers.studies !== "notStudying");
      const tracked = answers.trackHours && asked;
      const kept = answers.studies !== "notStudying" && (budget.tracking === "separate" || (budget.tracking === "shifts" && !asked));
      const official = tracked && Situation.decimal(answers.officialRemaining);
      Object.assign(next, {
        studies: answers.studies,
        salary: on.salary ? amount(answers.salary) : 0,
        independent: on.independent ? amount(answers.independent) : 0,
        hourlyRate: on.hourlyRate ? amount(answers.hourlyRate) : 0,
        hoursMonth: on.hourlyRate ? amount(answers.hoursMonth) : 0,
        fixedSupport: on.fixedSupport ? amount(answers.fixedSupport) : 0,
        // A tracker already in use keeps working as it is.
        tracking: tracked ? (budget.tracking === "off" ? "shifts" : budget.tracking)
          : kept ? budget.tracking : "off"
      });
      if (Number.isFinite(official)) {
        if (next.tracking !== "shifts") Object.assign(next, Situation.startShifts(next, studentHoursUsed(next) || 0, belgianYear()));
        next.officialHours = { date: belgianDate(), remaining: official };
      }
    }
    // Asked only when a source is ticked. An empty field clears the day.
    if (answers.incomeDay !== undefined && Object.values(answers.sources || {}).some(Boolean)) next.incomeDay = Situation.readDay(answers.incomeDay);
    if (answers.survivalBaseline !== undefined) next.survivalBaseline = amount(answers.survivalBaseline);
    if (answers.essentials) next.survivalBaseline = answers.essentials.reduce((sum, n) => sum + Math.round(amount(n) * 100), 0) / 100;
    if (Object.hasOwn(SPLITS, answers.split || "")) [next.sweepBufferPct, next.sweepInvestPct] = SPLITS[answers.split];
    if (answers.goal) {
      const { name, target, saved, monthly } = answers.goal, plan = monthlyPlan(next);
      const [first, ...others] = next.goals || [];
      // Only the first goal is asked for. Empty fields remove nothing.
      if (String(name || "").trim() || amount(target)) {
        next.goals = Situation.cleanGoals({ goals: [{
          ...(first || { id: crypto.randomUUID() }), name, target: amount(target),
          ...typedSaved(first, amount(saved), first?.accountId, first && goalProgressCents(first))
        }, ...others] });
      }
      if (plan.surplus > 0 && amount(monthly) !== plan.toAside) {
        next.sweepAsidePct = Math.min(100 - plan.bufPct - plan.invPct, Math.round(amount(monthly) / plan.surplus * 1e6) / 1e4);
      }
    }
    return next;
  }

  // ---------- RECOMMENDATION HISTORY ----------
  // Without permission a refusal only lasts until the page is reloaded.
  let sessionRefusals = [];
  // Entries kept after permission was withdrawn have no effect until it is given again.
  const adviceEntries = () => state.advice.allowed ? [...state.advice.entries, ...sessionRefusals] : sessionRefusals;
  const prioritySubject = idea => idea.category ? `${idea.kind}|${idea.category}` : idea.kind;
  const limitHidden = (category, amount) => Situation.adviceHides(adviceEntries(),
    { kind: "limit", subject: category, scope: activeScope, cents: Math.round(amount * 100) }, belgianDate());

  // Stores the answer when allowed. The caller saves.
  function recordAdvice(kind, subject, cents, decision, scope = activeScope, level) {
    sessionRefusals = sessionRefusals.filter(e => e.subject !== subject || e.scope !== scope);
    const entry = { id: importedRowId(), date: belgianDate(), version: Situation.ADVICE_VERSION, scope, kind, subject, cents, decision,
      ...(level && { level }) };
    if (state.advice.allowed) {
      state.advice = Situation.cleanAdvice({ allowed: true, entries: [...state.advice.entries, entry] }, allCategories());
    } else if (decision === "refused") sessionRefusals.push(entry);
    renderAccount();
  }

  function refuseAdvice(kind, subject, cents, level) {
    recordAdvice(kind, subject, cents, "refused", activeScope, level);
    if (state.advice.allowed) saveState();
    else showToast(L("Hidden for now. Allow the recommendation history in My account to remember it."));
  }

  function adviceSubjectText({ kind, subject }) {
    if (kind === "plan") {
      const plans = { safety: L("Safety"), growth: L("Growth"), economy: L("Economy"), exams: L("Exams"), goal: L("Goal") };
      return L`Plan: ${plans[subject]}`;
    }
    if (kind !== "priority") return L`Limit: ${L(subject)}`;
    const [head, category] = subject.split("|");
    if (head === "limit") return L`${L(category)} over limit`;
    if (head === "trend") return L`${L(category)} above usual`;
    return { hours: L("Student hours"), selfEmployed: L("Student self-employment"), flexible: L("Flexible budget"),
      selfEmployedMain: L("Student self-employment"), variable: L("Variable pay"), reserve: L("Reserve"), recurring: L("Recurring payments") }[head];
  }

  let adviceListHtml = "";
  function renderAdvice() {
    const { allowed, entries } = state.advice;
    document.getElementById("adviceAllowed").checked = allowed;
    document.getElementById("adviceHistory").hidden = !allowed && !entries.length;
    document.getElementById("adviceOff").hidden = allowed;
    document.getElementById("adviceCount").textContent = L`Entries: ${entries.length}`;
    document.getElementById("adviceFold").hidden = document.getElementById("adviceDelete").hidden = !entries.length;
    const html = [...entries].reverse().map(e => {
      const name = escapeHtml(adviceSubjectText(e));
      return `<div class="sub-row">
        <span><strong>${name}</strong>
          <small>${fmtDate(e.date)} · ${e.decision === "accepted" ? L("Accepted") : L("Refused")}${e.cents === null ? ""
            : ` · <span class="sensitive">${L`${fmtEUR(e.cents / 100)} a month`}</span>`}</small></span>
        <div><button class="btn btn-sm" type="button" data-advice="${escapeHtml(e.id)}" aria-label="${L`Remove ${name} from the history`}">${L("Remove")}</button></div>
      </div>`;
    }).join("");
    // Rebuilt only on change, so a sync status update does not steal the focus.
    if (html !== adviceListHtml) document.getElementById("adviceList").innerHTML = adviceListHtml = html;
  }

  function changeAdvice(advice) {
    state.advice = advice;
    saveState();
    renderAll();
    renderAccount();
    document.getElementById("adviceAllowed").focus();
  }

  // ---------- RENDER OVERVIEW ----------
  // Rank locally. Never give the model merchant labels, category names or amounts.
  function budgetIdeas(plan, stats, history, scope = activeScope) {
    const ideas = [];
    const b = state.budget;
    const add = (kind, priority, impact, title, detail, action, target, check, next, category) => {
      ideas.push({ kind, priority, impact, title, detail, action, target, check, next, category });
    };
    if (scope === "personal") {
      const essential = Math.max(plan.baseline, stats.spend - stats.discretionarySpend);
      const gap = Math.round((essential - plan.totalIncome) * 100) / 100;
      if (!plan.baseline) {
        add("setup", 5, 0, L("Complete your plan"), L("Add monthly essentials to estimate your flexible budget."),
          L("Set up budget"), "profileSettings");
      } else if (gap > 0) {
        add("shortfall", 6, gap, L("Essentials exceed planned income"),
          L`${fmtEUR(gap)} gap using the higher of planned and recorded essentials.`,
          L("Review plan"), "profileSettings",
          L("Check for missing income and one-off essential expenses before changing the plan."),
          L("Compare your next pay date with upcoming essential bills to identify a timing gap."));
      } else if (stats.discretionarySpend - plan.toFun >= 0.005) {
        const over = stats.discretionarySpend - plan.toFun;
        add("flexible", 4, over, L("Flexible budget exceeded"),
          L`${fmtEUR(stats.discretionarySpend)} spent against ${fmtEUR(plan.toFun)} planned. The difference is ${fmtEUR(over)}.`,
          L("Check limits"), "limitScenario",
          L("Check the biggest flexible purchases for transfers or incorrect categories."),
          L("Preview the remaining month with your current limits before making changes."));
      }
      const hours = studentHoursUsed(b);
      if (hours !== null && b.hoursQuota > 0 && hours >= 0.8 * b.hoursQuota) {
        const official = Situation.hoursSummary(b, belgianDate())?.source === "official" ? b.officialHours : null;
        add("hours", hours >= b.hoursQuota ? 5 : 3, 0, L("Check your student hours"),
          official ? L`${fmtHours(official.remaining)} hours left on Student@work, read on ${fmtDay(official.date)}.`
            : L`${hours} of ${Number(b.hoursQuota)} hours logged. Verify the balance with Student@work.`,
          L("View hours"), "studentTracker",
          L("Confirm that only student hours are included in this tracker."),
          L("Check upcoming shifts against the official balance before updating your income plan."));
      }
      const own = selfEmployment();
      if (own?.thresholds) {
        const money = cents => fmtEUR(cents / 100);
        const next = own.thresholds.find(limit => own.incomeCents < limit);
        const [priority, detail] = own.band !== "none"
          ? [4, L`${money(own.incomeCents)} estimated this year. ${bandText(own.band)}`]
          : own.projectedBand !== own.band
            ? [3, L`With planned income, this year could reach ${money(own.projectedCents)}, past the ${money(next)} threshold.`]
            : own.incomeCents >= 0.8 * next ? [3, L`${money(next - own.incomeCents)} left before ${money(next)}`] : [];
        // Its own kind, so a refusal at the first threshold does not hide the second.
        if (priority) add(own.band === "main" ? "selfEmployedMain" : "selfEmployed", priority, 0, L("Student self-employment"), detail, L("View estimate"), "selfEmployedCard");
      }
      if (plan.baseline > 0 && gap <= 0) {
        const scenario = flexibleScenario(leanPlan(plan), history, stats, limitsFor(scope), b.variableSources || {}, 50);
        if (scenario.variableCents && scenario.balance < 0 && scenario.balance + Math.floor(scenario.variableCents / 2) >= 0) {
          add("variable", 3, -scenario.balance / 100, L("What if variable pay halves?"),
            L`A ${fmtEUR(-scenario.balance / 100)} gap would remain with current savings commitments and spending so far.`,
            L("Test half the variable pay"), "limitScenario",
            L("Check which income sources are marked variable. Only those amounts are halved."),
            L("Compare a smaller change in hours before choosing a monthly spending limit."));
        }
        const target = plan.baseline * Number(b.targetRunwayMonths);
        const reserve = Number(b.bufferBalance) || 0;
        if (target > reserve) {
          const months = plan.toBuffer > 0 ? Math.ceil((target - reserve) / plan.toBuffer) : 0;
          add("reserve", 2, Math.min(target - reserve, plan.baseline), L("Reserve below your target"),
            L`${fmtEUR(target - reserve)} left to reach ${fmtEUR(target)}.` +
            (months ? L` About ${months} monthly deposits at ${fmtEUR(plan.toBuffer)}, assuming no withdrawals.` : L(" No monthly deposit planned.")),
            L("Check reserve"), "reserveCard",
            L("Check that the current reserve excludes money already needed for bills."),
            L("Compare the target with your essential expenses and the size of your planned deposits."));
        }
      }
    }
    const limits = limitsFor(scope);
    for (const [category, cap] of Object.entries(limits)) {
      if (!allCategories().includes(category)) continue;
      const spent = stats.byCat[category] || 0;
      const typical = history.suggestions.get(category);
      if (cap > 0 && spent - cap >= 0.005) {
        add("limit", 4, spent - cap, L`${L(category)} over limit`,
          L`${fmtEUR(spent)} spent · ${fmtEUR(spent - cap)} above your monthly limit.`,
          L("View purchases"), "activity",
          L("Check whether a single unusual purchase accounts for the excess."),
          L("Separate one-off purchases from repeat costs before revising this limit."), category);
      } else if (typical && spent >= typical.limit * 1.2 && spent - typical.limit >= 5) {
        add("trend", 2, spent - typical.limit, L`${L(category)} above usual`,
          L`${fmtEUR(spent)} already spent versus a ${fmtEUR(typical.limit)} monthly benchmark from ${typical.count} active months.`,
          L("View purchases"), "activity",
          L("Check that the comparison months contain complete statements."),
          L("Compare repeat purchases with occasional ones before changing your budget."), category);
      }
    }
    const subscriptions = scope === "personal" ? subscriptionState() : null;
    if (subscriptions?.chargedAfterCancel.length) {
      const late = subscriptions.chargedAfterCancel[0];
      add("recurring", 4, late.cents / 100, L("Still charged after cancellation"),
        L`${late.name}: ${fmtEUR(late.cents / 100)} on ${fmtDay(late.date)}.`,
        L("View subscriptions"), "subscriptionsCard",
        L("Check that the payment belongs to the cancelled subscription and not to a final bill."),
        L("Contact the company with your cancellation confirmation."));
    }
    const dismissed = new Set(state.budget.dismissedCharges);
    const pending = history.recurring.filter(r => !r.paid && !dismissed.has(Situation.chargeKey(r.merchant, r.cents)) &&
      !state.budget.subscriptions.some(s => s.cancelledOn && s.merchant.toLowerCase() === r.merchant.toLowerCase()));
    if (pending.length) {
      const amount = pending.reduce((sum, r) => sum + r.cents, 0) / 100;
      add("recurring", 2, amount, L("Check recurring payments"),
        L`${pending.length} recurring ${pending.length === 1 ? L("payment") : L("payments")} · ${fmtEUR(amount)} unmatched this month. Amounts or dates may have changed.`,
        L("View patterns"), "historyDetails",
        L("Check for a different payment amount or a delayed statement before assuming a bill is due."),
        L("Review which recurring services you still use before the next renewal."));
    }
    // Refused priorities leave before the three best are picked, so the next one takes the place.
    const entries = adviceEntries(), today = belgianDate();
    ideas.splice(0, ideas.length, ...ideas.filter(idea => !Situation.adviceHides(entries,
      { kind: "priority", subject: prioritySubject(idea), scope, urgency: idea.priority }, today)));
    if (!ideas.length) {
      add("summary", 0, 0, L("This month"), L`${fmtEUR(stats.income)} recorded income · ${fmtEUR(stats.spend)} spending in this view.`,
        L("Check activity"), "activity");
    }
    // Keep distinct topics when several categories breach their limits.
    const sorted = ideas.sort((a, b) => b.priority - a.priority || b.impact - a.impact);
    return sorted.filter((idea, i) => sorted.findIndex(other => other.kind === idea.kind) === i).slice(0, 3);
  }

  const OVERVIEW_IDS = {
    studies: "blockStudies", networth: "blockNetWorth", month: "blockMonth", history: "historyPanel", hours: "blockHours",
    aside: "blockSetAside", income: "blockNextIncome", subscriptions: "blockSubscriptions", investments: "blockInvestments", accounts: "blockAccounts",
    priorities: "blockPriorities", recent: "blockRecent"
  };

  function investedThisMonth() {
    const month = belgianDate().slice(0, 7);
    return state.transactions.filter(tx => tx.date?.startsWith(month) && tx.amount < 0 &&
      tx.category === "Savings & Investing" && getTxWeight(tx, "personal") > 0)
      .reduce((sum, tx) => sum + Math.round(-tx.amount * 100), 0) / 100;
  }

  const topCategories = stats => Object.entries(stats.byCat).sort((a, b) => b[1] - a[1]).slice(0, 3);

  // next is null when no income date is known.
  function nextIncomeHtml(next, plan, stats, subscriptions, asideCents) {
    // Money on the set-aside account is never spendable, whatever its type.
    const everyday = state.accounts.filter(a => a.type === "Checking" && a.ownership !== "shared" && a.id !== state.budget.setAside?.accountId);
    // One unknown balance could turn into a false shortage.
    const known = everyday.length > 0 && everyday.every(a => a.balance != null && Number.isFinite(Number(a.balance)));
    const flexible = plan.shortfall > 0 ? null : Math.max(0, Math.round((plan.toFun - stats.discretionarySpend) * 100));
    const u = Situation.untilIncome(next, upcomingBills(subscriptions),
      known ? everyday.reduce((sum, a) => sum + Math.round(a.balance * 100), 0) : null, flexible, belgianDate(), asideCents);
    const money = cents => `<span class="sensitive">${fmtEUR(cents / 100)}</span>`;
    const end = fmtLongDay(u.monthEnd), short = u.afterCents < 0;
    const main = short
      ? `<p class="insight-item warn"><strong>${next ? L`${money(-u.afterCents)} short on your everyday accounts before your next income.`
        : L`${money(-u.afterCents)} short on your everyday accounts for the bills expected by ${end}.`}</strong></p>`
      : u.perDayCents === null ? ""
        : u.perDayCents > 0 ? `<div class="kpi-value mono sensitive">${fmtEUR(u.perDayCents / 100)}</div>
          <div class="muted">${u.limited ? L`a day until ${end}, limited by your everyday accounts` : L`a day until ${end}`}</div>`
          : `<p><strong>${L`Nothing left to spend freely until ${end}.`}</strong></p>${u.limited ? `<div class="muted">${L("Limited by your everyday accounts.")}</div>` : ""}`;
    let arrival = "";
    if (next) {
      const name = `<span class="sensitive">${escapeHtml(next.name)}</span>`, day = fmtLongDay(next.date);
      const when = u.days === 0 ? L("today") : u.days === 1 ? L("tomorrow") : L`in ${u.days} days`;
      arrival = `<p>${next.late ? L`Income expected around ${day}, not seen yet.`
        : next.name ? L`Next income: ${name}, around ${day} (${when})` : L`Next income: ${day} (${when})`}</p>`;
    }
    const total = `<span class="sensitive">${about(fmtEUR(u.billCents / 100), u.bills.some(b => b.about))}</span>`;
    const bills = u.bills.length
      ? `<p>${next ? L`Bills expected before then: ${total} (${u.bills.length})` : L`Bills expected by ${end}: ${total} (${u.bills.length})`}<br><button class="idea-link" type="button" data-section="billsCard">${L("View upcoming bills")} ›</button></p>`
      : `<p>${next ? L("No known bill before then.") : L`No known bill by ${end}.`}</p>`;
    const reserved = Math.min(asideCents, u.afterCents);
    const after = u.afterCents === null || short ? "" : `<p>${reserved
      ? L`Everyday accounts after these bills: ${money(u.afterCents)}, of which ${money(reserved)} to set aside`
      : L`Everyday accounts after these bills: ${money(u.afterCents)}`}</p>`;
    return `${main}${arrival}${bills}${after}<p class="muted hours-note">${L("Estimates from your plan and past payments.")}</p>`;
  }

  // Sections move in the page itself, so the keyboard follows the same order as the screen.
  function renderOverviewBlocks(plan, stats) {
    const el = id => document.getElementById(id);
    const subscriptions = subscriptionState();
    const aside = activeScope === "personal" && setAsideState();
    const names = Situation.overviewBlocks(state, activeScope, {
      aside: Boolean(aside), subscriptions: subscriptions.active.length > 0 || subscriptions.toConfirm.length > 0, invests: plan.toInvest > 0,
      income: plan.sources?.length > 0
    });
    const grid = el("overviewGrid"), monthFirst = names.indexOf("month") < names.indexOf("networth");
    const wanted = names.map(name => el(OVERVIEW_IDS[name]));
    const hidden = Object.values(OVERVIEW_IDS).map(el).filter(node => !wanted.includes(node));
    if ([...wanted, ...hidden].some((node, i) => grid.children[i] !== node)) grid.append(...wanted, ...hidden);
    // The history panel keeps its own open or closed state.
    for (const node of wanted) if (node !== el("historyPanel")) node.hidden = false;
    for (const node of hidden) node.hidden = true;
    grid.classList.toggle("month-first", monthFirst);
    // An odd number of half-width blocks would leave a hole, so the month takes the whole row.
    grid.classList.toggle("odd-blocks", names.filter(n => ["month", "hours", "aside", "income", "subscriptions", "investments"].includes(n)).length % 2 === 1);
    grid.classList.toggle("with-subscriptions", !monthFirst && names.includes("subscriptions"));

    const top = topCategories(stats);
    el("ovTopCats").hidden = !monthFirst || !top.length;
    el("ovTopCats").innerHTML = top.map(([category, amount]) => `<div><span>${escapeHtml(L(category))}</span><strong>${fmtEUR(amount)}</strong></div>`).join("");
    const hours = names.includes("hours") && Situation.hoursSummary(state.budget, belgianDate());
    if (hours) el("ovHours").innerHTML = hoursHtml(hours);
    if (names.includes("aside")) {
      el("ovSetAside").innerHTML = aside.summary ? setAsideHtml(aside) : "";
      el("ovSetAsideForm").hidden = Boolean(aside.summary);
      el("ovSetAsideMore").hidden = !aside.summary;
      if (!aside.summary) fillSetAsideForm("ov");
    }
    if (names.includes("income")) {
      const next = Situation.nextIncome(incomingPayments(), state.budget.incomeDay, belgianDate());
      el("ovNextTitle").textContent = next ? L("Until your next income") : L("Until the end of the month");
      // Without a chosen account, what was already moved is unknown.
      const unsettled = aside?.account ? aside.summary.missingCents + (aside.summary.previous?.missingCents || 0) : 0;
      el("ovNextIncome").innerHTML = nextIncomeHtml(next, plan, stats, subscriptions, unsettled);
      // Self-employment has no usual day.
      el("incomeDayForm").hidden = Boolean(next) || plan.sources.every(([, , id]) => id === "independent");
    }
    if (names.includes("subscriptions")) {
      const count = subscriptions.toConfirm.length;
      el("ovSubscriptions").innerHTML = subscriptionTotalsHtml(subscriptions) + (count ? `<p>${L`${count} to confirm`}</p>` : "") ||
        `<p class="muted">${L("Add your subscriptions to see what they cost each month and year.")}</p>`;
    }
    if (names.includes("investments")) {
      el("ovInvestments").textContent = fmtEUR(calcPortfolioTotal("personal"));
      el("ovInvested").textContent = plan.toInvest > 0
        ? L`Invested this month: ${fmtEUR(investedThisMonth())} of ${fmtEUR(plan.toInvest)} planned` : L`Invested this month: ${fmtEUR(investedThisMonth())}`;
    }
  }

  let visibleIdeas = [];
  function ideaSignals(ideas) {
    return ideas.filter(i => i.check).map(i => ({
      kind: i.kind, priority: i.priority >= 4 ? "high" : "normal"
    }));
  }

  function renderIdeas(ideas) {
    visibleIdeas = ideas;
    document.getElementById("ovInsights").innerHTML = ideas.map((idea, index) =>
      `<div class="insight-item sensitive ${idea.priority >= 4 ? "warn" : ""}">
        <strong>${escapeHtml(idea.title)}</strong>
        <div>${escapeHtml(idea.detail)}</div>
        ${idea.check ? `<details><summary>${L("What to check")}</summary>${escapeHtml(idea.check)}</details>` : ""}
        <div class="idea-actions"><button class="idea-link" data-idea="${index}">${escapeHtml(idea.action)} ›</button>
          ${["shortfall", "setup", "summary"].includes(idea.kind) ? "" : `<button type="button" class="idea-link" data-refuse="${index}"
            aria-label="${state.advice.allowed ? L`Hide for 90 days: ${escapeHtml(idea.title)}` : L`Hide for now: ${escapeHtml(idea.title)}`}">${
              state.advice.allowed ? L("Hide for 90 days") : L("Hide for now")}</button>`}</div>
      </div>`).join("");
    document.getElementById("askIdeas").hidden = !edgeStatus.workersAiEnabled || edgeStatus.preview ||
      edgeStatus.authMode !== "cf-access" || !ideaSignals(ideas).length;
  }

  function renderOverview(historyData = spendingHistory()) {
    renderFirstSteps();
    const line = activeScope === "personal" ? periodLineText(state.budget.periods, belgianDate()) : "";
    document.getElementById("ovPeriod").textContent = line;
    document.getElementById("ovPeriod").hidden = !line;
    const nw = calcNetWorth();
    const cash = calcCashTotal();
    const shared = activeScope === "shared";
    const household = shared ? householdPlan() : null;
    const noPlan = shared && !household;
    const wf = shared ? household || { totalIncome: 0, baseline: 0, shortfall: 0, toFun: 0, toInvest: 0 } : monthlyPlan();
    const stats = getCurrentMonthStats();

    document.getElementById("ovNetWorth").textContent = fmtEUR(nw);

    document.getElementById("ovMonthLabel").textContent = new Intl.DateTimeFormat(LOCALE, {
      month: "short", year: "numeric", timeZone: "Europe/Brussels"
    }).format(new Date());
    const runwayMonths = wf.baseline > 0 ? cash / wf.baseline : 0;
    const runwayEl = document.getElementById("ovRunwayPill");
    if (wf.baseline > 0) {
      runwayEl.textContent = L`${runwayMonths.toFixed(1)} months of essentials`;
      runwayEl.className = `pill ${runwayMonths >= (shared ? 3 : state.budget.targetRunwayMonths) ? "pill-pos" : "pill-warn"}`;
    } else {
      runwayEl.textContent = L("Set monthly essentials in Budget");
      runwayEl.className = "pill pill-neutral";
    }
    runwayEl.hidden = noPlan;

    const safeToSpend = Math.max(0, wf.toFun - stats.discretionarySpend);

    document.getElementById("ovSafeLabel").hidden = noPlan;
    document.getElementById("ovSafeToSpend").hidden = noPlan;
    document.getElementById("ovSafeToSpend").textContent = noPlan ? "" : fmtEUR(safeToSpend);
    const progress = document.getElementById("flexProgress");
    progress.hidden = wf.toFun <= 0;
    progress.max = wf.toFun || 1;
    progress.value = Math.min(stats.discretionarySpend, progress.max);
    progress.classList.toggle("over", stats.discretionarySpend > wf.toFun);
    document.getElementById("ovSafeNote").classList.toggle("sensitive", !noPlan);
    document.getElementById("ovSafeNote").textContent = noPlan ? L("Add a household plan in Budget to see what is left.")
      : wf.shortfall > 0
      ? L`${fmtEUR(wf.shortfall)} below your monthly essentials.`
      : L`${fmtEUR(wf.toFun)} planned · ${fmtEUR(stats.discretionarySpend)} spent`;
    // Without a plan, a month below zero shows as it is.
    const planned = wf.totalIncome > 0 && wf.totalIncome > stats.income;
    document.getElementById("incomeLabel").textContent = planned ? L("Planned income") : L("Income");
    document.getElementById("incomeLink").title = planned ? L("View monthly plan") : L("View this month’s income");
    document.getElementById("excludedRow").hidden = !stats.excludedCount;
    document.getElementById("ovIncome").textContent = fmtEUR(planned ? wf.totalIncome : stats.income);
    document.getElementById("ovSpend").textContent = fmtEUR(stats.spend);
    document.getElementById("ovExcluded").textContent = L`${fmtEUR(stats.excluded)} (${stats.excludedCount} tx)`;

    // Accounts strip filtered by activeScope, with Ownership badges & inline Edit / Delete
    const visibleAccts = getVisibleAccounts(activeScope);
    const acctEl = document.getElementById("ovAccounts");
    const showPortfolioCard = activeScope !== "shared" && state.holdings.length > 0;
    if (!visibleAccts.length && !showPortfolioCard) {
      acctEl.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">${L("No accounts in this view. Add an account or change the filter above.")}</div>`;
    } else {
      const acctCards = visibleAccts.map((a) => {
        const isShared = a.ownership === "shared";
        const pct = Number(a.sharePct) || 50;
        const w = getAccountWeight(a, activeScope);
        const shownBal = (Number(a.balance) || 0) * w;
        const badge = isShared
          ? `<span class="pill pill-shared">${L`Shared · ${pct}%${a.sharedWith ? ` (${escapeHtml(a.sharedWith)})` : ""}`}</span>`
          : `<span class="pill pill-personal">${L("Personal")}</span>`;
        const subBal = a.balance != null && isShared && activeScope === "my_share"
          ? `<div class="muted mono sensitive">${L`Your ${pct}% share (Full: ${fmtEUR(a.balance)})`}</div>`
          : "";
        return `
          <div class="account-tile ${isShared ? "is-shared" : ""}">
            <div class="account-top">
              <div>
                <div class="account-bank">${escapeHtml(a.bank)} · ${escapeHtml(L(a.type))}</div>
                <div class="account-name">${escapeHtml(a.name)}</div>
              </div>
              <div style="display:flex;gap:4px;">
                <button class="btn btn-sm" data-edit-acct="${escapeHtml(a.id)}">${L("Edit")}</button>
                <button class="btn btn-sm btn-danger" aria-label="${L("Remove account")}" data-del-acct="${escapeHtml(a.id)}">×</button>
              </div>
            </div>
            <div style="margin:6px 0 8px;">${badge}</div>
            <div class="account-iban mono">${escapeHtml(a.iban || L("Manual / CSV"))}</div>
            <div class="account-bal mono sensitive">${a.balance == null ? L("Unavailable") : fmtEUR(shownBal)}</div>
            ${subBal}
          </div>
        `;
      }).join("");

      const portCard = showPortfolioCard ? `
        <div class="account-tile">
          <div class="account-bank">${L`Portfolio · ${state.holdings.length} positions`}</div>
          <div class="account-name">${L("Total Investments")}</div>
          <div style="margin:6px 0 8px;"><span class="pill pill-personal">${L("Personal")}</span></div>
          <div class="account-iban mono">${L("Holdings Value")}</div>
          <div class="account-bal mono sensitive">${fmtEUR(calcPortfolioTotal())}</div>
        </div>
      ` : "";
      acctEl.innerHTML = acctCards + portCard;
    }

    renderIdeas(budgetIdeas(wf, stats, historyData));
    renderOverviewBlocks(wf, stats);

    // Recent transactions filtered by activeScope
    const recent = [...getVisibleTransactions(activeScope)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
    document.getElementById("ovRecentTx").innerHTML = recent.length
      ? recent.map((tx) => {
          const own = getTxOwnership(tx);
          const w = getTxWeight(tx, activeScope);
          const amt = (Number(tx.amount) || 0) * w;
          const tag = own === "shared" ? `<span class="src-badge fallback">${L("Shared")}</span>` : "";
          return `
            <tr>
              <td class="mono">${escapeHtml(tx.date)}</td>
              <td><strong>${escapeHtml(tx.merchant)}</strong>${tag}</td>
              <td><span class="pill pill-neutral">${escapeHtml(L(tx.category))}</span></td>
              <td class="num mono sensitive" style="color:${amt >= 0 ? "var(--sage)" : "var(--text)"};font-weight:600;">${fmtEUR(amt)}</td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="4" class="muted">${L("No transactions in this account view yet.")}</td></tr>`;

    // Net Worth Chart
    const history = scopedHistory();
    const panel = document.getElementById("historyPanel");
    const toggle = document.getElementById("historyToggle");
    toggle.hidden = !history.length;
    if (toggle.hidden) panel.hidden = true;
    toggle.textContent = panel.hidden ? L("History") : L("Hide history");
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden && !window.Chart) {
      panel.querySelector(".chart-wrap").innerHTML = history.map(point =>
        `<div class="history-point"><span>${escapeHtml(point.label)}</span><strong>${fmtEUR(point.value)}</strong></div>`
      ).join("");
    }
    if (!panel.hidden && window.Chart) {
      const labels = [...history.map((h) => h.label), L("Now")];
      const values = [...history.map((h) => h.value), Math.round(nw * 100) / 100];
      const ctx = document.getElementById("netWorthChart").getContext("2d");
      if (charts.netWorth) charts.netWorth.destroy();
      charts.netWorth = new Chart(ctx, {
        type: "line",
        data: {
          labels,
          datasets: [{
            label: L("Net Worth (€)"),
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
          animation: false,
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

  // ---------- ACCOUNT ----------
  const LOGOUT_URL = "/cdn-cgi/access/logout"; // Served by Cloudflare Access.

  function renderAccount() {
    const user = document.getElementById("accountUser");
    if (!user) return;
    const access = edgeStatus.ok && edgeStatus.authMode === "cf-access";
    user.textContent = access ? edgeStatus.user : L("Local Dev Mode");
    document.getElementById("btnSignOut").hidden = !access;
    document.getElementById("accountSync").textContent =
      !edgeStatus.ok ? L("The server cannot be reached. Your edits stay in this browser.")
      : !edgeStatus.kvEnabled ? L("Your data is saved in this browser only.")
      : locked ? L("Encrypted. This browser needs your passphrase before it can sync.")
      : conflict ? L("Online and local edits differ. Choose Review conflict at the top.")
      : syncDirty || !base ? L("Some edits are not online yet.")
      : L("Everything is synced.");
    renderAdvice();
  }

  function signOut() {
    if (window.confirm(L("Sign out? This browser keeps a readable copy of your data. On a shared computer, choose Erase this browser instead. You will also leave other apps protected by the same Cloudflare account."))) {
      location.assign(LOGOUT_URL);
    }
  }

  // Staying signed in would download the vault again, so erasing always ends the session.
  function leaveErased() {
    erased = true;
    state = createEmptyState();
    syncDirty = false;
    vaultKey = null;
    renderAll();
    if (edgeStatus.authMode === "cf-access") location.replace(LOGOUT_URL);
    else location.reload();
  }

  const OWNER_KEY = "koffers_owner";

  async function forgetBrowser() {
    await keyStore("readwrite", store => store.delete("vault"));
    for (const key of [STORAGE_KEY, "koffers_state_v1", "koffers_scope", VAULT_FLAG, OWNER_KEY]) localStorage.removeItem(key);
  }

  // Two people can share a hosted instance and a computer. Never mix their data.
  function claimBrowser() {
    if (!edgeStatus.hosted) return true;
    const owner = localStorage.getItem(OWNER_KEY);
    if (!owner || owner === edgeStatus.user) {
      localStorage.setItem(OWNER_KEY, edgeStatus.user);
      return true;
    }
    edgeStatus.ok = false;
    if (window.confirm(L`This browser holds the data of ${owner}, but you signed in as ${edgeStatus.user}. Erase it here and continue? Edits that are not online yet would be lost. Cancel to sign out.`)) {
      erased = true;
      void forgetBrowser().then(() => location.reload());
    } else location.assign(LOGOUT_URL);
    return false;
  }

  async function eraseBrowser() {
    // Another tab can have edits that this one does not know about.
    const pending = () => syncDirty || conflict || syncInFlight || (!base && hasMeaningfulState(state)) ||
      Boolean(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")._sync?.pending);
    const refuse = () => showToast(L("Nothing was erased. This browser may hold data that is not online. Sync first, or reset the vault."));
    if (!edgeStatus.ok || !edgeStatus.kvEnabled || pending()) return refuse();
    try {
      const res = await fetch("/api/vault", { cache: "no-store" });
      const online = await res.json();
      if (!res.ok || !online.data || online.revision !== (locked?.revision || base)) return refuse();
    } catch {
      return refuse();
    }
    if (!window.confirm(L("Erase the copy and the encryption key kept in this browser, then sign out? Your online vault stays. If it is encrypted, you will need your passphrase to open it again."))) return;
    if (pending()) return refuse();
    await forgetBrowser();
    leaveErased();
  }

  // ---------- BANK CONNECTIONS ----------
  async function loadBankSessions() {
    if (!edgeStatus.kvEnabled || edgeStatus.preview || edgeStatus.hosted) return;
    const res = await fetch("/api/banking/sessions", { cache: "no-store" }).catch(() => null);
    bankSessions = res?.ok ? (await res.json()).sessions : false;
    renderBankSessions();
  }

  function renderBankSessions() {
    const unknown = bankSessions === false && edgeStatus.enableBankingEnabled;
    document.getElementById("bankSessionsCard").hidden = edgeStatus.preview || !edgeStatus.ok || !(bankSessions?.length || unknown);
    document.getElementById("bankSessions").innerHTML = unknown
      ? `<p class="muted">${L("Your bank connections could not be loaded. Reload the page to try again.")}</p>`
      : (bankSessions || []).map(s => {
        const day = new Date(s.connectedAt), since = Number.isNaN(day.getTime()) ? "" :
          L`Connected on ${new Intl.DateTimeFormat(LOCALE, { dateStyle: "long", timeZone: "Europe/Brussels" }).format(day)}`;
        return `<div class="bank-row">
          <div><strong>${escapeHtml(s.bank)}</strong><div class="muted">${escapeHtml(since)}</div></div>
          <button class="btn btn-sm" data-disconnect-bank="${escapeHtml(s.id)}" aria-label="${L`Disconnect ${escapeHtml(s.bank)}`}">${L("Disconnect")}</button>
        </div>`;
      }).join("");
  }

  // done is true only when the server confirms that every requested connection is closed.
  async function closeBanks(which) {
    const before = bankSessions || [];
    let done = false;
    try {
      const res = await fetch("/api/banking/disconnect", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(which)
      });
      const result = await res.json();
      if (Array.isArray(result.sessions)) bankSessions = result.sessions;
      done = res.ok && result.failed === 0;
    } catch { /* Not confirmed. */ }
    // An account with no connection left becomes a manual account.
    const unlink = () => {
      const open = new Set((bankSessions || []).flatMap(s => s.uids));
      const ended = new Set(before.flatMap(s => s.uids).filter(uid => !open.has(uid)));
      const unlinked = state.accounts.filter(a => a.uid && ended.has(a.uid));
      unlinked.forEach(a => { delete a.uid; });
      if (unlinked.length) saveState();
    };
    return { done, unlink };
  }

  async function disconnectBank(id) {
    const target = bankSessions?.find(s => s.id === id);
    if (!target || !window.confirm(
      L`Disconnect ${target.bank}? Koffers will no longer be able to read it. Your accounts and transactions stay here.`)) return;
    const { done, unlink } = await closeBanks({ id });
    unlink();
    renderAll();
    showToast(done ? L`${target.bank} disconnected.`
      : L`Disconnecting ${target.bank} was not confirmed. Try again, or revoke access at your bank.`);
  }

  // ---------- RENDER BELGIAN BANKS ----------
  function renderBanks() {
    const q = (document.getElementById("bankSearch").value || "").toLowerCase();
    const list = BELGIAN_BANKS.filter((b) =>
      b.name.toLowerCase().includes(q) || b.type.toLowerCase().includes(q)
    );
    renderBankSessions();
    renderAccount();
    const live = edgeStatus.enableBankingEnabled;
    document.getElementById("btnLiveSync").hidden = !live;
    document.getElementById("ebStatusText").textContent = live
      ? L("Connect a supported bank through Enable Banking, or add an account manually.")
      : L("Choose a bank to add an account manually. Live connections are off.");
    document.getElementById("bankAccounts").innerHTML = getVisibleAccounts().map(a => `
      <div class="bank-row">
        <div><strong>${escapeHtml(a.name)}</strong>
          <div class="muted">${escapeHtml(a.bank)} · ${a.ownership === "shared" ? L("Shared") : L("Personal")} · ${a.uid ? L("Linked") : L("Manual")}</div>
        </div>
        <strong class="sensitive">${a.balance == null ? L("Unavailable") : fmtEUR(a.balance)}</strong>
        <button class="btn btn-sm" data-edit-acct="${escapeHtml(a.id)}" aria-label="${L`Edit ${escapeHtml(a.name)}`}">${L("Edit")}</button>
      </div>`).join("") || `<p class="muted">${state.accounts.length
        ? L("No accounts in this view. Try All to see your other accounts.")
        : L("Add your first account to track its balance and link your statements.")}</p>`;

    document.getElementById("bankDirectory").innerHTML = list.map(b => {
      const manual = !live || b.auth.includes("Manual");
      return `<div class="bank-row">
        <div><strong>${escapeHtml(b.name)}</strong><div class="muted">${escapeHtml(L(b.type))}</div></div>
        <button class="btn btn-sm" data-connect-bank="${escapeHtml(b.aspsp)}" data-bank-label="${escapeHtml(b.name)}" data-manual="${manual}"
          aria-label="${manual ? L("Add") : L("Connect")} ${escapeHtml(b.name)}">${manual ? L("Add") : L("Connect")}</button>
      </div>`;
    }).join("") || `<p class="muted">${L("No matches. You can still add an account above.")}</p>`;
  }

  // ---------- RENDER BUDGET & HOURS ----------
  // The text list carries the same information as the decorative strip.
  function allocationBreakdown(rows, total) {
    const parts = rows.map(([label, amount]) => ({
      label: escapeHtml(L(label)), amount, share: total > 0 ? 100 * amount / total : 0
    }));
    return `<div class="mix-strip" aria-hidden="true">${parts.map(p =>
      `<span style="width:${p.share}%"></span>`).join("")}</div>
      <ul class="mix-list">${parts.map(p => `<li>
        <span>${p.label}</span><small>${L`${p.share.toFixed(1)}%`}</small>
        <strong>${fmtEUR(p.amount)}</strong>
      </li>`).join("")}</ul>`;
  }

  // Existing limits remain defaults. Overrides, including zero, belong to one view.
  function limitsFor(scope = activeScope) {
    return { ...state.budget.envelopes, ...state.budget.limitsByScope?.[scope] };
  }

  function setLimit(category, amount, scope = activeScope) {
    if (!Object.hasOwn(state.budget.envelopes, category) ||
        !Number.isFinite(amount) || amount < 0 ||
        !["personal", "my_share", "shared", "all"].includes(scope)) return false;
    const overrides = state.budget.limitsByScope || {};
    state.budget.limitsByScope = {
      ...overrides, [scope]: { ...overrides[scope], [category]: amount }
    };
    saveState();
    return true;
  }

  function spendingHistory(today = belgianDate(), scope = activeScope) {
    const end = Date.parse(today + "T00:00:00Z");
    const [year, month] = today.split("-").map(Number);
    const periods = Array.from({ length: 6 }, (_, index) =>
      new Date(Date.UTC(year, month - 2 - index, 1)).toISOString().slice(0, 7));
    const windows = [30, 90, 365].map(days => ({ days, income: 0, spent: 0, dates: new Set() }));
    const categories = new Map(Object.keys(state.budget.envelopes).map(cat => [cat, Array(6).fill(0)]));
    const repeats = new Map(), paid = new Set(), bills = new Map();
    for (const tx of state.transactions) {
      const excluded = isExcluded(tx);
      if (!tx.date || (excluded && tx.category !== "Business expenses")) continue;
      const age = (end - Date.parse(tx.date + "T00:00:00Z")) / 86400000;
      if (!Number.isInteger(age) || age < 0 || age >= 365) continue;
      const cents = Math.round(Math.abs(Number(tx.amount)) * getTxWeight(tx, scope) * 100);
      if (!Number.isSafeInteger(cents) || !cents) continue;
      for (const w of windows) {
        if (age >= w.days) continue;
        w.dates.add(tx.date);
        // As in the months: what left for the business was never income.
        if (excluded) w.income += Math.sign(tx.amount) * cents;
        else if (tx.amount > 0) w.income += cents;
        else w.spent += cents;
      }
      if (excluded) continue;
      const index = periods.indexOf(tx.date.slice(0, 7));
      // A one-off purchase is spending, but says nothing about usual months.
      if (tx.amount >= 0 || tx.oneOff === true) continue;
      const current = tx.date.slice(0, 7) === today.slice(0, 7);
      if (index < 0 && !current) continue;
      const totals = categories.get(tx.category);
      if (totals && index >= 0) totals[index] += cents;
      const merchant = String(tx.merchant || "").trim().replace(/\s+/g, " ");
      const account = tx.accountId || tx.account;
      if (index >= 3 || !account || !merchant || merchant === "Imported Transaction") continue;
      const group = [account, getTxOwnership(tx), merchant.toLowerCase()];
      const billKey = JSON.stringify(group), key = JSON.stringify([...group, cents]);
      if (!bills.has(billKey)) bills.set(billKey, { merchant, payments: [], now: [] });
      const bill = bills.get(billKey);
      if (current) { paid.add(key); bill.now.push(cents); continue; }
      bill.payments.push({ date: tx.date, cents, category: tx.category });
      if (!repeats.has(key)) repeats.set(key, { merchant, cents, counts: [0, 0, 0], dates: [] });
      repeats.get(key).counts[index]++;
      repeats.get(key).dates.push(tx.date);
    }
    const suggestions = new Map();
    for (const [cat, totals] of categories) {
      const suggestion = Situation.suggestLimit(totals);
      if (!suggestion) continue;
      const observations = totals.flatMap((cents, i) => cents ? [{ month: periods[i], cents }] : []);
      suggestions.set(cat, { ...suggestion, observations });
    }
    const recurring = [...repeats].filter(([, r]) => r.counts.every(n => n === 1))
      .map(([key, r]) => ({ ...r, paid: paid.has(key) }))
      .sort((a, b) => b.cents - a.cents);
    const varying = [...bills.values()].flatMap(({ merchant, payments, now }) => {
      const cents = Situation.variableCharge(payments, periods.slice(0, 3));
      return cents ? [{ merchant, cents, variable: true, dates: payments.map(p => p.date),
        paid: now.some(amount => Situation.nearVariable(amount, cents)) }] : [];
    });
    return { windows, suggestions, recurring, varying };
  }

  function renderHistorySummary(history) {
    const { windows, suggestions, recurring } = history;
    document.getElementById("limitGuide").textContent = suggestions.size
      ? L("Historical benchmarks reflect past purchases. Limits stay fixed until you change them.")
      : L("Suggestions need spending in a category in 3 of the last 6 closed months, including 1 of the last 2.");
    document.getElementById("spendingSummary").innerHTML = windows.map(w =>
      `<div class="history-window"><strong>${L`${w.days} days`}</strong>
        <span>${w.dates.size ? L`${fmtEUR(w.spent / 100)} spent` : L("No records")}</span>
        ${w.dates.size ? `<small>${L`${fmtEUR(w.income / 100)} income · ${fmtEUR((w.income - w.spent) / 100)} net · ${w.dates.size} active days`}</small>` : ""}
      </div>`).join("") + (recurring.length ? `<h3 class="card-label">${L("Possible monthly charges")}</h3>
        <p class="muted">${L("Same amount and merchant in each of the last three closed months.")}</p>
        ${recurring.map(r => `<div class="history-window"><span>${escapeHtml(r.merchant)} · ${r.paid ? L("Matched") : L("Check this month")}</span>
          <strong>${fmtEUR(r.cents / 100)}</strong></div>`).join("")}` : "");
  }

  // A what-if scenario never changes the income plan or the current tracker.
  function flexibleScenario(plan, history, stats, caps, variable, percent) {
    const cents = n => Math.round(Math.max(0, Number(n) || 0) * 100);
    const share = key => typeof percent === "number" ? percent : percent[key] ?? 100;
    let variableCents = 0, kept = 0;
    for (const [, amount, key] of plan.sources) {
      if (variable[key] !== true) continue;
      variableCents += amount;
      kept += amount * share(key);
    }
    // Rounding the total keeps equal shares identical to a single percentage, to the cent.
    const income = cents(plan.totalIncome) - variableCents + Math.round(kept / 100);
    const essential = Math.max(cents(plan.baseline), cents(stats.spend - stats.discretionarySpend));
    const protectedCents = cents(plan.toBuffer) + cents(plan.toInvest) + cents(plan.toAside);
    const spent = cents(stats.discretionarySpend);
    const balance = income - essential - protectedCents - spent;
    const rows = [];
    for (const [category, cap] of Object.entries(caps)) {
      if (ESSENTIAL_CATS.has(category)) continue;
      const current = cents(cap);
      const typical = cents(history.suggestions.get(category)?.limit);
      const used = cents(stats.byCat[category]);
      // An existing limit is an upper bound, even after an overspend.
      const ceiling = current || typical;
      if (!ceiling) continue;
      rows.push({ category, current, used, ceiling, room: Math.max(0, ceiling - used) });
    }
    const requested = rows.reduce((sum, row) => sum + row.room, 0);
    const available = Math.max(0, Math.min(requested, balance));
    // Cumulative rounding preserves the sum, including indivisible cents.
    let cumulative = 0, assigned = 0;
    for (const row of rows) {
      cumulative += row.room;
      const next = requested ? Math.round(available * (cumulative / requested)) : 0;
      row.proposed = Math.min(row.ceiling, row.used + next - assigned);
      assigned = next;
    }
    // Zero disables a limit in Koffers. Never apply it as a spending restriction.
    const changes = rows.filter(r => r.current !== r.proposed);
    const applicable = balance > 0 && changes.length > 0 && rows.every(r => r.proposed > 0);
    return { variableCents, income, essential, protectedCents, spent, balance, rows, changes, applicable };
  }

  // Slider values not saved yet, on top of the saved ones.
  let leanPreview = {};
  const thisMonth = () => belgianDate().slice(0, 7);
  // The calendar only gives the hourly slider its starting point. The slider stops at 100%.
  function periodShare() {
    const { hoursPct } = Situation.periodEffect(state.budget.periods, thisMonth());
    return hoursPct < 100 ? { hourlyRate: hoursPct } : {};
  }
  const leanShares = () => ({ ...periodShare(), ...state.budget.leanShares, ...leanPreview });

  // Kept goals are protected like a planned contribution when their deadlines ask for more.
  function leanPlan(plan) {
    const need = goalOutlooks(state.budget.goals, 0).reduce((sum, o) => sum + (o.goal.hold ? o.need || 0 : 0), 0);
    return need > Math.round(plan.toAside * 100) ? { ...plan, toAside: need / 100, goalCents: need } : plan;
  }

  // Shared sliders are a preview and are never saved.
  let householdShares = {}, householdSlidersHtml = "";

  // Null in the Shared view without a household plan.
  function currentScenario(history = spendingHistory(), stats = getCurrentMonthStats()) {
    const shared = activeScope === "shared";
    const plan = shared ? householdPlan() : leanPlan(monthlyPlan());
    if (!plan) return null;
    const variable = shared ? Object.fromEntries(state.budget.household.members.filter(m => m.variable).map(m => [m.id, true]))
      : state.budget.variableSources || {};
    const shares = shared ? householdShares : leanShares();
    return { plan, variable, shares, ...flexibleScenario(plan, history, stats, limitsFor(), variable, shares) };
  }

  function renderHouseholdSliders(plan, variable) {
    const box = document.getElementById("householdShares");
    const html = plan.sources.filter(([, , id]) => variable[id]).map(([name, cents, id]) => {
      const field = escapeHtml("memberShare-" + id);
      return `<div>
        <label for="${field}"><span class="sensitive">${escapeHtml(name)} · ${fmtEUR(cents / 100)}</span> <output for="${field}">100%</output></label>
        <input type="range" min="0" max="100" step="5" value="100" id="${field}" data-member-share="${escapeHtml(id)}">
      </div>`;
    }).join("");
    // Rebuilt only when the people change, so a slider being dragged stays in place.
    if (html !== householdSlidersHtml) box.innerHTML = householdSlidersHtml = html;
    for (const input of box.querySelectorAll("input")) {
      const percent = householdShares[input.dataset.memberShare] ?? 100;
      input.value = percent;
      input.parentElement.querySelector("output").textContent = percent + "%";
    }
  }

  function renderScenario(history, stats) {
    const box = document.getElementById("limitScenario");
    const shared = activeScope === "shared";
    box.hidden = !shared && activeScope !== "personal";
    document.getElementById("openLeanTest").hidden = box.hidden;
    if (box.hidden) return;
    const scenario = currentScenario(history, stats);
    document.getElementById("householdPrompt").hidden = Boolean(scenario);
    document.getElementById("scenarioBody").hidden = !scenario;
    document.getElementById("leanMonths").hidden = shared;
    document.getElementById("scenarioExplain").textContent = shared
      ? L("Essentials use the higher of your plan and actual spending. Shared money set aside stays fixed. Remaining money is shared in proportion to unused caps or historical benchmarks.")
      : L("Essentials use the higher of your plan and actual spending. Your planned reserve and investment amounts stay fixed. Remaining money is shared in proportion to unused caps or historical benchmarks.");
    document.getElementById("reviewScenario").textContent = shared ? L("Review shared limits") : L("Review personal limits");
    if (!scenario) return;
    const { plan, variable, shares, variableCents, income, essential, protectedCents, spent, balance, rows, applicable } = scenario;
    const sources = plan.sources;
    document.getElementById("variableControls").hidden = !variableCents;
    for (const key of Situation.SOURCE_KEYS) {
      const percent = shares[key] ?? 100;
      document.getElementById("share-" + key).hidden = shared || !(variable[key] === true && sources.some(([, , id]) => id === key));
      document.getElementById("leanShare-" + key).value = percent;
      document.getElementById("leanOutput-" + key).textContent = percent + "%";
    }
    document.getElementById("householdShares").hidden = !shared;
    if (shared) renderHouseholdSliders(plan, variable);
    const hourly = !shared && variable.hourlyRate && state.budget.hourlyRate > 0 && state.budget.hoursMonth > 0;
    document.getElementById("variableNote").textContent = variableCents
      ? (hourly ? L`${fmtEUR(variableCents / 100)} variable · ${Number((state.budget.hoursMonth * (shares.hourlyRate ?? 100) / 100).toFixed(2))} projected hours` : L`${fmtEUR(variableCents / 100)} variable`)
      : shared ? L("All contributions are counted. Mark a contribution as varying to test a lean month.")
        : L("All income is counted. Mark variable sources in Budget, under Edit profile, to test a lean month.");
    const fromCalendar = shared ? undefined : periodShare().hourlyRate;
    if (variable.hourlyRate === true && fromCalendar !== undefined && sources.some(([, , id]) => id === "hourlyRate") &&
        (state.budget.leanShares.hourlyRate ?? leanPreview.hourlyRate) === undefined) {
      const { names } = Situation.periodEffect(state.budget.periods.filter(p => p.hoursPct < 100), thisMonth());
      document.getElementById("variableNote").textContent += " " + L`Hourly work starts at ${fromCalendar}% because of ${names.join(", ")}.`;
    }
    const money = n => fmtEUR(n / 100);
    document.getElementById("scenarioTotals").innerHTML = [
      [L("Income counted"), income], [L("Essentials"), essential], [L("Planned contributions"), protectedCents],
      [L("Flexible spending so far"), spent], [balance < 0 ? L("Shortfall") : L("Still available"), Math.abs(balance)]
    ].map(([label, amount]) => `<div><span>${label}</span><strong>${money(amount)}</strong></div>`).join("");
    document.getElementById("scenarioTotals").classList.toggle("shortfall", balance < 0);
    const message = !plan.baseline ? (shared ? L("Enter the shared essentials first.") : L("Enter your monthly essentials first."))
      : balance < 0 ? L("This scenario cannot cover your plan and recorded spending. No changes proposed.")
      : !balance ? L("No flexible spending left in this scenario.")
      : !rows.length ? L("Set a flexible limit or add more spending history to get a proposal.")
      : rows.some(r => !r.proposed) ? L("Too little remains to set positive limits for all categories.")
      : !applicable ? L("Current limits fit this scenario. No changes needed.")
      : L("Monthly caps include spending so far. Existing caps never increase. Categories without a limit or history stay uncapped.");
    const show = plan.baseline > 0 && applicable;
    document.getElementById("scenarioNote").textContent = message;
    const goalNote = document.getElementById("scenarioGoalNote");
    goalNote.hidden = !plan.goalCents;
    goalNote.textContent = plan.goalCents ? L`Planned contributions include ${money(plan.goalCents)} for your goals.` : "";
    document.getElementById("scenarioRows").innerHTML = show ? rows.map(r =>
      `<div class="history-window"><span>${escapeHtml(L(r.category))}</span><strong>${r.current ? money(r.current) : L("No limit")} → ${money(r.proposed)}</strong></div>`
    ).join("") : "";
    document.getElementById("reviewScenario").hidden = !show;
  }

  // ---------- LEAN MONTHS ----------
  // Personal amounts in cents for each of the last 24 closed months that has a personal transaction.
  function closedMonthTotals(today = belgianDate()) {
    const current = today.slice(0, 7);
    const [year, month] = current.split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 25, 1)).toISOString().slice(0, 7);
    const months = {};
    for (const tx of state.transactions) {
      const period = Situation.isDate(tx.date) && tx.date.slice(0, 7);
      if (!period || period < first || period >= current || getTxWeight(tx, "personal") <= 0) continue;
      const t = months[period] ||= { incomeCents: 0, essentialCents: 0, flexibleCents: 0, oneOffCents: 0, records: 0 };
      t.records++;
      const cents = Math.round(Number(tx.amount) * 100) || 0;
      if (isExcluded(tx)) {
        if (tx.category === "Business expenses") t.incomeCents += cents;
        continue;
      }
      if (cents > 0) t.incomeCents += cents;
      else {
        t[ESSENTIAL_CATS.has(tx.category) ? "essentialCents" : "flexibleCents"] -= cents;
        if (tx.oneOff === true) t.oneOffCents -= cents;
      }
    }
    return months;
  }

  const incomeByMonth = months => Object.fromEntries(Object.entries(months).map(([month, t]) => [month, t.incomeCents]));

  function renderLeanMonths(income = incomeByMonth(closedMonthTotals())) {
    // A month whose transactions were removed is no longer listed, so it must not count as zero.
    const confirmed = state.budget.confirmedMonths.filter(month => Object.hasOwn(income, month));
    const result = Situation.leanMonths(income, confirmed, belgianDate());
    const monthName = new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" });
    document.getElementById("leanMonths").innerHTML = !result.enough
      ? `<p class="muted">${L`Confirm at least 6 complete months to spot lean ones (${result.confirmed} so far).`}</p>
        <button class="btn btn-sm" type="button" data-complete-months>${L("Complete months")}</button>`
      : !result.months.length ? `<p class="muted">${L("No possible lean month in your complete months.")}</p>`
      : `<h3 class="card-label">${L("Possible lean months")}</h3>` + result.months.map(({ month, cents, years, dropPct }) =>
        `<div class="history-window"><strong>${monthName.format(new Date(Date.UTC(2000, month - 1, 1)))}</strong>
          <span class="sensitive">${L`${fmtEUR(cents / 100)} on average`}</span>
          <small>${L`${dropPct}% below usual`} · ${years.length === 1 ? L`seen once, in ${years[0]}` : L`seen in ${years[0]} and ${years[1]}`}</small></div>`
      ).join("");
  }

  function renderCompleteMonths() {
    const personal = activeScope === "personal";
    document.getElementById("completeMonths").hidden = !personal;
    if (!personal) return;
    const months = closedMonthTotals(), income = incomeByMonth(months), confirmed = new Set(state.budget.confirmedMonths);
    // A ticked month of the last year stays listed without transactions, so it can be unticked.
    const lastYear = Situation.monthlySummary(months, [...confirmed], belgianDate()).completeMonths;
    document.getElementById("monthList").innerHTML = [...new Set([...Object.keys(months), ...lastYear])].sort().reverse().map(month =>
      `<label class="guide-check"><input type="checkbox" data-month="${month}" ${confirmed.has(month) ? "checked" : ""}> ${fmtMonth(month)}</label>`
    ).join("") || `<p class="muted">${L("No closed month with transactions yet.")}</p>`;
    renderLeanMonths(income);
  }

  function openCompleteMonths() {
    document.getElementById("historyDetails").open = true;
    openSection("budget", "completeMonths");
  }

  // ---------- CHECK OF THE SUGGESTIONS ----------
  // One pass over the transactions: personal monthly totals per category, without and with one-off purchases.
  function predictionCheck(today = belgianDate()) {
    const current = today.slice(0, 7), usual = {}, all = {};
    for (const category of Object.keys(state.budget.envelopes)) { usual[category] = {}; all[category] = {}; }
    for (const tx of state.transactions) {
      const month = tx.date?.slice(0, 7);
      if (!(month < current) || !(tx.amount < 0) || !Object.hasOwn(usual, tx.category) || isExcluded(tx)) continue;
      const cents = Math.round(-tx.amount * getTxWeight(tx, "personal") * 100);
      if (!Number.isSafeInteger(cents) || !cents) continue;
      all[tx.category][month] = (all[tx.category][month] || 0) + cents;
      if (tx.oneOff !== true) usual[tx.category][month] = (usual[tx.category][month] || 0) + cents;
    }
    return { ...Situation.checkPredictions(usual, state.budget.confirmedMonths, today), usual, all };
  }

  // The year is only needed when it is not this one.
  const monthText = month => month.slice(0, 4) === belgianDate().slice(0, 4) ? fmtMonthName(month) : fmtMonth(month);

  // The latest accepted limit of each category whose following month is over and complete.
  function limitOutcomes({ all }) {
    const outcomes = new Map();
    if (!state.advice.allowed) return outcomes;
    const current = belgianDate().slice(0, 7), confirmed = new Set(state.budget.confirmedMonths);
    for (const e of state.advice.entries) {
      if (e.decision !== "accepted" || e.scope !== "personal" || !["limit", "scenario"].includes(e.kind) || !all[e.subject]) continue;
      const [year, month] = e.date.split("-").map(Number);
      const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
      if (next >= current || !confirmed.has(next)) continue;
      outcomes.set(e.subject, { cents: e.cents, accepted: e.date.slice(0, 7), month: next, spent: all[e.subject][next] || 0 });
    }
    return outcomes;
  }

  function renderPredictionCheck(check) {
    const money = cents => fmtEUR(cents / 100), name = category => escapeHtml(L(category));
    const outcomes = limitOutcomes(check);
    const revisions = check.revisions.filter(r => !limitHidden(r.category, periodLimit(r.category, r.after)?.amount ?? r.after));
    const total = category => check.recent.reduce((sum, month) => sum + (check.usual[category][month] || 0), 0);
    const shown = [...new Set([...Object.keys(check.categories), ...revisions.map(r => r.category), ...outcomes.keys()])]
      .sort((a, b) => total(b) - total(a)).slice(0, 6);
    const row = text => `<div class="history-window"><span class="sensitive">${text}</span></div>`;
    const section = (title, rows) => rows.length ? `<h3 class="card-label">${title}</h3>${rows.join("")}` : "";
    const closer = { benchmark: L("The suggestion was closer."), simple: L("Repeating last month’s amount was closer."), same: L("Both were about as close.") };
    const accuracy = shown.filter(c => check.categories[c]).map(category => {
      const r = check.categories[category];
      return row(`${L`${name(category)}: off by ${money(r.benchmarkCents)} on average over ${r.months} months. Repeating last month’s amount: off by ${money(r.simpleCents)}.`} ${closer[r.better]}`);
    });
    const side = ({ month, cents }) => `${monthText(month)} (${cents === null ? L("no record") : money(cents)})`;
    const changed = shown.flatMap(category => revisions.filter(r => r.category === category)).map(r =>
      row(L`${name(r.category)}: suggested ${fmtEUR(r.before)} → ${fmtEUR(r.after)}: ${side(r.entered)} replaced ${side(r.left)}.`));
    const accepted = shown.filter(c => outcomes.has(c)).map(category => {
      const o = outcomes.get(category);
      return row(L`${name(category)}: limit ${money(o.cents)} accepted in ${monthText(o.accepted)}: ${money(o.spent)} spent in ${monthText(o.month)}.`);
    });
    const none = accuracy.length ? "" : check.missingMonths
      ? `<p class="muted">${L`Complete months still missing for a comparison: ${check.missingMonths}.`}</p>
        <button class="btn btn-sm" type="button" data-complete-months>${L("Complete months")}</button>`
      : `<p class="muted">${L("No category has enough past spending to compare yet.")}</p>`;
    document.getElementById("predictionBody").innerHTML = none + accuracy.join("") +
      section(L("Changed suggestions"), changed) + section(L("Accepted limits"), accepted);
  }

  // ---------- MONTH BY MONTH ----------
  function renderMonthly(check) {
    const personal = activeScope === "personal";
    document.getElementById("monthlyCard").hidden = !personal;
    if (!personal) return;
    renderPredictionCheck(check);
    const today = belgianDate();
    const result = Situation.monthlySummary(closedMonthTotals(today), state.budget.confirmedMonths, today);
    const netWorth = Situation.netWorthByMonth(state.netWorthHistory, "personal");
    const money = cents => fmtEUR(cents / 100);
    const names = result.completeMonths.map(fmtMonth).join(", ");
    const count = result.completeMonths.length;
    const basis = `<p class="muted">${L("Usual means the median: half of these months are higher, half are lower.")}</p>` + (count > 3
      ? `<details><summary>${L`Based on ${count} complete months`}</summary><p class="muted">${names}</p></details>`
      : `<p class="muted">${L`Based on ${count} complete months: ${names}`}</p>`);
    const estimate = (label, value, extra = "") => `<div class="history-window"><span>${label}</span>
      <strong class="sensitive">${value}</strong>${extra}</div>`;
    const { medianIncome, medianEssential, medianSaving, incomeVariation } = result;
    const estimates = !medianIncome
      ? `<p class="muted">${L("Confirm at least 3 complete months")}</p>
        <button class="btn btn-sm" type="button" data-complete-months>${L("Complete months")}</button>`
      : estimate(L("Usual income"), money(medianIncome.cents)) +
        estimate(L("Usual essentials"), money(medianEssential.cents)) +
        estimate(L("Usual saving capacity"), money(medianSaving.cents), medianSaving.savingWithoutOneOffsCents === undefined ? ""
          : `<small class="sensitive">${L`Without one-off purchases: ${money(medianSaving.savingWithoutOneOffsCents)}`}</small>`) +
        estimate(L("Income variation"), incomeVariation ? L`${incomeVariation.pct}%` : L("Not calculated"),
          `<small>${incomeVariation ? L("Gap between the highest and lowest income, compared with usual income.") : L("Usual income is zero.")}</small>`) + basis;
    const coverage = { complete: ["pill-pos", L("Complete")], partial: ["pill-warn", L("To confirm")], missing: ["pill-neutral", L("No records")] };
    const cell = (label, cents) => `<td class="num mono sensitive" data-label="${label}">${money(cents)}</td>`;
    const rows = result.months.map(r => {
      const [tone, text] = coverage[r.coverage];
      const worth = netWorth[r.month];
      return `<tr><th scope="row">${fmtMonth(r.month)} <span class="pill ${tone}">${text}</span></th>
        ${r.coverage === "missing" ? `<td colspan="3"></td>`
          : cell(L("Income"), r.incomeCents) + cell(L("Essentials"), r.essentialCents) + cell(L("Saving capacity"), r.savingCents)}
        <td class="num mono${worth === undefined ? " muted" : " sensitive"}" data-label="${L("Net worth")}">${worth === undefined ? L("Not recorded") : fmtEUR(worth)}</td></tr>`;
    });
    const table = shown => `<table class="month-table"><thead><tr>${[L("Month"), L("Income"), L("Essentials"), L("Saving capacity"), L("Net worth")]
      .map((label, i) => `<th scope="col"${i ? ' class="num"' : ""}>${label}</th>`).join("")}</tr></thead><tbody>${shown.join("")}</tbody></table>`;
    const older = rows.slice(3);
    const purchases = state.transactions.filter(tx => Situation.isDate(tx.date) && tx.amount < 0 && tx.oneOff !== true && !isExcluded(tx) && getTxWeight(tx, "personal") > 0)
      .map(tx => ({ id: tx.id, date: tx.date, category: tx.category, merchant: tx.merchant, cents: Math.round(-tx.amount * 100) }));
    const unusual = Situation.unusualPurchases(purchases, state.budget.usualPurchases, today).map(p => `<div class="sub-row">
      <span><strong class="sensitive">${escapeHtml(p.merchant)}</strong><small>${fmtDay(p.date)} · ${escapeHtml(L(p.category))} · <span class="sensitive">${money(p.cents)}</span></small></span>
      <div><button class="btn btn-sm" type="button" data-unusual-oneoff="${escapeHtml(p.id)}">${L("Mark as one-off")}</button>
        <button class="btn btn-sm" type="button" data-usual="${escapeHtml(p.id)}">${L("It is usual")}</button></div></div>`).join("");
    document.getElementById("monthlyBody").innerHTML = `${estimates}
      ${table(rows.slice(0, 3))}
      <details><summary>${L`Show ${older.length} older months`}</summary>${table(older)}</details>
      ${unusual ? `<h3 class="card-label">${L("Possible exceptional purchases")}</h3>
        <p class="muted">${L("At least €100 and three times the usual purchase in its category.")}</p>${unusual}` : ""}`;
  }

  // ---------- PLANS ----------
  // Simulate twelve months in cents from the monthly plan. Nothing here is saved.
  // Lost pay draws on the reserve; planned contributions and flexible spending continue.
  function planOutlook(plan, budget, { kind, monthly = 0, hours = 0, retained = 100 }) {
    const cents = n => Math.round(Math.max(0, Number(n) || 0) * 100);
    const moves = ["safety", "growth", "economy", "goal"].includes(kind);
    const moved = moves ? Math.min(cents(monthly), cents(plan.toFun)) : 0;
    const hourly = plan.sources.find(([, , key]) => key === "hourlyRate")?.[1] || 0;
    const loss = kind === "exams" ? Math.min(hourly, Math.round(cents(budget.hourlyRate) * Math.max(0, Number(hours) || 0))) : 0;
    const variable = budget.variableSources || {};
    const variableCents = plan.sources.reduce((sum, [, amount, key]) => sum + (variable[key] === true ? amount : 0), 0);
    const toReserve = cents(plan.toBuffer) + (kind === "safety" ? moved : 0) - cents(plan.shortfall);
    const toInvest = cents(plan.toInvest) + (kind === "growth" ? moved : 0);
    const toSaved = cents(plan.toAside) + (kind === "economy" || kind === "goal" ? moved : 0);
    let reserve = cents(budget.bufferBalance), uncovered = 0;
    const points = [];
    for (let month = 1; month <= 12; month++) {
      // Only the first simulated month is an exam month.
      const lost = month === 1 ? loss : 0;
      const exposed = variableCents - (variable.hourlyRate === true ? lost : 0);
      reserve += toReserve - lost - Math.round(exposed * (100 - retained) / 100);
      if (reserve < 0) { uncovered -= reserve; reserve = 0; }
      if ([3, 6, 12].includes(month)) {
        points.push({ month, reserve, invested: toInvest * month, saved: toSaved * month, uncovered });
      }
    }
    return { moved, loss, variableCents, flexible: cents(plan.toFun) - moved, toReserve, toInvest, toSaved, points };
  }

  // Shares are stored as percentages, so the preview shows amounts from the resulting plan.
  function planChange(kind, monthly) {
    const key = { safety: "sweepBufferPct", growth: "sweepInvestPct", economy: "sweepAsidePct", goal: "sweepAsidePct" }[kind];
    const before = monthlyPlan();
    const { moved } = planOutlook(before, state.budget, { kind, monthly });
    if (!key || !moved) return null;
    const round = n => Math.round(n * 10000) / 10000;
    const shares = { sweepBufferPct: before.bufPct, sweepInvestPct: before.invPct, sweepAsidePct: before.asidePct };
    const all = moved === Math.round(before.toFun * 100);
    shares[key] = round(shares[key] + (all ? before.funPct : Math.min(before.funPct, moved / before.surplus)));
    const after = monthlyPlan({ ...state.budget, ...shares });
    return after.toFun === before.toFun ? null : { shares, before, after, moved };
  }

  // ---------- GOALS ----------
  // The savings account a goal follows, or null once it is removed or shared.
  const followedAccount = goal => state.accounts.find(a => a.id === goal.accountId && a.ownership !== "shared") || null;

  // What the account's own records move in or out, and what the other accounts' transfers to it say.
  // A payment for the business is excluded from spending but is not a transfer.
  function accountTransfers(account) {
    const iban = normalizeIban(account.rawIban || account.iban), own = [], mirror = [];
    for (const tx of state.transactions) {
      if (getTxWeight(tx, "personal") <= 0) continue;
      const cents = Math.round(Number(tx.amount) * 100) || 0;
      const transfer = isExcluded(tx) && tx.category !== "Business expenses";
      if (tx.accountId === account.id) own.push({ date: tx.date, cents: transfer ? cents : 0 });
      else if (iban && transfer && normalizeIban(tx.counterpartyIban) === iban) mirror.push({ date: tx.date, cents });
    }
    return { own, mirror };
  }

  // The typed amount, or what the followed account's transfers make of it.
  function goalProgressCents(goal) {
    const account = goal.accountId && followedAccount(goal);
    if (!account) return Math.round(goal.saved * 100);
    const { own, mirror } = accountTransfers(account);
    return Situation.goalSaved(goal, own, mirror, belgianDate());
  }

  // A new amount or account replaces what transfers added up to, so counting restarts today.
  function typedSaved(goal, saved, accountId = "", shownCents) {
    return goal && (goal.accountId || "") === accountId && Math.round(saved * 100) === shownCents
      ? { saved: goal.saved, since: goal.since } : { saved, since: belgianDate() };
  }

  const goalOutlooks = (goals, monthlyCents) => Situation.goalsOutlook(
    goals.map(goal => ({ ...goal, saved: goalProgressCents(goal) / 100 })), monthlyCents, belgianDate()
  ).map((outlook, i) => ({ ...outlook, goal: goals[i] }));

  function goalNote(outlook, plan, waiting) {
    const { goal, target, left, months, need, met } = outlook;
    const money = n => fmtEUR(n / 100);
    if (!target) return L("Enter a goal amount to follow your progress.");
    if (!left) return L("Goal reached.");
    if (goal.by) return deadlineNote(goal.by, { left, need, met }, plan, waiting);
    return months === null ? L`${money(left)} left. Choose the Goal plan above to set money aside each month.`
      : L`${money(left)} left. About ${months} ${months === 1 ? L("month") : L("months")} with the ${fmtEUR(plan.toAside)} you set aside monthly.`;
  }

  function renderGoals(plan) {
    const rows = goalOutlooks(state.budget.goals, Math.round(plan.toAside * 100));
    const button = (action, id, label, visible) => `<button class="btn btn-sm${action === "remove" ? " btn-danger" : ""}" type="button"
      data-goal-action="${action}" data-id="${escapeHtml(id)}" aria-label="${escapeHtml(label)}">${visible}</button>`;
    let waiting = false;
    document.getElementById("goalList").innerHTML = rows.map((outlook, i) => {
      const { goal, target, saved, percent } = outlook;
      const name = goal.name || L("Goal"), account = goal.accountId && followedAccount(goal);
      const note = goalNote(outlook, plan, waiting);
      waiting ||= outlook.left > 0;
      const source = account ? L`From transfers to ${formatAccountLabel(account)}, since ${fmtDate(goal.since)}`
        : !goal.accountId ? ""
          : state.accounts.some(a => a.id === goal.accountId) ? L("The followed account is shared now, so its transfers are not counted.")
            : L("The followed account is no longer there.");
      return `<div class="goal-row">
        <div class="envelope-head"><strong class="sensitive">${escapeHtml(name)}</strong>
          <span class="mono sensitive">${target ? `${fmtEUR(saved / 100)} / ${fmtEUR(target / 100)}` : saved ? fmtEUR(saved / 100) : ""}</span></div>
        ${target ? `<div class="bar-track sensitive"><div class="bar-fill good" style="width:${percent}%"></div></div>` : ""}
        <p class="muted sensitive">${escapeHtml(note)}</p>
        ${source ? `<p class="muted sensitive">${escapeHtml(source)}</p>` : ""}
        <div class="goal-actions">${button("edit", goal.id, L`Edit ${name}`, L("Edit"))}${
          i ? button("up", goal.id, L`Move ${name} up`, L("Move up")) : ""}${
          i < rows.length - 1 ? button("down", goal.id, L`Move ${name} down`, L("Move down")) : ""}${
          button("remove", goal.id, L`Remove ${name}`, L("Remove"))}</div>
      </div>`;
    }).join("") || `<p class="muted">${L("No goal yet.")}</p>`;
    document.getElementById("addGoal").hidden = rows.length >= Situation.MAX_GOALS;
  }

  function bindGoals() {
    const el = id => document.getElementById(id);
    let editing = null, shown = 0;
    const changed = () => { saveState(); renderAll(); };
    const find = id => state.budget.goals.find(g => g.id === id);

    function open(id) {
      const goal = find(id);
      editing = goal?.id || null;
      shown = goal ? goalProgressCents(goal) : 0;
      el("goalModalTitle").textContent = goal ? L("Edit goal") : L("Add goal");
      el("goalName").value = goal?.name || "";
      el("goalTarget").value = goal?.target || "";
      el("goalSaved").value = shown ? shown / 100 : "";
      el("goalBy").value = goal?.by || "";
      el("goalHold").checked = goal?.hold === true;
      const taken = new Set(state.budget.goals.filter(g => g !== goal).map(g => g.accountId));
      el("goalAccount").innerHTML = `<option value="">${L("None, I update it myself")}</option>` + state.accounts
        .filter(a => a.ownership !== "shared" && !taken.has(a.id))
        .map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(formatAccountLabel(a))}</option>`).join("");
      el("goalAccount").value = (goal && followedAccount(goal)?.id) || "";
      el("goalNotice").hidden = true;
      el("goalModal").showModal();
      el("goalName").focus();
    }

    el("addGoal").addEventListener("click", () => open());
    el("goalForm").addEventListener("submit", event => {
      event.preventDefault();
      const fail = (message, field) => {
        el("goalNotice").textContent = message;
        el("goalNotice").hidden = false;
        el(field).focus();
      };
      const name = el("goalName").value.trim(), target = Number(el("goalTarget").value);
      const invalid = ["goalTarget", "goalSaved"].find(id => !el(id).validity.valid);
      if (invalid) return fail(L("Enter amounts of zero or more."), invalid);
      if (!name && !target) return fail(L("Enter a name or a goal amount."), "goalName");
      const goal = find(editing), accountId = el("goalAccount").value;
      const [next] = Situation.cleanGoals({ goals: [{
        id: goal?.id || crypto.randomUUID(), name, target, accountId, by: el("goalBy").value, hold: el("goalHold").checked,
        ...typedSaved(goal, Number(el("goalSaved").value), accountId, shown)
      }] });
      if (goal) state.budget.goals[state.budget.goals.indexOf(goal)] = next;
      else if (state.budget.goals.length < Situation.MAX_GOALS) state.budget.goals.push(next);
      el("goalModal").close();
      changed();
      showToast(L("Goal saved."));
    });

    el("goalList").addEventListener("click", event => {
      const button = event.target.closest("[data-goal-action]");
      if (!button) return;
      const { goalAction: action, id } = button.dataset, goals = state.budget.goals, at = goals.indexOf(find(id));
      if (at < 0) return;
      if (action === "edit") return open(id);
      if (action === "remove") {
        if (!window.confirm(L("Remove this goal?"))) return;
        goals.splice(at, 1);
        changed();
        return el("addGoal").focus();
      }
      const to = at + (action === "up" ? -1 : 1);
      if (!goals[to]) return;
      [goals[at], goals[to]] = [goals[to], goals[at]];
      changed();
      // The list was rebuilt. At either end only the opposite move is left.
      const mine = [...el("goalList").querySelectorAll("button")].filter(b => b.dataset.id === id);
      (mine.find(b => b.dataset.goalAction === action) || mine.find(b => b.dataset.goalAction === (action === "up" ? "down" : "up")))?.focus();
    });
  }

  // waiting: an unfinished goal above takes the money first.
  function deadlineNote(by, { left, need, met }, plan, waiting) {
    const money = n => fmtEUR(n / 100);
    if (need === null) return L`${money(left)} left. The date you needed it by, ${fmtDate(by)}, has passed.`;
    if (met) return L`${money(left)} left. The ${fmtEUR(plan.toAside)} you set aside monthly is enough to have it by ${fmtDate(by)}.`;
    return waiting && Math.round(plan.toAside * 100) >= need
      ? L`${money(left)} left. The goals above come first, so it is not reached by ${fmtDate(by)}.`
      : L`${money(left)} left. It takes ${money(need)} a month to have it by ${fmtDate(by)}.`;
  }

  let planHoursEdited = false;
  // Hours an exam period takes from next month, or null without one.
  function examHours() {
    const [year, month] = thisMonth().split("-").map(Number);
    const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    const exams = Situation.periodEffect(state.budget.periods.filter(p => p.kind === "exams"), next);
    if (!exams.names.length || !(state.budget.hoursMonth > 0)) return null;
    const { hoursPct } = Situation.periodEffect(state.budget.periods, next);
    return { hours: Math.max(0, Math.round(state.budget.hoursMonth * (100 - hoursPct)) / 100), hoursPct, names: exams.names.join(", ") };
  }

  let planKind = "safety";
  const PLAN_NOTES = {
    safety: L("Moves part of your flexible budget to the emergency reserve."),
    growth: L("Moves part of your flexible budget to investing. Your reserve grows as planned today."),
    economy: L("Spends less each month and keeps the difference aside."),
    exams: L("Cuts paid hours next month only. Hours return to your plan the month after. This one-off test cannot be applied."),
    goal: L("Sets money aside each month for a trip, a purchase or a project.")
  };

  function renderPlans() {
    const personal = activeScope === "personal";
    // The Shared view keeps the lean-month card; renderBudget fills it.
    document.getElementById("plansGrid").hidden = !personal && activeScope !== "shared";
    document.getElementById("sharedPlans").hidden = personal;
    for (const id of ["planForm", "planResult", "goalCard"]) document.getElementById(id).hidden = !personal;
    if (!personal) return;
    const b = state.budget;
    const plan = monthlyPlan();
    renderGoals(plan);
    const money = n => fmtEUR(n / 100);
    const kind = planKind;
    const exams = kind === "exams";
    const monthlyField = document.getElementById("planMonthly");
    const hoursField = document.getElementById("planHours");
    document.getElementById("planMonthlyField").hidden = exams;
    document.getElementById("planHoursField").hidden = !exams;
    const calendar = examHours();
    if (!planHoursEdited) hoursField.value = calendar ? String(calendar.hours) : hoursField.defaultValue;
    document.getElementById("planNote").textContent = exams && calendar && !planHoursEdited
      ? PLAN_NOTES[kind] + " " + L`Hours filled in from your calendar: ${calendar.names}, ${calendar.hoursPct}% of usual hours next month.`
      : PLAN_NOTES[kind];

    const fields = exams ? [hoursField] : [monthlyField];
    const message = !(plan.baseline > 0) || !plan.sources.length ? L("Add your income and monthly essentials in Budget to compare plans.")
      : fields.some(f => !f.validity.valid) ? L("Enter amounts and hours of zero or more.")
      : exams && !(b.hourlyRate > 0 && b.hoursMonth > 0) ? L("Add hourly pay and monthly hours in Budget to test an exam month.")
      : !exams && !(plan.toFun > 0) ? L("Your plan has no flexible money to move. Review it in Budget first.") : "";
    const status = document.getElementById("planStatus");
    document.getElementById("planComparison").hidden = Boolean(message);
    document.getElementById("reviewPlan").hidden = Boolean(message) || !planChange(kind, Number(monthlyField.value));
    status.classList.toggle("warn", false);
    if (message) { status.textContent = message; return; }

    const choice = { kind, monthly: Number(monthlyField.value), hours: Number(hoursField.value) };
    const now = planOutlook(plan, b, { kind: "current" });
    const next = planOutlook(plan, b, choice);
    const low = next.variableCents ? planOutlook(plan, b, { ...choice, retained: 50 }) : null;

    const growth = document.getElementById("growthLink");
    growth.hidden = kind !== "growth";
    growth.dataset.amount = String(next.toInvest / 100);

    const goal = kind === "goal" && goalOutlooks(b.goals, next.toSaved).find(o => o.left > 0);
    const capped = !exams && next.moved < Math.round(choice.monthly * 100);
    status.textContent = [
      capped ? L`Limited to ${money(next.moved)}, your whole flexible budget.` : "",
      exams ? L`${money(next.loss)} less pay next month, taken from your reserve after its planned deposit.`
        : L`${money(next.flexible)} left for flexible spending each month instead of ${money(now.flexible)}.`,
      goal?.months ? L`${goal.goal.name || L("Goal")}: ${money(goal.left)} left to save, reached in ${goal.months} ${goal.months === 1 ? L("month") : L("months")}.` : "",
      next.points.at(-1).uncovered ? L("Your reserve runs out in this plan. The uncovered gap needs another source of money.") : ""
    ].filter(Boolean).join(" ");
    status.classList.toggle("warn", next.points.at(-1).uncovered > 0);

    const rows = [[L("Reserve"), "reserve"], [L("Invested from now"), "invested"], [L("Set aside"), "saved"], [L("Uncovered gap"), "uncovered"]]
      .filter(([, key]) => ["reserve", "invested"].includes(key) || [now, next, low].some(r => r?.points.some(p => p[key])));
    document.getElementById("planRows").innerHTML = rows.map(([label, key]) => `<tr><th scope="row">${label}</th>${
      next.points.map((point, i) => {
        const current = now.points[i][key];
        return `<td><strong>${money(point[key])}</strong><small>${
          current === point[key] ? L("Same as now") : L`Now ${money(current)}`}</small>${
          low && low.points[i][key] !== point[key] ? `<small>${L`Low ${money(low.points[i][key])}`}</small>` : ""}</td>`;
      }).join("")}</tr>`).join("");
    document.getElementById("planAssumptions").innerHTML = [
      L("Month 1 is next month. Income, essentials and contributions then repeat your current plan."),
      L("Flexible spending is counted in full, even if you usually spend less."),
      L("No investment returns, interest, inflation or tax are included."),
      low ? L("“Low” halves the income sources you marked as variable, every month.")
        : L("No income source is marked as variable, so there is no low estimate.")
    ].map(text => `<li>${text}</li>`).join("");
  }

  function renderLimits(history, check, stats = getCurrentMonthStats()) {
    const { pacePct } = monthPace();
    document.getElementById("envelopesContainer").innerHTML = Object.entries(limitsFor()).map(([cat, value]) => {
      const cap = Math.max(0, Number(value) || 0);
      const suggestion = history.suggestions.get(cat);
      const adjusted = suggestion && periodLimit(cat, suggestion.limit);
      const proposal = suggestion && !limitHidden(cat, adjusted?.amount ?? suggestion.limit) ? suggestion : null;
      const amount = adjusted?.amount ?? proposal?.limit;
      // Visible again after a refusal means the amount moved by more than 20%.
      const answer = proposal && state.advice.allowed && Situation.lastAnswer(state.advice.entries, { kind: "limit", subject: cat, scope: activeScope });
      const notes = !proposal ? [] : [
        answer?.decision === "refused" && L`You refused ${fmtEUR(answer.cents / 100)} in ${monthText(answer.date.slice(0, 7))}. New amount: ${fmtEUR(amount)}.`,
        check?.categories[cat]?.better === "simple" && L("Last month’s amount was closer recently")
      ].filter(Boolean);
      const spent = stats.byCat[cat] || 0;
      const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
      const cls = cap > 0 && spent > cap ? "over" : cap > 0 && pct > pacePct + 12 ? "warn" : "";
      return `
        <div class="envelope">
          <div class="envelope-head">
            <span><strong>${escapeHtml(L(cat))}</strong></span>
            <span class="mono" style="display:flex;align-items:center;gap:6px;">
              <span class="sensitive">${L`${fmtEUR(spent)} spent`}</span>
              <input type="number" class="inline-cap mono sensitive" inputmode="decimal" aria-label="${L`${escapeHtml(L(cat))} monthly limit in euros`}" data-env-cap="${escapeHtml(cat)}" value="${cap}" step="0.01" min="0" />
            </span>
          </div>
          <div class="bar-track sensitive" ${cap > 0 ? "" : "hidden"}>
            <div class="bar-fill ${cls}" style="width:${pct.toFixed(1)}%"></div>
            <div class="pace-marker" style="left:${pacePct}%" title="${L`Today's expected pace (${pacePct}%)`}"></div>
          </div>
          ${proposal ? `<div class="limit-proposal">
            <span class="sensitive">${L("Suggested")} <strong>${fmtEUR(proposal.limit)}</strong>${adjusted
              ? ` · ${L`<strong>${fmtEUR(adjusted.amount)}</strong> during ${escapeHtml(adjusted.names)}`}` : ""}${L` · ${proposal.count} months`}</span>
            <span style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="btn btn-sm" data-proposal="${escapeHtml(cat)}" data-amount="${adjusted?.amount ?? proposal.limit}"
              aria-label="${L`Review suggested limit for ${escapeHtml(L(cat))}`}">${L("Review")}</button>
            <button type="button" class="btn btn-sm" data-decline="${escapeHtml(cat)}" data-amount="${adjusted?.amount ?? proposal.limit}"
              aria-label="${L`Not for me: suggested limit for ${escapeHtml(L(cat))}`}">${L("Not for me")}</button></span>
            ${notes.map(note => `<small class="sensitive">${note}</small>`).join("")}
          </div>` : ""}
        </div>
      `;
    }).join("");
  }

  function renderBudget(history = spendingHistory()) {
    const b = state.budget;
    const wf = monthlyPlan();

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val;
    };
    for (const key of ["salary", "independent", "hourlyRate", "fixedSupport"]) {
      const field = document.getElementById("variable-" + key);
      field.checked = b.variableSources?.[key] === true;
      document.getElementById("source-" + key).hidden = !wf.sources.some(([, , id]) => id === key);
    }
    document.getElementById("incomeReliability").hidden = !wf.sources.length;
    setVal("bStudies", b.studies);
    setVal("bTrack", b.tracking);
    setVal("bStudentHours", b.studentHours);
    setVal("bSalary", b.salary);
    setVal("bIndependent", b.independent);
    const tracking = studentHoursUsed(b) !== null;
    document.getElementById("trackField").hidden = b.studies === "notStudying";
    document.getElementById("studentTracker").hidden = activeScope === "shared" || !tracking;
    // Sections move in the page itself, so the keyboard follows the same order as the screen.
    const hours = ["studentTracker", "selfEmployedCard", "setAsideCard"].map(id => document.getElementById(id));
    const next = document.getElementById(b.studies === "studying" ? "periodsCard" : "reserveCard");
    if (hours.at(-1).nextElementSibling !== next) next.before(...hours);
    document.getElementById("separateField").hidden = b.tracking !== "separate";
    document.getElementById("trackingHint").textContent = tracking
      ? b.tracking === "hourly"
        ? L("All hourly work counts toward your tracker. For mixed work, enter student hours separately.")
        : b.tracking === "shifts" ? L("Shifts update your hours only. Your planned income stays what you enter below.")
          : L("These student hours affect the tracker only. Enter the corresponding pay once below.")
      : L("Your study status does not change your income.");
    const profile = b.studies === "studying" ? L("Student") : b.studies === "notStudying" ? L("Not studying") : "";
    document.getElementById("profileSummary").textContent =
      [profile, ...wf.sources.map(([label]) => label)].filter(Boolean).join(" · ") || L("Set up your income sources");
    document.getElementById("incomeBreakdown").innerHTML = wf.sources.map(([label, amount]) =>
      `<div><span>${label}</span><strong>${fmtEUR(amount / 100)}</strong></div>`
    ).join("") + `<div><span>${L("Planned income")}</span><strong>${fmtEUR(wf.totalIncome)}</strong></div>`;
    setVal("bHourlyRate", b.hourlyRate);
    setVal("bHoursMonth", b.hoursMonth);
    setVal("bFixedSupport", b.fixedSupport);
    setVal("bIncomeDay", b.incomeDay ?? "");
    setVal("bSurvivalBaseline", b.survivalBaseline);
    setVal("bSweepBuffer", Number(wf.bufPct.toFixed(2)));
    setVal("bSweepInvest", Number(wf.invPct.toFixed(2)));
    setVal("bSweepAside", Number(wf.asidePct.toFixed(2)));
    setVal("bSweepFun", Number(wf.funPct.toFixed(2)));
    setVal("bBufferBalance", b.bufferBalance);
    setVal("bTargetRunwayMonths", b.targetRunwayMonths);
    setVal("bHoursYtdPrior", b.hoursYtdPrior);
    setVal("bHoursQuota", b.hoursQuota);
    const shared = activeScope === "shared";
    document.getElementById("planCard").hidden = shared;
    document.getElementById("reserveCard").hidden = shared;
    document.getElementById("householdCard").hidden = !shared;
    if (shared) renderHousehold();
    const own = activeScope === "personal" && selfEmployment();
    document.getElementById("selfEmployedCard").hidden = !own;
    if (own) {
      document.getElementById("selfEmployedSummary").innerHTML = selfEmploymentHtml(own);
      setVal("bSelfCosts", fmtHours(own.costsCents / 100));
    }
    const aside = activeScope === "personal" && setAsideState();
    document.getElementById("setAsideCard").hidden = !aside;
    if (aside) fillSetAsideForm("b");
    const subscriptions = subscriptionState();
    document.getElementById("periodsCard").hidden = activeScope !== "personal";
    document.getElementById("periodList").innerHTML = periodListHtml(state.budget.periods);
    document.getElementById("billsCard").hidden = activeScope !== "personal";
    document.getElementById("billList").innerHTML = billListHtml(upcomingBills(subscriptions));
    document.getElementById("subscriptionsCard").hidden = activeScope !== "personal";
    document.getElementById("subscriptionList").innerHTML = subscriptionListHtml(subscriptions);
    const summary = b.tracking === "shifts" && Situation.hoursSummary(b, belgianDate());
    for (const id of ["shiftTracker", "openingField", "shiftList"]) document.getElementById(id).hidden = !summary;
    for (const id of ["priorField", "oldHoursBar", "hoursQuotaNote"]) document.getElementById(id).hidden = Boolean(summary);
    if (summary) {
      document.getElementById("budgetHours").innerHTML = hoursHtml(summary);
      document.getElementById("workedHours").innerHTML = workedHoursHtml(b);
      document.getElementById("shiftList").innerHTML = shiftListHtml(b.shifts);
      setVal("bHoursOpening", fmtHours(currentOpening(b)));
    }

    document.getElementById("planIncome").textContent = fmtEUR(wf.totalIncome);
    document.getElementById("allocatorBody").innerHTML = allocationBreakdown([
      [L("Essentials"), wf.toBaseline], [L("Reserve"), wf.toBuffer],
      [L("Investing"), wf.toInvest], [L("Flexible"), wf.toFun],
      ...(wf.toAside > 0 ? [[L("Set aside"), wf.toAside]] : [])
    ], wf.totalIncome);

    const bufBox = document.getElementById("bufferCheckBox");
    if (wf.baseline === 0) {
      bufBox.className = "insight-item";
      bufBox.textContent = L("Add your monthly essentials to see how much is left.");
    } else if (wf.shortfall > 0) {
      const canCover = (Number(b.bufferBalance) || 0) >= wf.shortfall;
      bufBox.className = `insight-item ${canCover ? "" : "warn"}`;
      bufBox.innerHTML = canCover
        ? L`Your reserve can cover this month’s gap of <strong>${fmtEUR(wf.shortfall)}</strong>.`
        : L`Your income falls short by <strong>${fmtEUR(wf.shortfall)}</strong>. Your reserve covers ${fmtEUR(b.bufferBalance)}.`;
    } else {
      bufBox.className = "insight-item good";
      bufBox.innerHTML = L`<strong>${fmtEUR(wf.toFun)}</strong> for flexible spending this month.`;
    }

    // Smoothing Buffer Progress
    const targetBuf = wf.baseline * (Number(b.targetRunwayMonths) || 3);
    const curBuf = Number(b.bufferBalance) || 0;
    const bufPctDone = targetBuf > 0 ? Math.min(100, (curBuf / targetBuf) * 100) : 0;
    document.getElementById("bufferProgressText").textContent = `${fmtEUR(curBuf)} / ${fmtEUR(targetBuf)}`;
    document.getElementById("bufferProgressBar").style.width = `${bufPctDone.toFixed(1)}%`;

    // Student@work Hours Quota Progress
    const usedHours = studentHoursUsed(b) ?? 0;
    const quota = Number(b.hoursQuota) || 0;
    const hPct = quota > 0 ? Math.min(100, (usedHours / quota) * 100) : 0;
    const hRem = Math.max(0, quota - usedHours);
    document.getElementById("hoursQuotaText").textContent = L`${usedHours} / ${quota} h (${hRem} h left)`;
    const hBar = document.getElementById("hoursQuotaBar");
    hBar.style.width = `${hPct.toFixed(1)}%`;
    hBar.className = `bar-fill ${hPct >= 95 ? "over" : hPct >= 80 ? "warn" : ""}`;

    // Envelopes with inline editable cap
    const stats = getCurrentMonthStats();
    const { day, days } = monthPace();
    document.getElementById("paceLabel").textContent = L`Day ${day} of ${days}`;

    renderHistorySummary(history);
    renderScenario(history, stats);
    renderCompleteMonths();
    const check = activeScope === "personal" ? predictionCheck() : null;
    renderMonthly(check);
    renderLimits(history, check, stats);

    document.getElementById("merchantLookup").checked = state.merchantLookup === true;
    document.getElementById("merchantLookupChoice").hidden = Boolean(edgeStatus.hosted);
    document.getElementById("ownCategories").hidden = !state.categories.length;
    document.getElementById("ownCategoryList").innerHTML = state.categories.map((name) => {
      const count = state.transactions.filter((t) => t.category === name).length;
      return `<div class="sub-row"><span>${escapeHtml(name)} · ${count} ${count === 1 ? L("transaction") : L("transactions")}</span>
        <button type="button" class="btn btn-sm" data-del-category="${escapeHtml(name)}" aria-label="${L`Remove ${escapeHtml(name)}`}">${L("Remove")}</button></div>`;
    }).join("");

    // Rules
    document.getElementById("rulesBody").innerHTML = state.rules.map((r, idx) => `
      <tr>
        <td class="mono">${escapeHtml(r.keyword)}</td>
        <td><span class="pill pill-info">${escapeHtml(L(r.category))}</span></td>
        <td class="num"><button class="btn btn-sm" data-del-rule="${idx}">${L("Remove")}</button></td>
      </tr>
    `).join("");
  }

  // ---------- RENDER INVESTMENTS ----------
  function portfolioReturn(total, cost, meta) {
    const start = Number(meta.ytdStartValue) || 0;
    const flows = Number(meta.ytdNetContributions) || 0;
    const denominator = start + 0.5 * flows;
    if (denominator > 0) {
      return { label: L("Estimated YTD return"), percent: 100 * (total - start - flows) / denominator };
    }
    return { label: L("Return on cost"), percent: cost > 0 ? 100 * (total - cost) / cost : null };
  }

  function renderInvestments() {
    const shared = activeScope === "shared";
    document.getElementById("portfolioGrid").hidden = shared;
    document.getElementById("sharedPortfolio").hidden = !shared;
    if (shared) return;

    const total = calcPortfolioTotal();
    const totalCost = state.holdings.reduce((s, h) => s + h.shares * h.cost, 0);
    const pnl = total - totalCost;
    const meta = state.portfolioMeta;
    const result = portfolioReturn(total, totalCost, meta);
    document.getElementById("invTotal").textContent = fmtEUR(total);
    document.getElementById("invGainLabel").textContent = state.holdings.length
      ? L`${pnl >= 0 ? "+" : ""}${fmtEUR(pnl)} unrealized` : L("Add a holding to start tracking its value.");
    document.getElementById("invReturnLabel").textContent = result.label;
    document.getElementById("invDietz").textContent = result.percent == null
      ? "—" : L`${result.percent >= 0 ? "+" : ""}${result.percent.toFixed(2)}%`;
    document.getElementById("invDecompLabel").textContent = L`Cost basis ${fmtEUR(totalCost)}`;

    const classTotals = { Equities: 0, Bonds: 0, Cash: 0, Alternatives: 0 };
    document.getElementById("holdingsBody").innerHTML = state.holdings.length
      ? state.holdings.map((h) => {
          const val = h.shares * h.price;
          classTotals[h.assetClass] = (classTotals[h.assetClass] || 0) + val;
          const w = total > 0 ? (val / total) * 100 : 0;
          return `
            <tr>
              <td><strong>${escapeHtml(h.ticker)}</strong><div class="muted">${escapeHtml(h.broker || "")}</div></td>
              <td><span class="pill pill-neutral">${escapeHtml(L(h.assetClass))}</span></td>
              <td class="num mono sensitive" data-label="${L("Shares")}">${escapeHtml(String(h.shares))}</td>
              <td class="num mono sensitive" data-label="${L("Price")}">${fmtEUR(h.price)}</td>
              <td class="num mono sensitive"><strong>${fmtEUR(val)}</strong></td>
              <td class="num mono sensitive" data-label="${L("Weight")}">${L`${w.toFixed(1)}%`}</td>
              <td class="num" style="white-space:nowrap;">
                <button class="btn btn-sm" data-edit-holding="${escapeHtml(h.id)}">${L("Edit")}</button>
                <button class="btn btn-sm btn-danger" aria-label="${L`Remove ${escapeHtml(h.ticker)}`}" data-del-holding="${escapeHtml(h.id)}">×</button>
              </td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="7" class="muted">${L("Use Add holding for individual assets or Curvo for a managed portfolio.")}</td></tr>`;

    const flags = [];
    if (total === 0) {
      flags.push(L("Your allocation will appear once your holdings have a positive value."));
    } else {
      for (const [cls, target] of Object.entries(meta.targetAllocation)) {
        const curr = ((classTotals[cls] || 0) / total) * 100;
        const drift = curr - target;
        if (Math.abs(drift) >= 5) {
          flags.push(`<span class="pill pill-warn">${L`${escapeHtml(L(cls))} ${drift > 0 ? "+" : ""}${drift.toFixed(1)} pts vs ${target}%`}</span>`);
        }
      }
      if (!flags.length) flags.push(`<span class="pill pill-pos">${L("Within ±5 pt target band")}</span>`);
    }
    document.getElementById("invFlags").innerHTML = flags.join(" ");

    document.getElementById("assetMix").innerHTML = total > 0
      ? allocationBreakdown(Object.entries(classTotals), total) : "";

    renderProjectionChart();
  }

  // The amount follows the plan until the user types one during this visit.
  let simTyped = false;
  function renderPlannedMonthly() {
    const field = document.getElementById("simMonthly");
    const planned = monthlyPlan().toInvest;
    if (!simTyped) field.value = planned > 0 ? String(planned) : field.defaultValue;
    document.getElementById("simPlanNote").hidden = !(planned > 0 && (field.value === "" || Number(field.value) !== planned));
    document.getElementById("simPlanText").textContent = L`Your plan invests ${fmtEUR(planned)} a month`;
  }

  function renderProjectionChart() {
    renderPlannedMonthly();
    const startVal = calcPortfolioTotal();
    const monthly = Number(document.getElementById("simMonthly").value);
    const rate = Number(document.getElementById("simRate").value) / 100;
    const years = Number(document.getElementById("simYears").value);
    const result = document.getElementById("projectionResult");
    const plot = document.getElementById("projectionPlot");
    const valid = Number.isInteger(years) && years >= 1 && years <= 40 &&
      monthly >= 0 && rate >= 0 && rate <= 0.2;
    plot.hidden = !valid;
    if (!valid) {
      result.textContent = L("Use a non-negative contribution, a rate from 0 to 20% and 1–40 whole years.");
      return;
    }
    const labels = [], totalSeries = [], contribSeries = [];
    let bal = startVal, contributed = startVal;
    for (let y = 0; y <= years; y++) {
      labels.push(L`Yr ${y}`);
      totalSeries.push(Math.round(bal));
      contribSeries.push(Math.round(contributed));
      if (y === years) break;
      for (let m = 0; m < 12; m++) {
        bal = bal * (1 + rate / 12) + monthly;
        contributed += monthly;
      }
    }

    result.innerHTML = `<span>${L`After ${years} ${years === 1 ? L("year") : L("years")}`} <strong>${fmtEUR(bal)}</strong></span>
      <span>${L("Starting value + deposits")} <strong>${fmtEUR(contributed)}</strong></span>
      <span>${L("Estimated growth")} <strong>${fmtEUR(bal - contributed)}</strong></span>`;
    const canvas = document.getElementById("projChart");
    const fallback = document.getElementById("projectionFallback");
    canvas.hidden = !window.Chart;
    fallback.hidden = !!window.Chart;
    if (!window.Chart) {
      const high = Math.max(1, ...totalSeries, ...contribSeries);
      const points = series => series.map((value, i) =>
        `${i * 600 / years},${148 - 144 * value / high}`).join(" ");
      fallback.innerHTML = `<div class="plot-key">${L("Projected value")} <span>${L("Starting value + deposits")}</span></div>
        <svg viewBox="0 0 600 152" preserveAspectRatio="none" role="img" aria-label="${L`Projected value over ${years} years`}">
          <polygon fill="var(--primary-soft)" points="0,148 ${points(totalSeries)} 600,148"/>
          <polyline fill="none" stroke="var(--primary)" stroke-width="3" vector-effect="non-scaling-stroke" points="${points(totalSeries)}"/>
          <polyline fill="none" stroke="var(--accent)" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" points="${points(contribSeries)}"/>
        </svg><div class="plot-axis"><span>${L("Today")}</span><span>${L`Year ${years}`}</span></div>`;
      return;
    }
    const ctx = canvas.getContext("2d");
    if (charts.proj) charts.proj.destroy();
    charts.proj = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [
          { label: L("Projected Portfolio (€)"), data: totalSeries, borderColor: "#175A63", backgroundColor: "rgba(23, 90, 99, 0.12)", fill: true, tension: 0.3 },
          { label: L("Starting value + deposits (€)"), data: contribSeries, borderColor: "#B25841", borderDash: [5, 5], fill: false, tension: 0.1 }
        ]
      },
      options: {
        animation: false, responsive: true, maintainAspectRatio: false,
        scales: {
          x: { ticks: { maxTicksLimit: 6, maxRotation: 0 } },
          y: { ticks: { maxTicksLimit: 6, callback: value => value.toLocaleString(LOCALE, {
            style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1
          }) } }
        }
      }
    });
  }

  // ---------- CATEGORY SUGGESTIONS ----------
  const isUnsorted = (t) => t.category === "Other" && Number(t.amount) < 0 && !isExcluded(t);
  // What the dialog shows is what leaves the browser. Keep in step with dropNumbers in src/categorizer.js.
  function dropNumbers(text, keepShort = false) {
    const kept = text
      .replace(/\b[A-Z]{2}\d{2}(?:[A-Z0-9]{10,28}|(?:\s?[A-Z]{4})?(?:\s?\d{2,4}){3,})\b/gi, " ")
      .replace(/(?:€|(?<!\p{L})eur(?:os?)?)?\s*(?:(?<![\p{L}\p{N}])\d{1,3}(?:[.'\s]\d{3})+|\d+)[.,]\d{2}(?!\d)\s*(?:€|eur(?:os?)?(?!\p{L}))?/giu, " ")
      .replace(/(?:€|(?<!\p{L})eur(?:os?)?)\s*\d[\d.,']*|(?<![\p{L}\p{N}])\d[\d.,']*\s*(?:€|eur(?:os?)?(?!\p{L}))|\d+(?:€|eur(?:os?)?(?!\p{L}))/giu, " ")
      .replace(/(\p{L}{4,})\d{4,}(?![\p{L}\p{N}])/gu, "$1 ")
      .replace(/[\p{L}\p{N}]*\d{4,}[\p{L}\p{N}]*/gu, " ");
    // A date or time goes first when short numbers stay, or "Auto 5 12/12" would lose its 5 with it.
    return (keepShort ? kept.replace(/(?<![\p{L}\p{N}])\d{1,2}[/:-]\d{1,2}(?:[/:-]\d{0,4})?(?![\p{L}\p{N}])/gu, " ") : kept)
      .replace(/(?<![\p{L}\p{N}])\d[\d\s.,:/'-]*(?![\p{L}\p{N}])/gu, (run) => keepShort && /^\d{1,3}\s*$/.test(run) ? run : " ")
      .replace(/(?:^|\s)[-.,:+]+(?=\s|$)/g, " ").replace(/^[\s\-.,:+]+/, "");
  }
  const nameToSend = (merchant) => cleanMerchantLocal(dropNumbers(String(merchant || ""))).slice(0, 80);
  const merchantKey = (t) => nameToSend(t.merchant).toLowerCase();

  function unsortedMerchants() {
    const found = new Map();
    for (const t of state.transactions.filter(isUnsorted)) {
      const key = merchantKey(t);
      if (!key) continue;
      if (!found.has(key)) found.set(key, { key, name: nameToSend(t.merchant), count: 0 });
      found.get(key).count++;
    }
    return [...found.values()].sort((a, b) => b.count - a.count).slice(0, 60);
  }

  // Answers already received, by merchant key, until the page is reloaded.
  const suggestedAnswers = new Map();
  const isRefused = (key, category) => state.refusals.some((r) => r.key === key && r.category.toLowerCase() === category.toLowerCase());
  function rememberRefusals(keys, ...categories) {
    state.refusals = Situation.cleanRefusals([...state.refusals, ...keys.flatMap((key) => categories.map((category) => ({ key, category })))]);
  }

  // Applies one accepted group. Returns why not, or an empty string.
  function acceptCategory(typed, keys, proposed = typed, unticked = []) {
    const name = Situation.cleanCategoryName(typed);
    if (!name) return L("Give the category a name of 2 to 30 characters.");
    const lower = name.toLowerCase();
    let category = builtinFor(lower) || allCategories().find((c) => c.toLowerCase() === lower || L(c).toLowerCase() === lower);
    if (category === "Other" || NOT_SPENDING.includes(category)) return L("This category cannot be used here. Choose another name.");
    if (!category) {
      if (state.categories.length >= Situation.MAX_CATEGORIES) return L("You already have 20 categories of your own. Remove one in Budget first.");
      category = name;
      state.categories.push(name);
      state.budget.envelopes[name] ??= 0;
    }
    let moved = 0;
    for (const t of state.transactions) {
      const key = isUnsorted(t) && merchantKey(t);
      if (!key || !keys.has(key)) continue;
      Object.assign(t, { category, catSource: "learned", isTransfer: false });
      // From the bank label: the name sent online has lost the numbers that tell "Auto 5" from "Autogrill".
      learnRuleFromEdit(t.merchant, category);
      moved++;
    }
    rememberRefusals(unticked, proposed, category);
    saveState();
    renderAll();
    showToast(L`${moved} transaction(s) moved to ${L(category)}.`);
    return "";
  }

  function removeCategory(name) {
    if (!state.categories.includes(name) || !window.confirm(L`Remove the category ${name}? Its transactions go to Other.`)) return;
    state.categories = state.categories.filter((c) => c !== name);
    for (const t of state.transactions) {
      if (t.category === name) Object.assign(t, { category: "Other", catSource: "fallback" });
    }
    state.rules = state.rules.filter((r) => r.category !== name);
    delete state.budget.envelopes[name];
    state.refusals = state.refusals.filter((r) => r.category.toLowerCase() !== name.toLowerCase());
    for (const [key, answer] of suggestedAnswers) if (answer.category.toLowerCase() === name.toLowerCase()) suggestedAnswers.delete(key);
    for (const limits of Object.values(state.budget.limitsByScope || {})) delete limits[name];
    state.advice = Situation.cleanAdvice(state.advice, allCategories());
    saveState();
    renderAll();
  }

  function bindCategorySuggestions() {
    const el = (id) => document.getElementById(id);
    const dialog = el("categoryReview"), ask = el("askCategories"), status = el("categoryStatus"), list = el("categoryGroups");
    let merchants = [], ticked = new Set(), groups = [], request, run = 0, missed = "";

    const times = (count) => `${count} ${count === 1 ? L("transaction") : L("transactions")}`;
    function step(asking) {
      el("categoryNamesStep").hidden = !asking;
      list.hidden = asking;
    }
    function renderGroups() {
      list.innerHTML = groups.map((g, i) => `
        <div class="history-window" role="group" aria-label="${escapeHtml(g.existing ? L(g.name) : g.name)}">
          ${g.existing ? `<strong>${escapeHtml(L(g.name))}</strong>`
            : `<label class="field">${L("Category")}<input type="text" maxlength="30" data-category-name="${i}" value="${escapeHtml(g.name)}" /></label>`}
          ${g.merchants.map((m, j) => `<label class="guide-check"><input type="checkbox" data-row="${i}:${j}"${m.ticked ? " checked" : ""}> <span><span class="sensitive">${escapeHtml(m.name)}</span> · ${times(m.count)} <small>${m.confirmed ? L("Confirmed on OpenStreetMap") : L("To check")}</small></span></label>`).join("")}
          <button type="button" class="btn btn-sm btn-primary" data-accept-category="${i}"${g.merchants.some((m) => m.ticked) ? "" : " disabled"}>${L("Accept")}</button>
          <button type="button" class="btn btn-sm" data-refuse-category="${i}">${L("Refuse")}</button>
        </div>`).join("") + (groups.length ? `<p class="muted"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">${L("Map data © OpenStreetMap contributors")}</a></p>` : "");
    }
    // Focus stays in the dialog: on the block that took the place of the handled one.
    function focusBlock(index) {
      const accept = list.querySelectorAll("[data-accept-category]");
      const at = Math.min(index, accept.length - 1);
      const button = accept[at]?.disabled ? list.querySelectorAll("[data-refuse-category]")[at] : accept[at];
      (button || el("closeCategories")).focus();
    }
    // One block per category over all requests, confirmed merchants first.
    function groupAnswers(sent) {
      const found = new Map();
      for (const m of sent) {
        const answer = suggestedAnswers.get(m.key);
        if (!answer || isRefused(m.key, answer.category)) continue;
        const lower = answer.category.toLowerCase();
        const existing = allCategories().find((c) => c.toLowerCase() === lower);
        const name = existing || Situation.cleanCategoryName(answer.category);
        if (!name || name === "Other" || NOT_SPENDING.includes(name)) continue;
        if (!found.has(lower)) found.set(lower, { existing: Boolean(existing), name, proposed: name, merchants: [] });
        found.get(lower).merchants.push({ ...m, confirmed: answer.confirmed, ticked: true });
      }
      for (const g of found.values()) g.merchants.sort((a, b) => b.confirmed - a.confirmed);
      return [...found.values()];
    }

    el("btnSuggestCategories").addEventListener("click", () => {
      merchants = unsortedMerchants();
      ticked = new Set(merchants.keys());
      groups = [];
      status.textContent = "";
      el("categoryNames").innerHTML = merchants.map((m, i) =>
        `<label class="guide-check"><input type="checkbox" data-merchant="${i}" checked> <span><span class="sensitive">${escapeHtml(m.name)}</span> · ${times(m.count)}</span></label>`).join("");
      ask.disabled = !merchants.length;
      step(true);
      dialog.showModal();
    });
    el("categoryNames").addEventListener("change", (event) => {
      const index = Number(event.target.dataset.merchant);
      if (event.target.checked) ticked.add(index);
      else ticked.delete(index);
      ask.disabled = !ticked.size;
    });
    dialog.addEventListener("close", () => { run++; request?.abort(); });
    ask.addEventListener("click", async () => {
      const sent = merchants.filter((_, i) => ticked.has(i));
      if (!sent.length) return;
      const mine = ++run;
      const pending = sent.filter((m) => !suggestedAnswers.has(m.key) || isRefused(m.key, suggestedAnswers.get(m.key).category));
      let failed = 0, batches = 0;
      ask.disabled = true;
      // On a phone the progress would sit under the names, off screen.
      el("categoryNamesStep").hidden = true;
      el("closeCategories").focus();
      for (let i = 0; i < pending.length; i += 5) {
        const batch = pending.slice(i, i + 5);
        status.textContent = L`Checked ${sent.length - pending.length + i} of ${sent.length} names…`;
        // New names received so far go along, so that the same theme keeps one spelling.
        const known = sent.map((m) => Situation.cleanCategoryName(suggestedAnswers.get(m.key)?.category))
          .filter((name) => name && !CATEGORIES.includes(name));
        const current = request = new AbortController();
        const timer = setTimeout(() => current.abort(), 45000);
        batches++;
        try {
          const response = await fetch("/api/suggest-categories", {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: current.signal,
            body: JSON.stringify({
              names: batch.map((m) => ({ name: m.name, not: state.refusals.filter((r) => r.key === m.key).slice(-10).map((r) => r.category) })),
              categories: [...new Set([...state.categories, ...known])].slice(0, 20), lang: LANG, consent: true
            })
          });
          if (!response.ok) throw new Error();
          const { results } = await response.json();
          if (mine !== run) return;
          for (const { item, category, confirmed } of results) {
            if (batch[item] && typeof category === "string") suggestedAnswers.set(batch[item].key, { category, confirmed: confirmed === true });
          }
        } catch {
          if (mine !== run) return;
          failed++;
        } finally {
          clearTimeout(timer);
        }
      }
      groups = groupAnswers(sent);
      if (!groups.length && batches && failed === batches) {
        status.textContent = L("No suggestion available right now. Nothing changed.");
        step(true);
        ask.disabled = false;
        return;
      }
      const unknown = sent.length - groups.reduce((sum, g) => sum + g.merchants.length, 0);
      missed = !unknown ? "" : unknown === 1 ? L("1 name without a suggestion. It stays in Other.") : L`${unknown} names without a suggestion. They stay in Other.`;
      status.textContent = missed;
      step(false);
      renderGroups();
      focusBlock(0);
    });
    list.addEventListener("input", (event) => {
      const index = event.target.dataset.categoryName;
      if (index !== undefined) groups[Number(index)].name = event.target.value;
    });
    list.addEventListener("change", (event) => {
      if (event.target.dataset.row === undefined) return;
      const [i, j] = event.target.dataset.row.split(":").map(Number);
      groups[i].merchants[j].ticked = event.target.checked;
      list.querySelector(`[data-accept-category="${i}"]`).disabled = !groups[i].merchants.some((m) => m.ticked);
    });
    list.addEventListener("click", (event) => {
      const button = event.target.closest("[data-accept-category],[data-refuse-category]");
      if (!button) return;
      const accepted = button.dataset.acceptCategory !== undefined;
      const index = Number(accepted ? button.dataset.acceptCategory : button.dataset.refuseCategory);
      const group = groups[index];
      if (!group) return;
      const keys = (ticked) => group.merchants.filter((m) => m.ticked === ticked).map((m) => m.key);
      let problem = "";
      if (!accepted) {
        rememberRefusals(group.merchants.map((m) => m.key), group.proposed);
        saveState();
      } else if (keys(true).length) {
        problem = acceptCategory(group.name, new Set(keys(true)), group.proposed, keys(false));
      } else return;
      status.textContent = problem;
      if (problem) return;
      groups.splice(index, 1);
      status.textContent = groups.length ? missed : L("All suggestions are handled.");
      renderGroups();
      focusBlock(index);
    });
    el("ownCategoryList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-del-category]");
      if (button) removeCategory(button.dataset.delCategory);
    });
  }

  // ---------- RENDER TRANSACTIONS LEDGER ----------
  function ledgerRows(transactions, { q, month, cat, acctF, flow }) {
    return transactions
      .filter(t => !month || t.date.startsWith(month + "-"))
      .filter(t => !flow || flow === (isExcluded(t) ? "excluded" : Number(t.amount) > 0 ? "income" : "spending"))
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
  }

  const LEDGER_PAGE = 100;
  let ledgerShown = LEDGER_PAGE, ledgerFilter = "", ledgerList = [];

  function renderTransactions() {
    document.getElementById("btnSuggestCategories").hidden = !edgeStatus.workersAiEnabled || edgeStatus.preview ||
      !state.transactions.some(isUnsorted);
    const q = (document.getElementById("txSearch").value || "").trim().toLowerCase();
    const cat = document.getElementById("txCatFilter").value;
    const acctF = document.getElementById("txAcctFilter")?.value || "ALL";

    const visible = getVisibleTransactions(activeScope);
    const monthSelect = document.getElementById("txMonth");
    const previous = monthSelect.value;
    const periods = new Set(visible.map(t => t.date.slice(0, 7)));
    periods.add(belgianDate().slice(0, 7));
    if (previous) periods.add(previous);
    const months = [...periods].sort().reverse();
    const monthKey = months.join(",");
    if (monthSelect.dataset.months !== monthKey) {
      monthSelect.dataset.months = monthKey;
      const formatter = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
      monthSelect.options.length = 1;
      for (const key of months) {
        const date = new Date(key + "-01T00:00:00Z");
        monthSelect.add(new Option(isNaN(date.getTime()) ? key : formatter.format(date), key));
      }
      if (months.includes(previous)) monthSelect.value = previous;
    }
    const month = monthSelect.value;
    const flow = document.getElementById("txFlow").value;
    const rows = ledgerRows(visible, { q, month, cat, acctF, flow });
    const filterCount = [month, flow, cat !== "ALL", acctF !== "ALL"].filter(Boolean).length;
    document.getElementById("txToggle").textContent = filterCount ? L`Filters (${filterCount})` : L("Filters");
    const filtered = !!(q || filterCount);
    document.getElementById("txClear").hidden = !filtered;
    document.getElementById("txCount").textContent =
      (flow ? L(flow[0].toUpperCase() + flow.slice(1)) + (month ? " · " + month : "") + " · " : "") +
      (filtered ? L`${rows.length} of ${visible.length} transactions`
        : visible.length === 1 ? L`${visible.length} transaction` : L`${visible.length} transactions`);

    // Every row carries a category select: years of them are only worth building when Activity is open.
    const onScreen = document.getElementById("view-transactions").classList.contains("active");
    const filter = JSON.stringify([activeScope, q, month, cat, acctF, flow]);
    if (!onScreen || filter !== ledgerFilter) ledgerShown = LEDGER_PAGE;
    ledgerFilter = filter;
    ledgerList = rows;
    document.getElementById("txLedgerBody").innerHTML = !onScreen ? "" : rows.length
      ? rows.slice(0, ledgerShown).map(ledgerRowHtml).join("")
      : `<tr><td colspan="7" class="muted">${filtered ? L("No matches. Try clearing the filters.") : L("No transactions in this view yet. Add one or import a CSV in Banks.")}</td></tr>`;
    renderLedgerMore(onScreen ? rows.length : 0);
  }

  function ledgerRowHtml(t) {
    const optionsHtml = allCategories().map((c) => `<option value="${escapeHtml(c)}" ${c === t.category ? "selected" : ""}>${escapeHtml(L(c))}</option>`).join("");
    const own = getTxOwnership(t);
    const w = getTxWeight(t, activeScope);
    const shownAmt = (Number(t.amount) || 0) * w;
    const ownPill = own === "shared" ? "pill-shared" : "pill-personal";
    const ownLabel = own === "shared" ? L("Shared") : L("Personal");
    const shareNote = own === "shared" && activeScope === "my_share"
      ? `<div class="muted mono">${L`${Math.round(w * 100)}% of ${fmtEUR(t.amount)}`}</div>`
      : "";
    return `
      <tr>
        <td class="mono">${escapeHtml(t.date)}</td>
        <td>
          <div>${escapeHtml(L(t.account || "Manual"))}</div>
          <button class="pill ${ownPill}" style="border:none;cursor:pointer;margin-top:3px;" data-tx-own="${escapeHtml(t.id)}" title="${L("Click to switch between Personal and Shared")}">${ownLabel}</button>
        </td>
        <td><strong>${escapeHtml(t.merchant)}</strong>${renderSourceBadge(t.catSource)}</td>
        <td><select aria-label="${L("Category")}" data-tx-cat="${escapeHtml(t.id)}">${optionsHtml}</select></td>
        <td>
          <div class="tx-actions">
            <button class="btn btn-sm ${isExcluded(t) ? "btn-primary" : ""}" data-tx-transfer="${escapeHtml(t.id)}">
              ${isExcluded(t) ? L("Excluded") : L("Counted")}
            </button>
            ${Number(t.amount) < 0 && (t.oneOff === true || !isExcluded(t)) ? `<button class="btn btn-sm ${t.oneOff === true ? "btn-primary" : ""}" data-tx-oneoff="${escapeHtml(t.id)}" aria-pressed="${t.oneOff === true}" title="${L("Leave this purchase out of suggested limits and recurring bills")}">${L("One-off")}</button>` : ""}
          </div>
        </td>
        <td class="num mono sensitive" style="font-weight:700;color:${shownAmt >= 0 ? "var(--sage)" : "var(--text)"};">${fmtEUR(shownAmt)}${shareNote}</td>
        <td class="num"><button class="btn btn-sm btn-danger" aria-label="${L("Remove transaction")}" data-del-tx="${escapeHtml(t.id)}">×</button></td>
      </tr>
    `;
  }

  function renderLedgerMore(total) {
    const shown = Math.min(ledgerShown, total), left = total - shown;
    document.getElementById("txMore").hidden = total <= LEDGER_PAGE;
    document.getElementById("txShown").textContent = L`${shown.toLocaleString(LOCALE)} of ${total.toLocaleString(LOCALE)} shown`;
    const button = document.getElementById("btnTxMore");
    button.hidden = !left;
    button.textContent = L`Show ${Math.min(left, LEDGER_PAGE)} more`;
  }

  // Adds to the list instead of rebuilding it, so the rows on screen stay as they are.
  function showMoreRows() {
    const body = document.getElementById("txLedgerBody"), first = ledgerShown;
    ledgerShown += LEDGER_PAGE;
    body.insertAdjacentHTML("beforeend", ledgerList.slice(first, ledgerShown).map(ledgerRowHtml).join(""));
    renderLedgerMore(ledgerList.length);
    body.children[first].querySelector("button, select").focus();
  }

  function renderAll() {
    renderCategorySelects();
    renderScopeBar();
    populateAccountSelects();
    const historyData = spendingHistory();
    renderOverview(historyData);
    renderBanks();
    renderVaultStatus();
    renderBudget(historyData);
    renderPlans();
    renderInvestments();
    renderTransactions();
  }

  // ---------- BELGIAN CSV IMPORTER ----------
  function importedRowId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, "0")).join("");
  }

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
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return Number(s.split(".").join("").replace(",", "."));
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) return Number(s.split(",").join(""));
    return /^[+-]?\d+([.,]\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : NaN;
  }

  function normalizeDate(str) {
    const s = String(str || "").trim();
    const dm = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})$/);
    const ym = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/);
    if (!dm && !ym) return null;
    const [year, month, day] = ym ? ym.slice(1) : [dm[3].padStart(4, "20"), dm[2], dm[1]];
    const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
    const instant = new Date(date + "T00:00:00Z");
    return Number.isFinite(+instant) && instant.toISOString().startsWith(date) ? date : null;
  }

  // Keep in step with hasWords in src/categorizer.js.
  const hasWords = (text, keyword) => new RegExp(`(?<![\\p{L}\\p{N}])${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "u").test(text);

  function autoCategorize(merchant, amount) {
    const lower = String(merchant || "").toLowerCase();
    const cleaned = nameToSend(merchant).toLowerCase();
    for (const r of state.rules) {
      const keyword = r.keyword.toLowerCase();
      if (r.learned ? [lower, cleaned].some((text) => hasWords(text, keyword)) : lower.includes(keyword)) return r.category;
    }
    return amount > 0 ? "Income" : "Other";
  }

  // Both copies of a doubled transaction were on screen, so either may hold the user's choices.
  function keepChoices(row, copy) {
    const chosen = t => t.catSource === "learned" || t.manualInclusion;
    if (chosen(copy) && !chosen(row)) {
      for (const field of ["category", "catSource", "isTransfer", "manualInclusion"]) row[field] = copy[field];
    }
    if (copy.oneOff) row.oneOff = true;
    if (copy.ownership) row.ownership = copy.ownership;
    const usual = state.budget.usualPurchases || [];
    if (usual.includes(copy.id)) state.budget.usualPurchases = usual.map(id => id === copy.id ? row.id : id);
  }

  // The very first bank import saved the bank's name instead of the account, and the sync day when it found no date.
  // A reference is only unique within one account, so such a row is replaced only when a single account can own it.
  // lines pairs what the bank just sent with the saved rows, bankOf holds the bank of every synced account.
  function replaceFirstImport(lines, bankOf, fresh) {
    const result = { dates: 0, copies: 0, replaced: 0, unsure: 0 }, gone = new Set();
    const cents = t => Math.round(t.amount * 100);
    for (const old of state.transactions) {
      const ref = !old.accountId && /^ebtx-(.+)-\d+$/.exec(old.id)?.[1];
      if (!ref) continue;
      const alike = lines.filter(l => l.bank === old.account && String(l.row.bankRef) === ref && cents(l.row) === cents(old));
      if (!alike.length) continue;
      const alone = [...bankOf.values()].filter(bank => bank === old.account).length === 1;
      const owners = new Set(alike.filter(l => l.merchant === old.merchant && (l.date ? l.date === old.date : alone)).map(l => l.row));
      if (owners.size !== 1) { result.unsure++; continue; }
      const [row] = owners;
      keepChoices(row, old);
      gone.add(old);
      if (row.date !== old.date) result.dates++;
      if (fresh.has(row)) result.replaced++;
      else result.copies++;
    }
    if (gone.size) state.transactions = state.transactions.filter(t => !gone.has(t));
    return result;
  }

  // Match each existing occurrence at most once per statement. Distinct bank
  // references take precedence over a coincident date, merchant and amount.
  function importMatcher(enrich = true) {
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
      if (match) used.add(match);
      if (match && enrich) {
        if (ref) match.bankRef = candidate.bankRef;
        if (previousMerchant && match.merchant === previousMerchant && match.id?.startsWith("ebtx-")) {
          match.merchant = candidate.merchant;
        }
        if (!match.counterpartyIban) match.counterpartyIban = candidate.counterpartyIban;
      }
      if (ref) references.set(ref, match || candidate);
      return match;
    };
  }

  function renderSourceBadge(src) {
    if (!src) return "";
    const map = {
      own_transfer: [L("Own Transfer"), "live"],
      user_rule: [L("Rule"), ""],
      learned: [L("Learned"), "live"],
      be_brand_catalog: [L("BE Brand"), ""],
      mcc: ["MCC", ""],
      osm_belgium: ["OSM BE", "live"],
      // Labels saved in vaults by earlier versions keep "(cached)".
      "osm_belgium (cached)": ["OSM BE", "live"],
      wikidata: ["Wikidata", "live"],
      "wikidata (cached)": ["Wikidata", "live"],
      workers_ai: [L("Edge AI"), "live"],
      fallback: [L("Unmatched"), "fallback"]
    };
    const [label, cls] = map[src] || [src, ""];
    return `<span class="src-badge ${cls}">${escapeHtml(label)}</span>`;
  }

  // A rule learned from "Virement instantané X" would otherwise match every instant transfer.
  const PAYMENT_WORDS = /^(?:paiement|betaling|achat|aankoop|domiciliation|domiciliëring|virement|overschrijving|instantané|instant|europeen|européen|europese|bancontact|bcmc|maestro|visa|mastercard|apple pay|google pay|payconiq|sepa|sumup|zettle|ccv|worldline)(?![\p{L}\p{N}])\s*[:\-*]?\s*/iu;

  function cleanMerchantLocal(raw) {
    let name = String(raw || "")
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,28}\b/gi, " ")
      .replace(/\b\d{2}[\/\-.]\d{2}(?:[\/\-.]\d{2,4})?\b/g, " ")
      .replace(/\b\d{4,}\b/g, " ")
      .replace(/[*#|_/\\]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    while (PAYMENT_WORDS.test(name)) name = name.replace(PAYMENT_WORDS, "");
    return name;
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

  // A category nobody chose and that is known to be wrong, so even "not recognised" is better.
  const unreliableCategory = (tx) => tx.catSource === "be_brand_catalog" ||
    (tx.amount < 0 && tx.catSource === "workers_ai" && NOT_SPENDING.includes(tx.category)) ||
    (tx.amount < 0 && tx.category === "Shopping" && (!tx.catSource || tx.catSource === "fallback") && !String(tx.id).startsWith("tx-"));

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
      if (showFeedback) showToast(L`Auto-flagged ${ownFlagged} own/shared account transfer(s) as Internal Transfer.`);
      return;
    }
    if (!targets.length) {
      if (showFeedback) showToast(L("All transactions are already intelligently categorized."));
      return;
    }

    if (showFeedback) showToast(L`Smart-sorting ${targets.length} transaction(s) ${state.merchantLookup ? L("with online lookup") : L("on your own instance")}…`);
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
            categories: state.categories,
            allowExternal: state.merchantLookup === true
          })
        });
        if (!res.ok) continue;
        const data = await res.json();
        for (const r of data.results || []) {
          const tx = state.transactions.find((t) => t.id === r.id);
          if (!tx || !chunk.includes(tx) || tx.manualInclusion || ["learned", "own_transfer"].includes(tx.catSource)) continue;
          if (r.category && (r.source !== "fallback" || !tx.category || unreliableCategory(tx))) {
            tx.category = r.category;
            tx.catSource = r.source;
            tx.isTransfer = EXCLUDED_CATEGORIES.includes(r.category);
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
    if (showFeedback) showToast(L`Smart Categorizer sorted ${updated} transaction(s).`);
  }

  function learnRuleFromEdit(merchant, category) {
    const cleaned = cleanMerchantLocal(dropNumbers(String(merchant || ""), true)).toLowerCase();
    // Pick up to first 2 meaningful words (min 3 chars) as a clean reusable keyword
    const tokens = cleaned.split(/\s+/).filter((w) => w.length >= 3);
    if (!tokens.length) return;
    // Taken as written, so the keyword is found again in the merchant even with short words in between.
    // One such word alone is too broad: "shop" from "Shop & Go" would catch "Night Shop".
    // A trailing country code goes: the label has a postcode before it, and the Worker drops the code.
    let kw = cleaned.replace(/ be$/, "");
    if (tokens[1]) {
      const start = cleaned.indexOf(tokens[0]);
      kw = cleaned.slice(start, cleaned.indexOf(tokens[1], start + tokens[0].length) + tokens[1].length);
    }
    const existing = state.rules.find((r) => r.keyword.toLowerCase() === kw);
    if (existing) {
      existing.category = category;
    } else {
      state.rules.unshift({ keyword: kw, category, learned: true });
    }
  }

  // Belgian banks put their search criteria above the titles, and each one words its titles its own way.
  function statementColumns(rows) {
    const titles = row => row.map(h => h.toLowerCase().replace(/\s+/g, " "));
    const start = Math.max(0, rows.slice(0, 40).findIndex(row =>
      titles(row).some(h => /date|datum/.test(h)) && titles(row).some(h => /amount|montant|bedrag/.test(h))));
    const headers = titles(rows[start]);
    const first = (...tests) => {
      for (const test of tests) { const i = headers.findIndex(h => test.test(h)); if (i >= 0) return i; }
      return -1;
    };
    const all = (...tests) => tests.flatMap(test => headers.flatMap((h, i) => test.test(h) ? [i] : []));
    // The other side by name, then what the bank wrote about the payment.
    const names = all(/\b(nom|naam|name)\b.*(contrepartie|partie adverse|tegenpartij|counterparty)|counterparty ?name/,
      /^(contrepartie|tegenpartij|counterparty)$|merchant|commerçant|handelaar/);
    const texts = all(/desc|omschrijving|libell/, /^transacti(on|e)$/, /d[ée]tail/, /communication|mededeling|message|bericht/, /^(nom|naam|name)$/);
    return {
      start, width: headers.length, names, texts: names.length || texts.length ? texts : [1],
      date: Math.max(0, first(/date|datum/)), amount: headers.some(h => /amount|montant|bedrag/.test(h)) ? first(/amount|montant|bedrag/) : 2,
      account: first(/^(num[ée]ro de )?compte$|^rekening(nummer)?$|^account$|^iban$|donneur d'ordre/,
        /^(?!.*(contrepartie|partie adverse|tegen|counterparty|devise|valuta|munt|nom|naam)).*(account|rekening|compte)/, /^bank$/),
      otherAccount: first(/tegenrekening|beneficiary iban/, /(compte|rekening|account|iban).*(contrepartie|partie adverse|tegenpartij)/,
        /(contrepartie|counterparty) ?(account|iban)/, /^(contrepartie|tegenpartij)$/),
      refusal: first(/motif du refus|reden van weigering/),
      // Where versions before December 2026 looked, to recognise what they imported.
      oldMerchant: headers.findIndex(h => /merchant|desc|omschrijving|counterparty|nom|tegenpartij|communication/.test(h)),
      oldAccount: headers.findIndex(h => !/tegen|counterparty|contrepartie/.test(h) && /account|rekening|compte|^iban$/.test(h))
    };
  }

  const ACCOUNT_NUMBER = /^([A-Z]{2}\d{2}[A-Z0-9]{8,30}|\d{3}-\d{7}-\d{2})$/i;

  function statementMerchant(cols, at) {
    const filled = indexes => indexes.map(i => cols[i]).filter(Boolean);
    const name = filled(at.names).find(value => !ACCOUNT_NUMBER.test(value.replace(/\s/g, "")));
    if (name) return name.replace(/\s+/g, " ");
    const texts = filled(at.texts);
    // ING writes "Van: NAME" for a transfer and "9.34 uur - SHOP" for a card, each followed by a run of spaces.
    for (const text of texts) {
      const party = /(?:^|\s)(?:van|naar|de|vers|from|to) ?: ?(\S.*?)(?:\s{2,}|$)|\d[.:h]\d\d (?:uur|heures?|h) - (\S.*?)(?:\s{2,}|$)/i.exec(text);
      if (party) return party[1] || party[2];
    }
    return texts[0]?.replace(/\s+/g, " ").slice(0, 140) || cols[at.otherAccount] || "Imported Transaction";
  }

  // Several banks still export in the old Windows encoding.
  function statementText(bytes) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
  }

  function prepareCsv(text, sourceLabel = "Belgian CSV", targetSel = "__personal__") {
    const matchedAcct = state.accounts.find(a => a.id === targetSel);
    if (!matchedAcct && !["__personal__", "__shared__"].includes(targetSel)) return null;
    const rows = csvRows(text);
    if (!rows || rows.length < 2) return null;
    const at = statementColumns(rows), duplicate = importMatcher(false);
    const accountFrom = cell => matchedAcct ? formatAccountLabel(matchedAcct, false) : cell || sourceLabel;
    const read = [];
    let invalid = 0;
    for (const cols of rows.slice(at.start + 1)) {
      const amount = parseEuropeanAmount(cols[at.amount]);
      const date = normalizeDate(cols[at.date]);
      if (cols.length < at.width || cols.slice(at.width).some(Boolean) || !Number.isFinite(amount) || !date) { invalid++; continue; }
      // A refused payment moved no money, and neither did a notice from the bank.
      if (!amount || cols[at.refusal]) continue;
      const merchant = statementMerchant(cols, at);
      const account = accountFrom(cols[at.account]);
      const ownership = matchedAcct ? (matchedAcct.ownership || "personal") : (targetSel === "__shared__" ? "shared" : "personal");
      const counterpartyIban = normalizeIban(cols[at.otherAccount]);
      const category = autoCategorize(merchant, amount);
      const candidate = {
        id: "csv-" + importedRowId(),
        date,
        account,
        accountId: matchedAcct ? matchedAcct.id : null,
        ownership,
        counterpartyIban,
        merchant,
        category,
        amount,
        isTransfer: EXCLUDED_CATEGORIES.includes(category)
      };
      const before = { ...candidate, merchant: cols[at.oldMerchant < 0 ? 1 : at.oldMerchant] || "Imported Transaction",
        account: accountFrom(cols[at.oldAccount < 0 ? at.account : at.oldAccount]) };
      read.push({ candidate, before });
    }
    // The whole file under its own labels first, so that an old label never takes the match of another payment.
    const pending = read.filter(row => !duplicate(row.candidate)).filter(row => !duplicate(row.before)).map(row => row.candidate);
    return { pending, skipped: read.length - pending.length, invalid, revision: editNumber, snapshot: state };
  }

  function commitCsv(review) {
    if (!review?.pending.length || review.snapshot !== state || review.revision !== editNumber) return false;
    const added = review.pending.slice().reverse();
    state.transactions = added.concat(state.transactions);
    saveState();
    renderAll();
    runSmartCategorizeBatch(added, { showFeedback: false });
    return true;
  }

  function displayCsvPreview(review, destination) {
    const { pending, skipped, invalid } = review;
    document.getElementById("csvDestination").textContent = destination;
    document.getElementById("csvStats").innerHTML = [
      [L("New"), pending.length], [L("Duplicates"), skipped], [L("Invalid"), invalid]
    ].map(([label, count]) => `<div><strong>${count}</strong>${label}</div>`).join("");
    document.getElementById("csvSample").innerHTML = pending.slice(0, 4).map(t => `
      <div class="bank-row">
        <div><strong>${escapeHtml(t.merchant)}</strong><div class="muted">${escapeHtml(t.date)}</div></div>
        <strong>${fmtEUR(t.amount)}</strong>
      </div>`).join("");
    const extra = pending.length > 4 ? L`Showing 4 of ${pending.length} new transactions. ` : "";
    document.getElementById("csvNote").textContent = pending.length
      ? extra + L("Only new transactions will be added. Your balance stays unchanged.")
      : invalid ? L("No new transactions. Check your dates, amounts and column separators.") : L("All transactions are already recorded.");
    const confirm = document.getElementById("confirmCsv");
    confirm.hidden = !pending.length;
    confirm.textContent = L`Import ${pending.length} ${pending.length === 1 ? L("transaction") : L("transactions")}`;
    document.getElementById("csvReview").showModal();
  }

  // ---------- LIVE ENABLE BANKING MERGE ----------
  function mergeEnableBankingPayload(accountsList) {
    const duplicate = importMatcher(), lines = [], fresh = new Set(), seen = new Set();
    const bankOf = new Map(state.accounts.filter(a => a.uid || String(a.id).startsWith("eb-")).map(a => [a.id, a.bank]));
    let corrected = 0, missing = 0, invalid = 0;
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
      const bank = acc.bank || "Belgian Bank";
      bankOf.set(linkedAcc.id, bank);
      const txs = acc.transactions?.transactions || [];
      for (const t of txs) {
        const rawAmt = parseEuropeanAmount(t.transaction_amount?.amount);
        const booked = normalizeDate(t.booking_date) || normalizeDate(t.value_date);
        // Some banks, such as Belfius, only send transaction_date.
        const date = booked || normalizeDate(t.transaction_date);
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
          id: "ebtx-" + importedRowId(),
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
          isTransfer: EXCLUDED_CATEGORIES.includes(category)
        };
        const previousMerchant = t.creditor?.name || t.debtor?.name;
        const row = duplicate(candidate, previousMerchant) || candidate;
        if (row === candidate) {
          state.transactions.unshift(candidate);
          fresh.add(candidate);
        } else if (!seen.has(row) && row.amount === amount && row.date !== date) {
          // Early imports used the sync day when they found no date, and banks may correct theirs.
          // Some banks reuse a reference: the first line that carries it keeps the row.
          row.date = date;
          corrected++;
        }
        seen.add(row);
        lines.push({ row, bank, merchant: previousMerchant || merchant, date: booked });
      }
    }
    const first = replaceFirstImport(lines, bankOf, fresh);
    const addedTx = fresh.size - first.replaced;
    corrected += first.dates;

    const ownFlagged = detectOwnAccountTransfers();
    saveState();
    renderAll();
    const xferNote = ownFlagged > 0 ? L` (${ownFlagged} own/shared transfer(s) auto-excluded)` : "";
    const cut = [...new Set(accountsList.filter(a => a.transactions?.continuation_key).map(a => a.bank))].join(", ");
    showToast([
      L`Synced ${accountsList.length} live accounts & ${addedTx} new tx${xferNote}. ${missing} balances unavailable, ${invalid} invalid rows skipped.`,
      corrected + first.copies > 0 && L`${corrected} dates corrected, ${first.copies} duplicates removed.`,
      first.unsure > 0 && L`${first.unsure} older rows may be duplicates: their account is uncertain, so they were kept.`,
      cut && L`Some older transactions could not be loaded: ${cut}.`
    ].filter(Boolean).join(" "));
    if (fresh.size > 0) runSmartCategorizeBatch([...fresh], { showFeedback: false });
  }

  // ---------- AES-256-GCM BACKUP ----------
  const BACKUP_FORMAT = "koffers-aes256gcm-v3";

  // Convert in chunks. Spreading a long history into one call overflows the stack.
  function toBase64(bytes) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

  async function deriveAesKey(passphrase, salt, format) {
    // Files made before v3 used fewer iterations and must stay readable.
    const iterations = format === BACKUP_FORMAT ? 600000 : 210000;
    const keyMat = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      keyMat,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function exportEncryptedBackup() {
    const pass = document.getElementById("vaultPassphrase").value;
    if (!pass || pass.length < 8) { showToast(L("Enter a passphrase of at least 8 characters.")); return; }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(pass, salt, BACKUP_FORMAT);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(state))));
    const payload = { format: BACKUP_FORMAT, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(cipher) };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `koffers-backup-${belgianDate()}.koffers.enc`;
    a.click();
    showToast(L("Encrypted backup downloaded."));
  }

  async function importEncryptedBackup(file) {
    const pass = document.getElementById("vaultPassphrase").value;
    if (!pass || pass.length < 8) { showToast(L("Enter your backup passphrase first.")); return; }
    try {
      const payload = JSON.parse(await file.text());
      const key = await deriveAesKey(pass, fromBase64(payload.salt), payload.format);
      const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(payload.iv) }, key, fromBase64(payload.ciphertext));
      const restored = migrateState(JSON.parse(new TextDecoder().decode(plainBuf)));
      if (!window.confirm(L`Replace your current data with this backup (${restored.accounts.length} accounts, ${restored.transactions.length} transactions)? This replaces all local records and syncs to your vault when enabled.`)) return;
      state = restored;
      delete state._sync;
      saveState();
      renderAll();
      showToast(L("Encrypted backup restored."));
    } catch (_) {
      showToast(L("Decryption failed — wrong passphrase or invalid file."));
    }
  }

  // ---------- CLOUDFLARE WORKER API ----------
  async function checkEdgeStatus() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("bank_connected") === "1") {
      showToast(L("Belgian bank authorized! Open Banks and choose Sync linked accounts."));
      history.replaceState({}, "", "/");
    } else if (params.get("bank_error")) {
      // The address can be crafted by anyone. Only show our own text.
      showToast({
        __proto__: null,
        not_configured: L("Bank connections are not configured on this Worker."),
        refused: L("The bank connection was cancelled or refused."),
        invalid_state: L("This bank connection link has expired or was not started here. Nothing was linked.")
      }[params.get("bank_error")] || L("The bank connection failed. Try again."));
      history.replaceState({}, "", "/");
    }

    try {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error("status failed");
      edgeStatus = await res.json();
      if (!edgeStatus.ok) throw new Error("Invalid status");
      if (!claimBrowser()) return;
      const dot = document.getElementById("secDot");
      const label = document.getElementById("secLabel");
      const detail = document.getElementById("secDetail");
      if (edgeStatus.authMode === "cf-access") {
        dot.className = "dot";
        label.textContent = edgeStatus.preview ? L("Preview · Test data only") : L("Zero Trust Protected");
        detail.textContent = L`${edgeStatus.user} · Cloud: ${edgeStatus.kvEnabled ? L("On") : L("Local")}`;
      } else {
        dot.className = "dot warn";
        label.textContent = L("Local Dev Mode");
        detail.textContent = L`CSP Active · Cloud: ${edgeStatus.kvEnabled ? L("On") : L("Local")}`;
      }
      if (edgeStatus.kvEnabled) {
        await reconcileNow(false);
        await loadBankSessions();
      }
      renderAll();
    } catch (_) {
      edgeStatus.ok = false;
      setSyncButtonStatus(L("Retry Sync"));
      document.getElementById("secDot").className = "dot warn";
      document.getElementById("secLabel").textContent = L("Offline / Local Storage");
      document.getElementById("secDetail").textContent = L("Deploy to Cloudflare Workers for edge auth");
    }
  }

  // ---------- ACCOUNT MODAL ----------
  function syncOwnershipModalFields(changed = false) {
    const isShared = document.getElementById("aOwnership").value === "shared";
    document.getElementById("aShareWrap").style.display = isShared ? "flex" : "none";
    document.getElementById("aSharedWithWrap").style.display = isShared ? "flex" : "none";
    if (!isShared) {
      document.getElementById("aSharePct").value = 100;
    } else if (changed && Number(document.getElementById("aSharePct").value) === 100) {
      document.getElementById("aSharePct").value = 50;
    }
  }

  function addAccount(fields) {
    const account = {
      id: `acc-${crypto.randomUUID()}`, customName: true, ownership: "personal", sharePct: 100,
      sharedWith: "", iban: "", rawIban: "", connected: true, ...fields
    };
    state.accounts.push(account);
    return account;
  }

  function openAccountModal(account = null) {
    editingAccountId = account ? account.id : null;
    document.getElementById("accountModalTitle").textContent = editingAccountId ? L("Edit account") : L("Add account");
    document.getElementById("aBank").value = account ? account.bank : "";
    document.getElementById("aName").value = account ? account.name : "";
    document.getElementById("aType").value = account ? account.type : "Checking";
    document.getElementById("aBalance").value = account ? account.balance : 0;
    document.getElementById("aOwnership").value = account?.ownership || (activeScope === "shared" ? "shared" : "personal");
    document.getElementById("aSharePct").value = account?.ownership === "shared" ? (account.sharePct || 50) : 100;
    document.getElementById("aSharedWith").value = account?.sharedWith || "";
    document.getElementById("aIban").value = account ? (account.iban || "") : "";
    syncOwnershipModalFields(!editingAccountId);
    document.getElementById("accountModal").showModal();
    document.getElementById(account?.bank ? "aName" : "aBank").focus();
  }

  function openHoldingModal(holding = null) {
    editingHoldingId = holding ? holding.id : null;
    document.getElementById("holdingModalTitle").textContent = holding ? L`Edit ${holding.ticker}` : L("Add holding");
    document.getElementById("hTicker").value = holding ? holding.ticker : "";
    document.getElementById("hClass").value = holding ? holding.assetClass : "Equities";
    document.getElementById("hShares").value = holding ? holding.shares : 1;
    document.getElementById("hPrice").value = holding ? holding.price : "";
    document.getElementById("hCost").value = holding ? holding.cost : "";
    document.getElementById("hBroker").value = holding ? (holding.broker || "") : "";
    document.getElementById("holdingModal").showModal();
    document.getElementById(holding ? "hPrice" : "hTicker").focus();
  }

  // ---------- EVENTS & BOOTSTRAP ----------
  let selectCategories = "";
  // Rebuilt only when the categories change, keeping what is selected.
  function renderCategorySelects() {
    const names = allCategories();
    if (names.join("|") === selectCategories) return;
    selectCategories = names.join("|");
    const options = names.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(L(c))}</option>`).join("");
    for (const [id, all] of [["ruleCategory"], ["tCategory"], ["txCatFilter", `<option value="ALL">${L("All categories")}</option>`]]) {
      const select = document.getElementById(id), chosen = select.value;
      select.innerHTML = (all || "") + options;
      select.value = names.includes(chosen) ? chosen : all ? "ALL" : names[0];
    }
  }

  function populateSelects() {
    renderCategorySelects();
    document.getElementById("tDate").value = belgianDate();
  }

  function bindGuide() {
    const el = id => document.getElementById(id);
    const dialog = el("guide");
    const SOURCES = { salary: ["gSalary"], independent: ["gIndependent"], hourlyRate: ["gRate", "gHours"], fixedSupport: ["gSupport"] };
    const ESSENTIALS = ["gRent", "gFood", "gTransport", "gBills", "gOther"];
    const limitFields = [...dialog.querySelectorAll("[data-limit]")];
    const splits = [...dialog.querySelectorAll("[name=gSplit]")];
    let step = "welcome", added = [], resumable = false;

    const income = () => ({
      studies: el("gStudies").value, trackHours: el("gTrack").checked, officialRemaining: el("gOfficial").value,
      sources: Object.fromEntries(Object.keys(SOURCES).map(key => [key, el("g-" + key).checked])),
      salary: el("gSalary").value, independent: el("gIndependent").value, hourlyRate: el("gRate").value,
      hoursMonth: el("gHours").value, fixedSupport: el("gSupport").value, incomeDay: el("gIncomeDay").value
    });
    // Each step only answers its own question, so opening one from the list changes nothing else.
    const answers = (name = step) => ({
      income, amounts: income,
      essentials: () => ({ essentials: ESSENTIALS.map(id => el(id).value) }),
      split: () => ({ split: splits.find(s => s.checked)?.value }),
      goal: () => ({ goal: { name: el("gGoalName").value, target: el("gGoalTarget").value, saved: el("gGoalSaved").value, monthly: el("gGoalMonthly").value } })
    }[name]?.() || {});
    const draft = () => applyGuideBudget(state.budget, answers());
    const steps = () => guideSteps(income(), draft());

    function renderAccounts() {
      el("gAccounts").innerHTML = state.accounts.map(a => `<li><span><strong>${escapeHtml(a.name)}</strong>
        <small>${escapeHtml(a.bank)} · ${a.ownership === "shared" ? L("Shared") : L("Personal")}</small></span>
        <span class="sensitive">${a.balance == null ? L("Unavailable") : fmtEUR(a.balance)}</span>
        ${added.includes(a.id) ? `<button class="btn btn-sm" type="button" data-remove-account="${escapeHtml(a.id)}" aria-label="${L`Remove ${escapeHtml(a.name)}`}">✕</button>` : ""}</li>`).join("");
    }

    function refresh() {
      const { sources, studies } = income();
      for (const [key, ids] of Object.entries(SOURCES)) {
        for (const id of ids) {
          el(id).closest("label").hidden = !sources[key];
          el(id).disabled = !sources[key];
        }
      }
      el("gTrackField").hidden = studies === "notStudying" || (studies !== "studying" && !sources.hourlyRate);
      el("gOfficialField").hidden = el("gOfficial").disabled = el("gTrackField").hidden || !el("gTrack").checked;
      el("gIncomeResult").hidden = !Object.values(sources).some(Boolean);
      el("gIncomeDayField").hidden = el("gIncomeDay").disabled = el("gIncomeResult").hidden;
      const budget = draft(), plan = monthlyPlan(budget);
      el("gIncomeResult").textContent = plan.totalIncome ? L`${fmtEUR(plan.totalIncome)} of income in a normal month.` : L("Enter at least one amount to see your total.");
      el("gResult").textContent = !plan.totalIncome || !plan.baseline ? L("Add an income and your essentials to see what is left.")
        : plan.shortfall > 0 ? L`Essentials exceed this income by ${fmtEUR(plan.shortfall)}. You can still continue.`
        : L`${fmtEUR(plan.surplus)} left after essentials.`;

      const chosen = Boolean(el("gBank").value), shared = el("gKind").value === "shared";
      const bank = BELGIAN_BANKS.find(b => b.name === el("gBank").value);
      const live = edgeStatus.enableBankingEnabled && bank && !bank.auth.includes("Manual");
      el("gAccountFields").hidden = el("gAddAccount").hidden = !chosen;
      for (const id of ["gAccount", "gBalance"]) el(id).disabled = !chosen;
      el("gShare").disabled = !chosen || !shared;
      el("gShareField").hidden = !shared;
      el("gAccount").placeholder = accountName();
      el("gConnect").hidden = !live;
      if (live) el("gConnect").textContent = L`Connect ${bank.name} automatically`;

      el("gSplitIntro").textContent = L`You have ${fmtEUR(plan.surplus)} left after essentials each month. Koffers splits it so you know what is safe to spend.`;
      for (const input of splits) {
        const p = monthlyPlan(applyGuideBudget(state.budget, { split: input.value }));
        input.closest("label").querySelector("small").textContent = L`${fmtEUR(p.toBuffer)} reserve · ${fmtEUR(p.toInvest)} invested · ${fmtEUR(p.toFun + p.toAside)} free`;
      }
      const room = Math.round((plan.toFun + plan.toAside) * 100) / 100;
      el("gGoalMonthly").closest("label").hidden = el("gGoalMonthly").disabled = !room;
      el("gGoalMonthly").max = room;
      const [goal] = goalOutlooks(budget.goals.slice(0, 1), Math.round(plan.toAside * 100));
      el("gGoalResult").hidden = !goal?.target;
      el("gGoalResult").textContent = !goal?.left ? L("Goal reached.")
        : goal.months === null ? L`${fmtEUR(goal.left / 100)} left. Set something aside each month to see when you will get there.`
        : L`About ${goal.months} ${goal.months === 1 ? L("month") : L("months")} to go. ${fmtEUR(plan.toFun)} stays free each month.`;

      const limits = limitFields.reduce((sum, f) => sum + (f.dataset.limit === "Groceries" ? 0 : Math.max(0, Number(f.value) || 0)), 0);
      el("gLimitResult").hidden = !plan.totalIncome;
      el("gLimitResult").textContent = limits > plan.toFun ? L`These limits add up to ${fmtEUR(limits)}, more than your ${fmtEUR(plan.toFun)} of free money.`
        : L`You have ${fmtEUR(plan.toFun)} of free money each month. Groceries are already in your essentials.`;
    }

    const accountName = () => ({ Savings: L("Savings"), shared: L("Shared account") })[el("gKind").value] || L("Everyday");

    function renderSummary() {
      const plan = monthlyPlan(), goal = state.budget.goals.find(g => g.target > 0);
      const limits = Object.values(limitsFor("personal")).filter(v => Number(v) > 0).length;
      const lines = [
        [L("To spend freely"), plan.totalIncome ? L`${fmtEUR(plan.toFun)} per month` : ""],
        [L("Accounts"), state.accounts.length || ""],
        [L("Goal"), goal ? escapeHtml(goal.name || fmtEUR(goal.target)) : ""],
        [L("Spending limits"), limits || ""]
      ];
      el("gSummary").innerHTML = lines.map(([label, value]) => `<li><strong>${label}</strong> ${value || L("Later")}</li>`).join("");
    }

    function show(next) {
      const list = steps();
      step = list.includes(next) ? next : list[1];
      const at = list.indexOf(step), last = step === "start";
      dialog.querySelectorAll("[data-guide-step]").forEach(s => { s.hidden = s.dataset.guideStep !== step; });
      // Some steps depend on the answers, so a total would change along the way.
      el("guideCount").textContent = L`Step ${at + 1}`;
      el("guideProgress").max = GUIDE_STEPS.length;
      el("guideProgress").value = GUIDE_STEPS.indexOf(step) + 1;
      el("guideBack").hidden = !at;
      el("guideNext").textContent = last ? L("Go to my overview") : at ? L("Continue") : L("Start");
      // Closing a welcome message is a reflex: let people see the first question before offering to leave.
      el("guideSkip").hidden = last || !at;
      if (last) renderSummary();
      renderAccounts();
      refresh();
      dialog.querySelector(`[data-guide-step="${step}"] h2`).focus();
      dialog.querySelector(".guide-body").scrollTop = 0;
      // Phones often reload the page when someone checks a balance in another app.
      if (at && resumable && (state.guideStep !== step || state.guide !== "started")) {
        state.guide = "started";
        state.guideStep = step;
        saveState();
      }
    }

    function open(at = "welcome") {
      const b = state.budget, plan = monthlyPlan();
      added = [];
      // Reopening a finished setup to change one answer must not mark it as unfinished.
      resumable = state.guide !== "hidden" && setupUnfinished();
      el("gStudies").value = b.studies;
      el("gTrack").checked = ["hourly", "shifts"].includes(b.tracking);
      el("gOfficial").value = "";
      el("gIncomeDay").value = b.incomeDay ?? "";
      for (const [id, key] of [["gSalary", "salary"], ["gIndependent", "independent"], ["gRate", "hourlyRate"],
        ["gHours", "hoursMonth"], ["gSupport", "fixedSupport"], ["gOther", "survivalBaseline"]]) el(id).value = b[key] || "";
      for (const id of ESSENTIALS.slice(0, -1)) el(id).value = "";
      for (const key of Object.keys(SOURCES)) el("g-" + key).checked = b[key] > 0;
      el("gBank").innerHTML = `<option value="">${L("Choose a bank")}</option>` + BELGIAN_BANKS.map(bank =>
        `<option>${escapeHtml(bank.name)}</option>`).join("") + `<option value="Other">${L("Other")}</option>`;
      clearAccount();
      const preset = Object.keys(SPLITS).find(k => SPLITS[k][0] === plan.bufPct && SPLITS[k][1] === plan.invPct) || "";
      splits.forEach(input => { input.checked = input.value === preset; });
      splits.at(-1).closest("label").hidden = Boolean(preset);
      const [goal] = b.goals;
      el("gGoalName").value = goal?.name || "";
      el("gGoalTarget").value = goal?.target || "";
      el("gGoalSaved").value = (goal && goalProgressCents(goal) / 100) || "";
      el("gGoalMonthly").value = plan.toAside || "";
      const limits = limitsFor("personal");
      limitFields.forEach(f => { f.value = limits[f.dataset.limit] || ""; });
      dialog.showModal();
      show(at);
    }

    function clearAccount() {
      el("gBank").value = el("gAccount").value = el("gBalance").value = "";
      el("gKind").value = "Checking";
      el("gShare").value = 50;
    }

    const valid = () => ![...dialog.querySelectorAll(`[data-guide-step="${step}"] input`)].some(input => !input.disabled && !input.reportValidity());

    function saveAccount() {
      const kind = el("gKind").value, shared = kind === "shared";
      added.push(addAccount({
        bank: el("gBank").value, name: el("gAccount").value.trim() || accountName(), balance: el("gBalance").valueAsNumber,
        type: shared ? "Checking" : kind, ownership: shared ? "shared" : "personal", sharePct: shared ? Number(el("gShare").value) : 100
      }).id);
      clearAccount();
    }

    // Keep each confirmed step, even if the user closes the guide afterwards.
    function saveStep() {
      if (!valid()) return false;
      state.budget = draft();
      if (step === "accounts" && el("gBank").value) saveAccount();
      if (step === "limits") {
        const before = limitsFor("personal");
        for (const f of limitFields) if ((Number(f.value) || 0) !== (Number(before[f.dataset.limit]) || 0)) setLimit(f.dataset.limit, Number(f.value) || 0, "personal");
      }
      if (state.guide === "new") state.guide = "started";
      if (step === "income") state.studiesAsked = true;
      saveState();
      renderAll();
      return true;
    }

    function finish() {
      dialog.close();
      if (!resumable) return;
      const done = step === "start";
      state.guide = done ? "started" : "later";
      if (done) state.guideStep = "";
      saveState();
      renderFirstSteps();
      if (!done) showToast(L("Continue your setup here whenever you like."));
    }

    const move = by => { const list = steps(); show(list[list.indexOf(step) + by]); };
    el("guideNext").addEventListener("click", () => {
      if (step === "start") { finish(); switchView("overview"); return; }
      if (step !== "welcome" && !saveStep()) return;
      move(1);
    });
    el("guideBack").addEventListener("click", () => move(-1));
    el("guideSkip").addEventListener("click", finish);
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish(); });
    dialog.addEventListener("input", refresh);
    dialog.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target.matches("input:not([type=checkbox],[type=radio])")) el("guideNext").click();
    });
    el("gAddAccount").addEventListener("click", () => {
      if (!valid()) return;
      saveAccount();
      saveState();
      renderAll();
      renderAccounts();
      refresh();
      el("gBank").focus();
    });
    el("gAccounts").addEventListener("click", event => {
      const id = event.target.closest("[data-remove-account]")?.dataset.removeAccount;
      if (!id) return;
      state.accounts = state.accounts.filter(a => a.id !== id);
      added = added.filter(a => a !== id);
      saveState();
      renderAll();
      renderAccounts();
      el("gBank").focus();
    });
    el("gConnect").addEventListener("click", () => {
      const label = el("gBank").value;
      finish();
      switchView("banks");
      el("bankSearch").value = "";
      renderBanks();
      [...document.querySelectorAll("[data-connect-bank]")].find(b => b.dataset.bankLabel === label)?.click();
    });
    el("gImport").addEventListener("click", () => {
      finish();
      switchView("banks");
      if (added.length) el("csvTargetAccount").value = added[0];
      el("csvCard").scrollIntoView({ block: "center" });
      el("chooseCsv").focus();
    });
    el("gManual").addEventListener("click", () => {
      finish();
      el("quickTx").click();
    });
    el("openGuide").addEventListener("click", () => open());
    el("resumeGuide").addEventListener("click", () => openGuide());
    el("hideFirstSteps").addEventListener("click", () => {
      state.guide = "hidden";
      saveState();
      renderFirstSteps();
      showToast(L("Hidden. Find the setup guide again in My account."));
    });
    el("firstStepsList").addEventListener("click", event => {
      const target = event.target.closest("[data-step-target]")?.dataset.stepTarget;
      if (GUIDE_STEPS.includes(target)) open(target);
      else if (target) switchView(target);
    });
    openGuide = () => open(state.guideStep || "welcome");
  }
  let openGuide = () => {};

  function bindEvents() {
    document.querySelectorAll("button[data-view]").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.view))
    );
    document.querySelectorAll("[data-goto]").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (btn.dataset.goto === "transactions") resetLedgerFilters();
        switchView(btn.dataset.goto);
      })
    );
    document.querySelectorAll("[data-close-modal]").forEach((btn) =>
      btn.addEventListener("click", () => document.getElementById(btn.dataset.closeModal).close())
    );

    document.getElementById("btnPrivacy").addEventListener("click", event => {
      const masked = document.body.classList.toggle("privacy-blur");
      event.currentTarget.setAttribute("aria-pressed", String(masked));
      event.currentTarget.title = masked ? L("Show amounts") : L("Hide amounts");
    });
    document.getElementById("btnSyncCloud").addEventListener("click", () => syncVaultToCloud(false));
    document.getElementById("btnQuickCsv").addEventListener("click", () => {
      switchView("banks");
      document.getElementById("csvCard").scrollIntoView({ block: "center" });
      document.getElementById("csvTargetAccount").focus();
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

    bindGuide();

    // Accounts CRUD
    document.getElementById("btnOpenAddAccount").addEventListener("click", () => openAccountModal(null));
    document.getElementById("btnOpenAddAccountBanks").addEventListener("click", () => openAccountModal(null));

    document.getElementById("aOwnership").addEventListener("change", () => syncOwnershipModalFields(true));

    document.getElementById("showPersonal").addEventListener("click", () => {
      const personal = document.querySelector('#scopeSwitcher [data-scope="personal"]');
      personal.click();
      personal.focus();
    });
    document.getElementById("scopeSwitcher").addEventListener("click", (e) => {
      const btn = e.target.closest(".scope-btn");
      if (!btn) return;
      activeScope = btn.dataset.scope;
      document.getElementById("csvTargetAccount").value = "";
      localStorage.setItem("koffers_scope", activeScope);
      renderAll();
    });

    document.getElementById("btnSaveAccount").addEventListener("click", () => {
      const bank = document.getElementById("aBank").value.trim();
      const name = document.getElementById("aName").value.trim() || L("Account");
      const type = document.getElementById("aType").value;
      const balance = document.getElementById("aBalance").valueAsNumber;
      const ownership = document.getElementById("aOwnership").value === "shared" ? "shared" : "personal";
      const sharePct = ownership === "shared" ? Math.min(100, Math.max(1, Number(document.getElementById("aSharePct").value) || 50)) : 100;
      const sharedWith = ownership === "shared" ? document.getElementById("aSharedWith").value.trim() : "";
      const ibanInput = document.getElementById("aIban").value.trim();
      const parsedRawIban = normalizeIban(ibanInput);
      const maskedIban = parsedRawIban ? maskIbanDisplay(parsedRawIban) : ibanInput;
      document.getElementById("aBank").value = bank;
      for (const id of ["aBank", "aBalance", "aSharePct"]) {
        if (!document.getElementById(id).reportValidity()) return;
      }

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
        addAccount({ bank, name, type, balance, ownership, sharePct, sharedWith, iban: maskedIban, rawIban: parsedRawIban });
      }
      detectOwnAccountTransfers();
      saveState();
      document.getElementById("accountModal").close();
      renderAll();
      if (!editingAccountId) document.getElementById("csvTargetAccount").value = state.accounts[state.accounts.length - 1].id;
      showToast(editingAccountId ? L("Account updated.") : L("Account added."));
    });

    document.getElementById("ovAccounts").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-acct]");
      if (editBtn) {
        const acct = state.accounts.find((a) => a.id === editBtn.dataset.editAcct);
        if (acct) openAccountModal(acct);
        return;
      }
      const delBtn = e.target.closest("[data-del-acct]");
      if (delBtn && !window.confirm(L("Remove this account?"))) return;
      if (delBtn) {
        state.accounts = state.accounts.filter((a) => a.id !== delBtn.dataset.delAcct);
        saveState();
        renderAll();
        showToast(L("Account removed."));
      }
    });

    // CSV & Banks
    document.getElementById("bankAccounts").addEventListener("click", event => {
      const button = event.target.closest("[data-edit-acct]");
      if (!button) return;
      const account = state.accounts.find(a => a.id === button.dataset.editAcct);
      if (account) openAccountModal(account);
    });
    let review = null;
    const fileInput = document.getElementById("csvFileInput");
    const choose = document.getElementById("chooseCsv");
    const status = document.getElementById("csvStatus");
    const dialog = document.getElementById("csvReview");
    const target = document.getElementById("csvTargetAccount");
    choose.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileInput.value = "";
      const accountId = target.value;
      choose.disabled = target.disabled = true;
      status.textContent = L("Reading statement…");
      try {
        const text = statementText(await file.arrayBuffer());
        if (target.value !== accountId) {
          status.textContent = L("Destination changed. Choose the file again.");
          return;
        }
        review = prepareCsv(text, file.name, accountId);
        if (!review) {
          status.textContent = L("No readable rows. Check the header and CSV format.");
          return;
        }
        status.textContent = "";
        displayCsvPreview(review, target.options[target.selectedIndex].textContent);
      } catch {
        review = null;
        status.textContent = L("Could not read the file. Try a UTF-8 CSV export.");
      } finally {
        choose.disabled = target.disabled = false;
      }
    });
    dialog.addEventListener("close", () => { review = null; choose.focus(); });
    document.getElementById("confirmCsv").addEventListener("click", () => {
      const count = review?.pending.length;
      const imported = commitCsv(review);
      dialog.close();
      status.textContent = imported
        ? L`Added ${count} ${count === 1 ? L("transaction") : L("transactions")}. Review in Activity.`
        : L("Your data changed. Choose the file again to refresh the preview.");
    });

    document.getElementById("bankSearch").addEventListener("input", renderBanks);

    document.getElementById("bankDirectory").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-connect-bank]");
      if (!btn) return;
      if (btn.dataset.manual === "true") {
        openAccountModal({ id: null, bank: btn.dataset.bankLabel, name: "", type: "Checking", balance: 0 });
        return;
      }
      selectedBank = { aspsp: btn.dataset.connectBank, label: btn.dataset.bankLabel };
      document.getElementById("bankModalTitle").textContent = L`Connect ${selectedBank.label}`;
      document.getElementById("bankModalDesc").textContent = edgeStatus.enableBankingEnabled
        ? L`You will be redirected to ${selectedBank.label}'s official PSD2 Strong Customer Authentication (itsme® or mobile app) via Enable Banking. Consent is read-only and lasts 90 days.`
        : L`Live PSD2 secrets are not configured yet. Click Continue to add a manual/CSV account card for ${selectedBank.label} with your real balance.`;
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
        showToast(L(data.error || "Could not start PSD2 auth."));
      } else {
        openAccountModal({ id: null, bank: selectedBank.label, name: L("Everyday"), type: "Checking", balance: 0, iban: "" });
        editingAccountId = null;
      }
    });

    document.getElementById("bankSessions").addEventListener("click", async event => {
      const button = event.target.closest("[data-disconnect-bank]");
      if (!button || button.disabled) return;
      const buttons = document.querySelectorAll("[data-disconnect-bank]");
      buttons.forEach(b => { b.disabled = true; });
      await disconnectBank(button.dataset.disconnectBank);
      buttons.forEach(b => { b.disabled = false; });
    });

    document.getElementById("btnLiveSync").addEventListener("click", async () => {
      if (!edgeStatus.enableBankingEnabled) {
        showToast(L("Configure Enable Banking secrets on Cloudflare first (see README.md)."));
        return;
      }
      const res = await fetch("/api/banking/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) showToast(L(data.error || "PSD2 sync failed."));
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
    document.getElementById("adviceAllowed").addEventListener("change", event => {
      const allowed = event.target.checked, { entries } = state.advice;
      const erase = !allowed && entries.length > 0 &&
        window.confirm(L("Recording is off. Delete the history recorded so far too? Cancel to keep it."));
      changeAdvice({ allowed, entries: erase ? [] : entries });
    });
    document.getElementById("adviceDelete").addEventListener("click", () => {
      if (window.confirm(L("Delete the recommendation history?"))) changeAdvice({ ...state.advice, entries: [] });
    });
    document.getElementById("adviceList").addEventListener("click", event => {
      const button = event.target.closest("[data-advice]");
      if (button) changeAdvice({ ...state.advice, entries: state.advice.entries.filter(e => e.id !== button.dataset.advice) });
    });
    document.getElementById("btnSignOut").addEventListener("click", signOut);
    document.getElementById("btnErase").addEventListener("click", eraseBrowser);
    document.getElementById("openVaultDialog").addEventListener("click", openVaultDialog);
    document.getElementById("vaultForm").addEventListener("submit", submitVaultDialog);
    // Browsers let a second Escape through, so closing is checked as well.
    document.getElementById("vaultDialog").addEventListener("cancel", event => { if (vaultMode === "start") event.preventDefault(); });
    document.getElementById("vaultDialog").addEventListener("close", () => { if (needsEncryption()) openVaultDialog(); });

    document.getElementById("editProfile").addEventListener("click", () => {
      document.getElementById("profileSettings").open = true;
      document.getElementById("bStudies").focus();
      document.getElementById("profileSettings").scrollIntoView({ block: "start" });
    });
    for (const [id, key] of [["bStudies", "studies"], ["bTrack", "tracking"]]) {
      document.getElementById(id).addEventListener("change", event => {
        if (event.target.value === "shifts") beginShifts();
        else state.budget[key] = event.target.value;
        if (state.budget.studies === "notStudying") state.budget.tracking = "off";
        saveState();
        renderBudget();
        renderOverview();
      });
    }
    document.getElementById("overviewGrid").addEventListener("click", event => {
      const answer = event.target.closest("[data-studies]")?.dataset.studies;
      const section = event.target.closest("[data-section]")?.dataset.section;
      if (answer) {
        state.studiesAsked = true;
        state.budget.studies = answer;
        if (answer === "studying" && state.budget.tracking === "off") beginShifts();
        if (answer === "notStudying") state.budget.tracking = "off";
        saveState();
        renderAll();
        document.getElementById("pageTitle").focus({ preventScroll: true });
      }
      if (section) {
        openSection("budget", section);
      }
    });
    bindShifts();
    bindSubscriptions();
    bindCalendar();
    bindGoals();
    bindHousehold();
    const budgetFieldMap = {
      bSalary: "salary",
      bIndependent: "independent",
      bStudentHours: "studentHours",
      bHourlyRate: "hourlyRate",
      bHoursMonth: "hoursMonth",
      bFixedSupport: "fixedSupport",
      bSurvivalBaseline: "survivalBaseline",
      bSweepBuffer: "sweepBufferPct",
      bSweepInvest: "sweepInvestPct",
      bSweepAside: "sweepAsidePct",
      bBufferBalance: "bufferBalance",
      bTargetRunwayMonths: "targetRunwayMonths",
      bHoursYtdPrior: "hoursYtdPrior",
      bHoursQuota: "hoursQuota"
    };
    Object.entries(budgetFieldMap).forEach(([elId, key]) => {
      const field = document.getElementById(elId);
      field.addEventListener("blur", () => {
        if (field.validity.badInput || field.validity.rangeUnderflow || field.validity.rangeOverflow) {
          field.value = state.budget[key];
          showToast(L("Outside the allowed range. Previous value restored."));
        }
      });
      field.addEventListener("input", () => {
        if (field.validity.badInput || field.validity.rangeUnderflow || field.validity.rangeOverflow) return;
        state.budget[key] = Number(field.value) || 0;
        saveState();
        renderBudget();
        renderOverview();
      });
    });

    document.getElementById("incomeReliability").addEventListener("change", event => {
      const key = event.target.dataset.variable;
      if (!key) return;
      state.budget.variableSources = { ...state.budget.variableSources, [key]: event.target.checked };
      saveState();
      renderScenario();
    });
    const shareControls = document.getElementById("variableControls");
    shareControls.addEventListener("input", event => {
      const { share: key, memberShare } = event.target.dataset;
      if (memberShare) {
        householdShares[memberShare] = Number(event.target.value);
        return renderScenario();
      }
      if (!key) return;
      leanPreview[key] = Number(event.target.value);
      renderScenario();
    });
    shareControls.addEventListener("change", event => {
      const key = event.target.dataset.share;
      if (!key) return;
      state.budget.leanShares = { ...state.budget.leanShares, [key]: Number(event.target.value) };
      delete leanPreview[key];
      saveState();
      renderScenario();
    });
    document.getElementById("monthList").addEventListener("change", event => {
      const month = event.target.dataset.month;
      if (!month) return;
      const confirmed = new Set(state.budget.confirmedMonths);
      if (event.target.checked) confirmed.add(month);
      else confirmed.delete(month);
      state.budget.confirmedMonths = [...confirmed].sort();
      saveState();
      renderLeanMonths();
      const check = activeScope === "personal" ? predictionCheck() : null;
      renderMonthly(check);
      renderLimits(spendingHistory(), check);
    });
    document.getElementById("leanMonths").addEventListener("click", event => {
      if (event.target.closest("[data-complete-months]")) openCompleteMonths();
    });
    document.getElementById("predictionBody").addEventListener("click", event => {
      if (event.target.closest("[data-complete-months]")) openCompleteMonths();
    });
    document.getElementById("monthlyBody").addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const { completeMonths, unusualOneoff, usual } = button.dataset;
      if (completeMonths !== undefined) return openCompleteMonths();
      const tx = state.transactions.find(t => t.id === (unusualOneoff || usual));
      if (!tx) return;
      if (unusualOneoff) tx.oneOff = true;
      else state.budget.usualPurchases = [...state.budget.usualPurchases, tx.id];
      saveState();
      renderAll();
      // The pressed button is gone, so the keyboard stays in the card.
      document.getElementById("monthlyTitle").focus({ preventScroll: true });
    });
    document.getElementById("openLeanTest").addEventListener("click", () => openSection("plans", "limitScenario"));
    document.getElementById("growthLink").addEventListener("click", event => {
      simTyped = true;
      document.getElementById("simMonthly").value = event.currentTarget.dataset.amount;
      openSection("investments", "projectionCard");
    });
    document.getElementById("bIncomeDay").addEventListener("change", event => {
      const field = event.target, day = Situation.readDay(field.value);
      if (field.validity.badInput || (field.value !== "" && day === null)) {
        field.value = state.budget.incomeDay ?? "";
        return showToast(L("Outside the allowed range. Previous value restored."));
      }
      state.budget.incomeDay = day;
      saveState();
      renderAll();
    });
    document.getElementById("incomeDayForm").addEventListener("submit", event => {
      event.preventDefault();
      const field = document.getElementById("ovIncomeDay"), day = Situation.readDay(field.value);
      if (day === null) return field.reportValidity();
      state.budget.incomeDay = day;
      saveState();
      renderAll();
      document.getElementById("pageTitle").focus({ preventScroll: true });
    });
    document.getElementById("bSelfCosts").addEventListener("change", event => {
      const value = Situation.decimal(event.target.value.replace(/\s/g, "") || "0"), cents = Math.round(value * 100);
      if (value === null || !Number.isSafeInteger(cents)) {
        event.target.value = fmtHours((selfEmployment()?.costsCents || 0) / 100);
        return showToast(L("Enter the professional costs as a number."));
      }
      state.budget.selfEmployedCosts = cents ? { year: belgianYear(), cents } : null;
      saveState();
      renderAll();
    });
    document.getElementById("ovSetAsideForm").addEventListener("submit", event => {
      event.preventDefault();
      if (saveSetAside("ov")) document.getElementById("pageTitle").focus({ preventScroll: true });
    });
    document.getElementById("bSetAsideForm").addEventListener("change", () => saveSetAside("b"));
    document.getElementById("bSetAsideForm").addEventListener("submit", event => {
      event.preventDefault();
      saveSetAside("b");
    });
    document.getElementById("planForm").addEventListener("input", event => {
      if (event.target.name === "planKind") planKind = event.target.value;
      if (event.target.id === "planHours") planHoursEdited = true;
      renderPlans();
    });
    document.getElementById("planForm").addEventListener("submit", event => event.preventDefault());
    const planDialog = document.getElementById("planReview");
    let pendingPlan = null;
    document.getElementById("reviewPlan").addEventListener("click", () => {
      const change = activeScope === "personal" && planChange(planKind, Number(document.getElementById("planMonthly").value));
      if (!change) { renderPlans(); return; }
      pendingPlan = { shares: change.shares, kind: planKind, cents: change.moved, revision: editNumber, snapshot: state };
      document.getElementById("planChanges").innerHTML = [[L("Reserve"), "toBuffer"], [L("Investing"), "toInvest"],
        [L("Set aside"), "toAside"], [L("Flexible"), "toFun"]].filter(([, key]) => change.before[key] || change.after[key])
        .map(([label, key]) => `<div class="history-window"><span>${label}</span><strong>${
          change.before[key] === change.after[key] ? L`${fmtEUR(change.after[key])} · unchanged`
            : `${fmtEUR(change.before[key])} → ${fmtEUR(change.after[key])}`}</strong></div>`).join("");
      planDialog.showModal();
    });
    planDialog.addEventListener("close", () => { pendingPlan = null; });
    document.getElementById("applyPlan").addEventListener("click", () => {
      const item = pendingPlan;
      planDialog.close();
      if (!item || activeScope !== "personal" || item.snapshot !== state || item.revision !== editNumber) {
        renderPlans();
        showToast(L("Your data changed. Review the plan again."));
        return;
      }
      Object.assign(state.budget, item.shares);
      recordAdvice("plan", item.kind, item.cents, "accepted");
      // Prevent the same amount from being moved twice by accident.
      document.getElementById("planMonthly").value = "0";
      saveState();
      renderAll();
      showToast(L("Monthly plan updated. Adjust it any time in Budget."));
    });
    document.getElementById("plansPersonal").addEventListener("click", () => {
      document.getElementById("showPersonal").click();
    });
    document.getElementById("reviewScenario").addEventListener("click", () => {
      const scope = activeScope, shared = scope === "shared";
      if (!shared && scope !== "personal") return;
      const scenario = currentScenario();
      if (!scenario || !(scenario.plan.baseline > 0) || !scenario.applicable) { renderScenario(); return; }
      const changes = scenario.changes.map(r =>
        L(r.category) + " • " + (r.current ? fmtEUR(r.current / 100) : L("No limit")) + " → " + fmtEUR(r.proposed / 100));
      if (!window.confirm([shared ? L("Apply these shared limits until you change them?") : L("Apply these personal limits until you change them?"), ...changes,
        shared ? L("Your household plan will stay unchanged.") : L("Your planned income, hours and savings will stay unchanged.")].join("\n"))) return;
      const overrides = state.budget.limitsByScope || {};
      const limits = { ...overrides[scope] };
      for (const row of scenario.changes) {
        limits[row.category] = row.proposed / 100;
        recordAdvice("scenario", row.category, row.proposed, "accepted", scope);
      }
      state.budget.limitsByScope = { ...overrides, [scope]: limits };
      saveState();
      renderBudget();
      showToast(shared ? L("Shared spending limits updated. You find them in Budget.") : L("Personal spending limits updated. You find them in Budget."));
    });

    const limitDialog = document.getElementById("limitReview");
    let pendingLimit = null;
    document.getElementById("envelopesContainer").addEventListener("click", event => {
      const button = event.target.closest("[data-proposal],[data-decline]");
      if (!button) return;
      if (button.dataset.decline) {
        const declined = button.dataset.decline;
        refuseAdvice("limit", declined, Math.round(Number(button.dataset.amount) * 100));
        renderBudget();
        [...document.querySelectorAll("[data-env-cap]")].find(el => el.dataset.envCap === declined)?.focus({ preventScroll: true });
        return;
      }
      const category = button.dataset.proposal;
      const proposal = spendingHistory().suggestions.get(category);
      const adjusted = proposal && periodLimit(category, proposal.limit);
      const amount = adjusted?.amount ?? proposal?.limit;
      if (!proposal || amount !== Number(button.dataset.amount)) {
        renderBudget();
        showToast(L("Your history changed. Review the updated figures."));
        return;
      }
      const current = Number(limitsFor()[category]) || 0;
      const names = { personal: L("Personal"), shared: L("Shared"), my_share: L("My share"), all: L("All") };
      pendingLimit = { category, amount, scope: activeScope, revision: editNumber, snapshot: state };
      document.getElementById("limitTitle").textContent = L(category);
      document.getElementById("limitScope").textContent = L`Monthly limit · ${names[activeScope]}`;
      document.getElementById("limitCurrent").textContent = current > 0 ? fmtEUR(current) : L("No limit");
      document.getElementById("limitSuggested").textContent = fmtEUR(amount);
      document.getElementById("limitReason").textContent =
        L`Median spending in ${proposal.count} of the last 6 closed months, rounded up to the next euro. Months without spending are omitted. Missing statements can affect this estimate.` +
        (adjusted ? " " + L`Your calendar sets ${adjusted.pct}% of usual flexible spending this month (${adjusted.names}): ${fmtEUR(proposal.limit)} becomes ${fmtEUR(amount)}. An applied limit stays until you change it.` : "");
      const monthFormat = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
      document.getElementById("limitEvidence").innerHTML = proposal.observations.map(({ month, cents }) =>
        `<div><span>${monthFormat.format(new Date(month + "-01T00:00:00Z"))}</span><strong>${fmtEUR(cents / 100)}</strong></div>`
      ).join("");
      document.getElementById("applyLimit").disabled = current === amount;
      document.getElementById("applyLimit").textContent = current === amount ? L("Already set") : L("Apply limit");
      limitDialog.showModal();
    });
    limitDialog.addEventListener("close", () => { pendingLimit = null; });
    document.getElementById("applyLimit").addEventListener("click", () => {
      const item = pendingLimit;
      limitDialog.close();
      const limit = item && spendingHistory().suggestions.get(item.category)?.limit;
      if (!item || item.scope !== activeScope || item.snapshot !== state || item.revision !== editNumber || !limit ||
          (periodLimit(item.category, limit)?.amount ?? limit) !== item.amount) {
        renderBudget();
        showToast(L("Your data changed. Review the limit again."));
        return;
      }
      recordAdvice("limit", item.category, Math.round(item.amount * 100), "accepted");
      setLimit(item.category, item.amount);
      renderBudget();
      const input = [...document.querySelectorAll("[data-env-cap]")].find(el => el.dataset.envCap === item.category);
      input?.focus({ preventScroll: true });
      showToast(L("Monthly limit updated for this view."));
    });

    // Editable Envelope Caps (updates progress bar in-place so typing never loses focus)
    document.getElementById("envelopesContainer").addEventListener("input", (e) => {
      const inp = e.target.closest("[data-env-cap]");
      if (!inp) return;
      const cat = inp.dataset.envCap;
      if (!inp.validity.valid) return;
      const cap = Number(inp.value);
      if (!setLimit(cat, cap)) return;
      const envRow = inp.closest(".envelope");
      const bar = envRow?.querySelector(".bar-fill");
      if (bar) {
        bar.parentElement.hidden = cap <= 0;
        renderScenario();
        const stats = getCurrentMonthStats();
        const spent = stats.byCat[cat] || 0;
        const { pacePct } = monthPace();
        const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
        const cls = cap > 0 && spent > cap ? "over" : cap > 0 && pct > pacePct + 12 ? "warn" : "";
        bar.style.width = `${pct.toFixed(1)}%`;
        bar.className = `bar-fill ${cls}`;
      }
    });

    document.getElementById("merchantLookup").addEventListener("change", event => {
      state.merchantLookup = event.target.checked;
      saveState();
      showToast(state.merchantLookup ? L("Online lookup turned on.") : L("Online lookup turned off. Merchant names stay on your instance."));
    });
    // Rules
    // Live Merchant Lookup Tester
    document.getElementById("btnTestMerchant").addEventListener("click", async () => {
      const raw = document.getElementById("testMerchantInput").value.trim();
      if (!raw) return;
      const box = document.getElementById("testMerchantResult");
      box.className = "tester-result show";
      box.textContent = state.merchantLookup ? L("Checking your rules, the brand catalog and online sources…") : L("Checking your rules and the brand catalog…");
      try {
        const res = await fetch("/api/categorize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [{ id: "test", merchant: raw, amount: -10 }],
            userRules: state.rules,
            categories: state.categories,
            allowExternal: state.merchantLookup === true
          })
        });
        const data = await res.json();
        const r = data.results?.[0];
        if (!r) throw new Error("No result");
        const detail = r.detail ? ` — ${escapeHtml(r.detail)}` : "";
        box.innerHTML = `<strong>${L("Cleaned:")}</strong> <span class="mono">${escapeHtml(r.cleanName)}</span> → <span class="pill pill-info">${escapeHtml(L(r.category))}</span> ${renderSourceBadge(r.source)}<div class="muted" style="margin-top:4px;">${L`Confidence: ${Math.round((r.confidence || 0) * 100)}%${detail}`}</div>`;
      } catch (_) {
        const localCat = autoCategorize(raw, -10);
        box.innerHTML = L`Offline fallback: <strong>${escapeHtml(L(localCat))}</strong> (server unavailable).`;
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
      showToast(L`Rule added: "${kw}" → ${L(cat)}`);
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
      showToast(L`Curvo ${profileName} portfolio saved (${fmtEUR(currentVal)}).`);
    });

    document.getElementById("btnSaveHolding").addEventListener("click", () => {
      const ticker = document.getElementById("hTicker").value.trim().toUpperCase();
      document.getElementById("hTicker").value = ticker;
      for (const id of ["hTicker", "hShares", "hPrice", "hCost"]) {
        if (!document.getElementById(id).reportValidity()) return;
      }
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
      showToast(editingHoldingId ? L`Updated ${ticker}.` : L`Added holding ${ticker}.`);
    });

    document.getElementById("holdingsBody").addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-edit-holding]");
      if (editBtn) {
        const h = state.holdings.find((x) => x.id === editBtn.dataset.editHolding);
        if (h) openHoldingModal(h);
        return;
      }
      const delBtn = e.target.closest("[data-del-holding]");
      if (delBtn && !window.confirm(L("Remove this holding?"))) return;
      if (!delBtn) return;
      state.holdings = state.holdings.filter((h) => h.id !== delBtn.dataset.delHolding);
      saveState();
      renderAll();
    });
    document.getElementById("simMonthly").addEventListener("input", () => { simTyped = true; renderProjectionChart(); });
    document.getElementById("simReset").addEventListener("click", () => {
      simTyped = false;
      renderProjectionChart();
      document.getElementById("simMonthly").focus();
    });
    ["simRate", "simYears"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderProjectionChart);
    });

    // Transactions
    document.getElementById("txSearch").addEventListener("input", renderTransactions);
    document.getElementById("btnTxMore").addEventListener("click", showMoreRows);
    document.getElementById("txCatFilter").addEventListener("change", renderTransactions);
    document.getElementById("txAcctFilter").addEventListener("change", renderTransactions);
    const expense = document.getElementById("expense");
    document.getElementById("ovInsights").addEventListener("click", event => {
      const button = event.target.closest("[data-idea],[data-refuse]");
      if (!button) return;
      if (button.dataset.refuse !== undefined) {
        const refused = visibleIdeas[Number(button.dataset.refuse)];
        refuseAdvice("priority", prioritySubject(refused), null, refused.priority >= 4 ? "high" : "normal");
        renderOverview();
        document.getElementById("ovInsights").querySelector("button")?.focus();
        return;
      }
      const idea = visibleIdeas[Number(button.dataset.idea)];
      if (idea.target === "activity") {
        openMonthlyRows(idea.category ? "spending" : "");
        if (idea.category) {
          document.getElementById("txCatFilter").value = idea.category;
          renderTransactions();
        }
        return;
      }
      // A preview only: nothing is saved until the user moves a slider.
      if (idea.kind === "variable") leanPreview = Object.fromEntries(Situation.SOURCE_KEYS.map(key => [key, 50]));
      openSection(idea.target === "limitScenario" ? "plans" : "budget", idea.target);
    });

    bindCategorySuggestions();

    const dialogIdeas = document.getElementById("ideaReview");
    const goal = document.getElementById("ideaGoal");
    const consent = document.getElementById("sendIdeas");
    const answer = document.getElementById("ideaAnswer");
    let reviewed, activeRequest;
    function previewIdeas() {
      answer.textContent = "";
      document.getElementById("ideaPayload").textContent = JSON.stringify({
        goal: goal.value, signals: ideaSignals(reviewed), consent: true
      }, null, 2);
    }
    document.getElementById("askIdeas").addEventListener("click", () => {
      reviewed = visibleIdeas;
      previewIdeas();
      dialogIdeas.showModal();
    });
    goal.addEventListener("change", previewIdeas);
    dialogIdeas.addEventListener("close", () => activeRequest?.abort());
    consent.addEventListener("click", async () => {
      if (reviewed !== visibleIdeas) {
        answer.textContent = L("Your budget changed. Reopen this panel to review the new signals.");
        return;
      }
      const request = new AbortController();
      activeRequest = request;
      const timer = setTimeout(() => request.abort(), 8000);
      consent.disabled = goal.disabled = true;
      answer.textContent = L("Choosing a focus…");
      try {
        const response = await fetch("/api/budget-focus", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: document.getElementById("ideaPayload").textContent, signal: request.signal
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        const idea = reviewed.find(i => i.kind === result.kind && i.check);
        if (request.signal.aborted || !idea || reviewed !== visibleIdeas || !["check", "next"].includes(result.lens)) throw new Error();
        answer.textContent = idea.title + " — " + idea[result.lens];
      } catch {
        if (dialogIdeas.open) {
          const first = visibleIdeas.find(i => i.check);
          answer.textContent = first ? L`Local priority — ${first.title}. ${first.check}` : L("No AI selection available.");
        }
      } finally {
        clearTimeout(timer);
        consent.disabled = goal.disabled = false;
      }
    });

    const filterToggle = document.getElementById("txToggle");
    filterToggle.addEventListener("click", () => {
      filterToggle.setAttribute("aria-expanded", String(filterToggle.getAttribute("aria-expanded") !== "true"));
    });
    document.getElementById("txMonth").addEventListener("change", renderTransactions);
    document.getElementById("txFlow").addEventListener("change", renderTransactions);
    function resetLedgerFilters() {
      for (const id of ["txSearch", "txMonth", "txFlow"]) document.getElementById(id).value = "";
      for (const id of ["txCatFilter", "txAcctFilter"]) document.getElementById(id).value = "ALL";
      filterToggle.setAttribute("aria-expanded", "false");
    }
    function openMonthlyRows(flow) {
      resetLedgerFilters();
      document.getElementById("txFlow").value = flow;
      const month = document.getElementById("txMonth");
      const current = belgianDate().slice(0, 7);
      // The dashboard can stay open across a month boundary.
      if (![...month.options].some(option => option.value === current)) month.add(new Option(current, current));
      month.value = current;
      switchView("transactions");
    }
    document.getElementById("incomeLink").addEventListener("click", () => {
      const shared = activeScope === "shared", plan = shared ? householdPlan() : monthlyPlan();
      if (plan?.totalIncome > getCurrentMonthStats().income) {
        if (!shared) document.querySelector(".budget-settings").open = true;
        switchView("budget");
      }
      else openMonthlyRows("income");
    });
    document.getElementById("spendingLink").addEventListener("click", () => openMonthlyRows("spending"));
    document.getElementById("excludedRow").addEventListener("click", () => openMonthlyRows("excluded"));
    document.getElementById("txClear").addEventListener("click", () => {
      resetLedgerFilters();
      renderTransactions();
      document.getElementById("txSearch").focus();
    });
    const amountInput = document.getElementById("tAmount");
    const merchantInput = document.getElementById("tMerchant");
    function defaultCategory() {
      document.getElementById("merchantLabel").textContent = expense.checked ? L("Merchant") : L("Received from");
      merchantInput.placeholder = expense.checked ? L("e.g. Colruyt") : L("e.g. Employer");
      document.getElementById("btnSaveTx").textContent = expense.checked ? L("Add expense") : L("Add income");
      document.getElementById("tCategory").value = expense.checked ? "Other" : "Income";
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
    document.getElementById("txForm").addEventListener("submit", event => {
      event.preventDefault();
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
        isTransfer: EXCLUDED_CATEGORIES.includes(category)
      });
      saveState();
      document.getElementById("txModal").close();
      renderAll();
      showToast(L("Transaction added."));
    });
    document.getElementById("txLedgerBody").addEventListener("change", (e) => {
      const sel = e.target.closest("[data-tx-cat]");
      if (!sel) return;
      const tx = state.transactions.find((t) => t.id === sel.dataset.txCat);
      if (tx) {
        delete tx.manualInclusion;
        tx.category = sel.value;
        tx.catSource = "learned";
        tx.isTransfer = EXCLUDED_CATEGORIES.includes(tx.category);
        learnRuleFromEdit(tx.merchant, tx.category);
        saveState();
        renderAll();
        showToast(L`Updated & learned rule for "${cleanMerchantLocal(tx.merchant)}" → ${L(tx.category)}`);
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
          showToast(L`Tagged transaction as ${tx.ownership === "shared" ? L("Shared") : L("Personal")}.`);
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
      const oneOffBtn = e.target.closest("[data-tx-oneoff]");
      if (oneOffBtn) {
        const tx = state.transactions.find((t) => t.id === oneOffBtn.dataset.txOneoff);
        if (tx) {
          if (tx.oneOff) delete tx.oneOff;
          else tx.oneOff = true;
          saveState();
          renderAll();
        }
        return;
      }
      const delBtn = e.target.closest("[data-del-tx]");
      if (delBtn && !window.confirm(L("Remove this transaction?"))) return;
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
  // Another tab erased this browser. Close this one too, unless it still has something to save.
  window.addEventListener("storage", event => {
    if (event.key === STORAGE_KEY && event.newValue === null && !syncDirty && !syncInFlight) leaveErased();
  });

  document.addEventListener("DOMContentLoaded", () => {
    translatePage();
    for (const select of document.querySelectorAll("[data-language]")) {
      select.value = LANG;
      select.addEventListener("change", () => {
        localStorage.setItem("koffers_lang", select.value);
        location.reload();
      });
    }
    populateSelects();
    bindEvents();
    renderAll();
    void checkEdgeStatus().then(() => { if (locked || needsEncryption()) openVaultDialog(); else if (guideNeeded()) openGuide(); });
  });
})();
