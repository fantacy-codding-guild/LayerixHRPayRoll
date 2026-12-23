// The HTML of every email. Pure (no database, no sending), so the escaping can be tested.

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const APP_URL = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

/** Text that may contain markup. Only `html` makes one, so whatever a person typed can't become part of an email's HTML. */
export class Html {
  value: string;
  constructor(value: string) { this.value = value; }
}
/** html`Hello <b>${name}</b>`: the markup written here stays, the inserted values are escaped. */
export const html = (parts: TemplateStringsArray, ...values: unknown[]) => new Html(parts.reduce((out, p, i) => out + esc(values[i - 1]) + p));

/** Branded email body. A plain `intro` is escaped; use html`...` when it needs markup. `rows` is an optional small table of label/value pairs. */
export function layout(title: string, intro: string | Html, rows?: [string, string][], cta?: { label: string; path: string }) {
  const table = rows?.length
    ? `<table style="width:100%;border-collapse:collapse;margin:16px 0">${rows
        .map(([k, v]) => `<tr><td style="padding:6px 0;color:#64748b;width:40%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`)
        .join("")}</table>`
    : "";
  const btn = cta
    ? `<p style="margin:24px 0"><a href="${esc(APP_URL() + cta.path)}" style="background:#014098;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(cta.label)}</a></p>`
    : "";
  return `<div style="font-family:Arial,sans-serif;max-width:520px;color:#0f172a"><h2 style="margin:0 0 12px">${esc(title)}</h2><p style="line-height:1.5">${intro instanceof Html ? intro.value : esc(intro)}</p>${table}${btn}<p style="color:#94a3b8;font-size:12px">Sent by the payroll portal. Please do not reply to this email.</p></div>`;
}
