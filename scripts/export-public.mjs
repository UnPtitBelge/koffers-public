// Publish from a separate repository. Do not copy .git, refs, CI or local files.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const files = [
  "CONTRIBUTING.md", "docs/deployment.md",
  "docs/images/banner.png", "docs/images/social.png", "docs/images/overview.png",
  "docs/images/phone.png", "docs/images/entry.png", "docs/images/activity.png",
  "docs/images/plans.png", "docs/images/guide.png", "docs/roadmap.md",
  ".dev.vars.example", ".gitignore", ".node-version", "LICENSE", "README.md", "SECURITY.md",
  "package.json", "package-lock.json", "wrangler.jsonc", "samples/belgian-bank-sample.csv",
  "public/app.js", "public/situation.js", "public/fr.js", "public/nl.js", "public/favicon.svg", "public/index.html", "public/styles.css", "public/valley.svg",
  "public/vendor/chart.umd.min.js", "public/fonts/OFL.txt",
  "public/fonts/jetbrains-mono-latin-wght-normal.woff2", "public/fonts/jetbrains-mono-latin-ext-wght-normal.woff2",
  "public/fonts/plus-jakarta-sans-latin-wght-normal.woff2", "public/fonts/plus-jakarta-sans-latin-ext-wght-normal.woff2",
  "src/budgetFocus.js", "src/categorizer.js", "src/categorySuggestions.js", "src/enableBanking.js", "src/index.js", "src/security.js", "src/vault.js",
  "test/app.test.js", "test/vault.test.js", "test/config.test.js", "test/privacy.test.js", "test/language.test.js", "test/backup.test.js", "test/encrypted-vault.test.js", "test/security.test.js", "test/banking.test.js", "test/account.test.js", "test/hosted.test.js", "test/situation.test.js", "test/site.test.js", "test/answers.test.js",
  "scripts/configure.mjs", "scripts/members.mjs", "scripts/deploy-beta.mjs", "scripts/export-public.mjs", "scripts/build-site.mjs", "scripts/answers.mjs",
  "site/index.html", "site/404.html", "site/beta.html", "site/merci.html", "site/beta.js", "site/questions.js", "site/worker.js", "site/site.css", "site/demo.css", "site/demo.js", "site/wrangler.jsonc",
  "site/img/lina.webp", "site/img/nadia.webp", "site/img/claire.webp", "site/img/sami.webp", "site/img/activity.webp", "site/img/activity-wide.webp", "site/img/partage.jpg", "site/img/hills.svg"
];
const destination = resolve(process.argv[2] || "../koffers-public");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const revision = git(".", "rev-parse", "HEAD").trim();
const snapshot = files.map(file => {
  const data = execFileSync("git", ["show", revision + ":" + file], { maxBuffer: 8 * 1024 * 1024 });
  const credentials = /-----BEGIN [A-Z ]*PRIVATE KEY-----|github_pat_[\w]+|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16}/;
  if (credentials.test(data.toString("utf8"))) throw new Error("Review credentials in " + file);
  return [file, data];
});
const config = JSON.parse(new Map(snapshot).get("wrangler.jsonc").toString("utf8"));
if (config.kv_namespaces[0].id !== "0".repeat(32) ||
    Object.keys(config.vars).some(k => k !== "REQUIRE_CF_ACCESS") ||
    Object.keys(config.previews.vars).some(k => !["REQUIRE_CF_ACCESS", "KOFFERS_PREVIEW"].includes(k))) {
  throw new Error("Remove deployment values from the tracked config before exporting.");
}

// Refuse to overwrite any existing folder, including an earlier export.
mkdirSync(destination, { mode: 0o700 });
for (const [file, data] of snapshot) {
  const path = resolve(destination, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { flag: "wx" });
}
git(destination, "init", "-b", "main");
git(destination, "add", "--force", "--", ...files);
git(destination, "-c", "user.name=Koffers", "-c", "user.email=maintainer@example.org",
    "-c", "commit.gpgSign=false", "commit", "-m", "Koffers — initial public release");
console.log("Created a local repository at", destination, "from", revision, "without a remote.");
