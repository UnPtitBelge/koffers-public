// Update the hosted beta from the merged code. Its settings are looked up each time, never typed or kept from an old file.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DOMAIN, NAMESPACE, wrangler } from "./members.mjs";

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { encoding: "utf8", env, stdio: ["inherit", "pipe", "inherit"] });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} did not finish. The beta may be unchanged.`);
  return result.stdout.trim();
}

export async function deployBeta(tools = { run, wrangler, fetch }) {
  tools.run("git", ["fetch", "--quiet", "origin", "main"]);
  if (tools.run("git", ["status", "--porcelain"]) || tools.run("git", ["rev-parse", "HEAD"]) !== tools.run("git", ["rev-parse", "origin/main"])) {
    throw new Error("The beta only receives merged code. Run this first: git switch main; and git pull");
  }
  const id = JSON.parse(tools.wrangler(["kv", "namespace", "list"])).find(n => n.title === NAMESPACE)?.id;
  // A signed-out visitor is sent to the sign-in page of the team.
  const login = (await tools.fetch(`https://${DOMAIN}/`, { redirect: "manual" })).headers.get("Location");
  if (!id || !login) throw new Error(`Could not read the settings of ${DOMAIN}. Nothing was deployed.`);
  tools.run(process.execPath, ["scripts/configure.mjs"], { ...process.env, KOFFERS_HOSTED: "true", KOFFERS_KV_ID: id, CF_ACCESS_TEAM_DOMAIN: new URL(login).origin });
  return tools.run("npx", ["wrangler", "deploy", "--config", "wrangler.deploy.jsonc"]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(await deployBeta());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
