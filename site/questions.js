// The beta questionnaire. The page, the checks on the server, the e-mail and the table of answers all follow this list.
// type: "one" choice, "many" choices (at most `max`), "text", "number", "email" or "consent".
// when: [earlier question, answers that make this one appear]. Every question needs an answer unless `optional`.
export const STEPS = [
  { title: "Ton budget aujourd’hui", questions: [
    { id: "situation", type: "one", label: "Quelle est ta situation ?",
      options: ["Étudiant", "Étudiant avec job ou activité d’indépendant", "Salarié", "Indépendant", "Sans emploi", "Pensionné", "Autre"] },
    { id: "age", type: "one", label: "Quel âge as-tu ?", options: ["18-24", "25-34", "35-49", "50 et plus"] },
    { id: "suivi", type: "many", label: "Comment suis-tu ton budget ?", hint: "Plusieurs réponses possibles.",
      options: ["Pas du tout", "De tête", "App de ma banque", "Tableur ou papier", "App de budget", "Autre"] },
    { id: "agacement", type: "text", optional: true, label: "Qu’est-ce qui t’agace le plus avec ton argent ou ton suivi actuel ?" },
    { id: "partage", type: "many", label: "Partages-tu des dépenses ?", hint: "Plusieurs réponses possibles.",
      options: ["Non", "En couple", "Colocation", "Famille", "Amis ou voyages"] }
  ] },
  { title: "Tes besoins", questions: [
    { id: "utile", type: "many", max: 3, label: "Qu’est-ce qui te serait vraiment utile ?", hint: "Trois choix maximum.",
      options: ["Voir ce qu’il me reste à dépenser", "Connexion automatique à ma banque", "Groupes de budget", "Tickets et factures classés",
        "Dossier annuel pour indépendant", "Objectif d’épargne", "Suivi des heures étudiantes", "Aucun"] },
    { id: "priorite", type: "text", optional: true, label: "Laquelle choisirais-tu en premier, et pourquoi ?" },
    { id: "import", type: "one", label: "Importer un extrait bancaire à la main chaque mois :",
      options: ["Ça me va", "Seulement si c’est très rapide", "J’abandonnerais"] },
    { id: "paye", type: "one", label: "As-tu déjà payé une app de budget ou d’organisation ?", options: ["Oui", "Non"] },
    { id: "paye_detail", type: "text", optional: true, when: ["paye", ["Oui"]], label: "Laquelle, et combien ?" },
    { id: "prix", type: "number", label: "Quel prix annuel te semblerait juste pour ta fonction préférée ?", hint: "En euros par an. Tu peux répondre 0." },
    { id: "formule", type: "many", label: "Quelle formule préfères-tu ?", hint: "Plusieurs réponses possibles.",
      options: ["Gratuit, avec saisie manuelle", "Abonnement mensuel", "Abonnement annuel moins cher", "Un prix pour tout le groupe", "Achat unique"] },
    { id: "frein", type: "many", label: "Qu’est-ce qui t’empêcherait d’utiliser Koffers ?", hint: "Plusieurs réponses possibles.",
      options: ["Confiance ou sécurité", "Prix", "Temps", "Ma banque suffit", "Je préfère une app mobile", "Autre"] }
  ] },
  { title: "La bêta", questions: [
    { id: "beta", type: "one", label: "Veux-tu tester la bêta gratuitement ?", options: ["Oui", "Peut-être plus tard", "Non"],
      hint: "Les places sont limitées et ouvertes par petits groupes. La bêta fonctionne avec saisie manuelle et import d’extraits, sans connexion bancaire." },
    { id: "email", type: "email", when: ["beta", ["Oui", "Peut-être plus tard"]], label: "Ton e-mail",
      hint: "Celui avec lequel tu te connecteras. Il sert uniquement à t’inviter et sera supprimé sur demande : contact@chouket.be." },
    { id: "accord", type: "consent", when: ["beta", ["Oui", "Peut-être plus tard"]], label: "Ton accord", options: ["J’accepte d’être contacté au sujet de la bêta Koffers."] }
  ] }
];
export const QUESTIONS = STEPS.flatMap(step => step.questions);
export const MAX_TEXT = 1000, MAX_PRICE = 1000;
export const CREATE_TABLE = "CREATE TABLE IF NOT EXISTS answers (at TEXT NOT NULL, email TEXT, answers TEXT NOT NULL)";

const VALID = {
  one: (given, q) => given.length === 1 && q.options.includes(given[0]),
  many: (given, q) => new Set(given).size === given.length && given.length <= (q.max ?? q.options.length) && given.every(v => q.options.includes(v)),
  text: given => given.length === 1 && given[0].length <= MAX_TEXT,
  number: given => given.length === 1 && /^\d{1,4}([.,]\d{1,2})?$/.test(given[0]) && Number(given[0].replace(",", ".")) <= MAX_PRICE,
  email: given => given.length === 1 && given[0].length <= 254 && /^[^\s@<>(),;:\\"[\]]+@[^\s@<>(),;:\\"[\]]+\.[^\s@<>(),;:\\"[\]]+$/.test(given[0])
};
VALID.consent = VALID.one;

// Returns { answers } by question, or { wrong } with the first question to answer again.
export function readAnswers(form) {
  const answers = {};
  for (const q of QUESTIONS) {
    if (q.when && !q.when[1].includes(answers[q.when[0]])) continue;
    // A form sent without the script ends lines with two signs, where the page counted one.
    const given = form.getAll(q.id).map(v => typeof v === "string" ? v.replaceAll("\r\n", "\n").trim() : "").filter(Boolean);
    if (!given.length && q.optional) continue;
    if (!given.length || !VALID[q.type](given, q)) return { wrong: q };
    answers[q.id] = q.type === "many" ? given : given[0];
  }
  return { answers };
}

export const asText = value => Array.isArray(value) ? value.join(", ") : value ?? "";
