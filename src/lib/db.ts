import mongoose from "mongoose";
import { freshKeys } from "./keys";

const g = globalThis as unknown as { _mongo?: Promise<typeof mongoose> };

export async function db() {
  const m = await connect();
  await freshKeys(); // company data keys (lib/keys.ts); reloaded at most once a minute
  return m;
}

function connect() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI missing");
  if (!g._mongo) {
    g._mongo = mongoose.connect(process.env.MONGODB_URI, { maxPoolSize: 5 }).then(async (m) => {
      await dropAuditTtl(m).catch((e) => console.error("Could not remove the audit-log expiry index:", e));
      return m;
    }).catch((e) => {
      g._mongo = undefined; // don't cache failures
      throw e;
    });
  }
  return g._mongo;
}

// Audit rows used to be deleted after 400 days by a TTL index. They are legal records now, so the index is removed
// (once per server start; a no-op after the first time). Removing a TTL index only stops deletions: no data changes.
async function dropAuditTtl(m: typeof mongoose) {
  const col = m.connection.db?.collection("audits");
  if (!col) return;
  const idx = await col.indexes().catch(() => []);
  for (const i of idx) if (i.expireAfterSeconds !== undefined && i.name) await col.dropIndex(i.name);
}
