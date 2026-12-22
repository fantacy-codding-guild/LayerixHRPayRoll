# Mayura vs the market: differences and unique selling points

Written for: the founder, to decide positioning and price. December 2026.

**Note on prices.** Competitor prices below come from public listings and comparison sites, and they disagree with
each other. Treat them as rough ranges. Ask each vendor for a quote before you set your own price. All add 18% GST.

## 1. Who you compete with

| Product | Best known for | Indicative price (before GST) |
|---|---|---|
| **greytHR** | The default choice for Indian SMBs; strong statutory compliance | Free up to about 25 employees. Paid plans: ₹3,495 (Essential) or ₹5,495 (Growth) a month for 50 employees, then ₹45 or ₹85 per extra employee (their pricing page, December 2026) |
| **Keka** | Modern HR suite: performance, hiring, payroll | Roughly ₹7,000 to ₹10,000 a month for up to 100 employees (sources disagree) |
| **Zoho Payroll** | Cheap, tied into Zoho Books and the Zoho suite | Free for very small teams. Paid plans from about ₹1,000 a month per organisation, or about ₹33 per employee |
| **RazorpayX Payroll** | Payroll plus actual salary payment from a Razorpay current account | From about ₹2,500 to ₹3,500 a month for up to about 20 employees |
| Others: Darwinbox, HROne, sumHR, factoHR, Pocket HRMS | Enterprise (Darwinbox) or regional mid-market | Quote-based |

## 2. Where Mayura is the same as everyone

Every serious Indian payroll product covers these, and Mayura does too:
- PF, ESIC, professional tax and TDS on payslips;
- leave and attendance;
- employee self-service with payslip downloads;
- expense claims;
- the statutory reports.

These are table stakes: they are why a customer can switch to you, not why they will.

## 3. Where Mayura is different: the unique selling points

These are built, and the end-to-end tests cover them (see `docs/TEST-REPORT.md`).

1. **"Your documents stay in your own storage."** A company can keep every employee file and receipt in its **own**
   SharePoint, Synology / QNAP NAS or S3 bucket. Mayura reads and writes there but never keeps a copy. The usual
   products keep all files in their own cloud. This matters to companies that worry about where employee Aadhaar,
   PAN and bank documents sit.
2. **Salary and reimbursements on separate tracks, never paid twice.** A payables ledger keeps salary and claims
   apart. Reimbursements have their own payout days (for example the 5th and the 20th), and paid, pending and
   cancelled are always separate. Ordinary payroll tools pay claims inside salary or by hand in a spreadsheet, which
   is where double payments happen.
3. **Branch HR to Finance hand-off, built in.**
   - Branch HR prepares payroll.
   - A pre-payroll check blocks publishing on a duplicate Emp ID, net pay below zero, or more leave and absent days
     than working days. It warns about missing bank details, UAN, ESIC number or PAN, unmarked attendance and pending
     leave. It does not check minimum wage.
   - Finance confirms or sends it back with a reason.
   - Payments then need **two different people** and a two-step login code.

   Multi-branch companies usually run this over email and Excel.
4. **Bank-grade security for a small-company price.**
   - PAN and bank numbers are encrypted. A separate key for each company works only after `COMPANY_KEYS` is switched on.
   - Two-step login can be made required for HR and Finance.
   - The audit log is never deleted.
   - Legal hold, full data export and a 30-day deletion with a cancel window.
   - Errors are reported by reference code, never with personal data.

   Lead with this when you sell to finance heads and auditors.
5. **Built for how small Indian companies really work.**
   - Managers and team leaders, not only HR, can set GPS check-in sites and radius. A 15-person company with no
     branches still works.
   - Professional tax follows each **branch's state**, which matters for companies spread across states.
   - Pay can be **weekly or every 15 days** as well as monthly, which suits factories, retail and contract staff.
   - Biometric punch machines plug in through a simple per-company key.
6. **Run it in your own cloud or office.** Mayura ships as a Docker image with Kubernetes files. A company with strict
   data rules can run its own copy. The big names are cloud-only.

**One-line pitch:** *"Mayura: payroll and HR for growing Indian companies, with two-person payments, your
documents in your own storage, and salary and reimbursements that never get mixed up."*

## 4. Where Mayura is behind (be honest with yourself)

| Gap | Effect | Suggested fix |
|---|---|---|
| No phone app yet (the server side for it is ready) | Employees use the mobile browser | Build the Android app first. Most Indian staff use Android |
| No subscription billing yet (feature 7.7) | You can't charge online | Needs your gateway, prices and GSTIN |
| No accounting link (Tally, Zoho Books) | Finance re-types totals | A Tally XML export for salary journals: high value, small job |
| No direct filing to the EPFO, ESIC or TRACES portals | Customers upload the generated files by hand | Fine for launch. Most small-company tools do the same |
| No performance reviews or hiring module | You lose deals that want a full HR suite | Stay focused on payroll and money; don't chase Keka on features |
| Unknown brand, no reviews yet | Slower trust | Beta customers, case studies, then reviews on G2 and Capterra |

## 5. Suggested positioning and price (for you to decide)

- **Target:** companies with 15 to 300 people, several branches or sites, and a separate finance person. For
  example: distributors, clinics, schools, retail chains, IT services, small factories.
- **Avoid:** fighting greytHR and Zoho on price for 5-person companies, or Keka and Darwinbox on HR features.
- **A price shape to test:**
  - free up to 10 employees (gets you in the door);
  - then about **₹40 to ₹60 per employee a month**, with a minimum of about ₹1,500;
  - "own storage" and "two-person payments" in every plan;
  - self-hosting as a yearly licence.

  This is a hypothesis: confirm it with your first 3 to 5 beta customers.

## Sources

- [G2: Zoho Payroll vs greytHR vs Keka](https://www.g2.com/compare/zoho-payroll-vs-greythr-vs-keka)
- [greytHR price calculator](https://www.greythr.com/pricing-calculator/)
- [Keka vs greytHR pricing comparison (hrstacks)](https://www.hrstacks.com/compare/keka-vs-greythr-detailed-comparison/)
- [Payroll software prices in India (HROne)](https://hrone.cloud/blog/payroll-software-price-in-india/)
- [echai.ventures: Zoho Payroll vs greytHR](https://echai.ventures/explore/compare/zoho-payroll-vs-greythr)
- [RazorpayX Payroll pricing](https://razorpay.com/payroll/pricing)
- [RazorpayX Payroll plans (docs)](https://razorpay.com/docs/payroll/plans/)
