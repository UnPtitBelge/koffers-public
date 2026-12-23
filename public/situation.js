// Student hours, subscriptions, next income and Overview order. Pure calculations: no page access, no text to translate.
window.KoffersSituation = (function () {
  "use strict";

  const MAX_SHIFT_MINUTES = 24 * 60;

  function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
    const time = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  }
  const text = value => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  const list = value => Array.isArray(value) ? value : [];
  const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;

  function cleanShift(raw) {
    if (!raw || !raw.id || !isDate(raw.date) || !Number.isInteger(raw.minutes) ||
        raw.minutes <= 0 || raw.minutes > MAX_SHIFT_MINUTES) return null;
    return {
      id: String(raw.id), date: raw.date, minutes: raw.minutes, employer: text(raw.employer),
      rate: number(raw.rate) && raw.rate > 0 ? raw.rate : null, student: raw.student !== false
    };
  }

  function cleanSubscription(raw) {
    if (!raw || !raw.id || !text(raw.name) || !Number.isSafeInteger(raw.cents) || raw.cents <= 0 ||
        !["month", "year"].includes(raw.period)) return null;
    return {
      id: String(raw.id), name: text(raw.name), cents: raw.cents, period: raw.period,
      nextDate: isDate(raw.nextDate) ? raw.nextDate : "", merchant: text(raw.merchant),
      accountId: raw.accountId ? String(raw.accountId) : "", cancelledOn: isDate(raw.cancelledOn) ? raw.cancelledOn : "",
      ...(raw.variable === true && { variable: true })
    };
  }

  const isIncomeDay = value => Number.isInteger(value) && value >= 1 && value <= 31;
  // A typed day of the month, or null.
  const readDay = value => /^\d{1,2}$/.test(String(value).trim()) && isIncomeDay(Number(value)) ? Number(value) : null;

  const PERIOD_KINDS = ["exams", "semester", "season"];
  const isPercentage = value => Number.isInteger(value) && value >= 0 && value <= 200;

  function cleanPeriod(raw) {
    if (!raw || !raw.id || !text(raw.name) || !PERIOD_KINDS.includes(raw.kind) || !isDate(raw.from) || !isDate(raw.to) ||
        raw.from > raw.to || daysBetween(raw.from, raw.to) > 365) return null;
    const { hoursPct = 100, limitsPct = 100 } = raw;
    if (!isPercentage(hoursPct) || !isPercentage(limitsPct)) return null;
    return { id: String(raw.id), name: text(raw.name), kind: raw.kind, from: raw.from, to: raw.to, hoursPct, limitsPct };
  }

  const MAX_GOALS = 12;

  // In priority order. The single goal of older vaults gets a fixed id, so two browsers agree on it.
  function cleanGoals(budget) {
    const b = budget || {}, old = b.goal;
    const raw = Array.isArray(b.goals) ? b.goals
      : old && (old.name || Number(old.target) > 0 || Number(old.saved) > 0) ? [{ ...old, id: "goal" }] : [];
    const amount = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
    const ids = new Set(), followed = new Set(), goals = [];
    for (const goal of raw) {
      if (!goal || !goal.id || ids.has(String(goal.id))) continue;
      const id = String(goal.id), name = text(goal.name).slice(0, 60), target = amount(goal.target), saved = amount(goal.saved);
      // A migrated goal holding only a saved amount stays, or the next load would lose that amount.
      if (!name && !target && !(id === "goal" && saved)) continue;
      const { by, hold, since } = goal;
      const accountId = goal.accountId && isDate(since) && !followed.has(String(goal.accountId)) ? String(goal.accountId) : "";
      ids.add(id);
      if (accountId) followed.add(accountId);
      goals.push({ id, name, target, saved, ...(isDate(by) && { by }), ...(hold === true && { hold }), ...(accountId && { accountId, since }) });
    }
    return goals.slice(0, MAX_GOALS);
  }

  const SOURCE_KEYS = ["salary", "independent", "hourlyRate", "fixedSupport"];

  // What each person puts into the shared accounts. Never mixed with a personal plan.
  function cleanHousehold(raw) {
    const h = raw || {}, cents = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
    const members = new Map(list(h.members).filter(m => m && m.id && text(m.name) && cents(m.cents))
      .map(m => [String(m.id), { id: String(m.id), name: text(m.name), cents: m.cents, variable: m.variable === true }]));
    return { members: [...members.values()], essentialsCents: cents(h.essentialsCents), reserveCents: cents(h.reserveCents) };
  }

  // Essentials come first, so a short month reduces the reserve before anything is missing.
  function householdPlan({ members, essentialsCents, reserveCents }) {
    if (!members.length) return null;
    const total = members.reduce((sum, m) => sum + m.cents, 0);
    const surplus = Math.max(0, total - essentialsCents), reserve = Math.min(reserveCents, surplus);
    return {
      sources: members.map(m => [m.name, m.cents, m.id]), totalIncome: total / 100, baseline: essentialsCents / 100,
      surplus: surplus / 100, shortfall: Math.max(0, essentialsCents - total) / 100,
      toBaseline: Math.min(total, essentialsCents) / 100, toBuffer: reserve / 100, toInvest: 0, toAside: 0, toFun: (surplus - reserve) / 100
    };
  }

  // Recommendation history: what was proposed and the answer, never merchants, records or typed text.
  const ADVICE_VERSION = 1; // Raise when the rules that make proposals change.
  const MAX_ADVICE = 200;
  const PLAN_KINDS = ["safety", "growth", "economy", "exams", "goal"];
  // "shortfall" and "setup" are left out: they cannot be refused.
  const PRIORITY_KINDS = ["hours", "selfEmployed", "selfEmployedMain", "flexible", "variable", "reserve", "recurring"];
  const CATEGORY_PRIORITIES = ["limit", "trend"];
  const SCOPES = ["personal", "my_share", "shared", "all"];
  const MAX_CATEGORIES = 20;

  // The trust boundary for category names, the AI's included: nothing that could become markup.
  function cleanCategoryName(raw) {
    const name = typeof raw !== "string" ? "" : raw.normalize("NFC").replace(/\s+/g, " ")
      .replace(/[^\p{L}\p{M}\p{N} &'’\/.()-]/gu, "").replace(/ +/g, " ").trim();
    // "constructor" and the like would read as values of the limit tables.
    return name.length >= 2 && name.length <= 30 && !(name in {}) ? name : "";
  }

  function cleanCategories(raw, builtin = []) {
    const seen = new Set(builtin.map(c => c.toLowerCase()));
    return list(raw).map(cleanCategoryName)
      .filter(name => name && !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()))
      .slice(0, MAX_CATEGORIES);
  }

  // Categories the user refused for a merchant, the latest 200.
  function cleanRefusals(raw) {
    const latest = new Map();
    for (const r of list(raw)) {
      const key = r?.key, category = r?.category;
      if (typeof key !== "string" || typeof category !== "string" || !key || key.length > 80 ||
          category.length < 2 || category.length > 30) continue;
      const id = JSON.stringify([key, category.toLowerCase()]);
      latest.delete(id);
      latest.set(id, { key, category });
    }
    return [...latest.values()].slice(-200);
  }

  function cleanAdviceEntry(raw, categories) {
    if (!raw || typeof raw.id !== "string" || !raw.id || !isDate(raw.date) || !Number.isInteger(raw.version) || raw.version < 1 ||
        !SCOPES.includes(raw.scope) || !["accepted", "refused"].includes(raw.decision)) return null;
    const { id, date, version, scope, kind, subject, cents, decision, level } = raw;
    const entry = { id, date, version, scope, kind, subject, cents, decision };
    if (kind === "priority") {
      const [head, category, ...rest] = String(subject).split("|");
      const known = category === undefined ? PRIORITY_KINDS.includes(head)
        : !rest.length && CATEGORY_PRIORITIES.includes(head) && categories.includes(category);
      return known && cents === null && ["high", "normal"].includes(level) ? { ...entry, level } : null;
    }
    const subjects = kind === "plan" ? PLAN_KINDS : kind === "limit" || kind === "scenario" ? categories : [];
    return subjects.includes(subject) && Number.isSafeInteger(cents) && cents > 0 ? entry : null;
  }

  function cleanAdvice(raw, categories = []) {
    return { allowed: raw?.allowed === true,
      entries: list(raw?.entries).map(entry => cleanAdviceEntry(entry, categories)).filter(Boolean).slice(-MAX_ADVICE) };
  }

  function lastAnswer(entries, { kind, subject, scope }) {
    const priority = kind === "priority";
    return entries.findLast(e => e.subject === subject && e.scope === scope && (e.kind === "priority") === priority);
  }

  // Whether the latest answer on this subject still hides a proposal: a priority with its urgency, or a suggested limit in cents.
  function adviceHides(entries, { kind, subject, scope, cents, urgency }, today) {
    const last = lastAnswer(entries, { kind, subject, scope });
    if (last?.decision !== "refused") return false;
    return kind === "priority" ? daysBetween(last.date, today) < 90 && !(urgency >= 4 && last.level === "normal")
      : Math.abs(cents - last.cents) * 5 <= last.cents;
  }

  // Fields added to an older budget, with anything unusable left out.
  function cleanSituation(budget) {
    const b = budget || {}, official = b.officialHours, opening = b.hoursOpening, costs = b.selfEmployedCosts, shares = b.leanShares || {};
    return {
      shifts: list(b.shifts).map(cleanShift).filter(Boolean),
      hoursOpening: opening && Number.isInteger(opening.year) && number(opening.hours)
        ? { year: opening.year, hours: opening.hours } : null,
      officialHours: official && isDate(official.date) && number(official.remaining)
        ? { date: official.date, remaining: official.remaining } : null,
      subscriptions: list(b.subscriptions).map(cleanSubscription).filter(Boolean),
      dismissedCharges: list(b.dismissedCharges).filter(key => typeof key === "string"),
      selfEmployedCosts: costs && Number.isInteger(costs.year) && Number.isSafeInteger(costs.cents) && costs.cents >= 0
        ? { year: costs.year, cents: costs.cents } : null,
      confirmedMonths: [...new Set(list(b.confirmedMonths).filter(m => typeof m === "string" && isDate(m + "-01")))].sort(),
      usualPurchases: [...new Set(list(b.usualPurchases).filter(id => typeof id === "string" && id))],
      leanShares: Object.fromEntries(SOURCE_KEYS.filter(key => Number.isInteger(shares[key]) && shares[key] >= 0 && shares[key] <= 100)
        .map(key => [key, shares[key]])),
      periods: list(b.periods).map(cleanPeriod).filter(Boolean),
      household: cleanHousehold(b.household),
      setAside: cleanSetAside(b.setAside),
      goals: cleanGoals(b),
      incomeDay: isIncomeDay(b.incomeDay) ? b.incomeDay : null
    };
  }

  const daysBetween = (from, to) => (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000;
  const round = hours => Math.round(hours * 100) / 100;

  // The balance copied from Student@work leads. Employers declare planned hours in advance,
  // so shifts worked after it was read may already be deducted. Never subtract them again.
  function hoursSummary(budget, today) {
    const quota = Number(budget.hoursQuota) || 0;
    if (budget.studies === "notStudying") return null;
    if (["hourly", "separate"].includes(budget.tracking)) {
      // Older trackers only know a total for the month and one for earlier months.
      const current = Number(budget.tracking === "hourly" ? budget.hoursMonth : budget.studentHours) || 0;
      const used = current + (Number(budget.hoursYtdPrior) || 0);
      return { left: Math.max(0, round(quota - used)), source: "count", date: "", quota, used, loggedMinutes: Math.round(used * 60),
        monthMinutes: Math.round(current * 60), payCents: 0, unpaid: 0, gap: null, stale: false };
    }
    if (budget.tracking !== "shifts") return null;
    const year = today.slice(0, 4), month = today.slice(0, 7);
    const shifts = list(budget.shifts).filter(s => s.date.startsWith(year) && s.date <= today);
    const student = shifts.filter(s => s.student), inMonth = shifts.filter(s => s.date.startsWith(month));
    const sum = items => items.reduce((all, s) => all + s.minutes, 0);
    const opening = budget.hoursOpening?.year === Number(year) ? budget.hoursOpening.hours : 0;
    const loggedMinutes = sum(student) + Math.round(opening * 60);
    const counted = Math.max(0, round(quota - loggedMinutes / 60));
    const official = budget.officialHours?.date.startsWith(year) && budget.officialHours.date <= today ? budget.officialHours : null;
    const left = official ? official.remaining : counted;
    return {
      left, source: official ? "official" : "count", date: official?.date || "", quota,
      used: official ? Math.max(0, round(quota - left)) : round(loggedMinutes / 60), loggedMinutes,
      monthMinutes: sum(inMonth),
      payCents: inMonth.reduce((all, s) => all + Math.round((s.rate || 0) * 100 * s.minutes / 60), 0),
      unpaid: inMonth.filter(s => !s.rate).length,
      gap: official && loggedMinutes ? round(quota - loggedMinutes / 60 - left) : null,
      stale: Boolean(official) && daysBetween(official.date, today) > 30 && student.some(s => s.date > official.date)
    };
  }

  // Older trackers hold totals without dates. Their hours become this year's starting point.
  function startShifts(budget, openingHours, year) {
    const hours = Math.max(0, Number(openingHours) || 0);
    return { ...budget, tracking: "shifts", hoursOpening: hours ? { year, hours } : null };
  }

  // Accepts a decimal comma. Returns null for anything that is not a plain positive number or zero.
  function decimal(value) {
    const clean = String(value ?? "").trim().replace(",", ".");
    return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
  }
  const blankAsZero = value => String(value ?? "").trim() === "" ? 0 : decimal(value);

  function readShift(form, today) {
    if (!isDate(form.date) || form.date > today) return { error: "date" };
    const hours = blankAsZero(form.hours), extra = blankAsZero(form.minutes);
    const minutes = hours === null || extra === null ? 0 : Math.round(hours * 60 + extra);
    if (minutes <= 0 || minutes > MAX_SHIFT_MINUTES) return { error: "duration" };
    const rate = blankAsZero(form.rate);
    if (rate === null) return { error: "rate" };
    return { shift: { date: form.date, minutes, employer: text(form.employer), rate: rate || null, student: Boolean(form.student) } };
  }

  function readBalance(form, today) {
    const remaining = decimal(form.remaining);
    if (remaining === null) return { error: "remaining" };
    if (!isDate(form.date) || form.date > today) return { error: "date" };
    return { balance: { date: form.date, remaining } };
  }

  const sameShift = (shifts, shift) => shifts.some(s => s.id !== shift.id && s.date === shift.date &&
    s.minutes === shift.minutes && s.employer.toLowerCase() === shift.employer.toLowerCase());

  // ---------- Student self-employment ----------
  // Yearly professional income limits in cents. INASTI, read 2026-12-23: https://www.inasti.be/fr/cotisations-sociales-en-tant-quetudiant-independant
  const SELF_EMPLOYED_THRESHOLDS = { 2026: [868704, 1737408] };

  // receivedCents: self-employment payments of this calendar year up to today.
  function selfEmployedSummary(budget, receivedCents, today) {
    if (budget.studies !== "studying" || !(budget.independent > 0 || receivedCents > 0)) return null;
    const year = Number(today.slice(0, 4));
    const costsCents = budget.selfEmployedCosts?.year === year ? budget.selfEmployedCosts.cents : 0;
    const incomeCents = Math.max(0, receivedCents - costsCents);
    const projectedCents = incomeCents + Math.round((Number(budget.independent) || 0) * 100) * (12 - Number(today.slice(5, 7)));
    const thresholds = SELF_EMPLOYED_THRESHOLDS[year] || null;
    const band = cents => thresholds && ["none", "reduced", "main"][thresholds.filter(limit => cents >= limit).length];
    return { year, receivedCents, costsCents, incomeCents, projectedCents, thresholds, band: band(incomeCents), projectedBand: band(projectedCents) };
  }

  // ---------- Self-employment: what to set aside ----------
  const VAT_RATES = [0, 6, 12, 21];

  function cleanSetAside(raw) {
    if (!raw || !VAT_RATES.includes(raw.vat) || !Number.isInteger(raw.share) || raw.share < 0 || raw.share > 80) return null;
    return { vat: raw.vat, share: raw.share, accountId: typeof raw.accountId === "string" ? raw.accountId : "" };
  }

  // First and last day of the calendar quarter, `back` quarters before the one of today.
  function quarter(today, back = 0) {
    const [year, month] = today.split("-").map(Number);
    const from = new Date(Date.UTC(year, (Math.floor((month - 1) / 3) - back) * 3, 1)).toISOString().slice(0, 10);
    return { from, to: addMonths(from, 2, 31) };
  }

  // Keep the fund names in step with the "Business expenses" group of src/categorizer.js.
  const FUND_PAYEE = /(?<![\p{L}\p{N}])(group s|partena|xerius|acerta|avixi|ucm)(?![\p{L}\p{N}])|liantis|securex|caisse d'assurances sociales|sociaal verzekeringsfonds|cotisations sociales|sociale bijdragen?/iu;
  const word = words => new RegExp(`(?<![\\p{L}\\p{N}])(${words})(?![\\p{L}\\p{N}])`, "iu");
  const MINISTRY = word("spf|fod|fps"), VAT_WORD = word("tva|btw");
  const isTaxPayee = label => (MINISTRY.test(label) && /finan/i.test(label)) || /minfin/i.test(label) || VAT_WORD.test(label);

  // received: self-employment payments, VAT included, as { date, cents }. moved: { own, mirror } of the chosen
  // account as for goalSaved, or null without one. paid: business payments as { date, cents, payee, chosen },
  // chosen when made from that account.
  function setAsideSummary({ received, moved, paid = [], settings, today }) {
    const figures = ({ from, to }) => {
      const within = items => items.filter(p => p.date >= from && p.date <= to && p.date <= today);
      const sum = items => items.reduce((all, p) => all + p.cents, 0);
      const receivedCents = sum(within(received));
      const vatCents = Math.round(receivedCents * settings.vat / (100 + settings.vat));
      const shareCents = Math.round((receivedCents - vatCents) * settings.share / 100);
      const own = within(moved?.own || []);
      // Only what came in counts. An account with records speaks for itself, as for a goal.
      const movedCents = own.length ? sum(own.filter(p => p.cents > 0))
        : -sum(within(moved?.mirror || []).filter(p => p.cents < 0)) || 0;
      // What left the chosen account was counted when it came in.
      const direct = within(paid).filter(p => !p.chosen);
      const funds = within(paid).filter(p => FUND_PAYEE.test(p.payee));
      const fundCents = sum(direct.filter(p => FUND_PAYEE.test(p.payee)));
      const paidCents = fundCents + sum(direct.filter(p => !FUND_PAYEE.test(p.payee) && isTaxPayee(p.payee)));
      return { from, to, receivedCents, vatCents, shareCents, neededCents: vatCents + shareCents, movedCents, paidCents, fundCents,
        fund: funds.length ? { cents: sum(funds), date: funds.map(p => p.date).sort().at(-1) } : null };
    };
    const missing = q => Math.max(0, q.neededCents - q.movedCents - q.paidCents);
    const current = figures(quarter(today));
    // Until the VAT date, the quarter just ended stays in sight.
    const ended = Number(today.slice(5, 7)) % 3 === 1 && Number(today.slice(8)) <= 25 ? figures(quarter(today, 1)) : null;
    const previous = ended?.receivedCents ? ended : null;
    // What is settled now pays off the quarter just ended first. A fund payment belongs to its own quarter.
    if (previous) {
      for (const [key, available] of [["movedCents", current.movedCents], ["paidCents", current.paidCents - current.fundCents]]) {
        const used = Math.min(missing(previous), available);
        previous[key] += used;
        current[key] -= used;
      }
      previous.missingCents = missing(previous);
    }
    current.missingCents = missing(current);
    const deadlines = [{ kind: "contributions", date: current.to, ...(current.fund && { paid: current.fund }) }];
    if (settings.vat) {
      const { from, to } = previous || current;
      deadlines.push({ kind: "vat", date: addMonths(to, 1, 25), from, to });
    }
    return { ...current, previous, deadlines: deadlines.sort((a, b) => a.date.localeCompare(b.date)) };
  }

  // ---------- Subscriptions ----------
  const PRICE_TOLERANCE = 0.2, CANCELLED_WATCH_DAYS = 60;
  const same = value => text(value).toLowerCase();
  const chargeKey = (merchant, cents) => `${same(merchant)}|${cents}`;
  const nearAmount = (cents, reference) => Math.abs(cents - reference) <= reference * PRICE_TOLERANCE;
  const nearVariable = (cents, reference) => Math.abs(cents - reference) * 2 <= reference;
  // The amount of a variable bill changes, so its dismissal cannot depend on it.
  const candidateKey = c => chargeKey(c.merchant, c.variable ? "variable" : c.cents);
  const VARIABLE_CATEGORIES = ["Utilities & Telecom", "Kot / Housing", "Healthcare", "Insurance", "Subscriptions"];

  // payments: one merchant's, as { date, cents, category }. months: the last three closed ones.
  // Returns the median of a bill that varies, or null.
  function variableCharge(payments, months) {
    if (payments.length !== 3 || !months.every(month => payments.some(p => p.date.startsWith(month))) ||
        !payments.every(p => VARIABLE_CATEGORIES.includes(p.category))) return null;
    const [low, median, high] = payments.map(p => p.cents).sort((a, b) => a - b);
    return low !== high && nearVariable(low, median) && nearVariable(high, median) ? median : null;
  }

  // Confirmed charges know their merchant. A manual entry matches its name inside the bank label.
  const words = value => same(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  function sameCompany(sub, merchant) {
    if (sub.merchant) return same(merchant) === same(sub.merchant);
    return Boolean(words(sub.name)) && ` ${words(merchant)} `.includes(` ${words(sub.name)} `);
  }

  // Each payment belongs to one subscription at most. Exact amounts go first. A close amount is a price change
  // only when that subscription was not already paid in the same period: otherwise it is another service.
  function assignPayments(subs, payments) {
    const paid = new Map(subs.map(sub => [sub, []])), rest = [];
    const byStatus = [...subs].sort((a, b) => Boolean(a.cancelledOn) - Boolean(b.cancelledOn));
    for (const payment of payments) {
      const exact = byStatus.find(sub => sub.cents === payment.cents && sameCompany(sub, payment.merchant));
      if (exact) paid.get(exact).push(payment); else rest.push(payment);
    }
    for (const payment of rest) {
      const near = byStatus.find(sub => {
        const period = payment.date.slice(0, sub.period === "year" ? 4 : 7);
        return !sub.variable && nearAmount(payment.cents, sub.cents) && sameCompany(sub, payment.merchant) &&
          !paid.get(sub).some(p => p.cents === sub.cents && p.date.startsWith(period));
      }) || byStatus.find(sub => sub.variable && nearVariable(payment.cents, sub.cents) && sameCompany(sub, payment.merchant));
      if (near) paid.get(near).push(payment);
    }
    return paid;
  }

  function addMonths(date, months, day) {
    const [year, month] = date.split("-").map(Number);
    const last = new Date(Date.UTC(year, month - 1 + months + 1, 0));
    last.setUTCDate(Math.min(day, last.getUTCDate()));
    return last.toISOString().slice(0, 10);
  }

  // Dates are estimates: banks move payments around weekends and holidays.
  function nextDate(sub, payments, today) {
    if (sub.nextDate >= today) return sub.nextDate;
    const dates = payments.map(p => p.date).sort();
    const from = dates.at(-1) || sub.nextDate;
    if (!from) return "";
    // The end of a short month hides the usual day, so look at earlier payments too.
    const endOfMonth = addMonths(from, 0, 31) === from;
    const day = Math.max(...(endOfMonth && dates.length ? dates.slice(-3) : [from]).map(d => Number(d.slice(8))));
    const step = sub.period === "year" ? 12 : 1;
    let date = from;
    for (let n = step; date < today || date === from; n += step) date = addMonths(from, n, day);
    return date;
  }

  // payments: the user's own outgoing payments, as { date, cents, merchant }.
  function subscriptionSummary(budget, payments, candidates, today) {
    const all = list(budget.subscriptions), dismissed = new Set(list(budget.dismissedCharges));
    const assigned = assignPayments(all, payments.filter(p => p.date <= today)), paid = sub => assigned.get(sub);
    const known = new Set([...assigned.values()].flat().map(p => chargeKey(p.merchant, p.cents)));
    const active = all.filter(s => !s.cancelledOn).map(sub => {
      const own = paid(sub), latest = [...own].sort((a, b) => a.date.localeCompare(b.date)).at(-1);
      const newCents = !sub.variable && latest && latest.cents !== sub.cents ? latest.cents : null;
      return { sub, nextDate: nextDate(sub, own, today), newCents, payments: own };
    });
    const yearlyCents = active.reduce((sum, { sub }) => sum + sub.cents * (sub.period === "year" ? 1 : 12), 0);
    const upcoming = active.filter(a => a.nextDate).sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0];
    return {
      monthlyCents: Math.round(yearlyCents / 12), yearlyCents, active,
      next: upcoming ? { name: upcoming.sub.name, date: upcoming.nextDate } : null,
      toConfirm: candidates.filter(c => !dismissed.has(candidateKey(c)) && (c.variable
        ? !all.some(sub => sameCompany(sub, c.merchant))
        : !known.has(candidateKey(c)) && !all.some(sub => sub.cents === c.cents && sameCompany(sub, c.merchant)))),
      changed: active.filter(a => a.newCents).map(a => ({ id: a.sub.id, cents: a.newCents })),
      chargedAfterCancel: all.filter(s => s.cancelledOn).flatMap(sub => {
        const late = paid(sub).filter(p => p.date > sub.cancelledOn && daysBetween(p.date, today) <= CANCELLED_WATCH_DAYS)
          .sort((a, b) => a.date.localeCompare(b.date)).at(-1);
        return late ? [{ id: sub.id, name: sub.name, date: late.date, cents: late.cents }] : [];
      })
    };
  }

  function readSubscription(form) {
    const name = text(form.name), amount = decimal(form.amount), cents = Math.round((amount || 0) * 100);
    if (!name) return { error: "name" };
    if (cents <= 0 || !Number.isSafeInteger(cents)) return { error: "amount" };
    return { subscription: { name, cents, period: form.period === "year" ? "year" : "month", nextDate: isDate(form.nextDate) ? form.nextDate : "",
      ...(form.variable && { variable: true }) } };
  }

  // ---------- Calendar ----------
  function readPeriod(form) {
    if (!text(form.name)) return { error: "name" };
    if (!isDate(form.from)) return { error: "from" };
    if (!isDate(form.to) || form.to < form.from || daysBetween(form.from, form.to) > 365) return { error: "to" };
    const percent = value => String(value ?? "").trim() === "" ? 100 : decimal(value);
    const hoursPct = percent(form.hoursPct), limitsPct = percent(form.limitsPct);
    if (!isPercentage(hoursPct)) return { error: "hours" };
    if (!isPercentage(limitsPct)) return { error: "limits" };
    return { period: { name: text(form.name), kind: PERIOD_KINDS.includes(form.kind) ? form.kind : "exams",
      from: form.from, to: form.to, hoursPct, limitsPct } };
  }

  // Each day takes the fewest hours and the spending change furthest from usual, then the month is averaged.
  function periodEffect(periods, month) {
    const sorted = [...list(periods)].sort((a, b) => a.from.localeCompare(b.from)), names = new Set();
    const [year, number] = month.split("-").map(Number);
    const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
    let hours = 0, limits = 0;
    for (let day = 1; day <= days; day++) {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      const on = sorted.filter(p => p.from <= date && date <= p.to);
      for (const p of on) names.add(p.name);
      hours += on.length ? Math.min(...on.map(p => p.hoursPct)) : 100;
      // Equally far above and below: keep the lower one.
      limits += on.map(p => p.limitsPct).sort((a, b) => Math.abs(b - 100) - Math.abs(a - 100) || a - b)[0] ?? 100;
    }
    return { hoursPct: Math.round(hours / days), limitsPct: Math.round(limits / days), names: [...names] };
  }

  // In progress, or starting within 14 days.
  const nearPeriods = (periods, today) => list(periods).filter(p => p.to >= today && daysBetween(today, p.from) <= 14)
    .sort((a, b) => a.from.localeCompare(b.from));

  // ---------- Goals ----------
  // Months run from next month through the deadline month, at least one.
  function monthsUntil(by, today) {
    const index = date => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
    return Math.max(1, index(by) - index(today));
  }

  // Null without a deadline or once it passed.
  function monthlyNeed(leftCents, by, today) {
    if (!isDate(by) || by < today) return null;
    return Math.ceil(leftCents / monthsUntil(by, today));
  }

  // Saved cents of a goal that follows an account. ownTransfers holds every record of that account,
  // with zero cents when it is not a transfer: any record after `since` means the account speaks for itself.
  // mirrorTransfers are the other accounts' transfers to it, as recorded there, so their sign is reversed.
  function goalSaved({ saved, since }, ownTransfers, mirrorTransfers, today) {
    const cents = Math.round(saved * 100);
    if (!since) return cents;
    const recorded = tx => tx.date > since && tx.date <= today;
    const sum = items => items.reduce((all, tx) => all + tx.cents, 0);
    const own = ownTransfers.filter(recorded);
    return Math.max(0, cents + (own.length ? sum(own) : -sum(mirrorTransfers.filter(recorded))));
  }

  // The monthly amount serves the goals in order, and what is left of a month goes to the next goal.
  // Amounts go in as euros and come out as cents.
  function goalsOutlook(goals, monthlyCents, today) {
    let queued = 0;
    return goals.map(goal => {
      const target = Math.round(goal.target * 100), saved = Math.round(goal.saved * 100);
      const left = Math.max(0, target - saved);
      queued += left;
      const months = !target ? null : !left ? 0 : monthlyCents > 0 ? Math.ceil(queued / monthlyCents) : null;
      const need = target ? monthlyNeed(left, goal.by, today) : null;
      const met = !target || !isDate(goal.by) ? null
        : !left || (need !== null && months !== null && months <= monthsUntil(goal.by, today));
      const percent = target ? Math.min(100, Math.round(saved / target * 1000) / 10) : 0;
      return { target, saved, left, percent, months, need, met };
    });
  }

  // ---------- Bill forecast ----------
  // A month-end payment counts as day 31. Null when the days move by more than 5.
  function usualDay(dates) {
    const days = dates.map(date => addMonths(date, 0, 31) === date ? 31 : Number(date.slice(8))).sort((a, b) => a - b);
    return days.at(-1) - days[0] <= 5 ? days[Math.floor(days.length / 2)] : null;
  }

  // subscriptions: the active entries of subscriptionSummary. charges: { name, cents, dates, paid }.
  function billForecast(subscriptions, charges, today) {
    const month = today.slice(0, 7), following = addMonths(today, 1, 1).slice(0, 7), items = [];
    let unreliable = 0;
    const add = (name, cents, about, date, late = false) => {
      if (date && date.slice(0, 7) <= following) items.push({ name, cents, date, late, ...(about && { about }) });
    };
    for (const { sub, nextDate: first, payments } of subscriptions) {
      const monthly = sub.period === "month", period = today.slice(0, monthly ? 7 : 4);
      const paid = payments.some(p => p.date.startsWith(period));
      const expected = nextDate(sub, payments, month + "-01");
      const late = !paid && expected.startsWith(month) && expected < today && payments.some(p => p.date < period);
      if (late) add(sub.name, sub.cents, sub.variable, expected, true);
      let date = first;
      if (late || (paid && first.startsWith(month))) date = monthly ? nextDate(sub, payments, following + "-01") : "";
      add(sub.name, sub.cents, sub.variable, date);
      if (monthly && date.startsWith(month)) add(sub.name, sub.cents, sub.variable, nextDate(sub, payments, following + "-01"));
    }
    for (const { name, cents, dates, paid, variable } of charges) {
      const day = usualDay(dates);
      if (day === null) { unreliable++; continue; }
      const current = addMonths(today, 0, day);
      if (!paid) add(name, cents, variable, current, current < today);
      add(name, cents, variable, addMonths(today, 1, day));
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    const months = [month, following].map(key => {
      const own = items.filter(item => item.date.startsWith(key));
      return { month: key, cents: own.reduce((sum, item) => sum + item.cents, 0), items: own };
    });
    return { months, unreliable };
  }

  // ---------- Next income ----------
  const INCOME_CATEGORIES = ["Income", "Salary", "Self-employment", "Student Paycheck", "Allowance / Support"];

  // payments: the user's own incoming payments, without transfers, as { date, cents, merchant, category }.
  // A typed day wins over detection. Returns { date, name, late } or null.
  function nextIncome(payments, incomeDay, today) {
    if (isIncomeDay(incomeDay)) {
      const date = addMonths(today, 0, incomeDay);
      return { date: date < today ? addMonths(today, 1, incomeDay) : date, name: "", late: false };
    }
    const month = today.slice(0, 7), closed = [-3, -2, -1].map(n => addMonths(today, n, 1).slice(0, 7));
    const sources = new Map();
    // A category with a spending name is a refund.
    for (const payment of payments) {
      const key = same(payment.merchant);
      if (!key || payment.date > today || !INCOME_CATEGORIES.includes(payment.category)) continue;
      if (!sources.has(key)) sources.set(key, []);
      sources.get(key).push(payment);
    }
    const regular = [...sources.values()].flatMap(own => {
      const largest = closed.map(key => own.filter(p => p.date.startsWith(key)).sort((a, b) => b.cents - a.cents)[0]);
      if (!largest.every(Boolean)) return [];
      const day = usualDay(largest.map(p => p.date));
      return day === null ? [] : [{ own, day, median: medianOf(largest.map(p => p.cents)) }];
    });
    const total = regular.reduce((sum, source) => sum + source.median, 0);
    // Under a tenth of the regular income is interest or a small refund.
    const due = regular.filter(source => source.median * 10 >= total).map(({ own, day, median }) => {
      const name = text([...own].sort((a, b) => a.date.localeCompare(b.date)).at(-1).merchant);
      const date = addMonths(today, 0, day);
      // A small payment far from the usual day, such as a refund, is not the income.
      if (own.some(p => p.date.startsWith(month) && (Math.abs(daysBetween(p.date, date)) <= 5 || p.cents * 2 >= median))) {
        return { date: addMonths(today, 1, day), name, late: false };
      }
      const late = daysBetween(date, today) > 5;
      return { date: date < today && !late ? today : date, name, late };
    }).sort((a, b) => a.date.localeCompare(b.date));
    const monthEnd = addMonths(today, 0, 31);
    return due.find(d => !d.late && d.date <= monthEnd) || due.find(d => d.late) || due[0] || null;
  }

  // forecast: billForecast. next is null when no income date is known: the end of the month is then the horizon.
  // everydayCents and flexibleCents are null when unknown.
  function untilIncome(next, forecast, everydayCents, flexibleCents, today, asideCents = 0) {
    const monthEnd = addMonths(today, 0, 31), daysLeft = Number(monthEnd.slice(8)) - Number(today.slice(8)) + 1;
    // A late income has not arrived, so bills due today still come before it.
    const until = !next ? monthEnd : next.date > today ? next.date : today;
    const days = next ? daysBetween(today, next.date) : daysLeft;
    const bills = forecast.months.flatMap(m => m.items).filter(item => item.date <= until);
    const billCents = bills.reduce((sum, item) => sum + item.cents, 0);
    const afterCents = everydayCents === null ? null : everydayCents - billCents;
    // The money really there comes first: nothing a day when it does not cover the bills.
    let perDayCents = flexibleCents === null || afterCents < 0 ? null : Math.max(0, Math.floor(flexibleCents / daysLeft)), limited = false;
    // Money still to set aside is not money to spend, though no shortage yet.
    // An income due today or late is not there yet: what is left must last at least today.
    const capCents = afterCents === null ? null : Math.floor(Math.max(0, afterCents - asideCents) / Math.max(1, days));
    if (perDayCents !== null && capCents !== null && capCents < perDayCents) {
      perDayCents = capCents;
      limited = true;
    }
    return { days, bills, billCents, monthEnd, afterCents, perDayCents, limited };
  }

  // ---------- Planned and worked hours ----------
  // All shifts count, student work or not. Null unless each of the last three closed months has one.
  function workedHours(shifts, plannedHours, today) {
    if (!(plannedHours > 0)) return null;
    const months = [-3, -2, -1].map(n => addMonths(today, n, 1).slice(0, 7));
    const totals = months.map(month => list(shifts).filter(s => s.date.startsWith(month)).reduce((sum, s) => sum + s.minutes, 0));
    if (totals.includes(0)) return null;
    return { plannedMinutes: Math.round(plannedHours * 60), averageMinutes: Math.round((totals[0] + totals[1] + totals[2]) / 3), months };
  }

  // ---------- Lean months ----------
  // Only months the user confirmed as complete count, so a confirmed month without income is a real zero.
  function leanMonths(incomeByMonth, confirmedMonths, today) {
    const current = today.slice(0, 7);
    const closed = list(confirmedMonths).filter(month => month < current);
    if (closed.length < 6) return { enough: false, confirmed: closed.length, months: [] };
    const values = closed.map(month => incomeByMonth[month] || 0).sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    const usual = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    const calendar = new Map();
    for (const month of closed) {
      const key = Number(month.slice(5));
      if (!calendar.has(key)) calendar.set(key, { cents: 0, years: [] });
      const seen = calendar.get(key);
      seen.cents += incomeByMonth[month] || 0;
      seen.years.push(Number(month.slice(0, 4)));
    }
    const next = month => (month - Number(today.slice(5, 7)) + 12) % 12;
    // Compared without division, so exactly 70% is never lost to rounding.
    const months = [...calendar].filter(([, { cents, years }]) => usual > 0 && cents * 10 <= usual * 7 * years.length)
      .map(([month, { cents, years }]) => ({
        month, cents: Math.round(cents / years.length), years: years.sort(),
        dropPct: Math.round((1 - cents / years.length / usual) * 100)
      }))
      .sort((a, b) => next(a.month) - next(b.month));
    return { enough: true, confirmed: closed.length, usualCents: Math.round(usual), months };
  }

  // ---------- Month by month ----------
  const closedMonths = today => Array.from({ length: 12 }, (_, i) => addMonths(today, -1 - i, 1).slice(0, 7));
  const medianOf = values => {
    const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };

  // The 12 closed months, newest first. Only months the user ticked feed the estimates.
  function monthlySummary(months, confirmedMonths, today) {
    const confirmed = new Set(list(confirmedMonths));
    const rows = closedMonths(today).map(month => {
      const t = months[month];
      const coverage = confirmed.has(month) ? "complete" : t?.records ? "partial" : "missing";
      const [incomeCents, essentialCents, flexibleCents] = coverage === "missing" ? [null, null, null]
        : [t?.incomeCents || 0, t?.essentialCents || 0, t?.flexibleCents || 0];
      return { month, coverage, incomeCents, essentialCents, flexibleCents,
        savingCents: coverage === "missing" ? null : incomeCents - essentialCents - flexibleCents };
    });
    const complete = rows.filter(r => r.coverage === "complete");
    const used = complete.map(r => r.month);
    const result = { months: rows, completeMonths: used, medianIncome: null, medianEssential: null, medianSaving: null, incomeVariation: null };
    if (complete.length < 3) return result;
    const estimate = values => ({ cents: Math.round(medianOf(values)), months: used });
    const incomes = complete.map(r => r.incomeCents), usual = medianOf(incomes);
    result.medianIncome = estimate(incomes);
    result.medianEssential = estimate(complete.map(r => r.essentialCents));
    result.medianSaving = estimate(complete.map(r => r.savingCents));
    if (used.some(month => months[month]?.oneOffCents > 0)) {
      result.medianSaving.savingWithoutOneOffsCents =
        estimate(complete.map(r => r.savingCents + (months[r.month]?.oneOffCents || 0))).cents;
    }
    if (usual > 0) result.incomeVariation = { pct: Math.round((Math.max(...incomes) - Math.min(...incomes)) * 100 / usual), months: used };
    return result;
  }

  // ---------- Suggested limits ----------
  // Totals of six closed months in cents, newest first. The limit is in whole euros.
  function suggestLimit(totals) {
    const values = totals.filter(n => n > 0);
    if (values.length < 3 || !(totals[0] || totals[1])) return null;
    return { limit: Math.ceil(medianOf(values) / 100), count: values.length };
  }

  // Past suggestions are recomputed from the months before each one, and compared with repeating the month before.
  function checkPredictions(monthlyTotals, confirmedMonths, today) {
    const confirmed = new Set(list(confirmedMonths)), closed = closedMonths(today);
    const targets = has => [0, 1, 2, 3, 4, 5].filter(i => has(i) && has(i + 1));
    const usable = targets(i => confirmed.has(closed[i]));
    const categories = {}, revisions = [];
    for (const [category, totals] of Object.entries(monthlyTotals)) {
      const cents = closed.map(month => totals[month] || 0);
      let benchmark = 0, simple = 0, months = 0;
      for (const i of usable) {
        const suggestion = suggestLimit(cents.slice(i + 1, i + 7));
        if (!suggestion) continue;
        benchmark += Math.abs(suggestion.limit * 100 - cents[i]);
        simple += Math.abs(cents[i + 1] - cents[i]);
        months++;
      }
      if (months >= 3) {
        // A gap under €1 on average is only the rounding to whole euros. Compared without division.
        const gap = Math.abs(benchmark - simple), same = gap < 100 * months || gap * 20 < Math.max(benchmark, simple);
        categories[category] = { benchmarkCents: Math.round(benchmark / months), simpleCents: Math.round(simple / months), months,
          better: same ? "same" : benchmark < simple ? "benchmark" : "simple" };
      }
      const now = suggestLimit(cents.slice(0, 6)), before = suggestLimit(cents.slice(1, 7));
      if (now && before && now.limit !== before.limit) {
        // No spending in an unconfirmed month is unknown, not zero.
        const side = i => ({ month: closed[i], cents: cents[i] || (confirmed.has(closed[i]) ? 0 : null) });
        revisions.push({ category, before: before.limit, after: now.limit, entered: side(0), left: side(6) });
      }
    }
    // The fewest months still to tick for three months that each follow a complete one.
    let missingMonths = 7;
    for (let mask = 0; mask < 128; mask++) {
      if (targets(i => confirmed.has(closed[i]) || mask >> i & 1).length < 3) continue;
      missingMonths = Math.min(missingMonths, closed.slice(0, 7).filter((month, i) => mask >> i & 1 && !confirmed.has(month)).length);
    }
    return { categories, revisions, missingMonths, recent: closed.slice(0, 6) };
  }

  // Each month keeps its last dated snapshot. Older snapshots have no date and belong to no month.
  function netWorthByMonth(history, scope) {
    const last = {};
    for (const h of list(history)) {
      if (h?.scope !== scope || !isDate(h.date) || !Number.isFinite(h.value)) continue;
      const month = h.date.slice(0, 7);
      if (!last[month] || h.date >= last[month].date) last[month] = h;
    }
    return Object.fromEntries(Object.entries(last).map(([month, h]) => [month, h.value]));
  }

  // At least 100 euros and three times the median of five or more purchases of the same category.
  function unusualPurchases(purchases, dismissed, today) {
    const months = new Set(closedMonths(today)), categories = new Map();
    for (const p of purchases) {
      if (!months.has(p.date.slice(0, 7))) continue;
      if (!categories.has(p.category)) categories.set(p.category, []);
      categories.get(p.category).push(p);
    }
    const usual = new Set(dismissed);
    return [...categories.values()].filter(items => items.length >= 5).flatMap(items => {
      const median = medianOf(items.map(p => p.cents));
      return items.filter(p => p.cents >= 10000 && p.cents >= 3 * median && !usual.has(p.id));
    }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  }

  // ---------- Overview ----------
  // Situations combine, so each block depends on one fact and not on a named profile.
  // income: the plan holds at least one income source. aside: self-employment is planned or was received.
  function overviewBlocks(state, scope, { subscriptions = false, invests = false, income = false, aside = false } = {}) {
    const b = state.budget, personal = scope === "personal";
    const usual = ["networth", "month", "history", "accounts", "priorities", personal && subscriptions && "subscriptions", "recent"];
    if (!personal) return usual.filter(Boolean);
    const studying = b.studies === "studying";
    const ask = b.studies === "unspecified" && !state.studiesAsked && state.guide !== "new" && !state.guideStep;
    if (!studying && !income && !aside) return [ask && "studies", ...usual].filter(Boolean);
    return [ask && "studies", "month", studying && b.tracking !== "off" && "hours", aside && "aside", income && "income",
      (studying || subscriptions) && "subscriptions", (state.holdings.length > 0 || invests) && "investments",
      "priorities", "accounts", "recent", "networth", "history"].filter(Boolean);
  }

  // Confirm earlier hours with the first shift: an older total may include hours that were only planned.
  const asksOpening = budget => !list(budget.shifts).length;

  return { cleanSetAside, quarter, setAsideSummary, nextIncome, untilIncome, readDay, MAX_CATEGORIES, cleanCategoryName, cleanCategories, cleanRefusals, ADVICE_VERSION, cleanAdvice, adviceHides, lastAnswer, suggestLimit, checkPredictions, householdPlan, candidateKey, variableCharge, nearVariable, readPeriod, periodEffect, nearPeriods, monthlyNeed, goalSaved, goalsOutlook, cleanGoals, MAX_GOALS, SOURCE_KEYS, billForecast, workedHours, leanMonths, monthlySummary, netWorthByMonth, unusualPurchases, selfEmployedSummary, asksOpening, overviewBlocks, chargeKey, subscriptionSummary, readSubscription, decimal, readShift, readBalance, sameShift, hoursSummary, startShifts, isDate, cleanShift, cleanSubscription, cleanSituation };
})();
