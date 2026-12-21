import { z } from "zod";
import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { dropCompanySessions, requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

// Phase 9: company security policy. mfaRequired = HR, Finance and the owner must sign in with two-step login.
const STAFF = { $or: [{ role: { $in: ["hr", "fin", "md"] } }, { fin: true }], active: true, exited: { $ne: true } };

export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const co = await Company.findById(u.cid).select("mfaRequired").lean<{ mfaRequired?: boolean }>();
  const [staff, withMfa] = await Promise.all([
    User.countDocuments({ cid: u.cid, ...STAFF }),
    User.countDocuments({ cid: u.cid, ...STAFF, "mfa.on": true }),
  ]);
  return ok({ mfaRequired: !!co?.mfaRequired, staff, withMfa, mineOn: !!u.mfaOk });
});

export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { mfaRequired } = await body(req, z.object({ mfaRequired: z.boolean() }));
  // turning it on (or off) is itself a security change: only from a session that proved a code
  if (!u.mfaOk) throw new HttpError(403, "Turn on two-step login for your own account and sign in with a code first");
  await db();
  await Company.updateOne({ _id: u.cid }, { $set: { mfaRequired } });
  dropCompanySessions(u.cid);
  await audit(u, "update", "settings", u.cid, mfaRequired ? "Two-step login made required for HR, Finance and the owner" : "Two-step login no longer required");
  return ok();
});
