import { z } from "zod";
import mongoose from "mongoose";
import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { platformAudit, purgeCompany, requirePlatform, setHold, setSuspended } from "@/lib/platform";

type Ctx = { params: Promise<{ id: string }> };

// suspend / resume a company, or delete one whose requested deletion is due. A reason is always recorded.
export const POST = handler(async (req: Request, { params }: Ctx) => {
  const u = await requirePlatform();
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, "Company not found");
  const d = await body(req, z.object({ action: z.enum(["suspend", "resume", "hold", "release", "purge"]), reason: z.string().trim().min(5, "Give a reason (at least 5 characters)").max(300) }));
  await db();
  if (d.action === "hold" || d.action === "release") {
    await setHold(u, req, id, d.action === "hold", d.reason);
    return ok({ done: d.action });
  }
  if (d.action !== "purge") {
    await setSuspended(u, req, id, d.action === "suspend", d.reason);
    return ok({ done: d.action });
  }
  // deleting early is never possible: only once the company's own grace period is over
  const co = await Company.findById(id).select("name deletion").lean<{ _id: unknown; name: string; deletion?: { due?: Date; bn?: string } }>();
  if (!co) throw new HttpError(404, "Company not found");
  if (!co.deletion?.due || new Date(co.deletion.due) > new Date()) throw new HttpError(409, "Only a company whose own deletion request is past its 30-day wait can be deleted");
  const counts = await purgeCompany(co._id);
  await platformAudit(u, req, "purge", `${d.reason}. Requested by ${co.deletion.bn ?? "HR"}: ${JSON.stringify(counts)}`, co, false); // its own log is gone
  return ok({ done: "purge", counts });
});
