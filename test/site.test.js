import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import "../scripts/build-site.mjs";
import { QUESTIONS } from "../site/questions.js";

const at = path => new URL("../site/dist/" + path, import.meta.url);
const read = path => readFileSync(at(path), "utf8");
const index = read("index.html"), beta = read("beta.html"), demo = read("demo.html");
const people = [...demo.matchAll(/<option value="(\w+)">\w+, /g)].map(m => m[1]);

test("the site only links to files it ships and loads nothing from elsewhere", () => {
  for (const [name, html] of [["index", index], ["404", read("404.html")], ["merci", read("merci.html")], ["beta", beta], ["demo", demo]]) {
    const loaded = [...html.replace(/<link rel="canonical"[^>]*>/, "").matchAll(/<(?:link|script|img|source)\b[^>]*?\b(?:href|src|srcset)="([^"]+)"/g)].map(m => m[1]);
    assert.ok(loaded.length > 1, name);
    for (const url of loaded) assert.ok(url.startsWith("/") && existsSync(at(url.slice(1).split("?")[0])), `${name}: ${url}`);
  }
  for (const [, id] of index.matchAll(/href="#([^"]+)"/g)) assert.ok(index.includes(`id="${id}"`), id);
  assert.doesNotMatch(index, /<script/);
  assert.ok(existsSync(at(index.match(/og:image" content="https:\/\/decouvrir-koffers\.chouket\.be\/([^"]+)"/)[1])));
  assert.match(read("_headers"), /script-src 'self'/);
  assert.doesNotMatch(read("_headers"), /X-Robots-Tag/);
});

test("the questionnaire asks every question with its choices, and is the only way to ask for a place", () => {
  for (const q of QUESTIONS) {
    assert.ok(beta.includes(`name="${q.id}"`), q.id);
    for (const option of q.options || []) assert.ok(beta.includes(`value="${option}"`), option);
  }
  assert.equal(index.split(`href="/beta"`).length, 3);
  assert.doesNotMatch(index, /mailto:[^"]*subject/);
});

function open(search, today) {
  const stored = new Map([["koffers_scope", "all"]]);
  const context = vm.createContext({
    URLSearchParams, Response, location: { search }, document: { addEventListener() {} }, window: {},
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [today])); } },
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) }
  });
  vm.runInContext(read("demo.js"), context);
  return { stored, state: JSON.parse(stored.get("koffers_state_v2")), fetch: context.window.fetch };
}

test("every person of the site has a demo that makes sense on any day", () => {
  assert.ok(demo.indexOf("/demo.js") < demo.indexOf("/app.js"));
  assert.equal(people.length, 4);
  assert.deepEqual([...index.matchAll(/personne=(\w+)/g)].map(m => m[1]), people);
  for (const day of ["2027-01-01T12:00", "2027-02-28T12:00", "2027-03-31T12:00"]) for (const person of people) {
    const { transactions, accounts } = open("?personne=" + person, day).state;
    assert.ok(transactions.length > 12, person);
    assert.equal(new Set(transactions.map(t => t.id)).size, transactions.length, person);
    for (const t of transactions) {
      assert.match(t.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(t.date <= day.slice(0, 10), `${person}: ${t.date} is after ${day}`);
      assert.ok(accounts.some(a => a.id === t.accountId), t.merchant);
    }
  }
  assert.deepEqual(open("?personne=constructor", "2027-01-01T12:00").state, open("", "2027-01-01T12:00").state);
});

test("the demo sends nothing", async () => {
  const { fetch, stored } = open("", "2027-01-15T12:00");
  assert.equal((await (await fetch("/api/status")).json()).kvEnabled, false);
  assert.equal((await fetch("/api/categorize", { method: "POST" })).ok, false);
  assert.equal(stored.has("koffers_scope"), false);
});
