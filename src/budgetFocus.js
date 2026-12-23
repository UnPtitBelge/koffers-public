import { AI_MODEL } from "./categorizer.js";
import { jsonResponse } from "./security.js";

const IDEA_KINDS = ["shortfall", "flexible", "hours", "variable", "reserve", "limit", "trend", "recurring"];

export async function prioritizeIdeas(request, ai) {
  let payload;
  try { payload = await request.json(); } catch { return jsonResponse({ error: "Invalid JSON" }, 400); }
  const { goal, signals, consent } = payload || {};
  if (consent !== true || Object.keys(payload).length !== 3 ||
      !["save", "stability", "spending"].includes(goal) ||
      !Array.isArray(signals) || signals.length < 1 || signals.length > 3 ||
      signals.some(s => !s || Object.keys(s).length !== 2 ||
        !IDEA_KINDS.includes(s.kind) || !["high", "normal"].includes(s.priority))) {
    return jsonResponse({ error: "Invalid budget signals" }, 400);
  }
  let timer;
  try {
    const output = await Promise.race([
      ai.run(AI_MODEL, {
        messages: [
          { role: "system", content: "Choose one supplied budget signal to explore for the user's goal. Always prioritize shortfall, then high priority over normal. Choose check for verifying recorded data, or next for planning a change. Return JSON only with exactly two fields, kind (an exact supplied kind) and lens (check or next)." },
          { role: "user", content: JSON.stringify({ goal, signals }) }
        ], max_tokens: 60, temperature: 0
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Timeout")), 5000); })
    ]);
    const result = typeof output.response === "string" ? JSON.parse(output.response) : output.response;
    const urgent = signals.some(s => s.priority === "high");
    if (Object.keys(result).length !== 2 || !["check", "next"].includes(result.lens) ||
        !signals.some(s => s.kind === result.kind && (!urgent || s.priority === "high")) ||
        (signals.some(s => s.kind === "shortfall") && result.kind !== "shortfall")) {
      throw new Error("Unusable selection");
    }
    return jsonResponse({ kind: result.kind, lens: result.lens });
  } catch {
    return jsonResponse({ error: "Use local budget notes" }, 503);
  } finally { clearTimeout(timer); }
}
