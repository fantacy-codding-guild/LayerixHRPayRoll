import { db } from "@/lib/db";
import { Batch } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listPayables, payRights } from "@/lib/payables";

// The payables ledger for the Payments screen: rows in reach, totals per status, recent batches and what this person may do
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  await db();
  const q = new URL(req.url).searchParams;
  const { items, totals } = await listPayables(u, { status: q.get("status") ?? undefined, source: q.get("source") ?? undefined, batch: q.get("batch") ?? undefined });
  const batches = await Batch.find({ cid: u.cid }).sort({ no: -1 }).limit(40)
    .select("no items total by bn st ref on at pbn pat ledger mode source rbn rat why paidN failN paidTotal").lean();
  return ok({ items, totals, batches: batches.map((b: { items: unknown[] }) => ({ ...b, n: b.items.length, items: undefined })), me: String(u._id), can: await payRights(u), mfa: !!u.mfaOk, security: u.role === "emp" ? "/me/security" : "/hr/security" });
});
