import { db } from "@/lib/db";
import { ApprovalPolicy, Role } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { policyZ } from "@/lib/validate";
import { requirePolicyEditor, savePolicy } from "@/lib/approvalservice";
import { CHAIN_STEPS, DEFAULT_STEPS, GROUP_STEPS, STEP_LABEL } from "@/lib/approvals";

export const GET = handler(async () => {
  const u = await requirePolicyEditor();
  await db();
  const [items, roles] = await Promise.all([
    ApprovalPolicy.find({ cid: u.cid }).sort({ type: 1, minAmount: 1 }).lean(),
    Role.find({ cid: u.cid, system: { $ne: true } }).select("name").sort({ name: 1 }).lean(),
  ]);
  const steps: { key: string; label: string }[] = [...CHAIN_STEPS, ...GROUP_STEPS].map((k) => ({ key: k as string, label: STEP_LABEL[k] }))
    .concat(roles.map((r: { _id: unknown; name: string }) => ({ key: `role:${r._id}`, label: `${r.name} (custom role)` })));
  return ok({ items, steps, defaults: DEFAULT_STEPS });
});

export const POST = handler(async (req: Request) => {
  const u = await requirePolicyEditor();
  const d = await body(req, policyZ);
  await db();
  const p = await savePolicy(u, d);
  return ok({ id: String(p._id) });
});
