# Layerix HR & Payroll: update report

**Date:** 22 December 2026, updated 23 December 2026
**Site:** https://payroll.layerixnetworks.com (Vercel, deploys from GitHub `main`)
**Repository:** `fantacy-codding-guild/LayerixHRPayRoll`

## Summary

The app is now a standalone install for Layerix only. Every Mayura name and logo is gone, and so are the
multi-company features. Since then, five things were added or fixed:

- Two-step login is required for anyone with access to salaries or payments, not only HR.
- The employee Excel import creates missing branches and departments.
- A proper Excel template for the import.
- One-click full backup and restore.
- A set of safety checks on the restore.

All automated tests pass. The live site runs the new version.

## 1. Layerix only

| What | Change |
|---|---|
| Logo | The Layerix logo appears on the sign-in pages, the side menu, payslip PDFs and emails. The browser and phone icons use the Layerix antenna mark. |
| Colours | Layerix blue (`#014098`) and green across the app, with a light grey background. |
| Names | "Mayura" was replaced with "Layerix" everywhere in the app, emails, documents and settings. |
| Removed | Public signup for other companies, the platform console, billing, seat counting, usage tracking, company suspension, company self-delete, the robot check (CAPTCHA) and the Mayura market and launch documents. |
| First-time setup | `/signup` works only while the database has no company. It creates the Layerix company and the first HR admin, then closes for good. The live site has now been set up, so it is closed. |
| Kept | Each record's internal company ID. Removing it would mean rewriting every database query, and with one company it changes nothing anyone sees. |

## 2. Repository and settings

- **GitHub:** the repository is named `LayerixHRPayRoll`. `main` holds all the work below.
- **Package name:** `layerixhrpayroll`.
- **Local database:** `.env.local` now uses its own database, `layerix_payroll`, separate from the Mayura copy. It also has a new `CRON_SECRET` and `COMPANY_KEYS=on`. This file is never put in git.

## 3. Two-step login by access, not job title

When HR makes two-step login required, it now applies to **anyone whose access lets them** do any of these:

- see salaries
- prepare or release payments
- run payroll
- change settings or roles
- read the audit log
- download the full backup
- manage storage or documents

Before, it applied only to the HR, Finance and owner roles, so an employee given these rights through a custom role skipped it. Such people are also kept out of the phone app and sent to the website, and they now count as staff on the Security page.

## 4. Employee Excel import

| What | Change |
|---|---|
| New branches and departments | If the file names a branch or department that doesn't exist yet, the import creates it. Names match whatever the capitals or spaces, so "bengaluru hq" uses the existing "Bengaluru HQ". "Check file" lists what will be created before anything is saved. |
| Branch column | New, and separate from Location. Location is printed on the payslip. Branch is used for holidays, managers and reports. |
| Template | "Download Excel template" gives a real `.xlsx`. Required columns are green, and every column has a note. Account, UAN, phone and similar columns are formatted as text, so Excel doesn't change the numbers. A "How to fill" sheet shows an example for each column. The sheet has no sample person, so nobody fake can be imported by mistake. |
| Not from Excel | Teams, roles and role assignments are set on the Organisation page. |

## 5. One-click backup and restore

Find it under **HR → Company details → Your data**.

- **Download full backup:** one file with all company data: people, salary details, payroll, attendance, leave, expenses, payments, settings and the audit log. An option adds documents and receipts. PAN and bank numbers are readable in the file, so keep it safe. It holds no passwords or two-step keys.
- **Restore a backup:** choose the file, check the summary, then pick one of two modes:
  - **Add missing only:** adds records that aren't there and changes nothing else.
  - **Replace everything:** makes the company exactly like the backup. It downloads a copy of the current data first, and you must type REPLACE to confirm.
- **Logins:** not restored. People who exist now keep their password and two-step login. Others set a password with "First time login". Storage passwords (NAS, SharePoint, S3) must be entered again.
- **Who can restore:** an HR admin with the full-backup permission and the permission to manage roles for the whole company, signed in with a two-step code.
- **Safety:** nothing changes until the whole file has arrived, and it is applied in one step. The audit log is never deleted. The restore itself is recorded in the audit log.

### Protection against an edited backup file

A restore never trusts the file blindly:

- Every record is checked. A broken record stops the restore and nothing changes. Unknown fields are dropped.
- The person restoring keeps their own role, status and role assignments, whatever the file says.
- Bank file layouts from the file need approving again, unless unchanged. Storage settings are checked again.
- Payments still in progress (approved, in a batch or released) are put **on hold**, and unpaid batches are **cancelled**, unless they exactly match what is here now. They must be checked, batched and released again by two people. Paid history is restored as it was.
- Encrypted PAN and bank numbers are accepted only if this company encrypted them.
- Audit rows from a backup are kept and labelled **"From backup"** in the audit log.

## 6. People, roles and branches (23 December)

| What | Change |
|---|---|
| Adding someone | The form starts with **Who is this person?**: employee, team lead, department manager, branch manager, branch HR, company HR, Finance or MD / Director. It then asks only what that role needs. |
| Head of a department, branch or team | Choose the role when adding the person, or pick **+ Add a new person** in the head list on the Organisation page. |
| Fewer fields | Name, email, employee ID and joining date are enough to start. PAN, bank and the rest can be added later. |
| Branches and departments | One list, on the Organisation page. The copy in Settings is gone, and old names convert by themselves. |
| Each person's pages | The menu and home page follow the role. Managers get a team overview and a people list. HR, Finance and the MD get a dashboard by branch. |
| Branch limits | Branch HR sees only their branches in every list, dashboard, download and report. |
| HR who are also employees | They have their own payslips and leave with the same sign-in. |
| Excel | New columns: Role, Reports To, Team and Gender. HR, Finance and MD / Director are refused from a file. |

**Rules that changed**

- Managers no longer receive salary or bank figures from the server. Before, the server's employee list included them for
  anyone allowed to see the list, although no manager page showed them.
- Nobody can change their own salary, bank details, role or status, or mark their own salary as paid.
- The company always keeps at least one company HR who can sign in.
- TDS challans and the database storage figures are for company HR only.

## 7. Tests

| Check | Result |
|---|---|
| Type check and build | Pass |
| Unit tests | 136 pass, 0 fail |
| End-to-end tests | 14 suites, 965 checks pass, 0 fail. The new `roles` suite signs in as every kind of person and tries another branch's data |
| Real pages in a browser | Adding a department manager, a team lead, a technician and an MD, and the managers' pages: pass |

The end-to-end tests ran on a separate test database that is deleted afterwards. The real database was never touched.

## 8. Status

| Item | Status |
|---|---|
| Layerix-only app, two-step login fix, Excel import, backup and restore, first restore safety checks | On GitHub `main` and live |
| Hold or cancel in-progress payments from a backup | On GitHub `main` |
| People, roles and branches (section 6) | On GitHub `main`. The live branch and department names convert by themselves the first time HR opens Organisation or adds a person |
| Employees filling in their own details | Not built yet |
| `Employees.xlsx` (blank template) in the project folder | Kept out of git on purpose |

## 9. To do on Vercel (owner)

Under Settings → Environment Variables → Production:

1. **Add** `CRON_SECRET` (a long random value) and `COMPANY_KEYS=on`.
2. **Remove** `SIGNUP_OPEN`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `PLATFORM_ADMINS`. They are no longer used.
3. **Check** that `APP_URL` is `https://payroll.layerixnetworks.com`.
4. **Check** that the domain in `MAIL_FROM` is verified in Resend.
5. **Redeploy** so the changes take effect.

Then, in the app, turn on two-step login under **Security**. The backup and restore needs it.
