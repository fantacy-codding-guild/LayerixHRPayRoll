/**
 * Phase 8.1: sign-in for the mobile app.
 *   access token   JWT, 15 minutes, carries the device id (did). Sent as Authorization: Bearer.
 *   refresh token  "<device id>.<random>", 60 days, single use: every refresh returns a new pair. Only a hash is stored.
 * A refresh token presented a second time means someone copied it: the device is revoked and both copies stop.
 * Revoking a device (the person, or "sign out everywhere") stops its access token within seconds, on every server,
 * because getUser checks the device row (cached for at most 5 seconds).
 */
import { randomBytes } from "crypto";
import { SignJWT } from "jose";
import mongoose from "mongoose";
import { HttpError } from "./api";
import { hmac } from "./crypto";
import { Device, User } from "./models";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
export const ACCESS_MIN = 15;
export const REFRESH_DAYS = 60;
const key = () => new TextEncoder().encode(process.env.JWT_SECRET);
const rhOf = (secret: string) => hmac(`refresh:${secret}`);

export type DeviceInfo = { name?: string; platform?: string };

const access = (u: A, did: string, mfa: boolean) =>
  new SignJWT({ tv: u.tv ?? 0, did, ...(mfa ? { mfa: true } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject(String(u._id)).setExpirationTime(`${ACCESS_MIN}m`).sign(key());

function pair(did: string) {
  const secret = randomBytes(32).toString("base64url");
  return { refresh: `${did}.${secret}`, rh: rhOf(secret) };
}

/** A new device after a successful sign-in. */
export async function openDevice(u: A, info: DeviceInfo, mfa: boolean, ip: string) {
  const _id = new mongoose.Types.ObjectId();
  const { refresh, rh } = pair(String(_id));
  await Device.create({ _id, cid: u.cid, uid: u._id, name: (info.name || "Phone").slice(0, 60), platform: (info.platform || "").slice(0, 20), rh, tv: u.tv ?? 0, mfa, ip, last: new Date() });
  return { access: await access(u, String(_id), mfa), refresh, expiresIn: ACCESS_MIN * 60, deviceId: String(_id) };
}

/** Swap a refresh token for a new pair. */
export async function refreshDevice(token: string, ip: string) {
  const [did, secret] = token.split(".");
  if (!did || !secret || !mongoose.isValidObjectId(did)) throw new HttpError(401, "Sign in again");
  const h = rhOf(secret);
  const next = pair(did);
  const d: A = await Device.findOneAndUpdate(
    { _id: did, rh: h, revokedAt: { $exists: false }, last: { $gt: new Date(Date.now() - REFRESH_DAYS * 86400_000) } },
    { $set: { rh: next.rh, prevRh: h, last: new Date(), ip } },
    { returnDocument: "after" },
  ).lean();
  if (!d) {
    // the previous token again: it was copied. Stop the device for everyone holding either token.
    const r = await Device.updateOne({ _id: did, prevRh: h, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date(), revokeWhy: "refresh token reused" }, $unset: { fcm: 1 } });
    if (r.modifiedCount) console.warn(`device ${did}: refresh token reused, device revoked`);
    throw new HttpError(401, "Sign in again");
  }
  const u: A = await User.findById(d.uid).select("cid tv active exited deletedAt").lean();
  if (!u || !u.active || u.exited || u.deletedAt || (u.tv ?? 0) !== (d.tv ?? 0)) {
    await Device.updateOne({ _id: did }, { $set: { revokedAt: new Date(), revokeWhy: "account signed out or closed" }, $unset: { fcm: 1 } });
    throw new HttpError(401, "Sign in again");
  }
  return { access: await access(u, did, !!d.mfa), refresh: next.refresh, expiresIn: ACCESS_MIN * 60, deviceId: did };
}

export async function revokeDevice(uid: unknown, did: string, why: string) {
  if (!mongoose.isValidObjectId(did)) throw new HttpError(404, "Device not found");
  const r = await Device.updateOne({ _id: did, uid, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date(), revokeWhy: why }, $unset: { fcm: 1 } });
  if (!r.matchedCount) throw new HttpError(404, "Device not found");
}

/** Live phones. A password change or "sign out everywhere" bumps tv, which ends older devices too. */
export const listDevices = (uid: unknown, tv = 0) =>
  Device.find({ uid, tv, revokedAt: { $exists: false }, last: { $gt: new Date(Date.now() - REFRESH_DAYS * 86400_000) } }).select("name platform created last ip fcmAt").sort({ last: -1 }).lean();

/** Is this device still allowed? (getUser, for access tokens) */
export const deviceLive = async (did: string) => mongoose.isValidObjectId(did) && !!(await Device.exists({ _id: did, revokedAt: { $exists: false } }));
