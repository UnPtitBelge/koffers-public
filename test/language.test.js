import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { SECURITY_HEADERS } from "../src/security.js";

const read = file => readFileSync(new URL("../public/" + file, import.meta.url), "utf8");
const source = read("app.js"), html = read("index.html"), css = read("styles.css");
const table = lang => vm.runInNewContext(read(lang + ".js") + ";window.KOFFERS_" + lang.toUpperCase(), { window: {} });
const french = table("fr"), dutch = table("nl");
const tables = [["French", french], ["Dutch", dutch]];

function app(lang, navigator) {
  const context = vm.createContext({
    crypto, navigator,
    document: { getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {}, KOFFERS_FR: french, KOFFERS_NL: dutch },
    localStorage: { getItem: key => key === "koffers_lang" ? lang : null, setItem() {}, removeItem() {} },
    setTimeout() {}, clearTimeout() {}
  });
  vm.runInContext((read("situation.js") + source).replace(/\}\)\(\);\s*$/, `
    globalThis.api = { L, LANG, get state() { return state; }, firstSteps, autoCategorize, limitsFor };
  })();`), context);
  return context.api;
}

// Skips a template literal, including the templates nested in its values.
function templateKey(start) {
  let key = "", values = 0, i = start;
  while (source[i] !== "`") {
    if (!source.startsWith("${", i)) { key += source[i++]; continue; }
    key += `{${values++}}`;
    let depth = 1;
    for (i += 2; depth; i++) {
      if (source[i] === "`") i = templateKey(i + 1).end;
      else if (source[i] === '"') i = source.indexOf('"', i + 1);
      else if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
  }
  return { key, end: i };
}

for (const [name, texts] of tables) test(`every message used by the app has a ${name} text with the same values`, () => {
  const keys = [...source.matchAll(/\bL\(("(?:[^"\\]|\\.)+")\)/g)].map(m => JSON.parse(m[1]))
    .concat([...source.matchAll(/\bL`/g)].map(m => templateKey(m.index + 2).key));
  assert.ok(keys.length > 350, `${keys.length} messages found`);
  assert.deepEqual([...new Set(keys)].filter(key => !Object.hasOwn(texts, key)), []);
  const slots = text => [...new Set(text.match(/\{\d\}/g) || [])].sort().join();
  for (const [key, text] of Object.entries(texts)) assert.equal(slots(text), slots(key), key);
});

for (const [name, table] of tables) test(`every text of the page has a ${name} version`, () => {
  const same = /^(Koffers|Cloudflare Workers \+ CSP|DCA|Curvo|CSV|EUR|IWDA\.AS|0[.,]00|BE68[\d ]+|KBC \/ Belfius \/ Argenta|Bolero \/ DEGIRO \/ Curvo|English|Français|Nederlands|Language \/ Langue \/ Taal)$/;
  const body = html.slice(html.indexOf("<body")).replace(/<!--[\s\S]*?-->/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "");
  const texts = [...body.matchAll(/>([^<]+)</g), ...body.matchAll(/(?:placeholder|aria-label|title)="([^"]+)"/g)]
    .map(m => m[1].replaceAll("&amp;", "&").replace(/\s+/g, " ").trim())
    .filter(text => /[A-Za-z]{2}/.test(text) && !same.test(text));
  assert.ok(texts.length > 250, `${texts.length} texts found`);
  assert.deepEqual([...new Set(texts)].filter(text => !Object.hasOwn(table, text)), []);
});

test("the browser language applies until a language is chosen", () => {
  assert.equal(app(null, { language: "fr-BE" }).LANG, "fr");
  assert.equal(app(null, { language: "nl-BE" }).LANG, "nl");
  assert.equal(app(null, { language: "de-BE" }).LANG, "en");
  assert.equal(app("en", { language: "nl-BE" }).LANG, "en");
  assert.equal(app("nl", { language: "fr-BE" }).LANG, "nl");
  assert.equal(app("en", { language: "fr-BE" }).LANG, "en");
  assert.equal(app("fr", { language: "en-GB" }).LANG, "fr");
});

test("French changes what is shown, never the stored categories or the amounts", () => {
  const fr = app("fr"), en = app("en");
  assert.equal(en.firstSteps()[1].title, "Add an account");
  assert.equal(fr.firstSteps()[1].title, "Ajoute un compte");
  assert.equal(fr.autoCategorize("COLRUYT GENT", -12).category, en.autoCategorize("COLRUYT GENT", -12).category);
  assert.deepEqual(Object.keys(fr.limitsFor()), Object.keys(en.limitsFor()));
  assert.equal(fr.L`${"{1}"} of ${"3"}`, "{1} sur 3");
  assert.equal(fr.L`${"1.5"} months of essentials`, "1,5 mois d’essentiel");
  assert.equal(en.L`${"1.5"} months of essentials`, "1.5 months of essentials");
  assert.equal(fr.L`${"55.2"}%`, "55,2\u00a0%");
  assert.equal(fr.L("A name the user typed"), "A name the user typed");
});

test("Dutch changes what is shown, never the stored categories or the amounts", () => {
  const nl = app("nl"), en = app("en");
  assert.equal(nl.firstSteps()[1].title, "Voeg een rekening toe");
  assert.equal(nl.autoCategorize("COLRUYT GENT", -12).category, en.autoCategorize("COLRUYT GENT", -12).category);
  assert.deepEqual(Object.keys(nl.limitsFor()), Object.keys(en.limitsFor()));
  assert.equal(nl.L`${"{1}"} of ${"3"}`, "{1} van 3");
  assert.equal(nl.L`${"1.5"} months of essentials`, "1,5 maanden basiskosten");
  assert.equal(nl.L`${"55.2"}%`, "55,2%");
  assert.equal(nl.L("A name the user typed"), "A name the user typed");
});

test("Dutch covers exactly the French table and leaves no French behind", () => {
  assert.deepEqual(Object.keys(dutch).filter(key => !Object.hasOwn(french, key)), []);
  assert.deepEqual(Object.keys(french).filter(key => !Object.hasOwn(dutch, key)), []);
  const sameWord = ["Budget", "Exams", "Student@work, {0}", "Filters ({0})", "Cash", "Shopping", "Shopping (€)", "studentatwork.be", "Type"];
  assert.deepEqual(Object.keys(dutch).filter(key => dutch[key] === french[key] && !sameWord.includes(key)), []);
});

test("the language can be chosen in Banks and in the guide", () => {
  const selects = html.match(/<select[^>]*data-language[^>]*>[\s\S]*?<\/select>/g) || [];
  assert.equal(selects.length, 2);
  for (const select of selects) assert.match(select, /value="en"[\s\S]*value="fr"[\s\S]*value="nl"/);
  for (const file of ["/fr.js", "/nl.js"]) assert.ok(html.indexOf(file) > 0 && html.indexOf(file) < html.indexOf("/app.js"), file);
});

test("fonts come from the app and no other site may load anything", () => {
  assert.doesNotMatch(html + css, /fonts\.(googleapis|gstatic)/);
  const csp = SECURITY_HEADERS["Content-Security-Policy"];
  assert.match(csp, /font-src 'self';/);
  assert.doesNotMatch(csp, /googleapis|gstatic/);
  const files = [...css.matchAll(/url\("\/(fonts\/[^"]+)"\)/g)].map(m => m[1]);
  assert.equal(files.length, 4);
  for (const file of [...files, "fonts/OFL.txt"]) assert.ok(existsSync(new URL("../public/" + file, import.meta.url)), file);
});
