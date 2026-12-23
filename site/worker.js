// The site is static files. This Worker only receives the beta questionnaire.
import { CREATE_TABLE, QUESTIONS, asText, readAnswers } from "./questions.js";

// Three texts of MAX_TEXT signs take up to 9 bytes a sign once encoded: 27,000 bytes, plus the choices.
const MAX_BODY = 65_536;
const say = (text, status) => new Response(text, { status, headers: {
  "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
} });

const notify = (env, answers) => env.MAIL.send({
  from: { email: "koffers@forms.chouket.be", name: "Koffers" },
  to: "contact@chouket.be",
  ...(answers.email && { replyTo: answers.email }),
  subject: answers.beta === "Oui" ? "Koffers : demande d’accès à la bêta" : "Koffers : réponse au questionnaire",
  text: QUESTIONS.filter(q => answers[q.id]).map(q => `${q.label}\n${asText(answers[q.id])}`).join("\n\n")
});

async function receive(request, env, ctx) {
  if (request.method !== "POST") return say("Cette adresse reçoit seulement le questionnaire.", 405);
  // Browsers always give the length of a form.
  if (!(Number(request.headers.get("Content-Length") ?? NaN) <= MAX_BODY)) return say("Tes réponses sont trop longues.", 413);
  const { success } = await env.LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "local" });
  if (!success) return say("Trop d’envois à la suite. Réessaie dans une minute.", 429);
  const form = await request.formData().catch(() => null);
  if (!form) return say("Le questionnaire est illisible.", 400);

  const thanks = Response.redirect(new URL("/merci", request.url), 303);
  // People do not see this field. Robots fill it in and get the same page as everyone.
  if (form.get("site_web")) return thanks;
  const { answers, wrong } = readAnswers(form);
  if (wrong) return say(`Il manque une réponse valable à : ${wrong.label}\nReviens à la page précédente, tes réponses y sont encore.`, 400);

  try {
    await env.DB.batch([
      env.DB.prepare(CREATE_TABLE),
      env.DB.prepare("INSERT INTO answers (at, email, answers) VALUES (?, ?, ?)")
        .bind(new Date().toISOString(), answers.email?.toLowerCase() ?? null, JSON.stringify(answers))
    ]);
  } catch (error) {
    console.error("Answer not stored:", error.message);
    return say("Tes réponses ne sont pas arrivées. Réessaie dans un instant.", 500);
  }
  // The answer is safe by now. A lost e-mail must not ask people to start again.
  ctx.waitUntil(notify(env, answers).catch(error => console.error("E-mail not sent:", error.code || error.message)));
  return thanks;
}

export default {
  fetch: (request, env, ctx) => new URL(request.url).pathname === "/api/beta" ? receive(request, env, ctx) : env.ASSETS.fetch(request),
  // The site promises to keep answers for a year.
  scheduled: (event, env) => env.DB.batch([
    env.DB.prepare(CREATE_TABLE),
    env.DB.prepare("DELETE FROM answers WHERE at < ?").bind(new Date(event.scheduledTime - 365 * 86_400_000).toISOString())
  ])
};
