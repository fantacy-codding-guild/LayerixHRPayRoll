// Phase 9: error monitoring. Nothing personal may reach logs or alert channels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowAlert, newRef, scrub } from "../src/lib/monitor.ts";

test("scrub removes emails, PAN, account / phone / Aadhaar numbers, connection strings and tokens", () => {
  const raw = 'E11000 duplicate key { email: "ravi.k@acme.co.in" } PAN ABCDE1234F acc 123456789012 phone 9876543210 ' +
    "mongodb+srv://user:pass@cluster0.x.mongodb.net/payroll Bearer eyJhbGciOi password=hunter2";
  const s = scrub(raw);
  for (const leak of ["ravi.k@acme", "ABCDE1234F", "123456789012", "9876543210", "user:pass", "eyJhbGciOi", "hunter2"]) assert.ok(!s.includes(leak), `${leak} leaked: ${s}`);
  assert.match(s, /E11000 duplicate key/, "the useful part stays");
});

test("short numbers (amounts, years, ids) are kept", () => {
  assert.equal(scrub("payslip 2026-12 amount 45000 row 17"), "payslip 2026-12 amount 45000 row 17");
});

test("references are 6 unambiguous characters", () => {
  for (let i = 0; i < 50; i++) assert.match(newRef(), /^[2-9A-HJKMNP-Z]{6}$/);
});

test("alerts: one per distinct error per 10 minutes, at most 30 an hour", () => {
  const t = 1_000_000_000_000;
  assert.equal(allowAlert("a", t), true);
  assert.equal(allowAlert("a", t + 60_000), false, "same error a minute later");
  assert.equal(allowAlert("a", t + 601_000), true, "after 10 minutes");
  let sent = 2;
  for (let i = 0; i < 40; i++) if (allowAlert(`e${i}`, t + 602_000 + i)) sent++;
  assert.equal(sent, 30, "capped at 30 in the hour");
});
