// Permission engine (Phase 1). Pure code: no database, no Next.js imports, so it is unit-tested directly
// (tests/permissions.test.mjs). Loading a user's grants from the database lives in lib/org.ts.

export const PERMS = [
  "employee.view", "employee.edit", "salary.view",
  "attendance.view", "attendance.fill", "leave.approve",
  "expense.submit", "expense.approve", "expense.view_team",
  "payable.view", "payment.prepare", "payment.release",
  "payroll.run", "payroll.publish", "report.statutory",
  "settings.edit", "role.manage", "audit.view", "data.export_full", "payroll.schedule",
  "document.view", "document.edit", "storage.manage", "attendance.sites",
] as const;
export type Perm = (typeof PERMS)[number];

export const PERM_LABEL: Record<Perm, string> = {
  "employee.view": "View employees", "employee.edit": "Add and edit employees", "salary.view": "See salaries",
  "attendance.view": "View attendance", "attendance.fill": "Fill attendance", "leave.approve": "Approve leave",
  "expense.submit": "Submit own expenses", "expense.approve": "Approve expenses", "expense.view_team": "See team spend",
  "payable.view": "View payables", "payment.prepare": "Prepare payment batches", "payment.release": "Release payments",
  "payroll.run": "Run payroll", "payroll.publish": "Publish payslips", "report.statutory": "Statutory reports",
  "settings.edit": "Edit company settings and organisation", "role.manage": "Manage roles and assignments", "audit.view": "View audit log", "data.export_full": "Download full backup (unmasked PAN and bank numbers)", "payroll.schedule": "Set payout calendars and pay groups",
  "document.view": "View employee documents (not confidential ones)", "document.edit": "Upload, verify and remove employee documents, including confidential ones",
  "storage.manage": "Set up document storage (SharePoint, NAS, S3)",
  "attendance.sites": "Set check-in locations and their radius (for the people they manage)",
};

/** Narrowest first. */
export const SCOPES = ["self", "team", "dept", "branch", "company"] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_LABEL: Record<Scope, string> = { self: "Own records", team: "Their team", dept: "Their department", branch: "Their branch", company: "Whole company" };

const MANAGE: Perm[] = ["employee.view", "attendance.view", "attendance.fill", "leave.approve", "expense.approve", "expense.view_team", "attendance.sites"];

/** Seeded into every company. HR may edit the permissions of any system role except hr_admin, and add their own roles. */
export const SYSTEM_ROLES: { key: string; name: string; perms: Perm[]; defaultScope: Scope }[] = [
  { key: "hr_admin", name: "HR Admin", perms: [...PERMS], defaultScope: "company" },
  { key: "md", name: "MD / Owner", perms: ["employee.view", "salary.view", "attendance.view", "payable.view", "report.statutory", "audit.view", "attendance.sites"], defaultScope: "company" },
  { key: "finance", name: "Finance", perms: ["employee.view", "payable.view", "payment.prepare", "payment.release", "report.statutory", "payroll.schedule", "document.view", "storage.manage"], defaultScope: "company" },
  { key: "main_branch_manager", name: "Main Branch Manager", perms: MANAGE, defaultScope: "company" },
  { key: "branch_manager", name: "Branch Manager", perms: MANAGE, defaultScope: "branch" },
  { key: "dept_manager", name: "Department Manager", perms: MANAGE, defaultScope: "dept" },
  { key: "team_lead", name: "Team Lead", perms: MANAGE, defaultScope: "team" },
  { key: "employee", name: "Employee", perms: ["expense.submit", "attendance.fill"], defaultScope: "self" },
];
export const LOCKED_ROLE = "hr_admin"; // its permissions can't be reduced, so HR can never lock itself out

export type Id = string;
/**
 * One role held at one scope. scopeId empty = the holder's own team / dept / branch.
 * scopeName: legacy companies (not yet migrated) have no branch / department ids, so their grants match the name strings.
 * direct: covers only the holder and their direct reports (a plain line manager).
 */
export type Grant = { role: string; perms: readonly string[]; scope: Scope; scopeId?: Id | null; scopeName?: string | null; direct?: boolean };
export type Actor = { id: Id; branchId?: Id | null; deptId?: Id | null; teamId?: Id | null; grants: Grant[] };
export type Target = { id?: Id | null; branchId?: Id | null; deptId?: Id | null; teamId?: Id | null; mgr?: Id | null; branch?: string | null; dept?: string | null };

/** Field/value pairs, any of which lets a record through. */
export type Clause = { field: "_id" | "mgr" | "branchId" | "deptId" | "teamId" | "branch" | "dept"; value: Id };

const eq = (a?: Id | null, b?: Id | null) => !!a && !!b && String(a) === String(b);

/** The unit a scoped grant covers, as a clause, or null when it can't resolve (e.g. "their branch" for someone with no branch). */
export function unitOf(actor: Actor, g: Grant): Clause | null {
  if (g.direct || g.scope === "self" || g.scope === "company") return null;
  if (g.scopeName && !g.scopeId) {
    if (g.scope === "branch") return { field: "branch", value: g.scopeName };
    if (g.scope === "dept") return { field: "dept", value: g.scopeName };
    return null;
  }
  const field = g.scope === "branch" ? "branchId" : g.scope === "dept" ? "deptId" : "teamId";
  const id = g.scopeId || (g.scope === "branch" ? actor.branchId : g.scope === "dept" ? actor.deptId : actor.teamId);
  return id ? { field, value: String(id) } : null;
}

function covers(actor: Actor, g: Grant, t: Target): boolean {
  if (g.scope === "company") return true;
  if (eq(t.id, actor.id)) return true; // every grant covers the holder's own record
  if (g.scope === "self") return false;
  if (eq(t.mgr, actor.id)) return true; // direct reports, even across branches
  const u = unitOf(actor, g);
  return !!u && eq(t[u.field === "_id" ? "id" : u.field] as Id | null | undefined, u.value);
}

/**
 * May `actor` use `perm` on `target`? Without a target: do they hold `perm` at any scope?
 * The caller must already have confirmed the target belongs to the actor's company.
 */
export function can(actor: Actor, perm: Perm, target?: Target): boolean {
  return actor.grants.some((g) => g.perms.includes(perm) && (!target || covers(actor, g, target)));
}

/** Does the actor hold `role` (a system key or a custom role id) at a scope that covers the target? Used for group approval steps. */
export function holdsRole(actor: Actor, role: string, target: Target): boolean {
  return actor.grants.some((g) => g.role === role && covers(actor, g, target));
}

/** Roles that act from the office (HR, owner, Finance), as opposed to managing people directly. */
const OFFICE = ["hr_admin", "md", "finance"];
/**
 * Does `actor` manage this person: named as their manager, or holding a managing role (head of their team, department or
 * branch, or a custom role) with `perm` that covers them? HR, the owner and Finance don't count here: they act as HR, not
 * as the manager. Never true for yourself.
 */
export function manages(actor: Actor, perm: Perm, t: Target): boolean {
  if (!t.id || eq(t.id, actor.id)) return false;
  return actor.grants.some((g) => g.scope !== "self" && g.perms.includes(perm) && !OFFICE.includes(g.role) && covers(actor, g, t));
}

/** Which parts of the site a person uses. Decided by the roles they hold, never by the account type alone. */
export type Access = {
  emp: boolean;   // has an employee record: own payslips, leave, attendance (/me)
  hr: boolean;    // HR for the whole company or for some branches
  hrAll: boolean; // HR for the whole company
  md: boolean;
  fin: boolean;
  staff: boolean; // HR, owner or Finance: the /hr pages
};
export function accessOf(role: string | undefined, actor: Actor): Access {
  const at = (key: string, ...scopes: Scope[]) => actor.grants.some((g) => g.role === key && scopes.includes(g.scope));
  const hrAll = at("hr_admin", "company"), hr = hrAll || at("hr_admin", "branch"), md = at("md", "company"), fin = at("finance", "company", "branch");
  return { emp: role === "emp", hr, hrAll, md, fin, staff: hr || md || fin };
}

/**
 * Permissions that reach salaries, money, payroll, secrets or company-wide control. Whoever holds one for anyone
 * beyond their own records counts as staff for required two-step login, and uses the website, not the phone app,
 * whatever their role field says (a custom role or an assignment can grant these to an "employee").
 */
export const SENSITIVE_PERMS: readonly Perm[] = [
  "salary.view", "employee.edit", "payable.view", "payment.prepare", "payment.release",
  "payroll.run", "payroll.publish", "payroll.schedule", "report.statutory",
  "settings.edit", "role.manage", "audit.view", "data.export_full", "storage.manage", "document.edit",
];
export function holdsSensitive(actor: Actor): boolean {
  return actor.grants.some((g) => g.scope !== "self" && g.perms.some((p) => (SENSITIVE_PERMS as readonly string[]).includes(p)));
}

export function hasCompanyWide(actor: Actor, perm: Perm): boolean {
  return actor.grants.some((g) => g.perms.includes(perm) && g.scope === "company");
}

/** "all" = no limit, "none" = nothing, otherwise records matching any clause. */
export type Reach = "all" | "none" | Clause[];

/** What `perm` lets the actor see, as clauses for a list query. Mirrors `can` exactly. */
export function reach(actor: Actor, perm: Perm): Reach {
  const gs = actor.grants.filter((g) => g.perms.includes(perm));
  if (!gs.length) return "none";
  if (gs.some((g) => g.scope === "company")) return "all";
  const out = new Map<string, Clause>();
  const add = (c: Clause) => out.set(`${c.field}:${c.value}`, c);
  add({ field: "_id", value: String(actor.id) });
  for (const g of gs) {
    if (g.scope === "self") continue;
    add({ field: "mgr", value: String(actor.id) });
    const u = unitOf(actor, g);
    if (u) add(u);
  }
  return [...out.values()];
}

/** The widest scope the actor holds `perm` at, or null. Used for labels and for page access. */
export function widest(actor: Actor, perm: Perm): Scope | null {
  let best = -1;
  for (const g of actor.grants) if (g.perms.includes(perm)) best = Math.max(best, SCOPES.indexOf(g.scope));
  return best < 0 ? null : SCOPES[best];
}

/** The old access fields on User, read before (and, for the core roles, after) the org migration. */
export type LegacyUser = { role?: string; bscope?: string[] | null; mscope?: string | null; fin?: boolean; dept?: string | null; branch?: string | null };

/**
 * Grants implied by the legacy fields, so behaviour is unchanged until a company is migrated.
 * - Always: hr (company-wide) -> HR Admin, md -> MD, everyone -> Employee on own records, anyone with direct reports -> line manager.
 * - Only before migration (orgV2 false): branch-limited hr / fin, the fin flag and mscope managers. The migration turns these
 *   into UserRole rows, after which HR manages them on the Organisation screen.
 * `perms` is the company's current permission list per system role key (HR may have edited them).
 */
export function legacyGrants(u: LegacyUser, o: { orgV2: boolean; hasReports: boolean; perms: (key: string) => readonly string[] }): Grant[] {
  const g: Grant[] = [];
  const add = (role: string, scope: Scope, extra: Partial<Grant> = {}) => g.push({ role, perms: o.perms(role), scope, ...extra });
  const bscope = (u.bscope ?? []).filter(Boolean);
  if (u.role === "hr" && !bscope.length) add("hr_admin", "company");
  if (u.role === "md") add("md", "company");
  add("employee", "self");
  if (o.hasReports) add("team_lead", "team", { role: "line_manager", direct: true });
  if (!o.orgV2) {
    if (u.role === "hr") for (const b of bscope) add("hr_admin", "branch", { scopeName: b });
    if (u.role === "fin") { if (bscope.length) for (const b of bscope) add("finance", "branch", { scopeName: b }); else add("finance", "company"); }
    if (u.role === "emp" && u.fin) add("finance", "company");
    if (u.mscope === "dept" && u.dept) add("dept_manager", "dept", { scopeName: u.dept });
    if (u.mscope === "branch" && u.branch) add("branch_manager", "branch", { scopeName: u.branch });
  }
  return g;
}

export const isPerm =(p: unknown): p is Perm => typeof p === "string" && (PERMS as readonly string[]).includes(p);
export const isScope = (s: unknown): s is Scope => typeof s === "string" && (SCOPES as readonly string[]).includes(s);
