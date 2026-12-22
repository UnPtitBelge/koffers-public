import { jsonResponse } from "./security.js";

const MAX_BYTES = 5 * 1024 * 1024;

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
    let state;
    if (request.method === "PUT") {
      const raw = await request.arrayBuffer();
      if (raw.byteLength > MAX_BYTES) return jsonResponse({ error: "Vault exceeds 5 MB" }, 413);
      try {
        state = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }
      if (state?.version !== 2 || !Array.isArray(state.transactions) || !Array.isArray(state.accounts)) {
        return jsonResponse({ error: "Invalid vault" }, 400);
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
      // The old KV snapshot and bank sessions must not survive an acknowledged reset.
      if (reset && !preview) {
        await this.env.KOFFERS_VAULT.delete(key);
        await this.env.KOFFERS_VAULT.delete("eb_sessions:" + email);
      }
      const revision = crypto.randomUUID();
      const updatedAt = new Date().toISOString();
      this.write({ state, revision, updatedAt, updatedBy: email });
      return jsonResponse({ ok: true, revision, updatedAt });
    });
  }
}
