# Security and privacy

Koffers is designed for a single person per deployment, except in [hosted mode](docs/deployment.md#hosted-instance-for-several-people). Treat the browser profile and the Cloudflare account as trusted. Do not share a browser profile between users. Browser storage uses a common origin-wide key.

## Data handling

- Browser local storage contains readable financial data. The privacy button only obscures parts of the display. Encrypted exports use browser-side PBKDF2-HMAC-SHA256 (600,000 iterations, or 210,000 in backups made before format v3) and AES-GCM. Backup encryption does not cover local storage or synchronized data.
- Online vault encryption is optional and off by default. Turn it on in **My account**. The browser then encrypts the vault with AES-GCM before each upload, using a key derived from your passphrase (PBKDF2-HMAC-SHA256, 600,000 iterations). The passphrase is never sent or stored. The browser keeps a non-exportable key in IndexedDB. The Worker refuses readable data over an encrypted vault, except for a reset. Nobody can recover a lost passphrase. Changing it encrypts the vault again with a new key, and other browsers then ask for the new passphrase. Copies in the recovery history below still open with the old one.
- This encryption does not protect a compromised browser or account that serves a modified app. The Worker still sees your email, vault size and save times. It also handles bank data, and the merchant, amount and rules of transactions being sorted. Cloudflare's point-in-time recovery can restore an earlier readable copy for up to 30 days after you turn encryption on.
- A tampered server could return an older encrypted copy, which the browser cannot detect. It could also hide the vault from a new browser, which would then upload readable data. If a new browser does not ask for your passphrase after you turned encryption on, do not enter data.
- Without online vault encryption, the Worker can read vault records. It can always read banking sessions. **Banks → Bank connections** closes a connection at Enable Banking, which also ends the bank consent when the bank supports it. A cloud vault reset closes every connection first and asks before forgetting one that could not be closed. Check at your bank if you need certainty. A reset does not erase copies on other devices.
- Merchants are categorized with your rules and a bundled catalog. Looking up unknown merchants online is off by default. If you turn it on in **Budget → Merchant categories**, cleaned merchant descriptions go to OpenStreetMap Nominatim, Wikidata and, when configured, Workers AI, which also receives the names of your own categories. **Suggest categories** in Activity sends, after you press the button, only the merchant names you leave ticked: each goes to OpenStreetMap Nominatim, then to Workers AI with what the map says about it, the names of your categories, the new names proposed just before and the categories you refused for that name. The refusals themselves are kept in your vault and backups; the server stores none. Amounts, dates and account numbers are not included. Descriptions can still contain personal details, including names in transfers. Previews always disable it. Koffers does not store the names it looks up on the server.
- Workers invocation logs are turned off and query strings are redacted, so bank authorization codes are not kept in Workers Logs.
- Signing out leaves a readable copy in the browser. **My account → Erase this browser** removes that copy and the encryption key, then signs out. It refuses when some data may not be online yet.
- All scripts, styles and fonts are served with the app. The interface loads nothing from another site.

## Hosted mode

- Each signed-in address has its own vault. The Worker sets the owner from the verified Access token and checks a member list on every request.
- The browser encrypts before the first upload. The server refuses readable vaults, and a reset without the passphrase stores nothing.
- The operator still sees email addresses, vault sizes and save times, and serves the app itself. Merchant names and amounts pass through the server while transactions are sorted. They are not stored.
- If another person signs in on the same browser, Koffers asks to erase the earlier copy or signs out. The earlier copy is readable on that computer until then.

## Deployment checklist

- Keep Worker-first routing for static assets and API requests. Limit sign-in through Cloudflare Access and configure the Worker allowlist, team URL and audience separately for production and previews.
- The development authentication bypass only works on localhost. Use it with synthetic records. Do not disable Access to resolve a missing setting.
- Keep production deployment automation on a trusted repository. Review changes before builds receive credentials. Never forward secrets to untrusted pull requests.
- Keep credentials, configuration outputs, statements, screenshots containing personal data, real transaction examples, bank identifiers and exports out of commits, support tickets and build logs. Ignore rules cannot protect previously tracked files.
- If a credential was published, revoke or rotate it immediately. Deleting a file from the latest commit leaves earlier copies available.

## Reporting

Use GitHub private vulnerability reporting if enabled or contact the maintainer privately. Include the affected commit and synthetic reproduction steps. Do not attach real vaults, credentials or identity tokens.
