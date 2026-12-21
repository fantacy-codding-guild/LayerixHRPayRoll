import { db } from "@/lib/db";
import { Company, GeoSite } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";
import { canSite, choiceKey, choicesFor, scopeFields, siteZ, SITE_CAP } from "@/lib/geosites";
import { DEFAULT_KEEP_DAYS, DEFAULT_MAX_ACC } from "@/lib/geo";
import { audit } from "@/lib/audit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Phase 8.3: check-in locations this person can manage, what they may add, and the company's GPS policy.
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const actor = await loadActor(u);
  const choices = await choicesFor(actor, u.cid);
  if (!choices.length) throw new HttpError(403, "Setting check-in locations is for HR and managers");
  const [all, co] = await Promise.all([GeoSite.find({ cid: u.cid }).sort({ scope: 1, name: 1 }).lean(), Company.findById(u.cid).select("geo").lean<A>()]);
  return ok({
    sites: (all as A[]).filter((x) => canSite(actor, x)).map((x) => ({ _id: x._id, name: x.name, lat: x.lat, lng: x.lng, r: x.r, scope: x.scope, label: x.label, bn: x.bn, ck: choiceKey(x) })),
    choices,
    policy: { on: !!co?.geo?.on, keepDays: co?.geo?.keepDays ?? DEFAULT_KEEP_DAYS, maxAcc: co?.geo?.maxAcc ?? DEFAULT_MAX_ACC },
    canPolicy: hasCompanyWide(actor, "settings.edit"),
  });
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, siteZ);
  await db();
  const actor = await loadActor(u);
  const f = await scopeFields(u.cid, d.scope, d.unitId, d.unitName, actor);
  if (!canSite(actor, f)) throw new HttpError(403, "You can only set locations for the people you manage");
  // a manager may add 25; company-wide holders (HR, owner) are limited only by the company total, so a manager
  // filling their allowance never blocks HR
  const wide = actor.grants.some((g) => g.perms.includes("attendance.sites") && g.scope === "company");
  if (!wide && (await GeoSite.countDocuments({ cid: u.cid, by: u._id })) >= SITE_CAP.person) throw new HttpError(400, `You can add at most ${SITE_CAP.person} locations. Remove one you no longer need.`);
  if ((await GeoSite.countDocuments({ cid: u.cid })) >= (wide ? SITE_CAP.company : SITE_CAP.managers)) throw new HttpError(400, wide ? `At most ${SITE_CAP.company} check-in locations per company` : "The company has reached its limit of locations set by managers. Ask HR.");
  const x = await GeoSite.create({ cid: u.cid, name: d.name, lat: d.lat, lng: d.lng, r: d.r, ...f, by: u._id, bn: u.name });
  await audit(u, "create", "checkin-location", x._id, `${d.name} (${f.label}), radius ${d.r} m`);
  return ok({ id: String(x._id) });
});
