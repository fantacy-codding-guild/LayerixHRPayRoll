// Phase 8.3: GPS check-in rules (pure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { atSite, distance, nearest, rejectFix, round4, MAX_CLOCK_SKEW } from "../src/lib/geo.ts";

const OFFICE = { name: "Bengaluru", lat: 12.9716, lng: 77.5946, r: 150 };
const now = Date.parse("2026-12-22T04:00:00Z");
const fix = (o = {}) => ({ lat: 12.9717, lng: 77.5947, acc: 20, ts: now, ...o });

test("distance: haversine within a metre or two", () => {
  assert.ok(Math.abs(distance({ lat: 12.9716, lng: 77.5946 }, { lat: 13.0827, lng: 80.2707 }) - 290_000) < 3000, "Bengaluru to Chennai ~290 km");
  assert.equal(Math.round(distance(OFFICE, OFFICE)), 0);
  assert.ok(Math.abs(distance({ lat: 0, lng: 0 }, { lat: 0.001, lng: 0 }) - 111.2) < 1, "0.001 degree of latitude ~111 m");
});

test("nearest office, and the radius with the phone's accuracy allowed (up to half the radius)", () => {
  const sites = [OFFICE, { name: "Chennai", lat: 13.0827, lng: 80.2707, r: 200 }];
  assert.equal(nearest(sites, fix()).site.name, "Bengaluru");
  assert.equal(atSite(sites, fix()).ok, true);
  const p200 = { lat: 12.9716 + 200 / 111_200, lng: 77.5946 }; // ~200 m north
  assert.equal(atSite(sites, fix({ ...p200, acc: 20 })).ok, false, "200 m away, accurate fix: outside a 150 m office");
  assert.equal(atSite(sites, fix({ ...p200, acc: 60 })).ok, true, "200 m with 60 m accuracy: within 150 + 60");
  const p300 = { lat: 12.9716 + 300 / 111_200, lng: 77.5946 };
  assert.equal(atSite(sites, fix({ ...p300, acc: 500 })).ok, false, "300 m away: a rough fix doesn't stretch past half the radius (75 m)");
  assert.equal(atSite([], fix()).ok, false, "no offices set");
});

test("spoofing and bad fixes are refused", () => {
  assert.equal(rejectFix(fix(), now, 100), null);
  assert.match(rejectFix(fix({ mock: true }), now, 100), /simulated/);
  assert.match(rejectFix(fix({ acc: 150 }), now, 100), /too rough/);
  assert.match(rejectFix(fix({ acc: 0 }), now, 100), /too rough/);
  assert.match(rejectFix(fix({ ts: now - MAX_CLOCK_SKEW - 1000 }), now, 100), /clock/);
  assert.match(rejectFix(fix({ lat: 0, lng: 0 }), now, 100), /not valid/, "Null Island");
  assert.match(rejectFix(fix({ lat: 95 }), now, 100), /not valid/);
});

test("an impossible jump from the previous fix is refused; normal travel and GPS jitter are not", () => {
  const chennai = { lat: 13.0827, lng: 80.2707 };
  assert.match(rejectFix(fix(), now, 100, { ...chennai, at: now - 30 * 60_000 }), /previous check-in/, "290 km in 30 minutes");
  assert.equal(rejectFix(fix(), now, 100, { ...chennai, at: now - 6 * 3600_000 }), null, "290 km in 6 hours (a flight or a long drive)");
  assert.equal(rejectFix(fix(), now, 100, { lat: 12.9720, lng: 77.5950, at: now - 1000 }), null, "50 m a second later: jitter, not speed");
});

test("stored coordinates are rounded to about 11 m", () => {
  assert.equal(round4(12.971634), 12.9716);
  assert.equal(round4(-77.594651), -77.5947);
});
