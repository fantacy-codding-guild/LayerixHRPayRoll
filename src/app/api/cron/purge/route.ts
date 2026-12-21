import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { authoriseCron } from "@/lib/cronauth";
import { runPurges } from "@/lib/platform";

// Deletes companies whose deletion request is past its 30-day wait (Phase 7.9). Call daily with
// Authorization: Bearer <CRON_SECRET>.
async function run(req: Request) {
  authoriseCron(req);
  await db();
  return ok(await runPurges());
}
export const GET = handler(run);
export const POST = handler(run);
