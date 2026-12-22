# Contributing to Koffers

Start with the [local trial](README.md#try-it-locally). Use a separate browser profile and fictional records.

## Reporting a bug

Describe the steps, what you expected and what happened. Include the browser, viewport size and commit if relevant. For import issues, build a small fictional CSV that preserves the delimiter, date format and decimal separator.

Keep real statements, screenshots of personal accounts, tokens and logs out of public discussions. Follow [the private reporting instructions](SECURITY.md#reporting) for security issues.

## Proposing a change

- Keep each pull request focused. Describe the user-visible effect and how you checked it.
- Run `npm test` and `npm run typecheck` with Node 24. The second command checks the Worker bundle with a Wrangler dry run.
- For a calculation or import fix, include a regression test with invented values. For visual changes, check narrow and wide layouts using fictional accounts.
- For new public assets, review the export list in `scripts/export-public.mjs`. Inspect every image for personal details before committing.

## License of contributions

Contributions are accepted under the [GNU AGPL v3](LICENSE). Read the [roadmap](docs/roadmap.md) and open an issue before a large change so its scope can be agreed first.

## Deploying from this repository

The maintainer's own instance is deployed from `main`, so every merge there reaches real data. Follow the [deployment guide](docs/deployment.md) to do the same with your copy.

- Merge only reviewed changes. Read the whole diff of an outside contribution, including `package.json`, `package-lock.json` and `scripts/`, because build commands run with deployment settings.
- Keep preview builds off unless you have confirmed that code from forks cannot start one.
- Keep identifiers, email addresses, secrets and generated configuration in Cloudflare. Never commit them.

## Publishing a source snapshot

Do **not** make a private repository public just because its latest files are clean. Its history may still hold private data. From a reviewed commit, `npm run export:public -- ../koffers-snapshot` creates a new sibling folder with a single root commit and no remote. It copies only the files listed in the script and publishes nothing. Before publishing it, run `npm test` there and inspect the file list and commit author.
