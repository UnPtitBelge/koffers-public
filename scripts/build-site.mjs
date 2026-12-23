// Assemble the presentation site in site/dist: its pages, and the app itself as a demo with invented people.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { SECURITY_HEADERS } from "../src/security.js";

const at = path => new URL("../" + path, import.meta.url);
const DEMO_BAR = `<body>
  <div class="demo-bar">
    <p><strong>Démo.</strong> Personnes et montants inventés. Rien ne quitte ton navigateur, et tout repart à zéro à chaque ouverture.</p>
    <label><select id="demoPerson" aria-label="Personne">
        <option value="lina">Lina, étudiante</option>
        <option value="nadia">Nadia, maman salariée</option>
        <option value="claire">Claire, salariée</option>
        <option value="sami">Sami, indépendant</option>
      </select></label>
    <a href="/">Retour au site</a>
  </div>`;

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Expected "${from}" once in public/index.html.`);
  return text.replace(from, () => to);
}

rmSync(at("site/dist"), { recursive: true, force: true });
cpSync(at("public"), at("site/dist"), { recursive: true });
let demo = readFileSync(at("public/index.html"), "utf8");
demo = replaceOnce(demo, `  <script src="/vendor/chart`, `  <link rel="stylesheet" href="/demo.css" />\n  <script src="/demo.js"></script>\n  <script src="/vendor/chart`);
demo = replaceOnce(demo, "<body>", DEMO_BAR);
writeFileSync(at("site/dist/demo.html"), demo);
for (const file of ["index.html", "404.html", "site.css", "demo.css", "demo.js", "img"]) {
  cpSync(at("site/" + file), at("site/dist/" + file), { recursive: true });
}
// The site is meant to be found. The demo page keeps the app's own noindex tag.
const headers = Object.entries(SECURITY_HEADERS).filter(([name]) => name !== "X-Robots-Tag");
writeFileSync(at("site/dist/_headers"), ["/*", ...headers.map(([name, value]) => `  ${name}: ${value}`)].join("\n") + "\n");
console.log("Site ready in site/dist.");
