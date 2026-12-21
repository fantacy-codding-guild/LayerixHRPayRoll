import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { authoriseCron } from "@/lib/cronauth";
import { Company } from "@/lib/models";
import { snapshot } from "@/lib/billing";

// Records each company's seats and storage for this month (Phase 7.6). Call daily with Authorization: Bearer <CRON_SECRET>.
async function run(req: Request) {
  authoriseCron(req);
  await db();
  const cos = await Company.find().select("_id").lean<{ _id: unknown }[]>();
  let n = 0;
  for (const c of cos) { await snapshot(c._id); n++; }
  return ok({ companies: n });
}
export const GET = handler(run);
export const POST = handler(run);
