![Koffers — Personal budgeting for Belgium](docs/images/banner.png)

<p align="center">
  <a href="#try-it-locally">Try it locally</a> ·
  <a href="docs/deployment.md">Self-hosting</a> ·
  <a href="SECURITY.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="LICENSE">MIT license</a>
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
  <img src="docs/images/phone.png" width="31%" alt="Mobile overview with the remaining monthly allowance">
  <img src="docs/images/entry.png" width="31%" alt="Adding an €8.50 café expense to the Everyday account">
  <img src="docs/images/activity.png" width="31%" alt="Reviewing purchases and their categories in Activity">
</p>

## Try it locally

Use Node.js 24, npm and a separate browser profile. The sample works without a bank connection.

```sh
git clone https://github.com/UnPtitBelge/koffers-public.git
cd koffers-public
npm ci
cp -n .dev.vars.example .dev.vars
npm run dev -- --ip 127.0.0.1
```

1. Open the local URL printed by Wrangler. Keep the server on loopback because the development example disables authentication.
2. In **Banks**, import [belgian-bank-sample.csv](samples/belgian-bank-sample.csv) from your checkout.
3. In **Activity**, look for three transactions dated **1–3 June 2026**. One payment of €850 and two purchases of €24.85 and €4.50 add up to **+€820.65**. This small import exercise is separate from the screenshots above.

## Before using real data

Koffers runs in the browser with a Cloudflare Worker. Each installation is for **one person**. Shared views split expenses within that installation.

The browser keeps a readable local copy. The Worker can read synced records, and merchant categorization can send descriptions to external services. Encrypted backups protect the exported file only.

Read the [security notes](SECURITY.md) and follow the [private deployment guide](docs/deployment.md) to configure Cloudflare Access, isolate previews and plan recovery. Keep production credentials and deployment automation out of this public repository.
