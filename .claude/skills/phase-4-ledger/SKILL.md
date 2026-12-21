---
name: phase-4-ledger
description: Use when building or changing the Payable ledger, payout calendar, pay groups, bank templates, bank response import or settled-till view.
---

# Phase 4: payables ledger rules

Build order: 4a ledger, 4b calendar and pay groups and reminders, 4c bank templates and file download, 4d response import and release, 4e settled-till view. Do not start a step before the previous one passes its check.

## Ledger
- Approved expenses, loans, advances and salary create a `Payable` at the final approval step. Use the approved amount, not the claimed amount.
- Status flow: approved, batched, released, paid. Side states: failed, held, cancelled.
- Only `approved` lines can be batched. Batching moves lines to `batched` inside one MongoDB transaction. Two users batching the same line: one succeeds.
- A `paid` line can never join another batch, even through the API.

## Control
- The person who prepares a batch cannot release it. Releasing needs `payment.release`.
- Settle by uploading the bank's response file. Match by `lineRef`, else by account plus amount. Store the UTR per line.
- Manual "mark paid" needs a reason and a second approver.
- Failed lines return to `approved` with a reason. Unmatched lines go to a manual list.

## Bank files
- Never hardcode a bank's format. Use `BankTemplate` with user-mapped columns.
- Filled files download through an authenticated link that expires. Never email account numbers or attach the file.
- Support modes NEFT, IMPS, RTGS, UPI and cheque as a field on the line.

## Pay groups and reminders
- Frequencies: weekly (weekday), every 15 days, monthly (salary day), each with a lag in days.
- Items approved before the cut-off join the next payout of their group.
- Reminders go to HR and Finance with totals and a link only.

## Settled-till view
- A from–to range shows four buckets: paid, pending, upcoming, in approval. They must add up to all approved items in the range.
- Show failed lines and a per-batch reconciliation.

## Done when
All 7 acceptance checks in `layerix-master-plan-status-and-feature-map.md` section 6.4 pass.
