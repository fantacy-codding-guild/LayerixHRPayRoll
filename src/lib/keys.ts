import mongoose from "mongoose";
import { addKey, hasKey, keyFor, newKey, setKeyring, unwrapKey, wrapKey } from "./crypto";

/**
 * Company data keys (Phase 7.4). Each company's key lives in companies.dek, wrapped with DATA_KEY.
 * Uses the raw collection (not the Company model) so lib/db.ts can call it without importing models.
 */
const col = () => mongoose.connection.db?.collection("companies");
let loadedAt = 0;
let loading: Promise<void> | null = null;

/** Load every company key into memory. A key that won't unwrap (wrong DATA_KEY) is skipped and logged, never fatal. */
export async function loadKeys() {
  const c = col();
  if (!c) return;
  const ring = new Map<string, Buffer>();
  for await (const co of c.find({ dek: { $type: "string" } }, { projection: { dek: 1 } })) {
    const id = String(co._id);
    // after a master-key rotation this server still has the old DATA_KEY until it restarts: keep the key it holds
    const k = unwrapKey(co.dek as string) ?? keyFor(id);
    if (k) ring.set(id, k);
    else console.error(`Company ${id}: its data key does not open with DATA_KEY`);
  }
  setKeyring(ring);
  loadedAt = Date.now();
}

/** Reload keys at most once a minute, so a company created on another server instance is picked up. */
export function freshKeys() {
  if (Date.now() - loadedAt < 60_000) return Promise.resolve();
  loading ??= loadKeys().catch((e) => console.error("Could not load company data keys:", e)).finally(() => { loading = null; });
  return loading;
}

/** Make sure this company's key is loaded here, creating it first when COMPANY_KEYS=on. Without that setting keys are
 *  only made by `npm run migrate:keys -- --apply`, so a database never changes format by surprise. Safe to call at the
 *  same time from two servers: the key is only written where none exists yet, then read back. */
export const autoKeys = () => process.env.COMPANY_KEYS === "on";
export async function ensureKey(cid: unknown) {
  if (!cid || hasKey(cid)) return;
  const c = col();
  if (!c) return;
  const _id = new mongoose.Types.ObjectId(String(cid));
  if (autoKeys()) await c.updateOne({ _id, dek: { $exists: false } }, { $set: { dek: wrapKey(newKey()) } });
  const co = await c.findOne({ _id }, { projection: { dek: 1 } });
  const k = co?.dek ? unwrapKey(co.dek as string) : null;
  if (k) addKey(String(cid), k);
}
