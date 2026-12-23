import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import site from "../site/worker.js";
import { QUESTIONS } from "../site/questions.js";
import { manageAnswers, toCsv } from "../scripts/answers.mjs";

const FULL = {
  situation: "Étudiant", age: "18-24", suivi: ["De tête", "Autre"], agacement: "=1+1; \"trop\" cher", partage: "Non", utile: ["Groupes de budget"],
  import: "Ça me va", paye: "Non", prix: "0", formule: "Achat unique", frein: "Prix", beta: "Oui", email: "Lina@Example.org",
  accord: "J’accepte d’être contacté au sujet de la bêta Koffers."
};

function server({ allowed = true, mail = async () => {}, broken = false } = {}) {
  const db = new DatabaseSync(":memory:"), mails = [], waiting = [];
  const env = {
    LIMIT: { limit: async () => ({ success: allowed }) },
    MAIL: { send: async message => { mails.push(message); return mail(); } },
    ASSETS: { fetch: async () => new Response("page") },
    DB: {
      prepare: sql => ({ sql, values: [], bind(...values) { return { ...this, values }; } }),
      batch: async statements => { if (broken) throw new Error("down"); for (const { sql, values } of statements) db.prepare(sql).run(...values); }
    }
  };
  const post = async (fields, init = {}) => {
    const body = new URLSearchParams(Object.entries(fields).flatMap(([key, value]) => [value].flat().map(v => [key, v]))).toString();
    const request = new Request("https://site.test/api/beta", { method: "POST", body,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(body.length) }, ...init });
    const response = await site.fetch(request, env, { waitUntil: promise => waiting.push(promise) });
    await Promise.all(waiting);
    return { status: response.status, to: response.headers.get("Location"), text: await response.text() };
  };
  return { db, env, mails, post, rows: () => db.prepare("SELECT * FROM answers").all() };
}

test("a complete answer is stored, mailed, and leads to the thank-you page", async () => {
  const s = server(), result = await s.post(FULL);
  assert.deepEqual([result.status, result.to], [303, "https://site.test/merci"]);
  const [row] = s.rows();
  assert.equal(row.email, "lina@example.org");
  assert.deepEqual(JSON.parse(row.answers), { ...FULL, partage: ["Non"], formule: ["Achat unique"], frein: ["Prix"] });
  assert.equal(s.mails.length, 1);
  assert.deepEqual([s.mails[0].to, s.mails[0].replyTo], ["contact@chouket.be", "Lina@Example.org"]);
  assert.match(s.mails[0].text, /Quel prix annuel[^\n]*\n0\n/);
});

test("no place can be asked for without every answer, an address and an agreement", async () => {
  const s = server();
  for (const q of QUESTIONS.filter(q => !q.optional)) {
    const result = await s.post({ ...FULL, [q.id]: [] });
    assert.equal(result.status, 400, q.id);
    assert.ok(result.text.includes(q.label), q.id);
  }
  for (const wrong of [{ situation: "Pirate" }, { age: ["18-24", "25-34"] }, { suivi: ["De tête", "De tête"] }, { prix: "-1" }, { prix: "1001" }, { prix: "abc" },
    { utile: ["Groupes de budget", "Objectif d’épargne", "Aucun", "Tickets et factures classés"] }, { agacement: "a".repeat(1001) },
    { email: "lina" }, { email: "a@b.be\r\nBcc: c@d.be" }, { email: "a@b.be, c@d.be" }]) {
    assert.equal((await s.post({ ...FULL, ...wrong })).status, 400, JSON.stringify(wrong).slice(0, 60));
  }
  assert.equal(s.mails.length, 0);
  assert.throws(s.rows, /no such table/);
});

test("the longest answers the page allows are accepted, whatever the signs", async () => {
  const all = Object.fromEntries(QUESTIONS.filter(q => q.type === "many").map(q => [q.id, q.options.slice(0, q.max)]));
  const lines = "a\r\n".repeat(500).slice(0, -2);
  for (const text of ["é".repeat(1000), "’".repeat(1000), "😀".repeat(500), lines]) {
    const s = server();
    const result = await s.post({ ...FULL, ...all, paye: "Oui", agacement: text, priorite: text, paye_detail: text });
    assert.equal(result.status, 303, `${text.slice(0, 2)}: ${result.text}`);
    assert.equal(JSON.parse(s.rows()[0].answers).priorite, text.replaceAll("\r\n", "\n"));
    assert.equal((await s.post({ ...FULL, priorite: "’".repeat(1001) })).status, 400);
  }
});

test("an opinion without the beta keeps no address", async () => {
  const s = server();
  assert.equal((await s.post({ ...FULL, beta: "Non", paye_detail: "not asked" })).status, 303);
  const [row] = s.rows(), stored = JSON.parse(row.answers);
  assert.deepEqual([row.email, stored.email, stored.accord, stored.paye_detail, s.mails[0].replyTo], [null, undefined, undefined, undefined, undefined]);
});

test("a lost e-mail keeps the answer, a lost answer says so", async t => {
  t.mock.method(console, "error", () => {});
  const noMail = server({ mail: async () => { throw new Error("mail down"); } });
  assert.equal((await noMail.post(FULL)).status, 303);
  assert.equal(noMail.rows().length, 1);
  const noStore = server({ broken: true });
  assert.equal((await noStore.post(FULL)).status, 500);
  assert.equal(noStore.mails.length, 0);
});

test("robots, floods and huge forms store nothing", async () => {
  const robot = server();
  assert.equal((await robot.post({ ...FULL, site_web: "spam" })).status, 303);
  const flood = server({ allowed: false });
  assert.equal((await flood.post(FULL)).status, 429);
  const huge = server();
  assert.equal((await huge.post({ ...FULL, extra: "a".repeat(70_000) })).status, 413);
  for (const s of [robot, flood, huge]) { assert.throws(s.rows, /no such table/); assert.equal(s.mails.length, 0); }
});

test("answers older than a year are deleted", async () => {
  const s = server();
  await s.post(FULL);
  s.db.exec("INSERT INTO answers VALUES ('2025-12-01T00:00:00.000Z', NULL, '{}'), ('2026-02-01T00:00:00.000Z', NULL, '{}')");
  await site.scheduled({ scheduledTime: Date.parse("2027-01-15T03:00:00Z") }, s.env);
  assert.equal(s.rows().some(row => row.at.startsWith("2025-12")), false);
  assert.equal(s.rows().some(row => row.at.startsWith("2026-02")), true);
});

test("the table opens in a spreadsheet without running a typed formula", async () => {
  const s = server();
  await s.post(FULL);
  const csv = toCsv(s.rows()), [head, line] = csv.slice(1).split("\r\n");
  assert.equal(csv[0], "\uFEFF");
  assert.equal(head.split(";").length, QUESTIONS.length + 1);
  assert.ok(line.includes(`"'=1+1; ""trop"" cher"`));
  assert.ok(line.includes(`"De tête, Autre"`));
});

test("the command reads every answer and deletes one person's", () => {
  const calls = [], run = args => { calls.push(args); return JSON.stringify([{ results: [] }, { results: [{ at: "x" }] }]); };
  assert.deepEqual(manageAnswers([], run), [{ at: "x" }]);
  manageAnswers(["remove", " O'Neil@Example.org "], run);
  assert.match(calls[1].at(-1), /DELETE FROM answers WHERE email = 'o''neil@example\.org' RETURNING at$/);
  for (const bad of [["remove"], ["remove", "x"], ["wipe", "a@b.be"]]) assert.throws(() => manageAnswers(bad, run), /Use: npm run answers/);
  assert.equal(calls.length, 2);
});
