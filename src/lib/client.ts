export type GoLink = { href: string; label: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "Request failed"), { go: j.go as GoLink | undefined });
  return j as T;
}
