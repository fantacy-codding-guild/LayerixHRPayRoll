import { HttpError } from "./api";
import { loadActor, requirePerm } from "./org";
import { hasCompanyWide } from "./permissions";

/** Document storage is a company-wide setting: company-wide settings.edit only. */
export async function requireStorageAdmin() {
  const { u } = await requirePerm("settings.edit");
  if (!hasCompanyWide(await loadActor(u), "settings.edit")) throw new HttpError(403, "Only a company-wide administrator can change document storage");
  return u;
}
