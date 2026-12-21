/**
 * Phase 8.2: push notifications to the mobile app through Firebase Cloud Messaging (HTTP v1).
 * Needs FCM_SERVICE_ACCOUNT: the Firebase service-account JSON (as is, or base64). Without it, pushes are only logged.
 * Texts are generic on purpose: they show on a locked screen, so never amounts, PAN, bank or leave reasons.
 * A token FCM reports as gone is removed at once (pruning); /api/cron/devices drops tokens of phones unused for 60 days.
 */
import { SignJWT, importPKCS8 } from "jose";
import { Device } from "./models";

type SA = { project_id: string; client_email: string; private_key: string };
let sa: SA | null | undefined;
function account(): SA | null {
  if (sa !== undefined) return sa;
  const raw = (process.env.FCM_SERVICE_ACCOUNT || "").trim();
  if (!raw) return (sa = null);
  try {
    const j = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
    sa = j.project_id && j.client_email && j.private_key ? j : null;
  } catch { sa = null; }
  if (!sa) console.error("FCM_SERVICE_ACCOUNT is not a valid service-account JSON: push is off");
  return sa ?? null;
}

let tok: { v: string; exp: number } | null = null;
async function accessToken(a: SA) {
  if (tok && tok.exp > Date.now() + 60_000) return tok.v;
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(a.client_email).setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now).setExpirationTime(now + 3600).sign(await importPKCS8(a.private_key, "RS256"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), signal: AbortSignal.timeout(8000),
  });
  const j = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error("FCM: could not get an access token");
  tok = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return tok.v;
}

export type Push = { title: string; body: string; link?: string };

/** Send to every signed-in phone of these people. Never throws: a failed push must not break the action. */
export async function pushTo(uids: unknown[], p: Push) {
  try {
    if (!uids.length) return 0;
    const devs = await Device.find({ uid: { $in: uids }, fcm: { $exists: true }, revokedAt: { $exists: false } }).select("fcm").lean<{ _id: unknown; fcm: string }[]>();
    if (!devs.length) return 0;
    const a = account();
    if (!a) { console.log(`[push:dev] ${devs.length} phone(s): ${p.title}`); return 0; }
    const at = await accessToken(a);
    let sent = 0;
    for (const d of devs) {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
        method: "POST", headers: { authorization: `Bearer ${at}`, "content-type": "application/json" }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ message: { token: d.fcm, notification: { title: p.title.slice(0, 100), body: p.body.slice(0, 200) }, data: p.link ? { link: p.link } : undefined } }),
      }).catch(() => null);
      if (r?.ok) { sent++; continue; }
      const err = r ? await r.json().catch(() => ({})) : {};
      const code = JSON.stringify(err);
      // the phone uninstalled the app or the token rotated: forget it
      if (r && (r.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(code) || (r.status === 400 && /token/i.test(code))))
        await Device.updateOne({ _id: d._id, fcm: d.fcm }, { $unset: { fcm: 1, fcmAt: 1 } });
    }
    return sent;
  } catch (e) {
    console.error("push failed:", e);
    return 0;
  }
}
