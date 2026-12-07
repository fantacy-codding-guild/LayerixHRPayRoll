import { Resend } from "resend";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendOtp(to: string, otp: string, company: string, activate: boolean) {
  const resend = new Resend(process.env.RESEND_API_KEY);
  const title = activate ? "Activate your payroll account" : "Reset your password";
  const { error } = await resend.emails.send({
    from: process.env.MAIL_FROM || "onboarding@resend.dev",
    to,
    subject: `${otp} is your ${company} payroll code`,
    html: `<div style="font-family:Arial,sans-serif;max-width:420px">
      <h2>${title}</h2>
      <p>Use this one-time code on the ${esc(company)} payroll portal:</p>
      <p style="font-size:28px;letter-spacing:6px;font-weight:bold">${otp}</p>
      <p style="color:#666">Valid for 10 minutes. If you did not request this, ignore this email.</p></div>`,
  });
  if (error) throw new Error(error.message);
}
