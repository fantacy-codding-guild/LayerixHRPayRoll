/**
 * Phase 8.3: GPS check-in, the rules (pure, unit-tested). Location is personal data under the DPDP Act 2023:
 *   - only with the person's consent to the notice below (versioned; a new version asks again), withdrawable any time;
 *   - only at the moment of checking in or out, never tracking in between;
 *   - stored rounded to about 11 metres, and the coordinates are erased after the company's retention period
 *     (default 90 days) or at once when consent is withdrawn; the office name and times stay as attendance;
 *   - spoofing checks: the phone's mock-location flag, poor accuracy, a clock far from the server's, and an
 *     impossible jump from the previous fix.
 */
export const GEO_NOTICE_V = 1;
export const GEO_NOTICE =
  "When you check in or out from the app, it records your location at that moment only, to confirm you are at one of " +
  "your company's offices. It does not track you at other times. The location is kept for your company's retention " +
  "period (shown below) and then deleted; the time and office name stay as your attendance. You can withdraw consent at " +
  "any time here: your stored locations are then deleted and you mark attendance the usual way. Your company's HR sees " +
  "the office name and how far away you were, for attendance records only.";

export type Site = { name: string; lat: number; lng: number; r: number };
export type Fix = { lat: number; lng: number; acc: number; ts: number; mock?: boolean };

export const DEFAULT_KEEP_DAYS = 90;
export const DEFAULT_MAX_ACC = 100; // metres
export const MAX_CLOCK_SKEW = 5 * 60_000;
export const MAX_SPEED_KMH = 250; // faster than this between two fixes is not someone travelling to work

const R = 6371_000;
const rad = (d: number) => (d * Math.PI) / 180;
/** Metres between two points (haversine). */
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Nearest office and how far it is. */
export function nearest(sites: Site[], p: { lat: number; lng: number }) {
  let best: { site: Site; dist: number } | null = null;
  for (const s of sites) { const d = distance(s, p); if (!best || d < best.dist) best = { site: s, dist: d }; }
  return best;
}

/** ~11 m: enough to confirm an office, not enough to pinpoint a desk or a home. */
export const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * Why this fix can't be accepted, or null. `prev` is the person's previous fix (any day), to catch impossible jumps.
 */
export function rejectFix(f: Fix, now: number, maxAcc: number, prev?: { lat: number; lng: number; at: number } | null): string | null {
  if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng) || Math.abs(f.lat) > 90 || Math.abs(f.lng) > 180 || (f.lat === 0 && f.lng === 0)) return "The location is not valid. Turn on location and try again.";
  if (f.mock) return "Your phone reports a simulated location. Turn off mock-location apps and try again.";
  if (!(f.acc > 0) || f.acc > maxAcc) return `The location is too rough (about ${Math.round(f.acc || 0)} m). Step outside or near a window and try again.`;
  if (Math.abs(now - f.ts) > MAX_CLOCK_SKEW) return "Your phone's clock is off. Set the date and time to automatic and try again.";
  if (prev) {
    const hours = Math.max((now - prev.at) / 3600_000, 1 / 60); // at least a minute, so GPS jitter isn't "speed"
    const km = distance(prev, f) / 1000;
    if (km > 1 && km / hours > MAX_SPEED_KMH) return "This location doesn't fit your previous check-in. If you really are here, ask HR to mark your attendance.";
  }
  return null;
}

/** Is the fix close enough to an office? The phone's accuracy is allowed for, up to half the office radius. */
export function atSite(sites: Site[], f: Fix) {
  const n = nearest(sites, f);
  if (!n) return { ok: false as const, why: "No check-in location is set for you yet. Ask your manager or HR to add one." };
  const slack = Math.min(f.acc, n.site.r / 2);
  if (n.dist - slack > n.site.r) return { ok: false as const, why: `You are about ${Math.round(n.dist)} m from ${n.site.name}. Check in when you are there.`, near: n };
  return { ok: true as const, site: n.site, dist: Math.round(n.dist) };
}
