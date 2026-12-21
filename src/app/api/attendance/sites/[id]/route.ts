import mongoose from "mongoose";
import { db } from "@/lib/db";
import { GeoSite } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser, type SessionUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { canSite, scopeFields, siteZ } from "@/lib/geosites";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

async function mine(u: SessionUser, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, "Location not found");
  const x = await GeoSite.findOne({ _id: id, cid: u.cid }).lean();
  const actor = await loadActor(u);
  if (!x || !canSite(actor, x)) throw new HttpError(404, "Location not found"); // others' locations don't exist for you
  return { x, actor };
}

// change a location (name, place, radius, or who it's for: the new group must be yours too)
export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, siteZ);
  await db();
  const { actor } = await mine(u, id);
  const f = await scopeFields(u.cid, d.scope, d.unitId, d.unitName, actor);
  if (!canSite(actor, f)) throw new HttpError(403, "You can only set locations for the people you manage");
  const unset = Object.fromEntries(["branchId", "branch", "deptId", "dept", "teamId", "mgr"].filter((k) => !(k in f)).map((k) => [k, 1]));
  await GeoSite.updateOne({ _id: id, cid: u.cid }, { $set: { name: d.name, lat: d.lat, lng: d.lng, r: d.r, ...f, by: u._id, bn: u.name }, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
  await audit(u, "update", "checkin-location", id, `${d.name} (${f.label}), radius ${d.r} m`);
  return ok();
});

export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  const { x } = await mine(u, id);
  await GeoSite.deleteOne({ _id: id, cid: u.cid });
  await audit(u, "delete", "checkin-location", id, `${(x as { name?: string }).name ?? "Location"} removed`);
  return ok();
});
