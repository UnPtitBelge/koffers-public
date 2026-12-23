// Assemble the presentation site in site/dist: its pages, and the app itself as a demo with invented people.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { MAX_PRICE, MAX_TEXT, STEPS } from "../site/questions.js";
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
  if (text.split(from).length !== 2) throw new Error(`Expected "${from}" once.`);
  return text.replace(from, () => to);
}

// French puts a space that never breaks before double punctuation.
const text = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;").replace(/ ([:;?!])/g, "&nbsp;$1");

function questionHtml(q) {
  const id = "q-" + q.id, about = [q.hint && id + "-hint", id + "-error"].filter(Boolean).join(" ");
  const hint = q.hint ? `<p class="hint" id="${id}-hint">${text(q.hint)}</p>` : "", error = `<p class="error" id="${id}-error"></p>`;
  const data = [q.optional && "data-optional", q.max && `data-max="${q.max}"`, q.when && `data-when="${q.when[0]}" data-is="${q.when[1].join("|")}"`].filter(Boolean).join(" ");
  // The page works without its script, so nothing that may stay hidden is required here. The server checks everything.
  const required = q.optional || q.when ? "" : " required";
  if (q.options) {
    const type = q.type === "one" ? "radio" : "checkbox";
    return `<fieldset class="q" ${data} aria-describedby="${about}"><legend>${text(q.label)}</legend>${hint}<div class="choices">${q.options.map(option =>
      `<label><input type="${type}" name="${q.id}" value="${option}"${type === "radio" ? required : ""}>${text(option)}</label>`).join("")}</div>${error}</fieldset>`;
  }
  const same = `id="${id}" name="${q.id}" aria-describedby="${about}"${required}`;
  const field = q.type === "text" ? `<textarea ${same} maxlength="${MAX_TEXT}" rows="3"></textarea>`
    : q.type === "number" ? `<input type="number" ${same} min="0" max="${MAX_PRICE}" step="any" inputmode="decimal">`
      : `<input type="email" ${same} maxlength="254" autocomplete="email">`;
  return `<div class="q" ${data}><label for="${id}">${text(q.label)}${q.optional ? " <small>(facultatif)</small>" : ""}</label>${hint}${field}${error}</div>`;
}

const survey = STEPS.map(({ title, questions }, i) =>
  `<section class="step"><h2 tabindex="-1"><span>Étape ${i + 1} sur ${STEPS.length}</span>${text(title)}</h2>\n${questions.map(questionHtml).join("\n")}</section>`).join("\n");

rmSync(at("site/dist"), { recursive: true, force: true });
cpSync(at("public"), at("site/dist"), { recursive: true });
let demo = readFileSync(at("public/index.html"), "utf8");
demo = replaceOnce(demo, `  <script src="/vendor/chart`, `  <link rel="stylesheet" href="/demo.css" />\n  <script src="/demo.js"></script>\n  <script src="/vendor/chart`);
demo = replaceOnce(demo, "<body>", DEMO_BAR);
writeFileSync(at("site/dist/demo.html"), demo);
for (const file of ["index.html", "404.html", "merci.html", "site.css", "beta.js", "demo.css", "demo.js", "img"]) {
  cpSync(at("site/" + file), at("site/dist/" + file), { recursive: true });
}
writeFileSync(at("site/dist/beta.html"), replaceOnce(readFileSync(at("site/beta.html"), "utf8"), "<!-- questions -->", survey));
// The site is meant to be found. The demo page keeps the app's own noindex tag.
const headers = Object.entries(SECURITY_HEADERS).filter(([name]) => name !== "X-Robots-Tag");
writeFileSync(at("site/dist/_headers"), ["/*", ...headers.map(([name, value]) => `  ${name}: ${value}`)].join("\n") + "\n");
console.log("Site ready in site/dist.");
