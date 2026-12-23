# Koffers roadmap

The dashboard should answer three questions. What can I spend, what changed, and what would happen if I changed my plan? Start with recorded behavior. Keep the user in control of every limit and allocation.

## 1. Financial memory

- [x] Reuse transactions in the existing SQLite Durable Object vault and browser copy. Derive summaries on demand so corrections, imports, scope changes and resets also update the analysis. No second transaction history.
- [x] Compare spending over 30, 90 and 365 calendar days. Show the observed days, income and cash flow. Use Brussels dates, ownership weights and the ledger's transfer exclusions.
- [x] Show the last 12 closed months in Budget: income, essentials, saving capacity and dated net worth snapshots, with months that have no records kept apart from zero. Estimate medians and income variation from at least three months ticked as complete, list those months, and propose exceptional purchases to mark as one-off.
- [x] Recompute summaries on demand and store no snapshots: with 6,000 transactions, spending history, closed months and recurring charges each took under 15 ms (2026-12-23). The slow part was the Activity list, which is now built only while Activity is open and shows 100 rows at a time.

## Profile and income sources

- [x] Keep study status independent of paid work. A student can combine a salary, self-employment, hourly shifts and support. Sum monthly take-home estimates in cents. Received payments stay in the ledger and are never added to projected income.
- [x] Make Student@work tracking optional. Count the hourly input only when selected, or track student hours separately without generating income. Stopping studies disables the tracker and keeps previous amounts. Older hourly plans retain their tracker with study status unspecified.
- [x] Keep existing categories on historical records. Use neutral income for unknown new credits and distinguish salary from explicitly identified student work.
- [x] Let users mark sources as variable and preview a lean month with fewer hours. Count unmarked sources in full. Never infer employment stability from study status.
- [x] Log one entry per shift with its duration, employer and pay. Show the balance copied from Student@work first, and the user's own count next to it. Estimated pay never changes the income plan.
- [x] Order Overview from the person's situation: students and anyone with a planned income see this month first. People with neither, and shared views, keep the earlier order.
- [x] Show on the personal Overview what happens until the next income: its expected date (a day of the month the user types, or payments repeated over three closed months), the bills before it, everyday accounts after them and the amount a day left for flexible spending.
- [x] Follow the yearly thresholds of students who are also self-employed. Budget estimates this year's income from received payments minus entered professional costs, projects it with planned income, and Overview warns near or past a threshold. Only 2026 amounts are known and contributions are not computed.
- [x] Keep what is not yours out of reach of anyone self-employed, employees and students included: payments to social insurance funds go to a built-in Business expenses category that lowers recorded income instead of counting as personal spending, and Overview shows what to set aside each quarter from the VAT rate and share the user enters, with the official deadlines. No tax or contribution rate is computed or suggested.
- [x] Point out possible seasonal lean months from the months the user ticks as complete, at least six of the last 24, and let the user keep a separate share of each variable source in the lean-month test.

## 2. Adaptive limits

- [x] Offer an understandable benchmark next to each category. Compare it with the current limit before applying. Keep manual and accepted limits fixed until the user changes them. Preserve existing limits as defaults and store edits by account view.
- [x] Sort fines, taxes and unknown merchants into their own categories. On request, merchant names are checked one by one on OpenStreetMap, then by Workers AI, which may propose new categories; nothing changes until you accept, merchant by merchant, and what you refuse is not proposed again.
- [x] Count insurance as an essential: a built-in Insurance category takes insurers, insurance labels and map places, and an own category with that name moves into it. Mutual funds stay in Healthcare. Veterinary practices, Médecins Sans Frontières and bpost bank are no longer matched by the catalog.
- [x] Flag possible monthly charges using repeat observations. Never label a match as a confirmed subscription.
- [x] Let users confirm, dismiss or add subscriptions, and warn when a cancelled one is charged again. They inform and never reduce flexible spending twice.
- [x] Propose bills that vary, let users leave one-off purchases out of benchmarks and recurring detection, and keep an exam, semester and season calendar that adjusts suggestions and simulations without changing the plan or stored limits. A goal can have a deadline and be kept in limit proposals.
- [x] Offer an income-aware alternative for personal flexible limits. Keep planned reserve and investing contributions fixed. Check the combined allocation in cents, explain shortfalls and never raise a positive cap.
- [x] Let the Shared view have its own household plan: what each person puts into the shared accounts, shared essentials and money set aside. It drives Overview, the lean-month test and limit proposals for shared limits only, and never touches the personal plan. My share and All have no income-aware limits.

### First implementation

The current month is excluded from benchmarks. Look at the last six completed calendar months. For each category, take the median of the monthly totals with positive spending. Require at least three observations, including one in the last two months. Round up to the nearest euro. For €39, €42.20 and €310 the proposal is €43. Missing months do not count as zero. A partial import can still bias the result. This is a historical reference, not a forecast of affordability.

A possible monthly charge requires exactly one debit per month for the last three completed months, on the same account with the same normalized merchant and amount. Payment date shifts and missing statements can cause missed matches. A variable bill is one debit per month over the same months, for different amounts each within 50% of their median, in Utilities & Telecom, Kot / Housing, Healthcare, Insurance or Subscriptions. One-off purchases are ignored by both and by the benchmarks. A regular purchase can be a false positive.

### Lean-month scenario

In **Budget → Edit profile**, tick each variable source. The checkboxes persist with the profile. **Personal → Plans → Test a lean month** (also opened by a button under Budget → Spending limits) has one slider per variable source, from 0% to 100% in five-point increments. The share is saved with the budget and starts at 100%. Only marked sources scale down. Hourly projections assume an unchanged rate. No actual income transactions are added to the plan.

In **Spending history → Complete months**, tick the closed months whose statements are all imported. With at least six, a calendar month is a possible lean month when its average income over those months is at most 70% of their median income. Income is every positive personal payment that is not excluded. Two years of data at most means each month is seen once or twice, so this is a hint, not a forecast.

Subtract the higher of planned and recorded essentials, planned reserve and investment contributions, then all recorded flexible spending. Existing positive caps set upper bounds. Uncapped categories use a historical benchmark when available. Divide remaining funds in proportion to unused room with cumulative cent rounding. Never allocate more than the remaining room. Existing overspent caps stay unchanged. Categories without a cap or benchmark remain open, so future spending there can still exceed the plan.

For example, €1,155 retained income less €800 essentials, €300 reserved and invested, and €8.50 spent leaves €46.50 for future flexible purchases. Proposed monthly caps include amounts already spent. No changes apply in a shortfall or when a zero cap would disable a restriction. Confirm the whole list before saving. Only personal limits change and they persist across months until edited.

## 3. Financial intelligence

- [x] Show up to three distinct priorities on Overview. Sort by urgency and then impact, with essential shortfalls first. Check spending limits, higher spending against historical benchmarks, reserve gaps, student hours and a scenario with half the variable income. Each action opens a review without saving changes.
- [x] Flag a possible recurring payment only after one matching debit in each of the last three closed months and no current match for the same account, ownership, merchant and weighted amount. This does not predict a due date.
- [x] Let users preview a single request before sending. Workers AI selects a topic and an explanation angle using only a goal and up to three pairs of signal type and priority. The browser supplies all figures and wording. Reject unsupported selections, extra fields and priority violations. Keep local checks available on errors and timeouts.
- [x] List upcoming bills until the end of next month, from subscriptions with a date and monthly charges paid within a 5-day range over the last three closed months. Compare planned hours with the average of logged shifts when each of those months has one. Neither changes the plan.

## 4. Plans

- [x] Compare the current plan with reserve building, investing, expense reduction, an exam month or a custom goal over 3, 6 and 12 months. An exam month reduces hours in the first simulated month only and leaves the hours tracker unchanged. Lost pay draws on the reserve. Any remainder shows as an uncovered gap.
- [x] Display the assumptions, a low estimate with half the variable income, and the flexible money each plan costs. Let users adjust hours, contributions and targets. Simulations are not saved.
- [x] Show a change preview before applying a monthly plan. Economy and custom goals use a separate set-aside share. An exam month is a one-off simulation and cannot be applied. No automatic money movement.
- [x] Save one goal with its name, target and the amount saved so far. Estimate the remaining months from the monthly set-aside share. The user updates the saved amount.
- [x] Keep up to 12 goals in priority order, with the monthly set-aside serving them in turn. A goal can follow one personal savings account: its progress then adds the recorded transfers dated after the day it was chosen.
- [x] Use Budget for the plan and limits, Plans for comparisons, goals and the lean-month test, and Invest for projections that start from the planned monthly amount. Overview gains no block.

## First launch

- [x] Open a guide on a confirmed empty vault, covering income, essentials, several accounts, the monthly split, a goal, spending limits and first transactions. Resume it at the same step after a reload, or from Overview once closed. Wait for the cloud copy before opening it. Keep a list of first steps on Overview until everything is done or the user hides it.
- [x] Offer the interface in English, French and Dutch, with the browser language as the default.

## Privacy

- [x] Keep merchant names on the user's instance unless online lookup is turned on. Never send amounts.
- [x] Offer browser-side encryption of the synced vault.
- [x] Require it for any hosted instance.
- [x] Let users change the vault passphrase.
- [x] Serve fonts with the app.

No conversational assistant is planned.

## 5. Learning from outcomes

- [x] With permission (off by default, in My account), keep up to 200 recommendation entries with date, rules version, view, subject, proposed amount and accepted or refused. Refused limits and priorities stay away for a while, and entries can be removed one by one or all at once. No merchant, transaction, balance or typed text, and no training on statements. Outcomes are compared in the next item.
- [x] Check the suggested limits against the last six closed months that are complete, recomputed from the months before each one and compared with repeating the previous month. Explain changed suggestions, note a refused amount that moved by more than 20%, and show what was spent after an accepted limit.

## Release checks

Use fictional accounts. Cover empty histories, sparse imports, outliers, year boundaries, shared accounts, excluded transfers, stale suggestions, re-imports, encrypted restore and cloud conflicts. Verify mobile layout, privacy mode and keyboard interaction. A model outage must leave the core budget usable.

[Back to Koffers](../README.md) · [Contributing](../CONTRIBUTING.md)
