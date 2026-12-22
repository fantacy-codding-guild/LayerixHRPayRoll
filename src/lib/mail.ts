import { Resend } from "resend";
import { Company } from "./models";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export const APP_URL = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

export type Attach = { filename: string; content: Buffer };

/** Branded email body. `rows` is an optional small table of label/value pairs. */
export function layout(title: string, intro: string, rows?: [string, string][], cta?: { label: string; path: string }) {
  const table = rows?.length
    ? `<table style="width:100%;border-collapse:collapse;margin:16px 0">${rows
        .map(([k, v]) => `<tr><td style="padding:6px 0;color:#64748b;width:40%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`)
        .join("")}</table>`
    : "";
  const btn = cta
    ? `<p style="margin:24px 0"><a href="${APP_URL()}${cta.path}" style="background:#014098;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(cta.label)}</a></p>`
    : "";
  return `<div style="font-family:Arial,sans-serif;max-width:520px;color:#0f172a"><h2 style="margin:0 0 12px">${esc(title)}</h2><p style="line-height:1.5">${intro}</p>${table}${btn}<p style="color:#94a3b8;font-size:12px">Sent by the payroll portal. Please do not reply to this email.</p></div>`;
}

// Sender name and the company's brand colour (Phase 7.5) for the button in `layout`
async function senderFor(cid?: unknown) {
  const base = process.env.MAIL_FROM || "Payroll <onboarding@resend.dev>";
  if (!cid) return { from: base, color: "" };
  const co = await Company.findById(cid).select("mail name brandColor");
  const addr = (base.match(/<([^>]+)>/) || [, base])[1];
  const name = co?.mail?.fromName || co?.name;
  const color = /^#[0-9a-f]{6}$/i.test(co?.brandColor ?? "") ? co.brandColor : "";
  return { from: name ? `${name} <${addr}>` : base, color };
}
const branded = (html: string, color: string) => (color ? html.replaceAll("background:#014098", `background:${color}`) : html);

/** Send one email. Without RESEND_API_KEY it only logs (handy in development). Never throws unless `strict`. */
export async function sendMail(to: string | string[], subject: string, html: string, o: { cid?: unknown; attachments?: Attach[]; cc?: string; strict?: boolean } = {}) {
  const list = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!list.length) return false;
  if (!process.env.RESEND_API_KEY) {
    console.log(`[mail:dev] to=${list.join(",")} subject="${subject}" attachments=${o.attachments?.length ?? 0}`);
    return true;
  }
  try {
    const { from, color } = await senderFor(o.cid);
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from, to: list, subject, html: branded(html, color),
      ...(o.cc ? { cc: o.cc.split(",").map((x) => x.trim()).filter(Boolean) } : {}),
      ...(o.attachments?.length ? { attachments: o.attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
    });
    if (error) throw new Error(error.message);
    return true;
  } catch (e) {
    console.error("mail failed:", e);
    if (o.strict) throw e;
    return false;
  }
}

/** Many emails in as few API calls as possible (Resend batch: 100 per call). */
export async function sendBatch(cid: unknown, emails: { to: string; subject: string; html: string }[]) {
  if (!emails.length) return 0;
  if (!process.env.RESEND_API_KEY) { console.log(`[mail:dev] batch of ${emails.length}`); return emails.length; }
  const resend = new Resend(process.env.RESEND_API_KEY);
  const { from, color } = await senderFor(cid);
  let sent = 0;
  for (let i = 0; i < emails.length; i += 100) {
    try {
      const { error } = await resend.batch.send(emails.slice(i, i + 100).map((m) => ({ from, ...m, html: branded(m.html, color) })));
      if (!error) sent += Math.min(100, emails.length - i);
      else console.error("batch mail failed:", error.message);
    } catch (e) { console.error("batch mail failed:", e); }
    if (i + 100 < emails.length) await new Promise((r) => setTimeout(r, 700)); // stay under Resend's 2 requests/second
  }
  return sent;
}

export async function sendOtp(to: string, otp: string, company: string, activate: boolean) {
  if (!process.env.RESEND_API_KEY) console.log(`[mail:dev] OTP for ${to}: ${otp}`);
  await sendMail(
    to,
    `${otp} is your ${company} payroll code`,
    layout(activate ? "Activate your payroll account" : "Reset your password", `Use this one-time code on the ${esc(company)} payroll portal:<br><b style="font-size:28px;letter-spacing:6px">${otp}</b><br>It is valid for 10 minutes. If you did not request it, ignore this email.`),
    { strict: true }
  );
}

/** Per-company switches from Settings > Email. */
export async function mailOn(cid: unknown, key: "invite" | "published" | "approvals") {
  const co = await Company.findById(cid).select("mail");
  return co?.mail?.[key] !== false;
}
