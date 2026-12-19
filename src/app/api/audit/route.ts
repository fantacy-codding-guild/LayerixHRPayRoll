import { db } from "@/lib/db";
import { Audit } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const GET = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const p = new URL(req.url).searchParams;
  const page = Math.max(1, Number(p.get("page")) || 1);
  const f: Record<string, unknown> = { cid: u.cid };
  if (p.get("e")) f.e = p.get("e");
  const q = (p.get("q") || "").trim().slice(0, 60);
  if (q) f.$or = [{ sm: { $regex: esc(q), $options: "i" } }, { bn: { $regex: esc(q), $options: "i" } }];
  await db();
  const [items, total] = await Promise.all([Audit.find(f).sort({ at: -1 }).skip((page - 1) * 50).limit(50).lean(), Audit.countDocuments(f)]);
  return ok({ items, total, page });
});
