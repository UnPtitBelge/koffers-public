// Only non-credential deployment metadata belongs in this generated file.
// Access audiences and private keys remain Worker runtime secrets.
import { readFileSync, writeFileSync, rmSync } from "node:fs";

const target = new URL("../wrangler.deploy.jsonc", import.meta.url);
rmSync(target, { force: true });
const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const read = name => process.env[name]?.trim() || "";
const errors = [];
function required(name, pattern, hint) {
  const value = read(name);
  if (!value || !pattern.test(value)) errors.push((value ? "Invalid " : "Missing ") + name + " — " + hint);
  return value;
}

const kv = required("KOFFERS_KV_ID", /^(?!0+$)[a-f0-9]{32}$/i,
  "use the existing KOFFERS_VAULT namespace ID (32 hexadecimal characters, no quotes)");
config.kv_namespaces[0].id = kv;
config.vars.CF_ACCESS_TEAM_DOMAIN = required("CF_ACCESS_TEAM_DOMAIN", /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i, "use https://TEAM.cloudflareaccess.com without a trailing slash");
const hosted = read("KOFFERS_HOSTED");
if (hosted) {
  // A separate Worker for several people. Members are listed in KV, so nobody is named here.
  if (hosted !== "true") errors.push("Invalid KOFFERS_HOSTED — use true or leave it out");
  for (const name of ["ALLOWED_EMAILS", "KOFFERS_AI", "ENABLE_BANKING_APP_ID", "ENABLE_BANKING_REDIRECT_URI"]) {
    if (read(name)) errors.push("Remove " + name + " — a hosted instance does not use it");
  }
  config.name = "koffers-beta";
  config.workers_dev = config.preview_urls = false;
  config.vars.KOFFERS_HOSTED = "true";
} else config.vars.ALLOWED_EMAILS = required("ALLOWED_EMAILS", /^[^@,\s]+@[^@,\s]+(,\s*[^@,\s]+@[^@,\s]+)*$/, "use a comma-separated list of login emails");
if (read("ENABLE_BANKING_APP_ID") || read("ENABLE_BANKING_REDIRECT_URI")) {
  config.vars.ENABLE_BANKING_APP_ID = required("ENABLE_BANKING_APP_ID", /^[a-z0-9-]+$/i, "set both banking fields or omit both");
  config.vars.ENABLE_BANKING_REDIRECT_URI = required("ENABLE_BANKING_REDIRECT_URI", /^https:\/\/[a-z0-9.-]+\/api\/banking\/callback$/i, "use the registered HTTPS URL ending in /api/banking/callback");
}
if (errors.length) {
  throw new Error([
    "Production configuration incomplete. No deployment file was written.",
    "Workers Builds: Settings > Build > Build variables and secrets. Local deploy: set environment variables.",
    ...errors
  ].join("\n"));
}
if (read("KOFFERS_AI") === "true") config.ai = { binding: "AI" };
writeFileSync(target, JSON.stringify(config, null, 2) + "\n", { mode: 0o600, flag: "wx" });
