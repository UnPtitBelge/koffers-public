# Private deployment

Keep the deployed instance behind Cloudflare Access. The source can be public. The configuration in Git uses an all-zero KV identifier exclusively for local development and dry runs. **Use `npm run deploy` for production.** A bare Wrangler deploy does not generate the per-installation configuration.

## 1. Prepare storage and authentication

- For an existing installation, export an encrypted backup, keep the same Worker name, account, KV namespace, migration history and Access application. Do not create a replacement namespace. Close other tabs before upgrading.
- For a fresh install, choose a Worker name in `wrangler.jsonc`. Use `npx wrangler kv namespace create KOFFERS_VAULT` once and retain the namespace ID outside Git.
- Protect your chosen hostname with a Cloudflare Access application restricted to your email. Configure the production Worker secret `CF_ACCESS_AUD` with that application's audience. For an initial deployment without an audience, requests return 503 until the secret is set. Verify Access on every public route. Disable unused routes.

## 2. Configure Workers Builds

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

### Change the connected repository

You can deploy an existing Worker from another repository without moving its data.

1. Download an encrypted backup from **My account** and check that both repositories use the same Worker name, bindings and migrations in `wrangler.jsonc`.
2. Copy the build settings and variables. Secret build values cannot be read back, so find them at their source first.
3. Under **Settings → Builds**, disconnect the old repository. The current deployment stays online. Connect the new one to the **same Worker**, with `main` as the production branch and the settings above. Leave preview builds off.
4. Start a production build, then run the checks in section 4. Archive the old repository once they pass.

Never delete the Worker or its KV namespace during this change. The vault is stored with the Worker and could be lost for good.

## 3. Preview isolation

Use a preview-only Access application or the account policy covering Worker previews. Under **Settings → Variables and Secrets → Previews Base**, set `CF_ACCESS_TEAM_DOMAIN`, `ALLOWED_EMAILS` and the preview application's `CF_ACCESS_AUD` as runtime secrets. Existing previews need their own updates. Repeat the following for each missing name, substituting the preview name shown by Cloudflare.

```sh
npx wrangler preview secret put CF_ACCESS_TEAM_DOMAIN --name PREVIEW_NAME
npx wrangler preview secret put ALLOWED_EMAILS --name PREVIEW_NAME
npx wrangler preview secret put CF_ACCESS_AUD --name PREVIEW_NAME
```

Each preview uses isolated SQLite storage. No preview KV, bank credentials or AI binding are needed. Use synthetic data. Never load a personal backup on a preview.

## 4. Verify before use

Check that a signed-out visitor cannot read the app. After login check `/api/status` for `authMode: "cf-access"`, `kvEnabled: true` (vault availability) and the correct `preview` flag. Verify that a sample edit syncs to a second browser. Preview banking must be disabled.

## Hosted instance for several people

This mode is for a small private beta. Use a Worker, a KV namespace and an Access application that are separate from your own instance.

1. Create the namespace with `npx wrangler kv namespace create koffers-beta`.
2. For the first deployment, set `KOFFERS_HOSTED` to `true`, `KOFFERS_KV_ID` to the new namespace and `CF_ACCESS_TEAM_DOMAIN`. Leave out `ALLOWED_EMAILS`, `KOFFERS_AI` and the banking settings. The build refuses them. Then run `npm run deploy`. Later updates only need `npm run deploy:beta`, from an up-to-date `main`: it looks the settings up and refuses code that is not merged. Before an update, export an encrypted backup and close the other tabs. To go back: `npx wrangler rollback --name koffers-beta`.
3. Protect the hostname with its own Access application and store its audience in the Worker secret `CF_ACCESS_AUD`.
4. Sign in once with the command below. It may only read applications and change Access groups.
5. Manage people with `npm run members -- add EMAIL`, `remove EMAIL` or `list`. `add` puts the address on the list Koffers reads and in the Access group `Koffers beta`, then sends the invitation. A change can take about a minute, without a deployment.
6. After the first `add`, use the group `Koffers beta` in the Access policy instead of single addresses. Until then the command stops before sending an invitation.

```sh
npx cf@1.4.0 auth create koffers-beta --scopes access-group.read access-group.write access-app.read access-policy.read account-settings.read
```

Each command changes only the address it names, on both sides. On the Workers Free plan Cloudflare only sends to verified addresses; the command then prints the invitation for you to send. The free Zero Trust plan stops at 50 people for the whole account, and each person who signs in to any application takes a place.

Removing a member closes access and keeps the encrypted vault. Hosted mode requires a passphrase before the first upload and refuses readable vaults. Bank connections, online merchant lookup and Workers AI are off.

## Presentation site and beta questionnaire

`npm run deploy:site` publishes the pages of `site/` at `decouvrir-koffers.chouket.be`, as a separate Worker named `koffers-site`. The first deployment creates the address and the database of answers. There is no secret to set. The mail domain `forms.chouket.be` and the recipient `contact@chouket.be` are already verified in the Cloudflare account. For another account, change the addresses in `site/wrangler.jsonc` and `site/worker.js`.

Use `npm run site` to view everything locally, with a local database and no real e-mail.

- **Demo**: `/demo` is the app itself with invented people. It answers every server request in the page, so nothing leaves the browser, and it starts again from the same data at each load. After a visible change in the app, take the screens in `site/img` again from the demo.
- **Questionnaire**: `/beta` is the only way to ask for a place. Edit the questions in `site/questions.js`; the page, the checks, the e-mail and the table follow. Each answer is stored in the D1 database `koffers-site-answers` for a year, then mailed.
- **Read the answers**: `npm run answers` writes them all to `reponses-beta.csv`, which Git ignores. `npm run answers -- remove EMAIL` deletes those of one person. Delete the mailbox copy yourself.
- **Invite someone**: `npm run members -- add EMAIL`, as above.

## Storage and recovery

- The browser stores a local copy. The first production vault request for a user imports any previous KV snapshot into that user's SQLite Durable Object. New writes go to SQLite. KV still stores banking sessions and may retain the legacy snapshot until a confirmed reset. Rolling back to a KV-only release can expose stale balances.
- On a conflict, export a backup before accepting the cloud copy. Restoring a backup replaces the local copy and queues a sync. There is no automatic merge. Keep the passphrase separate.
- Import each statement against the same account. Without bank references, identical purchases in different statements can be ambiguous. Older net worth snapshots without a scope remain in backups but are omitted from charts.

[Back to Koffers](../README.md) · [Security and privacy](../SECURITY.md)
