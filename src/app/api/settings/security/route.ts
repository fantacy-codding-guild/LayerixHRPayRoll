import { z } from "zod";
import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { dropCompanySessions, requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { sensitiveStaffFilter } from "@/lib/org";

// Phase 9: company security policy. mfaRequired = HR, Finance, the owner and anyone a role grants salaries, payments,
// payroll or settings (lib/permissions SENSITIVE_PERMS) must sign in with two-step login.

export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const co = await Company.findById(u.cid).select("mfaRequired").lean<{ mfaRequired?: boolean }>();
  const STAFF = await sensitiveStaffFilter(u.cid);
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
  await audit(u, "update", "settings", u.cid, mfaRequired ? "Two-step login made required for HR, Finance, the owner and anyone with access to salaries, payments or settings" : "Two-step login no longer required");
  return ok();
});
