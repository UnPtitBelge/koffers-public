import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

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
