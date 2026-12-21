// Phase 7.4: per-company data keys (envelope encryption). Pure functions only; no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

process.env.DATA_KEY ||= randomBytes(32).toString("hex");
const { enc, dec, keyOf, setKeyring, addKey, hasKey, newKey, wrapKey, unwrapKey } = await import("../src/lib/crypto.ts");

const A = "64a000000000000000000001", B = "64b000000000000000000002";

test("without a company key: the older DATA_KEY format, which still decrypts", () => {
  setKeyring(new Map());
  const v = enc("ABCDE1234F", A);
  assert.ok(!v.startsWith("v2:"));
  assert.equal(keyOf(v), "");
  assert.equal(dec(v), "ABCDE1234F");
});

test("with a company key: v2 format, sealed with that company's key", () => {
  setKeyring(new Map([[A, newKey()], [B, newKey()]]));
  const v = enc("123456789012", A);
  assert.ok(v.startsWith(`v2:${A}:`));
  assert.equal(keyOf(v), A);
  assert.equal(dec(v), "123456789012");
  assert.notEqual(enc("123456789012", A), v, "a fresh IV every time");
});

test("a value can't be opened with another company's key (moving the prefix doesn't help)", () => {
  const v = enc("secret-of-A", A);
  const forged = v.replace(`v2:${A}:`, `v2:${B}:`);
  assert.equal(dec(forged), forged, "comes back as ciphertext, never as plaintext");
});

test("shredding: once a company key is gone its values stay ciphertext; older values still open", () => {
  const legacy = (setKeyring(new Map()), enc("old", A));
  setKeyring(new Map([[A, newKey()]]));
  const v = enc("acc-9999", A);
  setKeyring(new Map()); // key deleted
  assert.equal(dec(v), v);
  assert.equal(dec(legacy), "old");
  assert.equal(hasKey(A), false);
});

test("wrap / unwrap with DATA_KEY, and re-wrap under a new master key (rotation)", () => {
  const k = newKey();
  const w = wrapKey(k);
  assert.deepEqual(unwrapKey(w), k);
  const next = randomBytes(32);
  const w2 = wrapKey(unwrapKey(w), next);
  assert.deepEqual(unwrapKey(w2, next), k);
  assert.equal(unwrapKey(w2), null, "the old master key can't open the re-wrapped key");
  addKey(A, k);
  assert.equal(dec(enc("x", A)), "x");
});

test("empty, missing and non-ciphertext values pass through", () => {
  assert.equal(enc("", A), "");
  assert.equal(enc(null, A), null);
  assert.equal(dec(undefined), undefined);
  assert.equal(dec("plain text, never encrypted"), "plain text, never encrypted");
  assert.equal(dec("v2:garbage"), "v2:garbage");
});
