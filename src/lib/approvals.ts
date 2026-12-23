// Approval policy engine (Phase 2). Pure code: no database, unit-tested in tests/approvals.test.mjs.
// Loading policies / delegations and saving decisions lives in lib/workflow.ts.
import { reportingChain, type Link, type OrgUnits, type Person } from "./reporting.ts";

export const REQ_TYPES = ["leave", "reimb", "loan", "exp", "att"] as const; // exp = itemised expense claim (Phase 3), att = mark my missed days
export type ReqType = (typeof REQ_TYPES)[number];

/** Org-chain steps resolve to one person; group steps let any holder of a role (covering the employee) act. */
export const CHAIN_STEPS = ["line_manager", "team_lead", "dept_manager", "branch_manager", "main_manager"] as const;
export const GROUP_STEPS = ["hr", "finance"] as const;
export type ChainStep = (typeof CHAIN_STEPS)[number];
/** A policy step: a chain step, "hr", "finance", or "role:<roleId>" for a custom role. */
export type StepKind = ChainStep | (typeof GROUP_STEPS)[number] | `role:${string}`;

export const STEP_LABEL: Record<string, string> = {
  line_manager: "Line manager", team_lead: "Team lead", dept_manager: "Department manager", branch_manager: "Branch manager",
  main_manager: "Main branch manager", hr: "HR", finance: "Finance", mgr: "Manager",
};
export const isStepKind = (s: unknown): s is StepKind =>
  typeof s === "string" && ((CHAIN_STEPS as readonly string[]).includes(s) || (GROUP_STEPS as readonly string[]).includes(s) || /^role:[0-9a-f]{24}$/.test(s));

export type Policy = {
  id?: string; type: ReqType; minAmount?: number | null; maxAmount?: number | null;
  branchId?: string | null; deptId?: string | null; steps: StepKind[]; active?: boolean;
};

/** Built-in chains, used when HR has configured no policy for a request type. Same behaviour as before Phase 2. */
export const DEFAULT_STEPS: Record<ReqType, StepKind[]> = {
  leave: ["line_manager"],
  reimb: ["line_manager", "hr"],
  loan: ["line_manager", "hr"],
  exp: ["line_manager", "hr"],
  att: ["line_manager"],
};

/** What a manager needs, over the person, to decide a request of this type. */
export const managerPerm = (ty: string) => (ty === "leave" ? "leave.approve" : ty === "att" ? "attendance.fill" : "expense.approve") as "leave.approve" | "attendance.fill" | "expense.approve";

/** What the min / max of a policy is measured in: rupees for money, days for leave and attendance. */
export function amountOf(type: string, d: { amt?: number; days?: number | string[]; n?: number } | undefined): number {
  return type === "att" ? Number(d?.n ?? 0) : type === "leave" ? Number(d?.days ?? 0) : Number(d?.amt ?? 0);
}

/**
 * The policy for a request: active, same type, amount within [min, max], and branch / department matching (empty = any).
 * The most specific wins: department beats branch beats company-wide; then the higher minimum (the narrower band).
 */
export function matchPolicy(policies: Policy[], q: { type: string; amount: number; branchId?: string | null; deptId?: string | null }): Policy | null {
  const fits = policies.filter((p) =>
    p.active !== false && p.type === q.type &&
    q.amount >= (p.minAmount ?? 0) && (p.maxAmount == null || q.amount <= p.maxAmount) &&
    (!p.branchId || p.branchId === q.branchId) && (!p.deptId || p.deptId === q.deptId));
  const rank = (p: Policy) => (p.deptId ? 2 : 0) + (p.branchId ? 1 : 0);
  fits.sort((a, b) => rank(b) - rank(a) || (b.minAmount ?? 0) - (a.minAmount ?? 0));
  return fits[0] ?? null;
}

/** A step as stored on the request. uid = the person snapshotted at submission; role = a group step's role key. */
export type Snap = { r: string; uid?: string; role?: string; via?: Link["via"] };

// Each chain step, in the order to try: if the unit has no head, escalate to the next level up.
const LADDER: Record<ChainStep, Link["via"][]> = {
  line_manager: ["manager", "team_lead", "dept_head", "branch_head", "main_head"],
  team_lead: ["team_lead", "dept_head", "branch_head", "main_head"],
  dept_manager: ["dept_head", "branch_head", "main_head"],
  branch_manager: ["branch_head", "main_head"],
  main_manager: ["main_head"],
};

/**
 * Turns policy steps into concrete approvers for this person, at submission time.
 * - The requester never appears (the reporting chain excludes them), so a manager's own claim starts one level up.
 * - A chain step with no holder escalates up the ladder; with nobody left it is skipped.
 * - The same person is never asked twice in a row.
 * - legacyMgr: the company still has old-style managers (mscope / mgr) the chain can't see. An unresolved line_manager step
 *   then becomes the old group step { r: "mgr" }, decided the old way.
 * - If nothing resolves, HR approves, so a request can never approve itself.
 */
export function resolveSteps(kinds: StepKind[], p: Person, units: OrgUnits, o: { legacyMgr?: boolean } = {}): Snap[] {
  const chain = reportingChain(p, units);
  const out: Snap[] = [];
  const last = () => out[out.length - 1];
  for (const k of kinds) {
    if ((CHAIN_STEPS as readonly string[]).includes(k)) {
      const ladder = LADDER[k as ChainStep];
      // only levels at or above this step's level: a dept_manager step never falls back DOWN to a team lead
      const hit = ladder.map((via) => chain.find((l) => l.via === via)).find(Boolean);
      if (hit) { if (last()?.uid !== hit.uid) out.push({ r: k, uid: hit.uid, via: hit.via }); }
      else if (k === "line_manager" && o.legacyMgr) { if (last()?.r !== "mgr") out.push({ r: "mgr" }); }
      continue;
    }
    const role = k === "hr" ? "hr_admin" : k === "finance" ? "finance" : k.slice(5);
    if (last()?.role !== role) out.push({ r: k.startsWith("role:") ? "role" : k, role });
  }
  return out.length ? out : [{ r: "hr", role: "hr_admin" }];
}

export type Delegation = { fromUid: string; toUid: string; fromDate: string; toDate: string; types?: string[] | null };

/** People `actorId` may currently act for, through a delegation valid on `day` for this request type. Never chained. */
export function actingFor(actorId: string, delegations: Delegation[], day: string, type: string): Set<string> {
  const out = new Set<string>();
  for (const d of delegations)
    if (d.toUid === actorId && d.fromUid !== actorId && d.fromDate <= day && day <= d.toDate && (!d.types?.length || d.types.includes(type))) out.add(d.fromUid);
  return out;
}

/**
 * May the actor decide the pending step, judged only on who it is assigned to? (group-role and legacy steps are checked by
 * the caller, which has the actor's grants). Returns the uid acted for when acting as a delegate.
 */
export function personStepActor(actorId: string, step: Snap, requesterId: string, delegations: Delegation[], day: string, type: string): { ok: boolean; onBehalfOf?: string } {
  if (actorId === requesterId || !step.uid) return { ok: false }; // the maker is never the checker, even as a delegate
  if (step.uid === actorId) return { ok: true };
  if (step.uid !== requesterId && actingFor(actorId, delegations, day, type).has(step.uid)) return { ok: true, onBehalfOf: step.uid };
  return { ok: false };
}
