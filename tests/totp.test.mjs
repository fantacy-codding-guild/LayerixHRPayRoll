import { test } from "node:test";
import assert from "node:assert/strict";
import { base32Decode, base32Encode, codeAt, newRecoveryCodes, normRecovery, verifyCode } from "../src/lib/totp.ts";
import { envProblems } from "../src/lib/env.ts";

// RFC 6238 appendix B, SHA1 secret "12345678901234567890"
const SECRET = base32Encode(Buffer.from("12345678901234567890"));
const VECTORS = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];

test("base32 round-trips", () => {
  assert.equal(SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32Decode(SECRET).toString(), "12345678901234567890");
});

test("matches the RFC 6238 test vectors", () => {
  for (const [t, code] of VECTORS) assert.equal(codeAt(SECRET, Math.floor(t / 30), 8), code, `t=${t}`);
});

test("accepts the current code and one step of clock drift either side, nothing further", () => {
  const now = 1111111111 * 1000, step = Math.floor(now / 30000);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step), -1, now), step);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step - 1), -1, now), step - 1);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step + 1), -1, now), step + 1);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step - 2), -1, now), null);
  assert.equal(verifyCode(SECRET, "12345", -1, now), null);
  assert.equal(verifyCode(SECRET, "abcdef", -1, now), null);
});

test("a code can't be used twice (replay)", () => {
  const now = 1234567890 * 1000, step = Math.floor(now / 30000);
  const used = verifyCode(SECRET, codeAt(SECRET, step), -1, now);
  assert.equal(verifyCode(SECRET, codeAt(SECRET, step), used, now), null);
});

test("recovery codes are 10 distinct, readable, normalisable", () => {
  const rc = newRecoveryCodes();
  assert.equal(new Set(rc).size, 10);
  for (const c of rc) assert.match(c, /^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  assert.equal(normRecovery(" ab cd-ef gh "), "ABCDEFGH");
});

test("startup check names each missing or weak secret, never its value", () => {
  const good = { MONGODB_URI: "mongodb://x/y", JWT_SECRET: "j".repeat(32), OTP_SECRET: "o".repeat(16), DATA_KEY: "a".repeat(64) };
  assert.deepEqual(envProblems(good), []);
  assert.deepEqual(envProblems({ ...good, DATA_KEY: undefined }), ["DATA_KEY is missing"]);
  assert.deepEqual(envProblems({ ...good, DATA_KEY: "zz".repeat(32) }), ["DATA_KEY must be exactly 64 hex characters (32 bytes)"]);
  assert.deepEqual(envProblems({ ...good, JWT_SECRET: "short" }), ["JWT_SECRET must be at least 32 characters"]);
  assert.equal(envProblems({}).length, 4);
  assert.ok(!envProblems({ ...good, JWT_SECRET: "secret-value-x" }).join().includes("secret-value-x"));
});
