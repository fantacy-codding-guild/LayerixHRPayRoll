// The people a manager looks after: direct reports, plus everyone in the team, department or branch they head (or that a
// role gives them). Decided by role assignments, so a head chosen on the Organisation screen sees their people at once.
import { manages, type Actor, type Perm } from "./permissions";
import { reachFilter, targetOf } from "./org";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Mongo filter: active employees `perm` lets this person see, without themselves. */
export const teamFilter = (cid: unknown, actor: Actor, perm: Perm) =>
  ({ cid, role: "emp", exited: { $ne: true }, $and: [{ _id: { $ne: actor.id } }, reachFilter(actor, perm)] });

/** Is this person the employee's manager (see `manages`)? Nobody manages themselves. */
export const isManagerOf = (actor: Actor, e: A, perm: Perm = "leave.approve") => !!e && manages(actor, perm, targetOf(e));
