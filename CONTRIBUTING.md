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

Contributions are accepted under the [GNU AGPL v3](LICENSE). Open an issue before a large change so its scope can be agreed first.

## Publishing a source snapshot

Do **not** make an existing deployment repository public just because its latest files are clean. From a reviewed commit, `npm run export:public -- ../koffers-snapshot` creates a new sibling folder named `koffers-snapshot` with a single root commit and no remote. It copies only explicitly listed files from HEAD. It does not publish anything or copy old Git history, pull requests, local configuration or logs. Review the export, run `npm test` there and inspect the file list and commit author before publishing to a new empty repository. Never attach production credentials or deployment automation to this mirror.
