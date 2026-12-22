# Security and privacy

Koffers is designed for a single person per deployment. Treat the browser profile and the Cloudflare account as trusted. Do not share a browser profile between users. Browser storage uses a common origin-wide key.

## Data handling

- Browser local storage contains readable financial data. The privacy button only obscures parts of the display. Encrypted exports use browser-side PBKDF2-HMAC-SHA256 (600,000 iterations for new exports; legacy 210,000-iteration backups remain readable) and AES-GCM. This encryption does not cover local storage or synchronized data.
- The Worker can read vault records and banking sessions. Vault reset clears stored banking sessions in KV and attempts revocation on other devices are not automatic; use **Disconnect Banks** to request Enable Banking session revocation, and confirm bank-side consent removal separately if needed.
- Merchants are categorized with your rules and a bundled catalog. Looking up unknown merchants online is off by default. If you turn it on in **Budget → Merchant categories**, cleaned merchant descriptions go to OpenStreetMap Nominatim, Wikidata and, when configured, Workers AI. Amounts and dates are not included. Direct bank-to-bank transfers with a counterparty IBAN and no MCC are skipped for external lookups, though descriptions can still contain personal details. Previews disable external classification.
- All scripts are served with the app, including Chart.js. Google Fonts is the only external resource loaded by the interface.

## Deployment checklist

- Keep Worker-first routing for static assets and API requests. Limit sign-in through Cloudflare Access and configure the Worker allowlist, team URL and audience separately for production and previews.
- Only use the development authentication bypass on loopback with synthetic records. Do not disable Access to resolve a missing setting.
- Keep production deployment automation on a trusted repository. Review changes before builds receive credentials. Never forward secrets to untrusted pull requests.
- Keep credentials, configuration outputs, statements, screenshots containing personal data, real transaction examples, bank identifiers and exports out of commits, support tickets and build logs. Ignore rules cannot protect previously tracked files.
- If a credential was published, revoke or rotate it immediately. Deleting a file from the latest commit leaves earlier copies available.

## Reporting

Use GitHub private vulnerability reporting if enabled or contact the maintainer privately. Include the affected commit and synthetic reproduction steps. Do not attach real vaults, credentials or identity tokens.
