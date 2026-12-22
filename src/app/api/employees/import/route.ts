import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireHr, requireHrAdmin } from "@/lib/auth";
import { cleanEmp } from "@/lib/import";
import { createUnits, planUnits } from "@/lib/importunits";
import { resolveUnitIds } from "@/lib/org";
import { audit } from "@/lib/audit";
import { employeeTemplate } from "@/lib/emptemplate";

const bodyZ = z.object({
  dryRun: z.boolean().default(false),
  mode: z.enum(["skip", "update"]).default("update"),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(300),
});

type Res = { row: number; status: "created" | "updated" | "skipped" | "error"; msg?: string };

// The Excel template (all columns, text-formatted number columns, a "How to fill" sheet).
export const GET = handler(async () => {
  await requireHr();
  return new Response(new Uint8Array(await employeeTemplate()), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="layerix-employees-template.xlsx"',
      "Cache-Control": "private, no-store",
    },
  });
});

// Bulk import. dryRun=true validates everything and writes nothing. Branches and departments named in the file that
// don't exist yet are created on the real run (lib/importunits.ts); the check lists them first.
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { dryRun, mode, rows } = await body(req, bodyZ);
  await db();

  const parsed = rows.map((r, i) => ({ row: Number(r._row) || i + 1, ...cleanEmp(r) }));
  const named = (k: string) => parsed.flatMap((p) => (p.data?.[k] ? [String(p.data[k])] : []));
  const plan = await planUnits(u.cid, named("branch"), named("dept"));
  for (const p of parsed) {
    if (p.data?.branch) p.data.branch = plan.branch(String(p.data.branch));
    if (p.data?.dept) p.data.dept = plan.dept(String(p.data.dept));
  }
  const emails = parsed.flatMap((p) => (p.data ? [p.data.email as string] : []));
  const byEmail = new Map((await User.find({ email: { $in: emails } })).map((e) => [e.email as string, e]));
  const eidOwner = new Map<string, string>(
    (await User.find({ cid: u.cid, role: "emp", eid: { $exists: true, $ne: null } }).select("eid email")).map(
      (e) => [e.eid as string, e.email as string]
    )
  );

  const out: Res[] = [];
  const seen = new Set<string>();
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: { doc: InstanceType<typeof User>; data: Record<string, unknown> }[] = [];

  for (const p of parsed) {
    if (!p.data) { out.push({ row: p.row, status: "error", msg: p.error }); continue; }
    const email = p.data.email as string;
    const eid = p.data.eid as string | undefined;
    if (seen.has(email)) { out.push({ row: p.row, status: "error", msg: "duplicate email in this file" }); continue; }
    seen.add(email);
    const ex = byEmail.get(email);
    if (ex && (String(ex.cid) !== String(u.cid) || ex.role !== "emp")) {
      out.push({ row: p.row, status: "error", msg: "this email is already used by another account" }); continue;
    }
    if (eid && eidOwner.has(eid) && eidOwner.get(eid) !== email) {
      out.push({ row: p.row, status: "error", msg: `Employee ID ${eid} already belongs to ${eidOwner.get(eid)}` }); continue;
    }
    if (eid) eidOwner.set(eid, email);
    if (ex) {
      if (mode === "skip") out.push({ row: p.row, status: "skipped", msg: "email already exists" });
      else { toUpdate.push({ doc: ex, data: p.data }); out.push({ row: p.row, status: "updated" }); }
    } else {
      toCreate.push({ ...p.data, cid: u.cid, role: "emp", active: false });
      out.push({ row: p.row, status: "created" });
    }
  }

  const willUse = new Set(out.filter((r) => r.status === "created" || r.status === "updated").map((r) => r.row));
  const used = parsed.filter((p) => willUse.has(p.row) && p.data);
  const usedB = new Set(used.map((p) => String(p.data!.branch ?? "").toLowerCase())), usedD = new Set(used.map((p) => String(p.data!.dept ?? "").toLowerCase()));
  plan.newBranches = plan.newBranches.filter((n) => usedB.has(n.toLowerCase())); // only for rows that will be saved
  plan.newDepts = plan.newDepts.filter((n) => usedD.has(n.toLowerCase()));
  const adds = [{ label: "branch", names: plan.newBranches }, { label: "department", names: plan.newDepts }].filter((a) => a.names.length);

  if (!dryRun) {
    await createUnits(u, plan);
    // link each person to their branch / department records (after the organisation migration; before it, names only)
    const ids = new Map<string, { branchId: unknown; deptId: unknown }>();
    const link = async (data: Record<string, unknown>) => {
      if (!data.branch && !data.dept) return;
      const k = `${data.branch ?? ""}|${data.dept ?? ""}`;
      if (!ids.has(k)) ids.set(k, await resolveUnitIds(u.cid, data.branch as string | undefined, data.dept as string | undefined));
      const r = ids.get(k)!;
      if (data.branch && r.branchId) data.branchId = r.branchId;
      if (data.dept && r.deptId) data.deptId = r.deptId;
    };
    for (const x of toUpdate) await link(x.data);
    for (const x of toCreate) await link(x);
    for (const { doc, data } of toUpdate) {
      const rest = { ...data };
      delete rest.email;
      Object.assign(doc, rest); // only provided fields: blanks never overwrite existing data
      await doc.save();
    }
    if (toCreate.length) await User.insertMany(toCreate, { ordered: false });
    if (toCreate.length || toUpdate.length) await audit(u, "import", "employee", u.cid, `Employee import: ${toCreate.length} added, ${toUpdate.length} updated`);
  }
  return ok({ results: out.sort((a, b) => a.row - b.row), adds });
});
