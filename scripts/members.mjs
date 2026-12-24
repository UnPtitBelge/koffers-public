// Decide who may enter the hosted beta, without a deployment. Two locks move together: the list Koffers reads and the
// Cloudflare Access group. Each command changes one address, and running it again repairs a half-done change.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GROUP = "Koffers beta";
export const NAMESPACE = "koffers-beta", DOMAIN = "koffers-beta.chouket.be";
const CF = ["--yes", "cf@1.4.0"];
// Enough to change groups and to read which one guards the beta. Nothing else in the account.
const SIGN_IN = `npx ${CF.join(" ")} auth create koffers-beta --scopes access-group.read access-group.write access-app.read access-policy.read account-settings.read`;

const INVITATION = `Bonjour,

Ta place dans la bêta de Koffers est ouverte : https://${DOMAIN}

Pour commencer :
1. Ouvre ce lien et indique l'adresse e-mail à laquelle tu reçois ce message. Cloudflare t'envoie un code à recopier.
2. Choisis une phrase secrète d'au moins 12 caractères. Elle chiffre tes données avant l'envoi. Garde-la bien : personne ne peut la retrouver.
3. Suis le guide, en cinq minutes environ.

Il n'y a pas de connexion à ta banque : tu importes un extrait CSV ou tu encodes tes dépenses à la main.

Dis-moi ce qui te plaît et ce qui te bloque, en répondant à ce message.

Matteo`;

function npx(args, failure) {
  const result = spawnSync("npx", args, { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
  if (result.status !== 0) throw new Error(failure);
  return result.stdout;
}
export const wrangler = args => npx(["wrangler", ...args], "Wrangler did not finish. The list may be unchanged.");
const access = args => JSON.parse(npx([...CF, "zero-trust", "access", ...args, "--profile", "koffers-beta", "--quiet"],
  `Cloudflare Access did not answer. If you are not signed in, run this once:\n  ${SIGN_IN}\nThen run the same command again.`));

// Returns the current list, and for an addition whether the invitation left.
export function manageMembers([action, address], tools = { wrangler, access }) {
  const email = (address || "").trim().toLowerCase();
  if (!["add", "remove", "list"].includes(action) || (action !== "list" && !/^[^@\s,-][^@\s,]*@[^@\s,]+\.[^@\s,]+$/.test(email))) {
    throw new Error("Use: npm run members -- add EMAIL | remove EMAIL | list");
  }
  const id = JSON.parse(tools.wrangler(["kv", "namespace", "list"])).find(n => n.title === NAMESPACE)?.id;
  if (!id) throw new Error(`No KV namespace is named ${NAMESPACE}.`);
  const target = ["--namespace-id", id, "--remote"];
  // Read the group first: without a sign-in, nothing changes at all.
  let group = action === "list" ? null : tools.access(["rule-groups", "list", "--name", GROUP]).find(g => g.name === GROUP);
  if (action === "add") tools.wrangler(["kv", "key", "put", "member:" + email, "active", ...target]);
  if (action === "remove") tools.wrangler(["kv", "key", "delete", "member:" + email, ...target]);

  const listed = () => JSON.parse(tools.wrangler(["kv", "key", "list", "--prefix", "member:", ...target])).map(k => k.name.slice("member:".length));
  if (action === "list") return { members: listed() };

  // The list can be a minute late: it only fills a new group. After that, start from the group and touch one address.
  const before = group ? group.include : listed().map(m => ({ email: { email: m } }));
  const include = before.filter(rule => rule.email?.email.toLowerCase() !== email);
  if (action === "add") include.push({ email: { email } });
  const members = include.flatMap(rule => rule.email?.email ?? []);
  // An update replaces the whole group, so its other rules are sent back as they were.
  const body = JSON.stringify({ name: GROUP, include, exclude: group?.exclude, require: group?.require });
  // Access refuses an empty group. Koffers already keeps everyone out by then.
  if (include.length) group = tools.access(["rule-groups", ...(group ? ["update", group.id] : ["create"]), "--body", body]);
  if (action === "remove") return { members };

  const opens = policy => policy.decision === "allow" && policy.include.some(rule => rule.group?.id === group.id);
  if (!tools.access(["applications", "list", "--domain", DOMAIN]).some(app => app.domain === DOMAIN && app.policies.some(opens))) {
    throw new Error(`${email} is on both lists, but the Access policy of ${DOMAIN} does not let the group "${GROUP}" in yet.\n` +
      "Add this group to the policy, once, then run the same command again. No invitation was sent.");
  }
  try {
    tools.wrangler(["email", "sending", "send", "--from", "koffers@forms.chouket.be", "--from-name", "Koffers", "--reply-to", "contact@chouket.be",
      "--to", email, "--subject", "Ta place dans la bêta de Koffers", "--text", INVITATION]);
    return { members, invitation: "sent" };
  } catch {
    return { members, invitation: INVITATION };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { members, invitation } = manageMembers(process.argv.slice(2));
    if (invitation === "sent") console.log("Invitation sent.\n");
    else if (invitation) console.log(`The place is open, but the e-mail did not leave. Send this yourself:\n\n${invitation}\n`);
    console.log(members.length ? `Members (${members.length}):\n${members.join("\n")}` : "No members yet.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
