import { db } from "@/lib/db";
import { ApprovalPolicy } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { policyZ } from "@/lib/validate";
import { requirePolicyEditor, savePolicy } from "@/lib/approvalservice";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requirePolicyEditor();
  const { id } = await params;
  const d = await body(req, policyZ);
  await db();
  await savePolicy(u, d, id);
  return ok();
});

// Requests already raised keep their snapshotted approvers, so deleting a policy is safe.
export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requirePolicyEditor();
  const { id } = await params;
  await db();
  const p = await ApprovalPolicy.findOneAndDelete({ _id: id, cid: u.cid });
  if (!p) throw new HttpError(404, "Policy not found");
  await audit(u, "delete", "approval policy", id, `Deleted ${p.type} policy ${p.minAmount}-${p.maxAmount ?? "any"}`);
  return ok();
});
