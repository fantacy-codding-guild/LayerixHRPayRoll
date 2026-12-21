// WebDAV file store: Synology (WebDAV Server package), QNAP, Nextcloud / ownCloud, or any WebDAV server.
// The company gives a folder URL and a dedicated user that can reach only that folder. Requests go through netguard.
import { safeRequest } from "./netguard.ts";

export type DavConfig = { url: string; user: string; pass: string; allowPrivate?: boolean };

const join = (base: string, key: string) => `${base.replace(/\/+$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;

export function webdavClient(c: DavConfig) {
  const auth = `Basic ${Buffer.from(`${c.user}:${c.pass}`).toString("base64")}`;
  const req = (method: string, url: string, body?: Uint8Array, headers: Record<string, string> = {}) =>
    safeRequest(url, { method, body, headers: { authorization: auth, ...headers }, allowPrivate: c.allowPrivate });
  const fail = (what: string, s: number) =>
    new Error(s === 401 ? "The NAS refused the user name or password" : s === 403 ? "That user isn't allowed to write to this folder" : s === 404 ? "The folder wasn't found: check the address" : `${what} failed (HTTP ${s})`);

  return {
    async put(key: string, bytes: Uint8Array, type: string) {
      // make each parent folder (405 / 301 = already there)
      const parts = key.split("/").slice(0, -1);
      for (let i = 1; i <= parts.length; i++) {
        const r = await req("MKCOL", join(c.url, parts.slice(0, i).join("/")) + "/");
        if (![201, 405, 301].includes(r.status)) throw fail("Creating a folder", r.status);
      }
      const r = await req("PUT", join(c.url, key), bytes, { "content-type": type, "if-none-match": "*" });
      if (r.status === 412) throw new Error("A file with this name already exists");
      if (![200, 201, 204].includes(r.status)) throw fail("Upload", r.status);
      return key;
    },
    async get(ref: string) {
      const r = await req("GET", join(c.url, ref));
      if (r.status === 404) return null;
      if (r.status !== 200) throw fail("Download", r.status);
      return new Uint8Array(r.body);
    },
    async remove(ref: string) {
      const r = await req("DELETE", join(c.url, ref));
      if (![200, 204, 404].includes(r.status)) throw fail("Delete", r.status);
    },
  };
}
