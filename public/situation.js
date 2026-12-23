// Student hours, subscriptions and Overview order. Pure calculations: no page access, no text to translate.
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
      accountId: raw.accountId ? String(raw.accountId) : "", cancelledOn: isDate(raw.cancelledOn) ? raw.cancelledOn : ""
    };
  }

  // Fields added to an older budget, with anything unusable left out.
  function cleanSituation(budget) {
    const b = budget || {}, official = b.officialHours, opening = b.hoursOpening;
    return {
      shifts: list(b.shifts).map(cleanShift).filter(Boolean),
      hoursOpening: opening && Number.isInteger(opening.year) && number(opening.hours)
        ? { year: opening.year, hours: opening.hours } : null,
      officialHours: official && isDate(official.date) && number(official.remaining)
        ? { date: official.date, remaining: official.remaining } : null,
      subscriptions: list(b.subscriptions).map(cleanSubscription).filter(Boolean),
      dismissedCharges: list(b.dismissedCharges).filter(key => typeof key === "string")
    };
  }

  const daysBetween = (from, to) => (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000;
  const round = hours => Math.round(hours * 100) / 100;

  // The balance copied from Student@work leads. Employers declare planned hours in advance,
  // so shifts worked after it was read may already be deducted. Never subtract them again.
  function hoursSummary(budget, today) {
    if (budget.studies === "notStudying" || budget.tracking !== "shifts") return null;
    const year = today.slice(0, 4), month = today.slice(0, 7), quota = Number(budget.hoursQuota) || 0;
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
      gap: official ? round(counted - left) : null,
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

  return { decimal, readShift, readBalance, sameShift, hoursSummary, startShifts, isDate, cleanShift, cleanSubscription, cleanSituation };
})();
