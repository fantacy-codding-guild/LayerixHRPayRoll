import { HttpError } from "./api";
import { requireUser } from "./auth";
import { loadActor } from "./org";
import { hasCompanyWide } from "./permissions";
import type { Kind } from "./orgservice";

/** Units need company-wide settings.edit; roles and assignments need company-wide role.manage. */
export async function requireOrgEditor(kind: Kind) {
  const u = await requireUser();
  const actor = await loadActor(u);
  const perm = kind === "roles" || kind === "assignments" ? "role.manage" : "settings.edit";
  if (!hasCompanyWide(actor, perm)) throw new HttpError(403, "Not allowed");
  return u;
}
