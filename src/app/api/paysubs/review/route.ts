import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { monthZ } from "@/lib/validate";
import { listSubs } from "@/lib/finflow";

const ST = ["submitted", "withdrawn", "returned", "confirmed", "settled"];

// Finance side (Phase 6): submissions in the person's reach. ?st= one status, ?m= one month
export const GET = handler(async (req: Request) => {
  await db();
  const u = await requireUser();
  const p = new URL(req.url).searchParams;
  const st = p.get("st") ?? "";
  const m = monthZ.safeParse(p.get("m"));
  return ok(await listSubs(u, { st: ST.includes(st) ? st : undefined, m: m.success ? m.data : undefined }));
});
