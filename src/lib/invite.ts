// The email a new person gets: open the site, "First time login", set a password with the code we send.
import { html, layout, mailOn, sendMail } from "./mail";

/** Returns whether an email went out (false when invites are off, or email isn't set up). */
export async function sendInvite(cid: unknown, name: string, email: string) {
  if (!(await mailOn(cid, "invite"))) return false;
  return sendMail(email, "You have been added to the payroll portal",
    layout("Welcome aboard", html`Hello ${name}, HR has created your payroll account. To start, open the portal, choose <b>First time login</b>, enter this email address and set your password with the code we send you.`, [["Your email", email]], { label: "Open the portal", path: "/activate" }), { cid });
}
