import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { inboxFor } from "@/lib/inbox";
import { decide } from "@/lib/workflow";
import { audit } from "@/lib/audit";

export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const ty = new URL(req.url).searchParams.get("ty") || undefined;
  await db();
  const rows = await inboxFor(u, ty);
  const items = (rows as { r: Record<string, unknown> & { toJSON(): object }; e: Record<string, unknown>; act: boolean; onBehalfOf?: string }[]).filter((x) => x.e).map(({ r, e, act, onBehalfOf }) => ({
    ...r.toJSON(), canAct: act, delegated: !!onBehalfOf, who: { id: String(e._id), name: e.name, eid: e.eid, dept: e.dept, branch: e.branch },
  }));
  return ok({ items, actionable: items.filter((i) => i.canAct).length });
});

// Approve or reject one or many requests (bulk approve). Each is checked separately.
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const { ids, decision, note } = await body(req, z.object({ ids: z.array(z.string()).min(1).max(100), decision: z.enum(["approved", "rejected"]), note: z.string().max(300).default("") }));
  await db();
  const co = await Company.findById(u.cid);
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const id of ids) {
    try {
      const r = await Req.findOne({ _id: id, cid: u.cid });
      const e = r && (await User.findById(r.uid));
      if (!r || !e) throw new Error("Request not found");
      const out = await decide(u, r, e, decision, note, co);
      const obo = out.onBehalfOf ? ` on behalf of ${r.steps.find((s: { st: string }) => s.st === "pending")?.un ?? out.onBehalfOf} (delegation)` : "";
      await audit(u, decision === "approved" ? "approve" : "reject", r.ty === "att" ? "attendance" : r.ty, r._id, `${e.name}: ${r.ty === "att" ? `${r.d.n} missed day(s) in ${r.d.m} = ${r.d.s}, ` : ""}${decision}${obo}${note ? ` (${note.slice(0, 80)})` : ""}`);
      results.push({ id, ok: true });
    } catch (x) { results.push({ id, ok: false, error: (x as Error).message }); }
  }
  return ok({ results });
});
