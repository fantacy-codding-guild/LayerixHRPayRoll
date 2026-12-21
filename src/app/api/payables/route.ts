import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listPayables, payRights, visibleBatches } from "@/lib/payables";

// The payables ledger for the Payments screen: rows in reach, totals per status, recent batches and what this person may do
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  await db();
  const q = new URL(req.url).searchParams;
  const { items, totals, people } = await listPayables(u, { status: q.get("status") ?? undefined, source: q.get("source") ?? undefined, batch: q.get("batch") ?? undefined });
  const batches: { items: unknown[] }[] = await visibleBatches(u); // only batches made up entirely of people in reach
  return ok({ items, totals, people, batches: batches.map((b: { items: unknown[] }) => ({ ...b, n: b.items.length, items: undefined })), me: String(u._id), can: await payRights(u), mfa: !!u.mfaOk, security: u.role === "emp" ? "/me/security" : "/hr/security" });
});
