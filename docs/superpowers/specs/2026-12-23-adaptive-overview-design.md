# Adaptive Overview, student first

Status: awaiting approval. Date: 2026-12-23.

"Decided" marks what the maintainer chose. "Call" marks a proposal made while writing.

## Intent

Opening Koffers should make people feel that the app understands their financial situation. Today the profile changes almost nothing: a student and an employee see the same Overview. Students come first. The first user is a student with a student job who enters shifts by hand, relies on Student@work for the hours left, follows investments and wants control of subscriptions. They may add self-employment later.

## Goals

- Answer at a glance, for a student: what is left this month, where it went, how many student hours remain, what subscriptions cost, how investments stand.
- Log a shift on a phone in a few seconds.
- Let the next profiles reuse the same blocks.

## Non-goals

- Self-employed thresholds, tax or VAT. That is the next design.
- Exam or semester calendars, shift planning, employer schedules.
- Connecting to Student@work. The user copies the balance by hand.
- Movable or user-arranged blocks.
- A shared vault for several people.

## Anti-goals

- A "Student" tab or a second page to maintain.
- Asking students to configure a screen before it is useful.
- Presenting an estimate as an official figure.
- Sending new data anywhere, or using AI for any of this.

## Approaches

| Approach | Trade-off |
|---|---|
| **A. One Overview made of blocks, ordered from the profile (picked)** | Requires reorganising the current Overview. People with several situations get several blocks. |
| B. One page per profile | Faster to start, but duplicates screens and forces a student with a business into one box. |
| C. User-arranged blocks | Flexible, but leaves the work to the user. |

A was picked because situations combine and later profiles can reuse it.

## Overview

A pure function takes the state and account view and returns an ordered list of block names. Rendering moves the existing sections into that order in the DOM, so keyboard and screen-reader order match the screen.

| Order for a student, Personal view | Shown when |
|---|---|
| First steps | As today |
| This month | Always |
| Student hours | Hours tracking is on |
| Subscriptions | Always; an empty block offers to add one |
| Investments | There are holdings, or the plan invests money |
| Budget priorities | Always |
| Accounts | Always |
| Recent activity | Always |
| Net worth and its history | Always |

- "Student" means `budget.studies === "studying"`, whatever the income sources.
- Call: other profiles keep today's order. Subscriptions appear for them after Budget priorities once one is confirmed or detected.
- Call: the hours, subscription and investment blocks are personal. Shared, My share and All keep today's Overview.
- Call: if studies are unspecified, one card asks "Are you studying?" with Yes, No and Not now. Any answer removes it for good.

```
Left to spend this month                  €142
Spent €318 · Groceries 121 · Dining 84 · Transport 46

Student hours                        [+ Add shift]
238 h left · Student@work, 12 Dec
Your shifts: 412 of 650 h · this month 22 h, about €310

Subscriptions                €37/month · €444/year
Next: Spotify, around the 28th

Investments                              €1,840
Invested this month: €50 of €50 planned
```

This month adds the three largest spending categories to the current content.

## Shifts

Decided: one entry per shift, entered by hand. The official balance is authoritative.

- Fields: date (today by default), duration in hours and minutes, employer, net hourly pay, and "counts as student work" (on by default). Employer and pay start from the last shift, then from the budget's hourly rate. Pay is optional.
- A shift after midnight belongs to its start date. Reject zero, negative or over-24-hour durations. Warn, without blocking, about an identical date, employer and duration.
- Shifts can be edited and deleted from a list grouped by month in Budget, where the current hours card is.
- Hours count by Brussels calendar year. A new month or year needs no action.
- Estimated pay is hours times pay for the month, labelled as an estimate. It never creates a transaction and never changes planned income. Shifts without pay are left out and mentioned.
- Planned hours per month stay in the income plan. They no longer count as hours worked once shifts are used.

### Official balance

- The user enters the hours left shown by Student@work and the date they read it.
- When a balance from the current year exists, it is the main figure, with its date. Otherwise the main figure is the annual quota minus logged student hours and the opening balance, labelled "by your count".
- Never subtract later shifts from the official balance. Employers declare planned hours in advance, so it may already include them.
- Show the difference between the two counts with a neutral explanation: reserved hours, a missing shift, or an outdated balance. Never present it as an error.
- Call: suggest a new check when the balance is over 30 days old and a student shift was logged since.
- The existing warning thresholds, 80% and 100% of the quota, use the main figure.
- The 650-hour quota stays editable. The quota applies to work under a student contract. Do not state how self-employed hours are treated until an official source confirms it.

### Existing trackers

- Current "hourly" and "separate" trackers work unchanged until the first shift is saved.
- Before saving the first shift, ask for hours already worked this year, prefilled from the current total. Store them with their year, so they expire on 1 January. The shift being added must not be included in that number.
- Tracking then becomes `shifts`. Earlier fields are kept.

## Subscriptions

- A subscription has a name, an amount, a monthly or yearly period and an optional next date.
- The current detector (same merchant, account and amount in the last three closed months) offers candidates. The user confirms or dismisses each one. A dismissed candidate stays dismissed for that merchant and amount.
- Manual entry covers yearly, recent or variable charges.
- Totals come from confirmed subscriptions only: monthly amounts plus one twelfth of yearly amounts. Candidates show as "2 to confirm".
- For a confirmed candidate, estimate the next date from its last matching payment. Clamp to the last day of short months. Without a payment or a date, show none. Always write "around".
- Call: a payment from the same merchant within 20% of the amount counts as this period's payment. If the amount differs, offer to update it and do not change it silently.
- Marking one as cancelled removes it from totals. A later matching payment raises a priority: "Still charged after cancellation".
- Subscriptions are information only. They never add to essentials or reduce flexible spending a second time, because real payments already do.
- The list lives in Budget. Overview links to it.

## Investments

- Show the portfolio value already used by Invest.
- "Invested this month" sums outgoing personal transactions in Savings & Investing, compared with the plan's investment amount. The note says which category is counted.
- Without holdings, link to Invest. No performance claim or advice.

## Setup guide

- For students, the guide asks to track Student@work hours whether or not hourly work is ticked, and optionally asks for the current official balance.
- No extra step. The questions join the existing amounts step, which must also show for a student without an income source.
- Choosing this turns on shift tracking. Hours already worked are asked with the first shift.

## Data

Additions to the state, all optional so older vaults and backups load unchanged:

- `budget.shifts`: `{ id, date, minutes, employer, rate, student }`
- `budget.hoursOpening`: `{ year, hours }`
- `budget.officialHours`: `{ date, remaining }`
- `budget.subscriptions`: `{ id, name, cents, period, nextDate, merchant, accountId, cancelledOn }`
- `budget.dismissedCharges`: list of detector keys
- `budget.tracking` accepts `shifts`
- `studiesAsked`: boolean

Durations are whole minutes and amounts whole cents, except the hourly rate. Malformed entries are dropped on load.

The data lives in the existing vault, so encryption, export, restore, conflict handling and erasure apply. `hasMeaningfulBudget` must recognise it, so a vault holding only shifts is never treated as empty. Employer names are never sent to merchant lookup or AI. AI signals keep their existing kinds.

## Interface rules

- Phone first: forms open in the existing dialog style, with large touch targets.
- All text in English and French.
- Hide amounts and employer names in privacy mode.
- Escape every name typed by the user.
- Keep the current visual style.

## Checks

- Block order: student, other profile, unspecified, each account view, a student with self-employment.
- Shifts: month and year change, midnight, non-student work, missing pay, several employers.
- Hours: balance absent, current, old and from last year; both existing trackers migrated without double counting.
- Subscriptions: confirm, dismiss, yearly, changed price, cancelled then charged, 31st of the month.
- Plan income and flexible spending are identical before and after adding shifts or subscriptions.
- Older vault, encrypted backup round trip, erasure and conflict with the new fields.
- `npm test`, `npm run typecheck`, then a full run at phone and desktop widths with invented data.

Done when a student can set up the app, log a shift and read all five answers from Overview on a phone, and other profiles lose nothing.

## Left to the builder

Function boundaries, exact wording, spacing, and how sections are moved, within the rules above. Update the roadmap and screenshots with the change.
