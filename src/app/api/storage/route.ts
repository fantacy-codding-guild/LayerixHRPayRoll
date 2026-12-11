import mongoose from "mongoose";
import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";

const LIMIT = 512 * 1024 * 1024; // MongoDB Atlas free tier (M0)

// Database storage figures for the dashboard footer. HR administrators and MD/owner only.
export const GET = handler(async () => {
  const u = await requireStaff();
  await db();
  const conn = mongoose.connection.db!;
  const s = await conn.command({ dbStats: 1, scale: 1 });

  const cols = await Promise.all(
    [User, Payslip, Company].map(async (M) => {
      const name: string = M.collection.name;
      try {
        const c = await conn.command({ collStats: name, scale: 1 });
        return { name, docs: c.count ?? 0, dataBytes: c.size ?? null, storageBytes: c.storageSize ?? null, indexBytes: c.totalIndexSize ?? null };
      } catch {
        // some free-tier clusters don't expose per-collection stats
        return { name, docs: await M.estimatedDocumentCount(), dataBytes: null, storageBytes: null, indexBytes: null };
      }
    })
  );

  const used = (s.storageSize ?? 0) + (s.indexSize ?? 0);
  const free = Math.max(0, LIMIT - used);

  // Growth estimate: one payslip per paid employee per month, about 1.4x the average payslip size (indexes)
  const slips = cols.find((c) => c.name === Payslip.collection.name);
  const avg = slips && slips.docs > 0 && slips.dataBytes ? (slips.dataBytes / slips.docs) * 1.4 : 900;
  const employees = await User.countDocuments({ cid: u.cid, role: "emp", exited: { $ne: true }, basic: { $gt: 0 } });
  const monthly = employees * avg;

  return ok({
    limitBytes: LIMIT,
    usedBytes: used,
    dataBytes: s.dataSize ?? 0,
    indexBytes: s.indexSize ?? 0,
    freeBytes: free,
    docs: cols.reduce((a, c) => a + c.docs, 0),
    cols,
    employees,
    monthlyBytes: monthly,
    yearsLeft: monthly > 0 ? free / (monthly * 12) : null,
  });
});
