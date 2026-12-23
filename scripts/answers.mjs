// Read the answers to the beta questionnaire of the site, or delete those of one person.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CREATE_TABLE, QUESTIONS, asText } from "../site/questions.js";
import { wrangler } from "./members.mjs";

const DATABASE = "koffers-site-answers", FILE = "reponses-beta.csv"; // Git ignores every CSV file.

// A semicolon and a byte order mark open well in LibreOffice and Excel. A quote stops a typed answer from running as a formula.
export function toCsv(rows) {
  const cell = value => `"${String(value).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`;
  const lines = rows.map(row => [row.at, ...QUESTIONS.map(q => asText(JSON.parse(row.answers)[q.id]))]);
  return "\uFEFF" + [["Date", ...QUESTIONS.map(q => q.label)], ...lines].map(line => line.map(cell).join(";")).join("\r\n") + "\r\n";
}

export function manageAnswers([action, address], run = wrangler) {
  const email = (address || "").trim().toLowerCase();
  if (action && (action !== "remove" || !/^[^\s@;"]+@[^\s@;"]+$/.test(email))) throw new Error("Use: npm run answers | npm run answers -- remove EMAIL");
  const query = action ? `DELETE FROM answers WHERE email = '${email.replaceAll("'", "''")}' RETURNING at` : "SELECT at, answers FROM answers ORDER BY at";
  return JSON.parse(run(["d1", "execute", DATABASE, "--remote", "--json", "--command", `${CREATE_TABLE}; ${query}`])).at(-1).results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), rows = manageAnswers(args);
    if (args.length) console.log(`${rows.length} answer(s) deleted. Copies in the mailbox stay until you delete them.`);
    else {
      writeFileSync(FILE, toCsv(rows));
      console.log(`${rows.length} answer(s), ${rows.filter(row => JSON.parse(row.answers).beta === "Oui").length} asking for the beta. Table: ${FILE}`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
