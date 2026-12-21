import { handler, body, ok } from "@/lib/api";
import { requireMfa } from "@/lib/auth";
import { requireStorageAdmin } from "@/lib/storageguard";
import { inputZ, saveStorage, storageOverview } from "@/lib/storage";
import { loadActor } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";

// Where this company's documents are stored (secrets are never returned)
export const GET = handler(async () => {
  const u = await requireStorageAdmin();
  const o = await storageOverview(u.cid);
  const decide = hasCompanyWide(await loadActor(u), "document.edit");
  return ok({ ...o, canDecide: decide, canApprove: decide && !!o.pending && o.pending.by !== String(u._id) });
});

// Test the connection, then make it the store for new files. Needs a two-step-login session: whoever controls this
// decides where employees' documents go.
export const PUT = handler(async (req: Request) => {
  const u = await requireStorageAdmin();
  const inp = await body(req, inputZ);
  requireMfa(u);
  return ok(await saveStorage(u, inp));
});
