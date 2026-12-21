import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePath, sharepointClient, siteRefFromUrl } from "../src/lib/sharepoint.ts";

const cfg = { tenant: "t-1", clientId: "c-1", secret: "s-1", siteId: "host,site,web", folder: "Layerix" };

// a tiny fake of the Entra token endpoint and Graph drive API
function fakeGraph({ throttleFirst = false } = {}) {
  const files = new Map(), calls = [];
  let tokens = 0, throttled = !throttleFirst;
  const res = (status, body, headers = {}) => new Response(body === undefined ? null : body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", auth: init.headers?.authorization });
    if (String(url).startsWith("https://login.microsoftonline.com/")) {
      const p = new URLSearchParams(init.body);
      if (p.get("client_secret") !== "s-1" || p.get("grant_type") !== "client_credentials") return res(401, { error: "invalid_client" });
      tokens++;
      return res(200, { access_token: `tok${tokens}`, expires_in: 3600 });
    }
    if (!init.headers?.authorization?.startsWith("Bearer tok")) return res(401, {});
    if (!throttled) { throttled = true; return res(429, {}, { "retry-after": "0" }); }
    const m = String(url).match(/\/drive\/root:\/(.+):\/content/);
    if (init.method === "PUT" && m) {
      if ([...files.values()].some((x) => x.path === m[1])) return res(409, {});
      const id = `item${files.size + 1}`;
      files.set(id, { path: m[1], bytes: new Uint8Array(init.body) });
      return res(201, { id });
    }
    const g = String(url).match(/\/drive\/items\/([^/]+)(\/content)?$/);
    if (g && init.method === "GET") { const x = files.get(g[1]); return x ? res(200, x.bytes) : res(404, {}); }
    if (g && init.method === "DELETE") { const had = files.delete(g[1]); return res(had ? 204 : 404); }
    return res(400, {});
  };
  return { f, files, calls, tokens: () => tokens };
}

test("site addresses become Graph site references; anything else is refused", () => {
  assert.equal(siteRefFromUrl("https://contoso.sharepoint.com/sites/HRRecords/"), "contoso.sharepoint.com:/sites/HRRecords");
  assert.equal(siteRefFromUrl("https://contoso.sharepoint.com/teams/Finance"), "contoso.sharepoint.com:/teams/Finance");
  assert.throws(() => siteRefFromUrl("https://evil.example.com/sites/x"), /isn't a SharePoint site/);
  assert.throws(() => siteRefFromUrl("http://contoso.sharepoint.com/sites/x"), /isn't a SharePoint site/);
  assert.throws(() => siteRefFromUrl("https://contoso.sharepoint.com/personal/someone_contoso_com"), /site's address/);
});

test("paths are encoded per segment; traversal is refused", () => {
  assert.equal(encodePath("Layerix/a b/c#.pdf"), "Layerix/a%20b/c%23.pdf");
  assert.throws(() => encodePath("Layerix/../secrets"));
  assert.throws(() => encodePath("Layerix//x"));
});

test("upload, download and delete round-trip; one token is reused", async () => {
  const g = fakeGraph();
  const sp = sharepointClient(cfg, g.f);
  const id = await sp.put("cid1/2026/12/abc.pdf", new Uint8Array([1, 2, 3]), "application/pdf");
  assert.equal(g.files.get(id).path, "Layerix/cid1/2026/12/abc.pdf");
  assert.deepEqual([...(await sp.get(id))], [1, 2, 3]);
  await sp.remove(id);
  assert.equal(await sp.get(id), null);
  assert.equal(g.tokens(), 1);
  assert.ok(g.calls.find((c) => c.method === "PUT").url.includes("conflictBehavior=fail"));
});

test("never overwrites an existing file", async () => {
  const sp = sharepointClient(cfg, fakeGraph().f);
  await sp.put("k/x.png", new Uint8Array([1]), "image/png");
  await assert.rejects(sp.put("k/x.png", new Uint8Array([2]), "image/png"), /upload failed \(409\)/);
});

test("waits and retries when Graph throttles (429)", async () => {
  const g = fakeGraph({ throttleFirst: true });
  const id = await sharepointClient(cfg, g.f).put("k/y.png", new Uint8Array([1]), "image/png");
  assert.ok(id);
  assert.equal(g.calls.filter((c) => c.method === "PUT").length, 2);
});

test("a wrong secret fails clearly, without echoing the secret", async () => {
  const sp = sharepointClient({ ...cfg, secret: "bad-secret" }, fakeGraph().f);
  await assert.rejects(sp.put("k/z.png", new Uint8Array([1]), "image/png"), (e) => /refused the app ID or client secret/.test(e.message) && !e.message.includes("bad-secret"));
});
