import { z } from "zod";
import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { decide } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { inr } from "@/lib/fmt";

// An approver's decision on an expense claim, with optional per-line approve / reduce / reject.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({
    decision: z.enum(["approved", "rejected"]),
    note: z.string().max(300).default(""),
    lines: z.array(z.object({ id: z.string().max(40), action: z.enum(["approve", "reduce", "reject"]), amount: z.number().min(0).optional(), note: z.string().max(200).default("") })).max(200).default([]),
  }));
  await db();
  const r = await Req.findOne({ _id: id, cid: u.cid, ty: "exp" });
  const e = r && (await User.findById(r.uid));
  if (!r || !e) throw new HttpError(404, "Claim not found");
  const co = await Company.findById(u.cid);
  const out = await decide(u, r, e, d.decision, d.note, co, d.lines);
  const changed = d.lines.filter((x) => x.action !== "approve").length;
  await audit(u, d.decision === "approved" ? "approve" : "reject", "exp", r._id,
    `${e.name}: ${d.decision}${out.onBehalfOf ? " (on behalf, delegation)" : ""}; claimed ${inr(r.d.amt)}, now ${inr(out.d.apAmt)}${changed ? `, ${changed} line(s) changed` : ""}`);
  return ok({ st: out.st, apAmt: out.d.apAmt });
});
