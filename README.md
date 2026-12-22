# Koffers

A self-hosted personal budgeting dashboard for Belgium. Track income from variable hours, plan spending, import bank statements, and follow a portfolio in euros. Koffers uses browser JavaScript and a Cloudflare Worker. One installation is intended for one person.

## Local trial

Use Node 24, npm and synthetic data. From the project root run

```sh
npm ci
npm test
npm run typecheck
cp -n .dev.vars.example .dev.vars
npm run dev -- --ip 127.0.0.1
```

Open the local address printed by Wrangler. Import `samples/belgian-bank-sample.csv` in Banks and inspect it in Activity. The local example disables Access for development. Keep that server on loopback. Never copy the local bypass into a deployed environment.

## Private deployment

Keep the deployed instance behind Cloudflare Access. The source can be public. The configuration in Git uses an all-zero KV identifier exclusively for local development and dry runs. **Use `npm run deploy` for production.** A bare Wrangler deploy does not generate the per-installation configuration.

### 1. Prepare storage and authentication

- For an existing installation, export an encrypted backup, keep the same Worker name, account, KV namespace, migration history and Access application. Do not create a replacement namespace. Close other tabs before upgrading.
- For a fresh install, choose a Worker name in `wrangler.jsonc`. Use `npx wrangler kv namespace create KOFFERS_VAULT` once and retain the namespace ID outside Git.
- Protect your chosen hostname with a Cloudflare Access application restricted to your email. Configure the production Worker secret `CF_ACCESS_AUD` with that application's audience. For an initial deployment without an audience, requests return 503 until the secret is set. Verify Access on every public route. Disable unused routes.

### 2. Configure Workers Builds

For a trusted deployment repository, select the repository root and production branch `main`. Set these under **Settings → Build → Build variables and secrets**. For a local deploy, supply them as environment variables to the npm process.

| Setting | Value |
| --- | --- |
| `KOFFERS_KV_ID` | Existing 32-character hexadecimal namespace ID |
| `CF_ACCESS_TEAM_DOMAIN` | Team URL such as `https://example.cloudflareaccess.com`, no trailing slash |
| `ALLOWED_EMAILS` | Your Access login email |
| `ENABLE_BANKING_APP_ID` | Optional. Enable Banking application ID |
| `ENABLE_BANKING_REDIRECT_URI` | Optional. Same registered HTTPS callback ending in `/api/banking/callback` |
| `KOFFERS_AI` | Optional. Set to `true` to bind Workers AI |

Banking requires both optional banking settings and the Worker runtime secret `ENABLE_BANKING_PRIVATE_KEY`. Never add the private key or the Access audience to build variables. For existing deployments keep the existing runtime secrets.

| Build setting | Command |
| --- | --- |
| Build | `npm test && npm run typecheck` |
| Production deploy | `npm run deploy` |
| Preview | `npx wrangler preview` |

The deploy script validates the inputs, creates ignored `wrangler.deploy.jsonc` and deploys it. To validate the generated configuration without publishing, run `npm run configure` followed by `npx wrangler deploy --dry-run --config wrangler.deploy.jsonc`. Only run deployment builds from trusted code. No GitHub Actions deploy is required.

### 3. Preview isolation

Use a preview-only Access application or the account policy covering Worker previews. Under **Settings → Variables and Secrets → Previews Base**, set `CF_ACCESS_TEAM_DOMAIN`, `ALLOWED_EMAILS` and the preview application's `CF_ACCESS_AUD` as runtime secrets. Existing previews need their own updates. Repeat the following for each missing name, substituting the preview name shown by Cloudflare.

```sh
npx wrangler preview secret put CF_ACCESS_TEAM_DOMAIN --name PREVIEW_NAME
npx wrangler preview secret put ALLOWED_EMAILS --name PREVIEW_NAME
npx wrangler preview secret put CF_ACCESS_AUD --name PREVIEW_NAME
```

Each preview uses isolated SQLite storage. No preview KV, bank credentials or AI binding are needed. Use synthetic data. Never load a personal backup on a preview.

### 4. Verify before use

Check that a signed-out visitor cannot read the app. After login check `/api/status` for `authMode: "cf-access"`, `kvEnabled: true` (vault availability) and the correct `preview` flag. Verify that a sample edit syncs to a second browser. Preview banking must be disabled.

## Storage and recovery

- The browser stores a local copy. The first production vault request for a user imports any previous KV snapshot into that user's SQLite Durable Object. New writes go to SQLite. KV still stores banking sessions and may retain the legacy snapshot until a confirmed reset. Rolling back to a KV-only release can expose stale balances.
- On a conflict, export a backup before accepting the cloud copy. Restoring a backup replaces the local copy and queues a sync. There is no automatic merge. Keep the passphrase separate.
- Import each statement against the same account. Without bank references, identical purchases in different statements can be ambiguous. Older net worth snapshots without a scope remain in backups but are omitted from charts.

## Publishing a source snapshot

Do **not** make an existing deployment repository public just because its latest files are clean. From a reviewed commit, `npm run export:public` creates a new sibling folder named `koffers-public` with a single root commit and no remote. It copies only explicitly listed files from HEAD. It does not publish anything or copy old Git history, pull requests, local configuration or logs. Review the export, run `npm test` there and inspect the file list and commit author before publishing to a new empty repository. Never attach production credentials or deployment automation to this mirror.

## License

[MIT](LICENSE). Read [SECURITY.md](SECURITY.md) before entering financial data.
