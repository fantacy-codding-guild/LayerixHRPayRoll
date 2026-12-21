import { handler, body, ok, HttpError } from "@/lib/api";
import { requireStorageAdmin } from "@/lib/storageguard";
import { inputZ, testStorage } from "@/lib/storage";
import { limited } from "@/lib/ratelimit";

// Write, read back and delete a small test file. Saves nothing.
export const POST = handler(async (req: Request) => {
  const u = await requireStorageAdmin();
  if (await limited(`storage-test:${u.cid}`, 10, 60_000)) throw new HttpError(429, "Too many tests. Wait a minute and try again.");
  return ok(await testStorage(u, await body(req, inputZ)));
});
