import { NextResponse } from "next/server";
import { reportError } from "./monitor";
import { ZodType } from "zod";

// `go` = a page that solves the problem, shown as a button under the message
export class HttpError extends Error {
  constructor(public status: number, msg: string, public go?: { href: string; label: string }) {
    super(msg);
  }
}

export function handler<A extends unknown[]>(fn: (...a: A) => Promise<Response>) {
  return async (...a: A): Promise<Response> => {
    try {
      return await fn(...a);
    } catch (e) {
      const err = e as { status?: number; code?: number; name?: string };
      if (e instanceof HttpError) return NextResponse.json({ error: e.message, go: e.go }, { status: e.status });
      if (err.code === 11000) {
        const keys = Object.keys((e as { keyPattern?: object }).keyPattern ?? {});
        return NextResponse.json({ error: keys.includes("email") ? "Email already registered" : "This record already exists" }, { status: 409 });
      }
      if (err.name === "VersionError") return NextResponse.json({ error: "Someone else changed this at the same time. Reload and try again." }, { status: 409 });
      if (err.code === 112 || (err as { errorLabels?: string[] }).errorLabels?.includes("TransientTransactionError"))
        return NextResponse.json({ error: "Someone else changed this at the same time. Reload and try again." }, { status: 409 });
      if (err.name === "CastError") return NextResponse.json({ error: "Not found" }, { status: 404 });
      // logged (scrubbed) and alerted by lib/monitor.ts; the person gets a reference to quote to support
      const req = a[0] instanceof Request ? a[0] : null;
      const ref = await reportError(e, req ? `${req.method} ${new URL(req.url).pathname}` : "api");
      return NextResponse.json({ error: `Server error (ref ${ref}). Try again; if it keeps happening, tell support this reference.`, ref }, { status: 500 });
    }
  };
}

export async function body<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let j: unknown;
  try {
    j = await req.json();
  } catch {
    throw new HttpError(400, "Invalid request");
  }
  const r = schema.safeParse(j);
  if (!r.success) {
    const i = r.error.issues[0];
    const where = i.path.length ? `${i.path.join(".")}: ` : "";
    throw new HttpError(400, where + i.message);
  }
  return r.data;
}

export const ok = (d: unknown = { ok: true }) => NextResponse.json(d);
