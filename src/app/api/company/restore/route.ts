import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireBackupAccess } from "@/lib/dataexport";
import { finishRestore, restorableCollections, stageDocs, stageFilePart, startRestore } from "@/lib/datarestore";
import { limited } from "@/lib/ratelimit";

// One-click restore of a full backup, sent by the browser in pieces (Vercel takes about 4.5 MB per request):
// start -> docs (per collection) and file parts -> finish. Nothing changes until finish. See lib/datarestore.ts.
export const maxDuration = 300;

const rid = z.string().regex(/^[0-9a-f]{24}$/);
const stepZ = z.discriminatedUnion("step", [
  z.object({ step: z.literal("start"), mode: z.enum(["replace", "merge"]), files: z.boolean(), company: z.string().max(200).optional(), exportedAt: z.string().max(40).optional() }),
  z.object({ step: z.literal("docs"), rid, col: z.string().regex(/^[a-z][a-z0-9_.]{0,60}$/), docs: z.array(z.record(z.string(), z.unknown())).max(5000) }),
  z.object({ step: z.literal("file"), rid, id: z.string().max(40), n: z.number().int().min(0).max(10000), parts: z.number().int().min(1).max(10000),
    filename: z.string().max(300).optional(), metadata: z.record(z.string(), z.unknown()).optional(), data: z.string().max(4_000_000) }),
  z.object({ step: z.literal("finish"), rid }),
]);

export const POST = handler(async (req: Request) => {
  const u = await requireBackupAccess("Restoring a backup", true);
  const d = await body(req, stepZ);
  await db();
  if (d.step === "start") {
    if (await limited(`restore:${u.cid}`, 10, 3600_000)) throw new HttpError(429, "Too many restores started in the last hour. Try again later.");
    // cols: the collections this server takes from a backup (the browser skips the rest, e.g. phone sessions)
    return ok({ rid: await startRestore(u, d.mode, d.files, { company: d.company, exportedAt: d.exportedAt }), cols: restorableCollections() });
  }
  if (d.step === "docs") return ok({ staged: await stageDocs(u, d.rid, d.col, d.docs) });
  if (d.step === "file") { await stageFilePart(u, d.rid, d); return ok(); }
  return ok(await finishRestore(u, d.rid));
});
