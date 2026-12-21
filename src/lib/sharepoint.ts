// Microsoft 365 file store: a SharePoint document library through Microsoft Graph, using the COMPANY'S OWN app
// registration (their tenant, their files). Access is app-only with the Sites.Selected permission granted on ONE site,
// so the app can't read anything else in their tenant. Files are never shared by link: Layerix checks who may see a file,
// then streams it. The setup guide is on the Document storage page (src/app/hr/file-storage/page.tsx).
// No imports: the fetch function is injectable, so tests/sharepoint.test.mjs runs this against a fake Graph.

export type SpConfig = { tenant: string; clientId: string; secret: string; siteId: string; folder: string };
type Fetch = typeof fetch;

const GRAPH = "https://graph.microsoft.com/v1.0";

/** "https://contoso.sharepoint.com/sites/HRRecords" -> Graph's "contoso.sharepoint.com:/sites/HRRecords" */
export function siteRefFromUrl(siteUrl: string) {
  let u: URL;
  try { u = new URL(siteUrl); } catch { throw new Error("Enter the site's full address, like https://yourcompany.sharepoint.com/sites/HRRecords"); }
  if (u.protocol !== "https:" || !/^[a-z0-9-]+\.sharepoint\.(com|us|de|cn)$/i.test(u.hostname)) throw new Error("That isn't a SharePoint site address (it should end in .sharepoint.com)");
  const path = u.pathname.replace(/\/+$/, "");
  if (!/^\/(sites|teams)\/[^/]+$/i.test(path)) throw new Error("Use the site's address, like https://yourcompany.sharepoint.com/sites/HRRecords");
  return `${u.hostname}:${path}`;
}

/** Each path segment encoded, slashes kept. Only our own generated keys get here, but never trust a path blindly. */
export function encodePath(p: string) {
  if (p.split("/").some((s) => !s || s === "." || s === "..")) throw new Error("Bad storage path");
  return p.split("/").map(encodeURIComponent).join("/");
}

export function sharepointClient(cfg: SpConfig, f: Fetch = fetch) {
  let token: { v: string; exp: number } | null = null;

  async function auth() {
    if (token && token.exp > Date.now() + 60_000) return token.v;
    const r = await f(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: cfg.clientId, client_secret: cfg.secret, scope: "https://graph.microsoft.com/.default" }).toString(),
    });
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!r.ok || !j.access_token) throw new Error(j.error === "invalid_client" ? "Microsoft refused the app ID or client secret (check them, and that the secret hasn't expired)" : j.error === "invalid_request" || r.status === 400 ? "Microsoft didn't recognise the tenant ID" : `Microsoft sign-in failed (${r.status} ${j.error ?? ""})`.trim());
    token = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return token.v;
  }

  async function call(method: string, url: string, body?: Uint8Array, type?: string) {
    // Graph throttles with 429 / 503 + Retry-After: wait and retry a few times
    for (let attempt = 0; ; attempt++) {
      const r = await f(url, { method, headers: { authorization: `Bearer ${await auth()}`, ...(type ? { "content-type": type } : {}) }, body: body as BodyInit | undefined });
      if ((r.status === 429 || r.status === 503) && attempt < 3) {
        const ra = Number(r.headers.get("retry-after") ?? NaN);
        await new Promise((res) => setTimeout(res, Math.min(Number.isFinite(ra) && ra >= 0 ? ra : 2 ** attempt, 10) * 1000));
        continue;
      }
      return r;
    }
  }

  return {
    /** The site id for a site address. Needs the app to have been granted access to that site. */
    async resolveSite(siteUrl: string) {
      const r = await call("GET", `${GRAPH}/sites/${siteRefFromUrl(siteUrl).split(":").map((s, i) => (i ? s.split("/").map(encodeURIComponent).join("/") : encodeURIComponent(s))).join(":")}?$select=id,displayName`);
      const j = (await r.json().catch(() => ({}))) as { id?: string; displayName?: string };
      if (r.status === 403 || r.status === 401) throw new Error("The app isn't allowed into this site yet. Do step 5 of the guide (grant the app Write on this one site).");
      if (r.status === 404) throw new Error("No site at that address");
      if (!r.ok || !j.id) throw new Error(`Couldn't open the site (${r.status})`);
      return { id: j.id, name: j.displayName ?? "" };
    },
    /** Uploads (fails rather than overwrite) and returns the drive item id. Simple upload: fine for our 5 MB limit. */
    async put(key: string, bytes: Uint8Array, type: string) {
      const url = `${GRAPH}/sites/${encodeURIComponent(cfg.siteId)}/drive/root:/${encodePath(`${cfg.folder}/${key}`)}:/content?@microsoft.graph.conflictBehavior=fail`;
      const r = await call("PUT", url, bytes, type);
      const j = (await r.json().catch(() => ({}))) as { id?: string };
      if (!r.ok || !j.id) throw new Error(`SharePoint upload failed (${r.status})`);
      return j.id;
    },
    async get(itemId: string) {
      const r = await call("GET", `${GRAPH}/sites/${encodeURIComponent(cfg.siteId)}/drive/items/${encodeURIComponent(itemId)}/content`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`SharePoint download failed (${r.status})`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async remove(itemId: string) {
      const r = await call("DELETE", `${GRAPH}/sites/${encodeURIComponent(cfg.siteId)}/drive/items/${encodeURIComponent(itemId)}`);
      if (!r.ok && r.status !== 404) throw new Error(`SharePoint delete failed (${r.status})`);
    },
  };
}
