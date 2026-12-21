import { z } from "zod";
import { handler, body, ok } from "@/lib/api";
import { requireStorageAdmin } from "@/lib/storageguard";
import { decidePending } from "@/lib/storage";

// An HR admin approves or rejects a storage change proposed by Finance
export const POST = handler(async (req: Request) => {
  const u = await requireStorageAdmin();
  // the id binds the decision to the proposal the approver was shown
  const d = await body(req, z.object({ approve: z.boolean(), id: z.string().regex(/^[0-9a-f]{24}$/, "Reload and try again") }));
  return ok(await decidePending(u, d.approve, d.id));
});
