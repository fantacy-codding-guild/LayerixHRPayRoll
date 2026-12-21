import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { mfaTicket } from "@/lib/auth";
import { passwordCheck } from "@/lib/login";
import { mfaCheck } from "@/lib/mfa";
import { openDevice } from "@/lib/devices";
import { ipOf, limited } from "@/lib/ratelimit";

const deviceZ = z.object({ name: z.string().trim().max(60).optional(), platform: z.enum(["android", "ios", "other"]).optional() }).default({});

/**
 * Mobile sign-in (Phase 8.1). Step 1: { email, password, device } -> tokens, or { mfa: true, ticket } when two-step
 * login is on. Step 2: { ticket, code, device } -> tokens. Tokens: { access, refresh, expiresIn, deviceId }.
 */
export const POST = handler(async (req: Request) => {
  const ip = ipOf(req);
  const d = await body(req, z.union([
    z.object({ email: emailZ, password: z.string().min(1).max(100), device: deviceZ }),
    z.object({ ticket: z.string().min(10).max(2000), code: z.string().trim().min(6).max(20), device: deviceZ }),
  ]));
  await db();
  if ("ticket" in d) {
    if (await limited(`mfa:${ip}`, 20, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
    const { x } = await mfaCheck(d.ticket, d.code);
    return ok({ role: x.role, ...(await openDevice(x, d.device, true, ip)) });
  }
  if (await limited(`login:${ip}`, 30, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
  const u = await passwordCheck(d.email, d.password);
  if (u.mfa?.on) return ok({ mfa: true, ticket: await mfaTicket(String(u._id), u.tv ?? 0) });
  return ok({ role: u.role, ...(await openDevice(u, d.device, false, ip)) });
});
