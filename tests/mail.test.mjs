// Whatever a person types (a name, a note, a reason) must reach an email as text, never as HTML.
import { test } from "node:test";
import assert from "node:assert/strict";
import { html, layout } from "../src/lib/maillayout.ts";

const EVIL = `<a href="https://evil.test">Sign in</a><img src=x onerror='x'>`;
const tags = (s) => [...s.matchAll(/<\/?([a-z0-9]+)/gi)].map((m) => m[1].toLowerCase());

test("a plain intro is escaped: names and notes can't add a link or an image", () => {
  const out = layout("Approval needed", `Hello ${EVIL}, Note: ${EVIL}`);
  assert.ok(!tags(out).includes("a") && !tags(out).includes("img"), out);
  assert.ok(out.includes("&#60;a href=&#34;https://evil.test&#34;&#62;Sign in"));
});

test("html`...` keeps the markup written in the code and escapes what is inserted", () => {
  const out = layout("Welcome aboard", html`Hello ${EVIL}, choose <b>First time login</b><br>${undefined}`);
  assert.ok(out.includes("<b>First time login</b><br>"));
  assert.ok(!tags(out).includes("a") && !tags(out).includes("img"), out);
  assert.equal(html`${1}-${"a&b"}`.value, "1-a&#38;b");
});

test("title, table and button are escaped too, and the button still opens the page", () => {
  const out = layout(EVIL, "x", [[EVIL, EVIL]], { label: EVIL, path: '/me?a=1&b="2' });
  assert.deepEqual(tags(out).filter((t) => t === "a" || t === "img"), ["a", "a"], "only the button's own link");
  assert.match(out, /href="[^"]*\/me\?a=1&#38;b=&#34;2"/);
});
