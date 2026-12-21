import { handler, body, ok } from "@/lib/api";
import { requireMfa } from "@/lib/auth";
import { requireStorageAdmin } from "@/lib/storageguard";
import { inputZ, saveStorage, storageOverview } from "@/lib/storage";

// Where this company's documents are stored (secrets are never returned)
export const GET = handler(async () => {
  const u = await requireStorageAdmin();
  return ok(await storageOverview(u.cid));
});

// Test the connection, then make it the store for new files. Needs a two-step-login session: whoever controls this
// decides where employees' documents go.
export const PUT = handler(async (req: Request) => {
  const u = await requireStorageAdmin();
  const inp = await body(req, inputZ);
  requireMfa(u);
  return ok(await saveStorage(u, inp));
});
