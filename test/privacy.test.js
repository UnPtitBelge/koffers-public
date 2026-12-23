import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import worker from "../src/index.js";
import { AI_MODEL, classifyLocal, classifyMerchantIntelligent, SPENDING_CATEGORIES } from "../src/categorizer.js";
import { suggestCategories } from "../src/categorySuggestions.js";

const UNKNOWN = "Zyxwv Trading";

// Record outgoing requests and AI prompts instead of reaching the network.
async function categorize(t, body, guess = "Travel") {
  const sent = [], prompts = [];
  t.mock.method(globalThis, "fetch", async url => { sent.push(String(url)); return Response.json([]); });
  const env = { REQUIRE_CF_ACCESS: "false", AI: { run: async (_, input) => { prompts.push(JSON.stringify(input)); return { response: guess }; } } };
  const res = await worker.fetch(new Request("https://localhost/api/categorize", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://localhost" }, body: JSON.stringify(body)
  }), env);
  assert.equal(res.status, 200);
  return { sent, prompts, results: (await res.json()).results };
}

test("merchant names never leave the Worker without an explicit choice", async t => {
  const items = [{ id: "1", merchant: UNKNOWN, amount: -12.34 }];
  for (const allowExternal of [undefined, false, "yes", 1]) {
    const { sent, prompts, results } = await categorize(t, { items, allowExternal });
    assert.deepEqual([sent, prompts], [[], []]);
    assert.equal(results[0].source, "fallback");
    t.mock.restoreAll();
  }
});

test("an accepted lookup sends the merchant but never the amount", async t => {
  const { sent, prompts } = await categorize(t, { items: [{ id: "1", merchant: UNKNOWN, amount: -1234.56 }], allowExternal: true });
  assert.equal(sent.length, 2);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Zyxwv/i);
  assert.doesNotMatch(sent.join() + prompts.join(), /1234/);
});

test("the lookup limit counts merchants that nobody recognizes", async t => {
  const items = Array.from({ length: 30 }, (_, i) => ({ id: String(i), merchant: "Zyxwv " + "abcdefghijklmnopqrstuvwxyzabcd"[i].repeat(5), amount: -5 }));
  const { sent } = await categorize(t, { items, allowExternal: true }, "no idea");
  assert.ok(sent.length > 0 && sent.length <= 16, String(sent.length));
});

const categoryOf = (merchant, amount = -10, mcc = "") => classifyLocal({ merchant, amount, mcc })?.category;

test("fines and taxes have their own category, an insurance policy does not", () => {
  for (const merchant of ["FOD Justitie", "SPF Finances", "Stad Gent GAS-boete", "Zone de police Midi", "Belastingen Vlaanderen"]) {
    assert.equal(categoryOf(merchant), "Taxes & Fines", merchant);
  }
  assert.equal(categoryOf("Zyxwv", -10, "9222"), "Taxes & Fines");
  assert.notEqual(categoryOf("Police d'assurance AXA"), "Taxes & Fines");
  assert.equal(categoryOf("FOD Financien", 120), undefined);
  assert.equal(categoryOf("Zyxwv", 120, "9311"), undefined);
});

test("short catalog words no longer match inside other words", () => {
  for (const [merchant, wrong] of [["Transaction 12", "Shopping"], ["Capitale", "Dining & Cafés"], ["Balloon", "Salary"],
    ["Sparky", "Groceries"], ["Florestine", "Utilities & Telecom"], ["Ref betfxq", "Savings & Investing"], ["Buxton", "Savings & Investing"]]) {
    assert.notEqual(categoryOf(merchant, wrong === "Salary" ? 10 : -10), wrong, merchant);
  }
  for (const [merchant, category] of [["McDonald's", "Dining & Cafés"], ["Hotels Ibis", "Travel"], ["Dorpsbakkerij", "Groceries"],
    ["Kinesitherapie Dupont", "Healthcare"], ["C&A", "Shopping"], ["H&M Gent", "Shopping"], ["Q8 Wavre", "Transportation"],
    ["Dr. Janssens", "Healthcare"], ["Café Belga", "Dining & Cafés"], ["Psychologue Test", "Healthcare"], ["Psycholoog Claes", "Healthcare"], ["Koffiehuis Test", "Dining & Cafés"], ["BCMC * Booking.com", "Travel"], ["Maandloon", "Salary"]]) {
    assert.equal(categoryOf(merchant, category === "Salary" ? 10 : -10), category, merchant);
  }
  assert.notEqual(categoryOf("BCMC * Zyxwv"), "Healthcare");
});

test("an unknown expense is Other, and the AI may only answer an offered spending category", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json([]));
  const ask = async (guess, categories) => {
    let model, asked;
    const env = { AI: { run: async (name, input) => { model = name; asked = input.messages[0].content; return { response: guess }; } } };
    const result = await classifyMerchantIntelligent({ merchant: UNKNOWN, amount: -5 }, env, [], { allowExternal: true, categories });
    assert.equal(model, AI_MODEL);
    assert.doesNotMatch(asked, /Salary|Savings/);
    return [result.category, result.source];
  };
  for (const guess of ["Savings & Investing", "Other", "Income", "Pets"]) assert.deepEqual(await ask(guess), ["Other", "fallback"], guess);
  assert.deepEqual(await ask("pets", ["Pets"]), ["Pets", "workers_ai"]);
  const income = await classifyMerchantIntelligent({ merchant: UNKNOWN, amount: 5 }, {});
  assert.equal(income.category, "Income");
});

const TEAM = "https://privacy-test.cloudflareaccess.com";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const unsigned = part({ alg: "RS256", kid: "p" }) + "." +
  part({ email: "a@example.org", iss: TEAM, aud: ["t"], exp: Math.floor(Date.now() / 1000) + 600 });
const jwt = unsigned + "." + createSign("RSA-SHA256").update(unsigned).sign(privateKey, "base64url");
const access = { CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: "t", ALLOWED_EMAILS: "a@example.org" };
const valid = { names: ["Toutou Salon"], categories: [], lang: "fr", consent: true };
const request = body => ({ json: async () => body });

test("category suggestions need an access login, AI and a full instance", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "p" }] }));
  let calls = 0;
  const AI = { run: async () => { calls++; return { response: { groups: [] } }; } };
  const send = async env => (await worker.fetch(new Request("https://localhost/api/suggest-categories", {
    method: "POST", headers: { Origin: "https://localhost", "Cf-Access-Jwt-Assertion": jwt }, body: JSON.stringify(valid)
  }), env)).status;
  assert.equal(await send({ REQUIRE_CF_ACCESS: "false", AI }), 403);
  assert.equal(await send({ ...access, AI, KOFFERS_PREVIEW: "true" }), 403);
  assert.equal(await send({ ...access }), 403);
  assert.equal(calls, 0);
  assert.equal(await send({ ...access, AI }), 200);
  assert.equal(calls, 1);
});

test("a malformed suggestion request never reaches the AI", async () => {
  const ai = { run: async () => assert.fail("called") };
  for (const change of [{ consent: false }, { extra: 1 }, { lang: "de" }, { lang: ["en"] }, { names: [] }, { names: "x" },
    { names: [4] }, { names: ["x".repeat(81)] }, { names: Array(61).fill("x") }, { categories: null },
    { categories: ["x".repeat(31)] }, { categories: Array(21).fill("x") }]) {
    assert.equal((await suggestCategories(request({ ...valid, ...change }), ai)).status, 400, JSON.stringify(change).slice(0, 80));
  }
  assert.equal((await suggestCategories(request(null), ai)).status, 400);
  const empty = await suggestCategories(request({ ...valid, names: ["12/12/2026 123456"] }), ai);
  assert.deepEqual(await empty.json(), { groups: [] });
});

test("the suggestion prompt holds no account detail and the answer is checked", async () => {
  let input;
  const groups = [
    { category: "Animaux", items: [1, 3, 3, 9, "1"] }, { category: "Income", items: [4] }, { category: "other", items: [4] },
    { category: "shopping", items: [3, 4] }, { category: "pets", items: [5] }, { category: "Dons", items: [6] },
    { category: "x", items: [7] }, { category: "Coiffure", items: [7] }, { category: "Banque", items: [8] }, { category: "Sixième", items: [2] }
  ];
  const ai = { run: async (_, sent) => { input = sent; return { response: JSON.stringify({ groups }) }; } };
  const names = ["Toutou BE68539007547034 12/03/2026 € 45,00", "123456", "Aaa", "Bbb", "Ccc", "Ddd", "Eee", "Fff"];
  const res = await suggestCategories(request({ ...valid, names, categories: ["Pets"] }), ai);
  assert.deepEqual((await res.json()).groups, [
    { category: "Animaux", items: [0, 2] }, { category: "Shopping", items: [3] }, { category: "Pets", items: [4] },
    { category: "Dons", items: [5] }, { category: "Coiffure", items: [6] }
  ]);
  const asked = JSON.parse(input.messages[1].content);
  assert.deepEqual(asked.categories, [...SPENDING_CATEGORIES, "Pets"]);
  assert.equal(asked.names[1], "Toutou");
  assert.equal(asked.names[2], undefined);
  assert.doesNotMatch(input.messages[1].content, /BE68|2026|45/);
  assert.match(input.messages[0].content, /one to three words in French/);
});

test("broken JSON and a silent model answer 503", async t => {
  const broken = { run: async () => ({ response: "{groups" }) };
  assert.equal((await suggestCategories(request(valid), broken)).status, 503);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = suggestCategories(request(valid), { run: () => new Promise(() => {}) });
  await new Promise(setImmediate);
  t.mock.timers.tick(15000);
  assert.equal((await pending).status, 503);
});
