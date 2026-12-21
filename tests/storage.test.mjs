import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { isPrivateIp, urlProblem, safeRequest } from "../src/lib/netguard.ts";
import { signV4, s3Client } from "../src/lib/s3.ts";
import { webdavClient } from "../src/lib/webdav.ts";

test("private, loopback, metadata and reserved addresses are recognised", () => {
  for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.10", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:192.168.1.1", "::ffff:127.0.0.1", "not-an-ip"])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPrivateIp(ip), false, ip);
});

test("company-supplied addresses: https only, no credentials, no private hosts (unless self-hosted)", () => {
  assert.equal(urlProblem("https://nas.example.com:5006/LayerixHR", false), null);
  assert.match(urlProblem("http://nas.example.com/x", false), /https/);
  assert.match(urlProblem("https://user:pw@nas.example.com/x", false), /user name or password/);
  assert.match(urlProblem("https://192.168.1.20:5006/x", false), /private network/);
  assert.match(urlProblem("https://169.254.169.254/latest", false), /isn't allowed/);
  assert.match(urlProblem("https://localhost/x", false), /private network/);
  assert.match(urlProblem("https://nas.local/x", false), /private network/);
  assert.equal(urlProblem("http://192.168.1.20:5005/x", true), null, "self-hosted in the office may use the LAN");
  assert.match(urlProblem("http://169.254.169.254/latest/meta-data", true), /isn't allowed/, "cloud metadata: never, even self-hosted");
  assert.match(urlProblem("not a url", false), /full address/);
});

test("the request itself is refused when a public-looking name resolves to a private address", async () => {
  await assert.rejects(safeRequest("https://localhost.localtest.me/x", { method: "GET", allowPrivate: false }), /private network/);
});

test("SigV4 matches AWS's published GET Object example", () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html  (example: GET Object)
  const auth = signV4({
    method: "GET", path: "/test.txt", payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", region: "us-east-1",
    accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "x-amz-date": "20130524T000000Z" },
  });
  assert.equal(auth, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});

// a local fake server that speaks enough WebDAV and S3 for a round trip
function fakeServer() {
  const files = new Map(), dirs = new Set([""]), seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
      seen.push({ method: req.method, path, auth: req.headers.authorization, ifNoneMatch: req.headers["if-none-match"] });
      if (req.headers.authorization?.startsWith("Basic ") && req.headers.authorization !== `Basic ${Buffer.from("app:pw").toString("base64")}`) { res.statusCode = 401; return res.end(); }
      if (req.method === "MKCOL") { const p = path.replace(/\/$/, ""); res.statusCode = dirs.has(p) ? 405 : 201; dirs.add(p); return res.end(); }
      if (req.method === "PUT") { if (req.headers["if-none-match"] === "*" && files.has(path)) { res.statusCode = 412; return res.end(); } files.set(path, Buffer.concat(chunks)); res.statusCode = 201; return res.end(); }
      if (req.method === "GET") { if (!files.has(path)) { res.statusCode = 404; return res.end(); } res.statusCode = 200; return res.end(files.get(path)); }
      if (req.method === "DELETE") { res.statusCode = files.delete(path) ? 204 : 404; return res.end(); }
      res.statusCode = 400; res.end();
    });
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve({ srv, files, seen, url: `http://127.0.0.1:${srv.address().port}` })));
}

test("WebDAV: makes folders, uploads without overwriting, downloads, deletes; wrong password is explained", async () => {
  const f = await fakeServer();
  try {
    const dav = webdavClient({ url: `${f.url}/LayerixHR`, user: "app", pass: "pw", allowPrivate: true });
    const ref = await dav.put("c1/2026/12/a b.pdf", new Uint8Array([1, 2, 3]), "application/pdf");
    assert.deepEqual([...(await dav.get(ref))], [1, 2, 3]);
    assert.ok(f.seen.some((s) => s.method === "MKCOL" && s.path === "/LayerixHR/c1/2026/12/"));
    await assert.rejects(dav.put("c1/2026/12/a b.pdf", new Uint8Array([9]), "application/pdf"), /already exists/);
    await dav.remove(ref);
    assert.equal(await dav.get(ref), null);
    await assert.rejects(webdavClient({ url: `${f.url}/LayerixHR`, user: "app", pass: "bad", allowPrivate: true }).put("x/y.pdf", new Uint8Array([1]), "application/pdf"), /refused the user name or password/);
  } finally { f.srv.close(); }
});

test("S3: path-style round trip with a signed request", async () => {
  const f = await fakeServer();
  try {
    const s3 = s3Client({ endpoint: f.url, region: "auto", bucket: "hr-files", accessKey: "AK", secretKey: "SK", allowPrivate: true });
    const ref = await s3.put("c1/2026/12/r.png", new Uint8Array([7, 8]), "image/png");
    assert.deepEqual([...(await s3.get(ref))], [7, 8]);
    const put = f.seen.find((s) => s.method === "PUT");
    assert.equal(put.path, "/hr-files/c1/2026/12/r.png");
    assert.match(put.auth, /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    await s3.remove(ref);
    assert.equal(await s3.get(ref), null);
  } finally { f.srv.close(); }
});

test("a private server is refused unless private storage is allowed", async () => {
  const f = await fakeServer();
  try {
    await assert.rejects(webdavClient({ url: `${f.url}/x`, user: "app", pass: "pw", allowPrivate: false }).get("a"), /https|private/);
  } finally { f.srv.close(); }
});
