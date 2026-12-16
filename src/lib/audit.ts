import { Audit } from "./models";

type Actor = { _id: unknown; cid: unknown; name?: string };

/** Record who did what. Never blocks or breaks the action it describes. */
export async function audit(u: Actor, action: string, entity: string, ref: unknown, summary: string) {
  try {
    await Audit.create({ cid: u.cid, by: u._id, bn: u.name, a: action, e: entity, r: ref ? String(ref) : undefined, sm: summary.slice(0, 300) });
  } catch (e) {
    console.error("audit failed", e);
  }
}
