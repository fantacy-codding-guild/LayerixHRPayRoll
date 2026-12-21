import { HttpError } from "./api";
import { loadActor } from "./org";
import { hasCompanyWide } from "./permissions";

import { requireUser } from "./auth";

/** Document storage is a company-wide setting: company-wide settings.edit, or company-wide storage.manage (Finance). */
export async function requireStorageAdmin() {
  const u = await requireUser();
  const a = await loadActor(u);
  if (!hasCompanyWide(a, "settings.edit") && !hasCompanyWide(a, "storage.manage")) throw new HttpError(403, "Only a company-wide administrator or Finance can change document storage");
  return u;
}
