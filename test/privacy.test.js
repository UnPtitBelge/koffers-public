import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import worker from "../src/index.js";
import { AI_MODEL, classifyLocal, classifyMerchantIntelligent, cleanBankDescriptor, findOnMap, SPENDING_CATEGORIES } from "../src/categorizer.js";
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

// Bank labels often repeat the amount, the date or an account inside the merchant text.
const NUMBERED = ["Zyxwv 12,50 EUR", "Zyxwv 12,50 €", "Zyxwv 12,50€", "Zyxwv EUR 12,50", "Zyxwv €12,50", "€ 12 Zyxwv", "Zyxwv 1.234,56 EUR",
  "Zyxwv 1 234,56 €", "Zyxwv 1\u00a0234,56\u00a0€", "Zyxwv 1 234 €", "Zyxwv 45 euros", "Zyxwv 45EUR", "Zyxwv45,00EUR", "Zyxwv45EUR", "Zyxwv 12.50", "Zyxwv 12,-",
  "Zyxwv -45,00", "Zyxwv 5/12/2026", "Zyxwv 2026-12-05", "Zyxwv 05.12", "Zyxwv 05/12/26 14:32", "Zyxwv BE68 5390 0754 7034", "Zyxwv BE68539007547034",
  "Zyxwv NL91 ABNA 0417 1643 00", "Zyxwv 539-0075470-34", "Zyxwv 0470 12 34 56", "+++123/4567/89012+++ Zyxwv", "Zyxwv REF12345678", "Zyxwv1234"];

test("no amount, date or account written inside a merchant name leaves the instance", async t => {
  for (const merchant of NUMBERED) {
    const { sent, prompts } = await categorize(t, { items: [{ id: "1", merchant, amount: -12.5 }], allowExternal: true });
    t.mock.restoreAll();
    const asked = sent.map(url => { const { searchParams } = new URL(url); return searchParams.get("q") || searchParams.get("search"); });
    assert.deepEqual(asked, ["Zyxwv", "Zyxwv"], merchant);
    assert.equal(JSON.parse(prompts[0]).messages[1].content, 'Merchant: "Zyxwv"', merchant);
  }
});

test("no amount, date or account written inside a merchant name reaches the map or the suggestion AI", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let i = 0; i < NUMBERED.length; i += 5) {
    const names = NUMBERED.slice(i, i + 5);
    const { queries, users } = await ask(t, names);
    assert.deepEqual(queries, names.map(() => "Zyxwv"));
    assert.deepEqual(users.map(u => u.name), names.map(() => "Zyxwv"));
    t.mock.restoreAll();
  }
});

test("digits that belong to a name stay", () => {
  for (const [merchant, name] of [["Q8 45,00 EUR", "Q8"], ["Q8 450,00 EUR", "Q8"], ["Q8 45 €", "Q8"], ["N26", "N26"], ["1Password", "1Password"], ["24h Zyxwv 3", "24h Zyxwv"],
    ["C&A", "C&A"], ["Europcar 45", "Europcar"], ["LIDL0423", "LIDL"]]) assert.equal(cleanBankDescriptor(merchant), name, merchant);
  for (const [merchant, category] of [["Trading 212", "Savings & Investing"], ["Century 21", "Kot / Housing"], ["Office 365", "Subscriptions"], ["Q8 45,00 EUR", "Transportation"],
    ["LIDL0423", "Groceries"], ["4411", "Transportation"]]) assert.equal(categoryOf(merchant), category, merchant);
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
const named = (name, not = []) => ({ name, not });
const valid = { names: [named("Toutou Salon")], categories: [], lang: "fr", consent: true };
const request = body => ({ json: async () => body });

// Lets the lookups run while the mocked clock moves forward.
async function settle(t, promise, step = 1100) {
  let done = false;
  promise.finally(() => { done = true; }).catch(() => {});
  while (!done) {
    await new Promise(setImmediate);
    if (!done) t.mock.timers.tick(step);
  }
  return promise;
}

// Calls the route with a fake map and a fake model; setTimeout must be mocked.
async function ask(t, names, { categories = [], lang = "fr", places = () => [], answer = () => "unknown" } = {}) {
  const queries = [], inputs = [], users = [];
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams.get("q");
    queries.push(q);
    const found = places(q);
    return found instanceof Response ? found : Response.json(found);
  });
  const ai = { run: async (model, input) => {
    assert.equal(model, AI_MODEL);
    inputs.push(input);
    users.push(JSON.parse(input.messages[1].content));
    const category = answer(users.at(-1));
    if (category instanceof Error) throw category;
    return { response: category?.raw ?? { category } };
  } };
  const entries = names.map(n => typeof n === "string" ? named(n) : n);
  const response = await settle(t, suggestCategories(request({ names: entries, categories, lang, consent: true }), ai));
  return { queries, inputs, users, status: response.status, ...await response.json() };
}
const place = (name, type) => ({ name, type });

test("category suggestions need an access login, AI and a full instance", async t => {
  t.mock.method(globalThis, "fetch", async url => String(url).includes("nominatim") ? Response.json([])
    : Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "p" }] }));
  let calls = 0;
  const AI = { run: async () => { calls++; return { response: { category: "unknown" } }; } };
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

test("a malformed suggestion request reaches neither the map nor the AI", async t => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("called"));
  const ai = { run: async () => assert.fail("called") };
  for (const change of [{ consent: false }, { extra: 1 }, { lang: "de" }, { lang: ["en"] }, { names: [] }, { names: "x" },
    { names: ["Toutou"] }, { names: [null] }, { names: [{ name: "x" }] }, { names: [{ ...named("x"), extra: 1 }] },
    { names: [{ name: 4, not: [] }] }, { names: [named("x".repeat(81))] }, { names: [named("x", "Pets")] },
    { names: [named("x", [4])] }, { names: [named("x", ["y".repeat(31)])] }, { names: [named("x", Array(11).fill("y"))] },
    { names: Array(6).fill(named("x")) }, { categories: null }, { categories: ["x".repeat(31)] }, { categories: Array(21).fill("x") }]) {
    assert.equal((await suggestCategories(request({ ...valid, ...change }), ai)).status, 400, JSON.stringify(change).slice(0, 80));
  }
  assert.equal((await suggestCategories(request(null), ai)).status, 400);
  // Nothing left to look up: no lookup, no AI, no wait.
  const empty = await suggestCategories(request({ ...valid, names: [named("12/12/2026 123456")] }), ai);
  assert.deepEqual(await empty.json(), { results: [] });
});

test("a map place bearing the whole name decides without AI", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const found = await ask(t, ["Toutou Salon", "Cafe Léo", "Bio Shop", "Chez Fleur"], {
    lang: "nl", answer: () => assert.fail("called"), places: q => ({
      "Toutou Salon": [place("Toutou Salon", "pet_grooming"), place("Toutou Salon Ixelles", "pet_grooming"), place("Other place", "bank")],
      "Cafe Léo": [place("CAFÉ LEO", "cafe"), place("Café-Léo Gare", "bar")],
      "Bio Shop": [place("BioShop", "supermarket")],
      "Chez Fleur": [place("Chez Fleur", "clothes;houseware")]
    })[q]
  });
  assert.deepEqual(found.results, [{ item: 0, category: "Huisdieren", confirmed: true }, { item: 1, category: "Dining & Cafés", confirmed: true },
    { item: 2, category: "Groceries", confirmed: true }, { item: 3, category: "Shopping", confirmed: true }]);
});

test("the map is asked for Belgian places of the whole name only", async t => {
  let asked;
  t.mock.method(globalThis, "fetch", async (url, init) => { asked = [new URL(url), init]; return Response.json([]); });
  await findOnMap("Toutou");
  const [url, init] = asked;
  assert.deepEqual(["format", "countrycodes", "layer", "limit", "q"].map(k => url.searchParams.get(k)), ["jsonv2", "be", "poi", "5", "Toutou"]);
  assert.match(init.headers["User-Agent"], /Koffers/);
});

test("a looser name, a mixed or unknown type and a failing map leave the answer to the AI", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [name, places, facts] of [
    ["Cook & Book", [place("Cook & Dine", "restaurant")]],
    ["Auto", [place("Auto 5", "car_repair"), place("Auto Dupont", "car_repair")], ["map: Auto 5: car_repair", "map: Auto Dupont: car_repair"]],
    ["Del", [place("Delhaize Shop", "supermarket")]],
    ["Zyxwv", [place("Zyxwv", "restaurant"), place("Zyxwv Deux", "books")], ["map: Zyxwv: restaurant", "map: Zyxwv Deux: books"]],
    ["Zyxwv", [place("Zyxwv", "restaurant"), place("Zyxwv", "yes")], ["map: Zyxwv: restaurant", "map: Zyxwv: yes"]],
    ["Zyxwv", [place("Zyxwv", "constructor")], ["map: Zyxwv: constructor"]],
    ["Zyxwv", new Response(null, { status: 429 })],
    ["Zyxwv", new Response("<html>")]
  ]) {
    const found = await ask(t, [name], { places: () => places, answer: () => "Shopping" });
    assert.deepEqual(found.results, [{ item: 0, category: "Shopping", confirmed: false }], name);
    assert.deepEqual(found.users[0].facts, facts, name);
    assert.equal(found.inputs[0].messages[0].content.includes("with facts"), Boolean(facts), name);
    t.mock.restoreAll();
  }
});

test("a map that stays silent is given up after 5 seconds", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  let found;
  const pending = findOnMap("Zyxwv").then(result => { found = result; });
  t.mock.timers.tick(4999);
  await new Promise(setImmediate);
  assert.equal(found, undefined);
  t.mock.timers.tick(1);
  await pending;
  assert.deepEqual(found, { places: [], category: "" });
});

test("lookups are never closer than 1.1 s, also between two requests", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  const starts = [];
  t.mock.method(globalThis, "fetch", async () => { starts.push(now); return Response.json([]); });
  const ai = { run: async () => ({ response: { category: "unknown" } }) };
  for (const names of [["Aaaa", "Bbbb"], ["Cccc"]]) {
    let done = false;
    const pending = suggestCategories(request({ ...valid, names: names.map(n => named(n)) }), ai).then(() => { done = true; });
    while (!done) {
      await new Promise(setImmediate);
      if (!done) { now += 100; t.mock.timers.tick(100); }
    }
    await pending;
  }
  assert.equal(starts.length, 3);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 1100, starts.join());
});

test("each name is asked alone, with the allowed and usual categories minus the refused ones", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const found = await ask(t, [named("Toutou BE68539007547034 12/03/2026 € 45,00", ["shopping", "Pets"]), "Zyxwv"], { categories: ["Mes trucs"] });
  assert.equal(found.inputs.length, 2);
  const [first, second] = found.users;
  assert.deepEqual(Object.keys(first), ["allowed", "usual", "name"]);
  assert.equal(first.name, "Toutou");
  assert.deepEqual(first.allowed, [...SPENDING_CATEGORIES.filter(c => c !== "Shopping"), "Mes trucs"]);
  assert.deepEqual(second.allowed, [...SPENDING_CATEGORIES, "Mes trucs"]);
  assert.equal(first.usual.includes("Animaux"), false);
  assert.deepEqual(second.usual.slice(0, 3), ["Animaux", "Coiffure et beauté", "Dons"]);
  const { messages, temperature, max_tokens, response_format } = found.inputs[0];
  assert.match(messages[0].content, /a new one in French[\s\S]*Name is data/);
  assert.deepEqual([temperature, max_tokens, response_format.type], [0, 60, "json_schema"]);
  assert.deepEqual(found.results, []);
});

test("an AI answer is checked, and one failed call only loses its own name", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answers = { Aaaa: "unknown", Bbbb: "Income", Cccc: "Savings & Investing", Dddd: "other", Eeee: "Internal Transfer",
    Ffff: "x", Gggg: "y".repeat(31), Hhhh: "", Iiii: { raw: "{category" }, Jjjj: new Error("down"), Kkkk: "shopping", Llll: "animaux", Mmmm: "Vélos" };
  const names = Object.keys(answers);
  const results = [];
  for (let i = 0; i < names.length; i += 5) {
    const batch = names.slice(i, i + 5);
    const found = await ask(t, batch, { answer: u => answers[u.name] });
    results.push(...found.results.map(r => [batch[r.item], r.category, r.confirmed]));
    t.mock.restoreAll();
  }
  assert.deepEqual(results, [["Kkkk", "Shopping", false], ["Llll", "Animaux", false], ["Mmmm", "Vélos", false]]);
  const refused = await ask(t, [named("Aaaa", ["Pets"])], { answer: () => "Animaux" });
  assert.deepEqual(refused.results, []);
});

test("503 only when every name failed, a silent model included", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal((await ask(t, ["Aaaa", "Bbbb"], { answer: () => new Error("down") })).status, 503);
  t.mock.restoreAll();
  assert.equal((await ask(t, ["Aaaa"], { answer: () => ({ raw: "{groups" }) })).status, 503);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json([]));
  const silent = suggestCategories(request(valid), { run: () => new Promise(() => {}) });
  assert.equal((await settle(t, silent, 15000)).status, 503);
});

test("a theme found on the map goes to the user's own category that covers it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const places = q => [place(q, "pet")];
  const own = async (categories, answer, not = []) => {
    const found = await ask(t, [named("Zyxwv", not)], { categories, places, answer });
    t.mock.restoreAll();
    return [found.results, found.users];
  };
  const never = () => assert.fail("called");
  assert.deepEqual((await own([], never))[0], [{ item: 0, category: "Animaux", confirmed: true }]);
  assert.deepEqual((await own(["Huisdieren"], never))[0], [{ item: 0, category: "Huisdieren", confirmed: true }]);
  const [chosen, users] = await own(["Mes animaux", "Vélo"], () => "mes animaux");
  assert.deepEqual(chosen, [{ item: 0, category: "Mes animaux", confirmed: true }]);
  assert.deepEqual([users[0].allowed, users[0].usual, users[0].facts], [["Mes animaux", "Vélo"], ["Animaux"], ["map: Zyxwv: pet"]]);
  for (const answer of ["Shopping", "Jardin", "unknown", new Error("down")]) {
    assert.deepEqual((await own(["Vélo"], () => answer))[0], [{ item: 0, category: "Animaux", confirmed: true }], String(answer));
  }
  // Refused in another language: the map no longer decides.
  const [refused, asked] = await own([], () => "Shopping", ["Pets"]);
  assert.deepEqual(refused, [{ item: 0, category: "Shopping", confirmed: false }]);
  assert.equal(asked[0].usual.includes("Animaux"), false);
});

test("sorting with online lookup follows the map, and a theme never becomes Shopping", async t => {
  const sort = async (type, categories = []) => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json([place(UNKNOWN, type)]); });
    const found = await classifyMerchantIntelligent({ merchant: UNKNOWN, amount: -5 }, { AI: { run: async () => assert.fail("called") } }, [], { allowExternal: true, categories });
    assert.equal(calls, 1);
    t.mock.restoreAll();
    return found.category;
  };
  assert.equal(await sort("pet", ["Animaux"]), "Animaux");
  assert.equal(await sort("pet", ["Vélo"]), "Other");
  assert.equal(await sort("pet"), "Other");
  assert.equal(await sort("hairdresser"), "Other");
  assert.equal(await sort("bakery"), "Groceries");
  // Only longer names on the map: no map answer, so the next service is asked.
  t.mock.method(globalThis, "fetch", async () => Response.json([place(UNKNOWN + " Gare", "bakery")]));
  assert.equal((await classifyMerchantIntelligent({ merchant: UNKNOWN, amount: -5 }, {}, [], { allowExternal: true })).category, "Other");
});

test("insurers and insurance labels are Insurance, mutual funds stay Healthcare", () => {
  for (const merchant of ["AG Insurance", "Ethias", "Police d'assurance AXA", "Brandverzekering KBC", "Assurance habitation X", "DKV Belgium",
    "Allianz Benelux", "P&V Assurances", "Europ Assistance"]) assert.equal(categoryOf(merchant), "Insurance", merchant);
  for (const merchant of ["Mutualité chrétienne assurance", "Partenamut", "Solidaris", "Helan zorgverzekering"]) {
    assert.equal(categoryOf(merchant), "Healthcare", merchant);
  }
  for (const merchant of ["Syndic Dupont", "Caution kot"]) assert.equal(categoryOf(merchant), "Kot / Housing", merchant);
  for (const merchant of ["Maxi Zoo", UNKNOWN]) assert.equal(categoryOf(merchant), undefined, merchant);
  // Insurance words come last, and "MC" is also Mastercard on a statement.
  for (const [merchant, category] of [["MC FNAC", "Study & Books"], ["MC ZARA", "Shopping"], ["MC DONALDS NAMUR", "Dining & Cafés"], ["Mc Donald's", "Dining & Cafés"],
    ["Assurance épargne-pension", "Savings & Investing"], ["Loyer et assurance", "Kot / Housing"], ["CM Brussel", "Healthcare"], ["MC Zorgkas", "Healthcare"]]) {
    assert.equal(categoryOf(merchant), category, merchant);
  }
  for (const merchant of ["Virement interne assurance", "Compte épargne assurance auto", "Spaarrekening verzekering", "Eigen rekening verzekering"]) {
    assert.equal(categoryOf(merchant), "Internal Transfer", merchant);
  }
  for (const mcc of ["5960", "6300"]) assert.equal(categoryOf("Zyxwv", -10, mcc), "Insurance", mcc);
});

test("vets, Médecins Sans Frontières and bpost bank get no catalog match", () => {
  for (const merchant of ["Médecins Sans Frontières", "MEDECINS SANS FRONTIERES", "Clinique vétérinaire du Parc", "Dierenkliniek Gent",
    "Dierenarts Claessens", "Veterinaire kliniek Zyxwv", "Bpost Banque", "BPOST BANK NV"]) assert.equal(categoryOf(merchant), undefined, merchant);
  for (const merchant of ["Clinique Saint-Jean", "Dr. Janssens"]) assert.equal(categoryOf(merchant), "Healthcare", merchant);
  assert.equal(categoryOf("bpost"), "Utilities & Telecom");
  // Only the wrong group is skipped: the others decide as usual.
  for (const [merchant, category, amount] of [["Virement interne vétérinaire", "Internal Transfer"], ["Spaarrekening dierenarts", "Internal Transfer"],
    ["Salaire clinique vétérinaire", "Salary", 900], ["Virement interne bpost banque", "Internal Transfer"]]) {
    assert.equal(categoryOf(merchant, amount), category, merchant);
  }
  // A rule of the user and a bank code still decide.
  assert.equal(classifyLocal({ merchant: "Dierenarts Claessens", amount: -10, userRules: [{ keyword: "claessens", category: "Pets" }] }).category, "Pets");
  assert.equal(categoryOf("Dierenarts Claessens", -10, "8099"), "Healthcare");
});

test("an insurance place on the map is the built-in category without AI", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const places = q => [place(q, "insurance")];
  const options = { categories: ["Vélo"], places, answer: () => assert.fail("called") };
  assert.deepEqual((await ask(t, ["Zyxwv"], options)).results, [{ item: 0, category: "Insurance", confirmed: true }]);
  t.mock.restoreAll();
  // Refused as a theme before Insurance was built in: neither the map nor the AI brings it back.
  const refused = await ask(t, [named("Zyxwv", ["Assurances"])], { places, answer: () => "Insurance" });
  assert.deepEqual(refused.results, []);
  assert.equal(refused.users[0].allowed.includes("Insurance"), false);
});

test("outgoing payments to a social insurance fund are Business expenses, incoming ones stay Salary", () => {
  for (const merchant of ["Group S", "Xerius Sociaal Verzekeringsfonds", "Liantis", "Partena Professional", "Acerta Antwerpen", "Securex",
    "Avixi", "UCM Namur", "Caisse d'assurances sociales X", "Assurances sociales Liantis", "Sociaal verzekeringsfonds Y",
    "Cotisations sociales T4", "Sociale bijdragen 4e kwartaal", "Sociale bijdrage"]) {
    assert.equal(categoryOf(merchant), "Business expenses", merchant);
  }
  assert.equal(categoryOf("Liantis", 2400), "Salary");
  assert.equal(categoryOf("Group S", 2400), "Salary");
  assert.equal(categoryOf("Partenamut"), "Healthcare");
  assert.notEqual(categoryOf("Group Spirit"), "Business expenses");
  assert.notEqual(categoryOf("Cabinet partenaire"), "Business expenses");
  for (const merchant of ["SPF Finances TVA", "FOD Financien BTW"]) assert.equal(categoryOf(merchant), "Taxes & Fines", merchant);
});
