import { User } from "./models";
import { HttpError } from "./api";
import { dropSession, type SessionUser } from "./auth";
import { targetOf, unitsHeadedBy } from "./org";
import { can, hasCompanyWide, type Actor } from "./permissions";
import { audit } from "./audit";
import { assertHrRemains } from "./position";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const ACCOUNT_LABEL: Record<string, string> = { hr: "HR", fin: "Finance", md: "MD / Director" };

/**
 * Refuses an email that already has a login, and says what to do instead. `want`: is a new employee or a login-only
 * account being added? Whose email it is stays hidden from people who may not see that person.
 */
export async function assertEmailFree(u: SessionUser, actor: Actor, email: string, want: "employee" | "login") {
  const x: A = await User.findOne({ email }).select("cid name eid role exited branch branchId dept deptId teamId mgr").lean();
  if (!x) return;
  if (String(x.cid) !== String(u.cid)) throw new HttpError(409, "This email already has an account. Use a different email.");
  if (x.role === "emp") {
    if (!can(actor, "employee.view", targetOf(x))) throw new HttpError(409, "This email already has an account. Use a different email, or ask company HR.");
    throw new HttpError(409, `${x.name}${x.eid ? ` (${x.eid})` : ""} is already an employee with this email${x.exited ? ", marked as left" : ""}. Open their page to ${x.exited ? "bring them back" : "change their details or role"}.`, { href: `/hr/employees/${x._id}`, label: "Open their page" });
  }
  if (!hasCompanyWide(actor, "role.manage")) throw new HttpError(409, "This email already has a login. Ask company HR to add the employee details to it.");
  const admins = { href: "/hr/users", label: "Open Admin accounts" };
  if (String(x._id) === String(u._id)) throw new HttpError(409, "This is your own login. Because the details include your salary, someone else in HR must add them: they sign in, open Admin accounts and choose Add employee details next to your name. If you are the only HR, add a second HR login first.", admins);
  const whose = `This email is already the ${ACCOUNT_LABEL[x.role] ?? "admin"} login of ${x.name}.`;
  if (want === "login") throw new HttpError(409, whose, admins);
  throw new HttpError(409, `${whose} They don't need a second one: add the employee details to the login they have. What you typed here is kept.`, { href: `/hr/employees/new?account=${x._id}`, label: "Use this login" });
}

/** DELETE bodies are optional JSON: `{ reason }`. */
export async function deleteReason(req: Request) {
  const j: A = await req.json().catch(() => ({}));
  const reason = typeof j?.reason === "string" ? j.reason.trim().slice(0, 300) : "";
  if (reason.length < 3) throw new HttpError(400, "Give a reason for removing this person (kept in the audit log)");
  return reason;
}

/**
 * Soft delete. Nothing is erased: payslips, requests, attendance and the person's record all stay (statutory records).
 * The person can't sign in, disappears from lists, and their email is freed so it can be used again.
 */
export async function softDelete(by: SessionUser, e: A, reason: string, label: string) {
  if (e.legalHold) throw new HttpError(409, "This record is under legal hold and can't be removed");
  const heads = await unitsHeadedBy(by.cid, e._id);
  if (heads.length) throw new HttpError(409, `${e.name} heads ${heads.join(", ")}. Choose a new head first.`);
  await assertHrRemains(by.cid, e._id);
  const email = e.email;
  const done = await User.updateOne({ _id: e._id, cid: by.cid, deletedAt: { $exists: false } }, {
    $set: { deletedAt: new Date(), deletedBy: by._id, delReason: reason, delEmail: email, email: `deleted.${e._id}@deleted.invalid`, active: false, exited: true },
    $inc: { tv: 1 }, // signs out every session
  });
  if (!done.modifiedCount) throw new HttpError(404, "Not found");
  await User.updateMany({ cid: by.cid, mgr: e._id }, { $unset: { mgr: 1 } });
  dropSession(String(e._id));
  await audit(by, "delete", label, e._id, `Removed ${e.name} (${email}${e.eid ? `, ${e.eid}` : ""}). Records kept. Reason: ${reason}`);
}

/** Lists leave soft-deleted people out. */
export const notDeleted = { deletedAt: { $exists: false } };
