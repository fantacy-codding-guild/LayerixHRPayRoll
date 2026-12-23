# Layerix HR & Payroll: setup and user guide

Layerix HR & Payroll runs HR, payroll, attendance, expenses and payments for Layerix. It is a standalone install for
Layerix only: one company, no public signup.

- **Part A** is for the person who installs and runs the server.
- **Part B** is for Layerix's HR, Finance, managers and employees: how to use it, day by day.

Words used here: *Company administrator* = Layerix's main HR person, with company-wide access.

---

# Part A: Setting up the server

## A1. What you need

| Item | Why | Free option to start |
|---|---|---|
| A server that runs Docker or Node.js 24 | Runs the app | Any small VPS (2 vCPU, 4 GB) |
| MongoDB (replica set) | Stores everything | MongoDB Atlas M0 for **testing only**. Live payroll needs a paid tier with backups |
| A domain name and HTTPS | People sign in over the internet | Cloudflare in front of the server gives free HTTPS |
| An email-sending service (Resend) | Sign-in codes, payslip notices, approvals | Resend free plan: 3,000 emails a month, 100 a day |
| Firebase (FCM) service account | Push notifications to the mobile app | Free |
| A chat webhook (Slack, Teams or Google Chat) | Error alerts to you | Free |

## A2. First install (about 30 minutes)

1. **Get the code** on the server: `git clone <your repository>` then `cd` into it.
2. **Make the secrets.** Run this three times and keep each output in a password manager:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   Use them for `JWT_SECRET`, `OTP_SECRET` and `DATA_KEY`. **Losing `DATA_KEY` means losing every PAN and bank
   number.** Keep two copies in two places, never in the database or in git.
3. **Create the settings file** `prod.env` from `.env.example`. Fill in at least:
   `MONGODB_URI`, `JWT_SECRET`, `OTP_SECRET`, `DATA_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL`, `CRON_SECRET`,
   `COMPANY_KEYS=on`, `ALERT_WEBHOOK_URL`.
4. **Build and start:**
   ```bash
   docker build -t layerix --build-arg APP_VERSION=$(git describe --tags --always) .
   docker run -d --restart unless-stopped -p 3000:3000 --env-file prod.env layerix
   ```
   Without Docker: `npm ci && npx next build && npx next start -p 3000`.
5. **Check it:** open `https://<your domain>/api/health`. It should say `"ok":true,"db":"up"`.
6. **Schedule the three jobs** (see `docs/runbooks.md` section 5). Each is a `POST` with the header
   `Authorization: Bearer <CRON_SECRET>`:
   - every hour: `/api/cron/payouts`;
   - every day: `/api/cron/escalate` and `/api/cron/cleanup`.

   Kubernetes users get all of these from `deploy/k8s/layerix.yaml`.
7. **Set up Layerix:** on the empty database, open `/signup` once and enter Layerix's company details and the first HR
   administrator. After that setup is closed for good. Sign in, then turn on two-step login under *Security*.

## A3. Before the first real payroll

- Move the database to a paid tier with continuous backup, then do the restore drill in `docs/runbooks.md` section 1.
- Have a CA confirm PF, ESIC, professional tax, LWF and TDS settings.
- Run one month alongside the old payroll method and compare every payslip before anything is paid.

## A4. Day-to-day running

Everything is in `docs/runbooks.md`:
- backups and restore;
- rotating keys;
- incidents and the error reference codes;
- the schedulers;
- releases.

---

# Part B: User guide

## B1. Getting started (company administrator, first day)

1. **First-time setup** (once, on a new install): open `/signup`, enter Layerix's company details, your name and work
   email, then type the 6-digit code from your email.
2. **Turn on two-step login.** Go to *Security* and scan the QR code with Google Authenticator or Microsoft
   Authenticator. Save the 10 recovery codes on paper. Two-step login is needed to release payments and download
   full backups.
3. **Company details** (*HR → Company details*): legal name, address, PF / ESIC / PT numbers. Upload your logo and
   pick your colour. They appear on payslips and emails.
4. **Organisation** (*HR → Organisation and roles*): add branches (each with its **state**; professional tax follows
   the branch's state), departments and teams. This is the only list of them. Heads can wait: choose them here later, or
   say so when you add the person.
5. **Settings** (*HR → Settings*):
   - weekly off and holidays;
   - leave types;
   - **salary structure**: how a monthly gross splits into Basic, HRA, travel and special allowance (it starts with
     the approved sheet: 40%, 40% of Basic, 22%, the rest), and what PF and ESIC are worked on;
   - extra salary components;
   - automatic PT, TDS and LWF;
   - minimum wage;
   - whether Finance must confirm payroll.
6. **Add people** (*HR → Employees → Add employee*). Start with **Who is this person?**; the table below shows what
   each choice gives them. Only the name, email, employee ID and joining date are needed at first. PAN and bank account
   can wait until before their first salary. Each person gets an email to set their password. For the salary, type one
   amount (the gross, the take-home or the CTC) and the four parts are worked out. Never type the take-home as Basic.
7. **Many people at once:** import from Excel (*Employees → Import*). The *Role* column makes someone a team lead,
   department manager or branch manager, and *Reports To* takes their manager's email or employee ID. HR, Finance and
   MD / Director can't come from a file, because they reach salaries or payments: add those one at a time. For pay, fill
   *Monthly Gross* only; the template's *Salary calculator* sheet shows the split, deductions and CTC for any amount.
8. **Optional:**
   - *Document storage*: keep employee files in your own SharePoint, NAS or S3 bucket instead of Layerix storage.
   - *Check-in locations and devices*: GPS check-in sites and biometric machines.
   - *Approval rules*: who approves leave and claims, and above which amount.

### Who is this person?

| Choice | Looks after | Sees salaries | Works from |
|---|---|---|---|
| Employee | Themselves | Their own | Own pages |
| Team lead | One team | No | Own pages + *My team* |
| Department manager | One department | No | Own pages + *My team* |
| Branch manager | One or more branches (the main branch's head: all) | No | Own pages + *My team* |
| Branch HR | HR and payroll for the chosen branches | In those branches | HR pages, those branches only |
| Company HR | Everything | Yes | HR pages |
| Finance | Payments, payout calendar, statutory reports | Totals only | Payments and reports |
| MD / Director | Sees everything, changes nothing | Yes | Dashboard by branch |

- For a team lead or a manager you can tick *May also see their people's gross salary*.
- Company HR, Finance and MD / Director can be a **login only** (not on the payroll), or an employee with their own
  payslips and leave. To change a login into an employee: *Admin accounts → Add employee details*.
- To change someone later, open them under *Employees* and choose again. Nobody can change their own role, salary or
  status, and the company always keeps at least one company HR.
- **Adding a manager from the Organisation page:** in any *head* or *lead* list choose **+ Add a new person**.

### How a salary is worked out

| Line | Rule (approved salary sheet) |
|---|---|
| Basic | 40% of the monthly gross |
| HRA | 40% of Basic |
| Travel allowance | 22% of the gross |
| Special allowance | The rest (22%) |
| PF, employee and employer | 12% of Basic each, at most Rs 3,000 (Basic counted up to Rs 25,000) |
| ESIC | Employee 0.75% and employer 3.25% of the gross, when the gross is Rs 21,000 or less; rounded up to the next rupee |
| PF admin charges | 1% of Basic, paid by the company |
| Professional tax | From the branch's state, when it is switched on in *Settings → Payroll options* |
| Take-home | Gross less PF, ESIC and professional tax (and income tax, loans or advances, if any) |
| CTC | Gross plus the employer's PF, ESIC and admin charges |

- *Settings → Salary structure* changes the percentages, and can add gratuity, annual bonus and insurance to the CTC.
- **Ask the auditor to confirm one point in writing.** The labour code, in force since 21 November 2025, counts at least
  half of the pay as wages for PF and ESIC. With Basic at 40% of the gross, that gives a higher PF than the sheet. If it
  applies to you, choose *Labour-code wages for both* on the same page.
- Everyone can download their own salary breakup (monthly and annual) from *My profile*; HR downloads it from the
  employee's page.

## B2. Every month: payroll

| Step | Who | Where |
|---|---|---|
| 1. Check attendance and leave are complete | HR / managers | *Attendance*, *Leave and holidays* |
| 2. Run the pre-payroll check and fix what it flags (missing bank details, salary under minimum wage, and so on) | HR | *Payroll* |
| 3. Generate payslips for the month or pay period | HR | *Payroll* |
| 4. Submit to Finance (if your company uses Finance confirmation) | Branch HR | *Payroll* |
| 5. Confirm, or return with a reason | Finance | *Finance review* |
| 6. Payslips are published; employees get an email and a push notice | automatic | |
| 7. Make the bank file, upload it to your bank, then upload the bank's result file | Finance | *Payments*, *Bank file formats* |
| 8. Mark paid (needs two-step login; the person who made the batch can't mark it paid) | a second Finance person | *Payments* |
| 9. Statutory reports: PF ECR, ESIC, PT, TDS 24Q data | HR / Finance | *Statutory reports* |
| 10. Lock the month. A locked month can't be changed; corrections go into next month as arrears | HR administrator | *Payroll* |

**Someone forgot to mark attendance?** An unmarked working day counts as loss of pay. In *Attendance*, choose the month,
click the person and press **Mark missed days**: all their unmarked working days are ticked, so untick any day they were
away, give a reason and save. Weekly offs, holidays, leave and days before they joined are left out, and a day they marked
themselves is never changed (click a single day to correct it). If the payslips are already prepared, press
**Sync attendance** on the Payroll page. HR can't do this for themselves, or in a locked month. The employee can also ask
for it themselves (see B4), and *Attendance > One day, everyone* marks all people for one day.

Reimbursements are paid apart from salary, on their own dates (for example the 5th and the 20th). Layerix tracks what
is pending and what is already paid, so nothing is paid twice.

## B3. Managers and team leaders

Anyone who manages people has two accounts on one login: **My account** (own attendance, leave and payslips) and
**Manager account** (their people). The **Switch to** button is at the top of the menu, and on a phone at the top of the
page. Someone who manages nobody doesn't have the button.

- **Team overview:** who is in today, who hasn't marked attendance, who is on leave and what waits for you.
- **People:** everyone in your team, department or branch, without salaries.
- **Approvals:** leave, expense claims and help-desk requests from your team arrive under *Approvals*. You can
  approve part of a claim line (₹800 of ₹1,000, for example).
- **Away?** Under *Away? Hand off approvals* you can name someone to approve for you while you're out.
- **Team attendance:** *One day, everyone* lists your people with buttons for Present, Absent, Half day, Work from home and
  Client site, for today and the last 7 days (HR sets the number). Press a button again to take a mark back. You can't
  change a day the person marked themselves. *Whole month* shows one person's calendar.
- **Team leave:** approve or reject leave, see how many days each person has left, and every leave of the year.
- **Attendance requests** for older days arrive under *Approvals*. Approving one marks the days.
- **Team spend** shows only your own people.
- **Check-in locations:** you can add your team's office or site, with a radius, so the team can check in by GPS.

## B4. Employees

- **Payslips:** download any month as a PDF.
- **Attendance:** check in and out from the phone or browser (GPS, if your company uses it; you agree to the location
  notice first and can withdraw it). Forgot a day? Mark the last 2 days yourself (HR sets the number). For older days, up to
  90 days back, open the month and press **Ask my manager to mark them**: choose the days, give a reason and send. They are
  marked when your reporting person approves.
- **Leave:** apply, see your balance and the holiday list.
- **Expense claims:** add receipts (photo or PDF). Fuel and travel amounts the system calculates can't be edited.
- **Tax declaration:** choose old or new regime and declare investments, so TDS is right.
- **Loans and advances**, **My documents**, **Help desk** and **My profile**: the last one keeps your bank details,
  which are only shown masked.

## B5. Security, in plain words

- Each company's PAN and bank numbers are encrypted with that company's own key.
- Every change a person makes is written to the *Audit log*, which is never deleted.
- Payments need two different people and a two-step login code.
- The company administrator can make two-step login required for everyone who can reach salaries or payments
  (*HR → Company details*).
- The administrator can download all the company's data in one file at any time.

## B6. Getting help

If you see an error message with a **ref code** (for example "Server error (ref K7Q2MX)"), send that code to support.
It points straight to what went wrong, without anyone needing your data.
