![Koffers — Personal budgeting for Belgium](docs/images/banner.png)

<p align="center">
  <a href="#try-it-locally">Try it locally</a> ·
  <a href="docs/deployment.md">Self-hosting</a> ·
  <a href="SECURITY.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">AGPL v3</a>
</p>

**How much can I spend this month if my shifts change every week?** Koffers turns hours worked, regular support and essential costs into a monthly spending plan in euros. Import a Belgian bank statement, check purchases against the plan and track your savings and investments.

![Desktop overview showing two fictional accounts, €3,408.35 in net worth and €91.50 available this month](docs/images/overview.png)

## From a payslip to a coffee

In this fictional student budget, 60 hours at €15 bring in €900. Another €300 in support takes the month to **€1,200**.

| Where the money goes | Amount |
| --- | ---: |
| Rent, groceries and other essentials | €800 |
| Exam reserve | €180 |
| Investments | €120 |
| Flexible spending | €100 |

After an €8.50 café visit, **€91.50** remains for flexible spending. The overview keeps that figure separate from the total across accounts. You can also switch between personal spending, your share of shared expenses and the full household view.

<p align="center">
  <img src="docs/images/phone.png" width="31%" alt="Mobile overview of a student with the remaining monthly allowance and Student@work hours">
  <img src="docs/images/entry.png" width="31%" alt="Adding an €8.50 café expense to the Everyday account">
  <img src="docs/images/activity.png" width="31%" alt="Reviewing purchases and their categories in Activity">
</p>

## Compare a plan before changing your budget

**Plans** compares your current month with building a reserve, investing more, spending less, an exam month with fewer hours or a savings goal. It shows the effect over 3, 6 and 12 months with a low estimate for variable income. It also tests a lean month and proposes spending limits for it. Nothing changes until you review and apply a plan or limits. **Budget** holds the plan and limits themselves, and **Invest** projects how investments could grow, starting from the planned monthly amount.

![Plans view comparing a fictional savings goal over 3, 6 and 12 months, with a lean-month test below](docs/images/plans.png)

- See what is left until your next income: the bills due before it, your everyday accounts after them and what you can spend each day.
- Self-employed: see what to set aside for VAT, social contributions and tax each quarter, from your own rates.
- Combine a salary, hourly work, self-employment and support. Log shifts and compare them with your Student@work balance.
- Get spending limits suggested from past months, then decide whether to apply them.
- See up to three priorities for the month. An optional Workers AI choice receives signal types only, without amounts or merchants.
- When Workers AI is configured, it can propose categories for unsorted expenses from merchant names you choose to send, each name checked on OpenStreetMap first; you accept, rename or refuse them, merchant by merchant.
- Follow several savings goals in priority order, typed by hand or from the transfers to a savings account.

A guide opens on first launch. It sets up your income, essentials, accounts, monthly split, goal and spending limits, and explains where each one is used. It resumes where you stopped, also from Overview if you close it. You can reopen it from **My account**.

<p align="center"><img src="docs/images/guide.png" width="70%" alt="Setup guide asking a student where their income comes from"></p>

## Try it locally

Use Node.js 24, npm and a separate browser profile. The sample works without a bank connection.

```sh
git clone https://github.com/chouket-be/koffers.git
cd koffers
npm ci
cp -n .dev.vars.example .dev.vars
npm run dev -- --ip 127.0.0.1
```

1. Open the local URL printed by Wrangler. Keep the server on loopback because the development example disables authentication.
2. In **Banks**, import [belgian-bank-sample.csv](samples/belgian-bank-sample.csv) from your checkout.
3. In **Activity**, look for three transactions dated **1–3 June 2026**. One payment of €850 and two purchases of €24.85 and €4.50 add up to **+€820.65**. This small import exercise is separate from the screenshots above.

## Before using real data

Koffers runs in the browser with a Cloudflare Worker. Each installation is for **one person**. Shared views split expenses within that installation.

The browser keeps a readable local copy. The Worker can read synced records unless you turn on online vault encryption, and merchant names stay on your instance unless you turn on online lookup. Encrypted backups use their own passphrase and protect the exported file only.

Read the [security notes](SECURITY.md) and follow the [private deployment guide](docs/deployment.md) to configure Cloudflare Access, isolate previews and plan recovery. Keep credentials and personal settings in Cloudflare, never in Git.

## License

Koffers is licensed under the [GNU AGPL v3](LICENSE). If you offer a modified version over a network, you must give its users the corresponding source. Versions published before this change remain available under MIT. The bundled Chart.js file keeps its own MIT license.
