import { timingSafeEqual } from "node:crypto";
import { HttpError } from "./api";

/** Cron routes: Authorization: Bearer <CRON_SECRET>, compared in constant time. No secret set = cron is off. */
export function authoriseCron(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(503, "CRON_SECRET is not set");
  const got = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(secret);
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "Unauthorised");
}
