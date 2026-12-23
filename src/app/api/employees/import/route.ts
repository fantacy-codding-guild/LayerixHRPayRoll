import { z } from "zod";
import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireHr, requireHrAdmin, type SessionUser } from "@/lib/auth";
import { cleanEmp } from "@/lib/import";
import { createUnits, planUnits, teamsFor, type Named } from "@/lib/importunits";
import { loadActor, resolveUnitIds } from "@/lib/org";
import { ensureOrgV2 } from "@/lib/orgauto";
import { positionReader, setPosition } from "@/lib/position";
import { positionInfo, type Position, type PositionKind } from "@/lib/positionkinds";
import { audit } from "@/lib/audit";
import { changesPay, OWN_PAY_MSG } from "@/lib/ownpay";
import { notePayEdit } from "@/lib/revision";
import { employeeTemplate } from "@/lib/emptemplate";
import { esiDue, fillFromGross, payRules, RULE_FIELDS } from "@/lib/salary";
import { monthOf, todayIST } from "@/lib/dates";

const bodyZ = z.object({
  dryRun: z.boolean().default(false),
  mode: z.enum(["skip", "update"]).default("update"),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(300),
  // the page sends a big file in parts: `people` = every email and employee ID in the whole file, so "Reports To" can name
  // someone in another part; `link` = the second pass, once everyone exists, that sets managers and heads
  people: z.array(z.string().max(120)).max(4000).default([]),
  link: z.boolean().default(false),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
type Res = { row: number; status: "created" | "updated" | "skipped" | "error"; msg?: string };

// The Excel template (all columns, text-formatted number columns, a salary calculator, a "How to fill" sheet).
export const GET = handler(async () => {
  const u = await requireHr();
  await db();
  return new Response(new Uint8Array(await employeeTemplate(payRules(await Company.findById(u.cid).select(RULE_FIELDS).lean()))), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="layerix-employees-template.xlsx"',
      "Cache-Control": "private, no-store",
    },
  });
});

const low = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Second pass: who reports to whom, and who heads what. Everyone in the file exists by now. */
async function linkPeople(u: SessionUser, parsed: { row: number; data?: Record<string, unknown> }[]) {
  const out: Res[] = [];
  const actor = await loadActor(u);
  const position = await positionReader(u.cid);
  let n = 0;
  for (const p of parsed) {
    if (!p.data || (!p.data.mgr && !p.data.posn)) continue;
    const e: A = await User.findOne({ cid: u.cid, email: p.data.email, role: "emp", deletedAt: { $exists: false } });
    if (!e) continue; // the row failed in the first pass, and that error was already shown
    try {
      if (p.data.mgr) {
        const ref = low(p.data.mgr);
        const m: A = await User.findOne({ cid: u.cid, exited: { $ne: true }, deletedAt: { $exists: false }, ...(ref.includes("@") ? { email: ref } : { eid: { $regex: `^${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } }) }).select("_id").lean();
        if (!m) throw new Error(`Reports To: ${p.data.mgr} was not found`);
        if (String(m._id) === String(e._id)) throw new Error("a person can't report to themselves");
        if (String(m._id) !== String(e.mgr ?? "")) await User.updateOne({ _id: e._id }, { $set: { mgr: m._id } });
      }
      if (p.data.posn) {
        const kind = p.data.posn as PositionKind, cur = positionInfo(position(e).kind);
        if (cur.office) throw new Error(`${e.name} has the ${cur.label} role: change it on their page, not from a file`); // checked here too: this pass can be called on its own
        const pos: Position = { kind, branchIds: kind === "branch_manager" && e.branchId ? [String(e.branchId)] : [], deptId: kind === "dept_manager" && e.deptId ? String(e.deptId) : null, teamId: kind === "team_lead" && e.teamId ? String(e.teamId) : null };
        await setPosition(u, actor, e, pos);
      }
      n++;
    } catch (x) { out.push({ row: p.row, status: "error", msg: `Saved, but: ${(x as Error).message}` }); }
  }
  if (n) await audit(u, "import", "employee", u.cid, `Employee import: roles and managers set for ${n}`);
  return out;
}

// Bulk import. dryRun=true validates everything and writes nothing. Branches, departments and teams named in the file
// that don't exist yet are created on the real run (lib/importunits.ts); the check lists them first.
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { dryRun, mode, rows, people, link } = await body(req, bodyZ);
  await db();
  if (!dryRun) await ensureOrgV2(u);

  const parsed = rows.map((r, i) => ({ row: Number(r._row) || i + 1, ...cleanEmp(r) }));
  if (link) return ok({ results: dryRun ? [] : await linkPeople(u, parsed) });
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

  // who "Reports To" may name: anyone in the file, or already here (employees, and HR or owner accounts by email)
  const refs = new Set(people.map(low));
  for (const p of parsed) if (p.data) { refs.add(low(p.data.email)); if (p.data.eid) refs.add(low(p.data.eid)); }
  if (parsed.some((p) => p.data?.mgr)) for (const x of await User.find({ cid: u.cid, exited: { $ne: true }, deletedAt: { $exists: false } }).select("email eid").lean() as A[]) { refs.add(low(x.email)); if (x.eid) refs.add(low(x.eid)); }
  const rules = payRules(await Company.findById(u.cid).select(RULE_FIELDS).lean());
  const heads = new Map<string, number>(); // unit -> the row that already named its head

  const position = parsed.some((p) => p.data?.posn) ? await positionReader(u.cid) : null;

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
    const kind = p.data.posn as PositionKind | undefined;
    if (p.data.mgr) {
      const m = low(p.data.mgr);
      if (m === email || (eid && m === low(eid))) { out.push({ row: p.row, status: "error", msg: "a person can't report to themselves" }); continue; }
      if (!refs.has(m)) { out.push({ row: p.row, status: "error", msg: `Reports To: ${p.data.mgr} is not in this file or in the company (use their email or Employee ID)` }); continue; }
    }
    if (kind && kind !== "employee") {
      const unit = kind === "branch_manager" ? `branch ${p.data.branch}` : kind === "dept_manager" ? `department ${p.data.dept}` : `team ${p.data.team} in ${p.data.dept}`;
      const first = heads.get(low(unit));
      if (first) { out.push({ row: p.row, status: "error", msg: `row ${first} is already the ${positionInfo(kind).label.toLowerCase()} for ${unit}` }); continue; }
      heads.set(low(unit), p.row);
    }
    if (ex && position && kind) {
      const cur = position(ex);
      if (positionInfo(cur.kind).office) { out.push({ row: p.row, status: "error", msg: `${ex.name} has the ${positionInfo(cur.kind).label} role: change it on their page, not from a file` }); continue; }
    }
    // a Monthly Gross becomes Basic, HRA, travel and special before anything looks at the pay
    const bad = fillFromGross(p.data, rules, ex ? { basic: ex.basic, hra: ex.hra, ta: ex.ta, sp: ex.sp } : undefined);
    if (bad) { out.push({ row: p.row, status: "error", msg: bad }); continue; }
    if (!ex && p.data.esic === undefined) p.data.esic = esiDue(p.data, rules, monthOf(todayIST()));
    if (ex && String(ex._id) === String(u._id) && changesPay(ex.toJSON(), p.data)) { out.push({ row: p.row, status: "error", msg: `this is your own row. ${OWN_PAY_MSG}` }); continue; }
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
  if (!dryRun) await createUnits(u, plan);
  const teams = await teamsFor(u, used.map((p) => p.data as Named), !dryRun);
  const adds = [{ label: "branch", names: plan.newBranches }, { label: "department", names: plan.newDepts }, { label: "team", names: teams.added }].filter((a) => a.names.length);

  if (!dryRun) {
    // link each person to their branch / department / team records. Reports To and Role wait for the second pass.
    const ids = new Map<string, { branchId: unknown; deptId: unknown }>();
    const place = async (data: Record<string, unknown>) => {
      const t = teams.id(data as Named);
      for (const x of ["team", "mgr", "posn"]) delete data[x];
      if (!data.branch && !data.dept) return;
      if (t) data.teamId = t;
      const k = `${data.branch ?? ""}|${data.dept ?? ""}`;
      if (!ids.has(k)) ids.set(k, await resolveUnitIds(u.cid, data.branch as string | undefined, data.dept as string | undefined));
      const r = ids.get(k)!;
      if (data.branch && r.branchId) data.branchId = r.branchId;
      if (data.dept && r.deptId) data.deptId = r.deptId;
    };
    for (const x of toUpdate) await place(x.data);
    for (const x of toCreate) await place(x);
    for (const { doc, data } of toUpdate) {
      const rest = { ...data };
      delete rest.email;
      if (rest.deptId && doc.teamId && !rest.teamId && String(rest.deptId) !== String(doc.deptId)) doc.set("teamId", undefined); // moved department: the old team no longer fits
      const before = { basic: doc.basic, hra: doc.hra, ta: doc.ta, sp: doc.sp } as A;
      Object.assign(doc, rest); // only provided fields: blanks never overwrite existing data
      await doc.save();
      await notePayEdit(u, doc, before, "Changed by an employee import");
    }
    if (toCreate.length) await User.insertMany(toCreate, { ordered: false });
    if (toCreate.length || toUpdate.length) await audit(u, "import", "employee", u.cid, `Employee import: ${toCreate.length} added, ${toUpdate.length} updated`);
  }
  return ok({ results: out.sort((a, b) => a.row - b.row), adds });
});
