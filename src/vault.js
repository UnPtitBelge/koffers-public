import { jsonResponse } from "./security.js";

const MAX_BYTES = 5 * 1024 * 1024;

function readableVault(state) {
  return state?.version === 2 && Array.isArray(state.transactions) && Array.isArray(state.accounts);
}

// Accept exactly these fields, so nothing readable can travel next to the ciphertext.
function sealedVault(state) {
  return state?.version === 3 && state.format === "koffers-vault-v1" && Object.keys(state).length === 5 &&
    /^[A-Za-z0-9+/]{22}==$/.test(state.salt) && /^[A-Za-z0-9+/]{16}$/.test(state.iv) &&
    typeof state.ciphertext === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(state.ciphertext);
}

// One SQLite-backed Durable Object per authenticated user. All requests enter
// through the Worker. Keep each row well below SQLite's per-row size limit.
export class Vault {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS vault (part INTEGER PRIMARY KEY, bytes BLOB NOT NULL)");
  }

  read() {
    const decoder = new TextDecoder();
    let raw = "";
    for (const { bytes } of this.sql.exec("SELECT bytes FROM vault ORDER BY part")) {
      raw += decoder.decode(bytes, { stream: true });
    }
    return raw ? JSON.parse(raw + decoder.decode()) : null;
  }

  write(record) {
    const data = new TextEncoder().encode(JSON.stringify(record));
    const size = 512 * 1024;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM vault");
      for (let i = 0; i < data.length; i += size) {
        this.sql.exec("INSERT INTO vault VALUES (?, ?)", i, data.slice(i, i + size).buffer);
      }
    });
  }

  async fetch(request) {
    const email = request.headers.get("X-Vault-User");
    const key = "vault:" + email;
    const preview = this.env.KOFFERS_PREVIEW === "true";
    const reset = request.headers.get("X-Vault-Reset") === "1";
    const hosted = this.env.KOFFERS_HOSTED === "true";
    let state;
    if (request.method === "PUT") {
      const raw = await request.arrayBuffer();
      if (raw.byteLength > MAX_BYTES) return jsonResponse({ error: "Vault exceeds 5 MB" }, 413);
      try {
        state = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }
      if (!readableVault(state) && !sealedVault(state)) {
        return jsonResponse({ error: "Invalid vault" }, 400);
      }
      if (hosted && state.version !== 3 && !reset) {
        return jsonResponse({ error: "This instance only stores encrypted vaults" }, 400);
      }
    } else if (request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    return this.ctx.blockConcurrencyWhile(async () => {
      let current = this.read();
      if (!current) {
        const legacy = preview ? null : await this.env.KOFFERS_VAULT.get(key, { type: "json" });
        current = legacy ? { ...legacy, revision: crypto.randomUUID() } : { revision: "empty" };
        this.write(current);
      }
      if (!state) return jsonResponse({ enabled: true, data: current.state ? current : null, revision: current.revision });
      if (request.headers.get("If-Match") !== '"' + current.revision + '"') {
        return jsonResponse({ error: "Vault changed. Review the cloud copy before saving." }, 409);
      }
      const wasSealed = current.state?.version === 3;
      if (wasSealed && state.version !== 3 && !reset) {
        return jsonResponse({ error: "This vault is encrypted. Unlock it before saving." }, 409);
      }
      // The old KV snapshot must not survive a reset or the switch to an encrypted vault.
      if (!preview && (reset || (state.version === 3 && !wasSealed))) await this.env.KOFFERS_VAULT.delete(key);
      if (!preview && reset) await this.env.KOFFERS_VAULT.delete("eb_sessions:" + email);
      const revision = crypto.randomUUID();
      const updatedAt = new Date().toISOString();
      // A hosted reset without the key leaves nothing behind, instead of a readable blank vault.
      this.write({ ...(hosted && state.version !== 3 ? {} : { state }), revision, updatedAt, updatedBy: email });
      return jsonResponse({ ok: true, revision, updatedAt });
    });
  }
}
