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

  return { isDate, cleanShift, cleanSubscription, cleanSituation };
})();
