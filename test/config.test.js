import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, copyFileSync, mkdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("production config requires explicit bindings and keeps credentials out of build output", t => {
  const cwd = mkdtempSync(join(tmpdir(), "koffers-test-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, "scripts"));
  for (const file of ["wrangler.jsonc", "scripts/configure.mjs"]) {
    copyFileSync(new URL("../" + file, import.meta.url), join(cwd, file));
  }
  const output = join(cwd, "wrangler.deploy.jsonc");
  const run = env => spawnSync(process.execPath, ["scripts/configure.mjs"], { cwd, env, encoding: "utf8" });
  const env = {
    KOFFERS_KV_ID: "a".repeat(32), CF_ACCESS_TEAM_DOMAIN: "https://example.cloudflareaccess.com",
    ALLOWED_EMAILS: "user@example.org", CF_ACCESS_AUD: "private-audience",
    ENABLE_BANKING_PRIVATE_KEY: "private-credential"
  };
  assert.equal(run(env).status, 0);
  const raw = readFileSync(output, "utf8");
  const config = JSON.parse(raw);
  assert.equal(config.kv_namespaces[0].id, env.KOFFERS_KV_ID);
  assert.equal(config.vars.REQUIRE_CF_ACCESS, "true");
  assert.doesNotMatch(raw, /private-audience|private-credential/);
  assert.equal(config.ai, undefined);
  assert.equal(config.previews.vars.ALLOWED_EMAILS, undefined);
  for (const bad of [{ KOFFERS_KV_ID: "" }, { KOFFERS_KV_ID: "0".repeat(32) },
    { ALLOWED_EMAILS: "" }, { CF_ACCESS_TEAM_DOMAIN: "http://example.org" },
    { ENABLE_BANKING_APP_ID: "missing-callback" }]) {
    assert.notEqual(run({ ...env, ...bad }).status, 0);
    assert.equal(existsSync(output), false);
  }
  assert.equal(run({ ...env, KOFFERS_AI: "true", ENABLE_BANKING_APP_ID: "example",
    ENABLE_BANKING_REDIRECT_URI: "https://example.org/api/banking/callback" }).status, 0);
  assert.equal(JSON.parse(readFileSync(output)).ai.binding, "AI");

  const result = run({ KOFFERS_KV_ID: "invalid-private-id", ALLOWED_EMAILS: "private-address" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Build variables and secrets/);
  assert.match(result.stderr, /Invalid KOFFERS_KV_ID/);
  assert.match(result.stderr, /Missing CF_ACCESS_TEAM_DOMAIN/);
  assert.match(result.stderr, /Invalid ALLOWED_EMAILS/);
  assert.doesNotMatch(result.stderr, /invalid-private-id|private-address/);
});

test("the page runs only bundled scripts", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
  assert.ok(scripts.includes("/vendor/chart.umd.min.js"));
  for (const src of scripts) readFileSync(new URL("../public" + src.split("?")[0], import.meta.url));
  const policy = readFileSync(new URL("../src/security.js", import.meta.url), "utf8");
  assert.match(policy, /"script-src 'self'"/);
});
