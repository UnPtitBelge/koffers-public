// Manage who may enter the hosted beta. Changes apply within about a minute, without a deployment.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const NAMESPACE = "koffers-beta";

export function wrangler(args) {
  const result = spawnSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
  if (result.status !== 0) throw new Error("Wrangler did not finish. The list may be unchanged.");
  return result.stdout;
}

// Returns the current list.
export function manageMembers([action, address], run = wrangler) {
  const email = (address || "").trim().toLowerCase();
  if (!["add", "remove", "list"].includes(action) || (action !== "list" && !/^[^@\s,-][^@\s,]*@[^@\s,]+\.[^@\s,]+$/.test(email))) {
    throw new Error("Use: npm run members -- add EMAIL | remove EMAIL | list");
  }
  const id = JSON.parse(run(["kv", "namespace", "list"])).find(n => n.title === NAMESPACE)?.id;
  if (!id) throw new Error(`No KV namespace is named ${NAMESPACE}.`);
  const target = ["--namespace-id", id, "--remote"];
  if (action === "add") run(["kv", "key", "put", "member:" + email, "active", ...target]);
  if (action === "remove") run(["kv", "key", "delete", "member:" + email, ...target]);
  return JSON.parse(run(["kv", "key", "list", "--prefix", "member:", ...target])).map(k => k.name.slice("member:".length));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const members = manageMembers(process.argv.slice(2));
    console.log(members.length ? members.join("\n") : "No members yet.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
