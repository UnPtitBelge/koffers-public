// Only non-credential deployment metadata belongs in this generated file.
// Access audiences and private keys remain Worker runtime secrets.
import { readFileSync, writeFileSync, rmSync } from "node:fs";

const target = new URL("../wrangler.deploy.jsonc", import.meta.url);
rmSync(target, { force: true });
const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const read = name => process.env[name]?.trim() || "";
function required(name, pattern) {
  const value = read(name);
  if (!value || !pattern.test(value)) throw new Error("Missing or invalid " + name);
  return value;
}

const kv = required("KOFFERS_KV_ID", /^[a-f0-9]{32}$/i);
if (/^0+$/.test(kv)) throw new Error("Use an existing KOFFERS_KV_ID");
config.kv_namespaces[0].id = kv;
config.vars.CF_ACCESS_TEAM_DOMAIN = required("CF_ACCESS_TEAM_DOMAIN", /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/i);
config.vars.ALLOWED_EMAILS = required("ALLOWED_EMAILS", /^[^@,\s]+@[^@,\s]+(,\s*[^@,\s]+@[^@,\s]+)*$/);
if (read("ENABLE_BANKING_APP_ID") || read("ENABLE_BANKING_REDIRECT_URI")) {
  config.vars.ENABLE_BANKING_APP_ID = required("ENABLE_BANKING_APP_ID", /^[a-z0-9-]+$/i);
  config.vars.ENABLE_BANKING_REDIRECT_URI = required("ENABLE_BANKING_REDIRECT_URI", /^https:\/\/[a-z0-9.-]+\/api\/banking\/callback$/i);
}
if (read("KOFFERS_AI") === "true") config.ai = { binding: "AI" };
writeFileSync(target, JSON.stringify(config, null, 2) + "\n", { mode: 0o600, flag: "wx" });
