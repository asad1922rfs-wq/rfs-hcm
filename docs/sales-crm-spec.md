# Sales CRM, Projects & Invoicing — refined build spec for RFS HCM

Status: proposal, not yet built. Replaces the generic "Master Development Prompt" with a spec fitted to this
codebase and to how Red Feather Solutions actually sells (Front Sales + Freelance, clients in the UK, US and EU).

---

## 0. Ground rules (read first)

1. **One app, one database.** The CRM is a new section of RFS HCM (Next.js 15 App Router, Prisma 6 + MariaDB,
   server actions, `src/server/services/*` for all logic, `src/core/*` for pure calculations with unit tests).
2. **Nothing existing breaks.** The Sales page (`SaleEntry`, Front Sales / Freelance, month lock, Excel export),
   payroll, attendance, loans and reports keep working exactly as today. New tables only; existing tables get at
   most new nullable columns.
3. **Reuse, don't duplicate:**
   | Need | Reuse |
   |---|---|
   | People / salespeople / project team | `Employee` (+ `isSales`), never a second staff table |
   | Login, roles, scopes | `Role.permissions` grants `perm:scope` (self / team / department / all), `requirePagePermission`, `assertPermission` |
   | Audit trail | existing `AuditLog` via `recordAudit` — no separate CRM audit table |
   | Exchange rates | `src/server/services/fx.ts` (live rate, snapshot per record, manual override) |
   | PDF | `@react-pdf/renderer` (already renders payslips) |
   | Excel / CSV | `exceljs` helpers in `reports.ts`; CSV/XLSX import pattern from employee import |
   | Files (attachments, logo) | `STORAGE_DIR` storage used by employee documents and company branding |
   | Company name, address, logo | `Company` + branding settings |
   | Sensitive fields (bank account, IBAN) | `encryptField` / `decryptField` (as for employee bank accounts) |
   | Charts | `recharts`, same style as the Sales page |
4. **Every rule is enforced on the server.** Hiding a button is never the security.
5. **Money:** `Decimal(14,2)` in the database, integer-cents or `Decimal` arithmetic in code, no float sums.
   Currencies **USD, GBP and EUR** (EUR clients exist today, e.g. Blinq care). Amounts are stored in the record's
   own currency; converted figures are reporting-only and always labelled with the rate and its date.

---

## 1. Roles (built on the existing grant system)

New permissions (each with the scopes shown). "self" = records they own or are assigned to; "team" = their
reports' records too; "all" = everything.

| Permission | Scopes | Meaning |
|---|---|---|
| `crm.lead.read` / `crm.lead.manage` | self, team, all | Leads |
| `crm.client.read` / `crm.client.manage` | self, team, all | Companies & contacts |
| `crm.deal.read` / `crm.deal.manage` | self, team, all | Deals & pipeline |
| `project.read` / `project.manage` | self, team, all | Projects, tasks, milestones |
| `invoice.read` / `invoice.manage` | all | Create, issue, send, cancel invoices |
| `payment.record` | all | Record and reverse payments |
| `crm.settings` | all | Pipeline, sources, tax rates, numbering, bank details, email template |

Default roles (Super Admin can change them on Roles & permissions):

| Role | Gets |
|---|---|
| **Marketing** | leads: own + create; clients: read |
| **Sales Executive** (any employee ticked *Sales employee*) | own leads, own deals, own activities, clients they work with, existing Sales page (own) |
| **Sales Manager** | all leads/deals, assign, pipeline, sales reports |
| **Project Manager** | own projects, assign team, tasks, progress |
| **Finance** (existing role) | invoices, payments, bank details read, financial reports |
| **Employee** | tasks assigned to them on projects |
| **Super Admin** | everything, settings, bank details edit |

Bank details: only `crm.settings:all` can edit; shown decrypted only on the invoice/PDF and to Finance.

---

## 2. Data model (new tables)

```
CrmCompany      id, name, website, country, industry, address, billingAddress, taxNumber,
                currency (USD|GBP|EUR), paymentTermsDays, ownerEmployeeId, notes, archivedAt
CrmContact      id, companyId?, name, email, phone, role, isPrimary
CrmLead         id, code (L-2026-0001), name, companyName, email, phone, country, city, website,
                source, service, budget, currency, ownerEmployeeId, status, priority, nextFollowUpAt,
                lostReason, convertedDealId, createdById
CrmDeal         id, code (D-…), title, companyId, contactId?, leadId?, stage, value, currency,
                probability, expectedCloseDate, ownerEmployeeId, services, description,
                wonAt, lostAt, lostReason
CrmActivity     id, type (CALL|EMAIL|MEETING|WHATSAPP|NOTE|FOLLOW_UP|PROPOSAL), subject, body,
                dueAt, doneAt, assigneeEmployeeId, leadId?/dealId?/companyId?/projectId?, createdById
Project         id, code (P-…), name, companyId, dealId?, description, contractValue, currency,
                managerEmployeeId, status, startDate, deadline, progress, paymentTerms
ProjectMember   projectId, employeeId, role            (unique pair)
ProjectTask     id, projectId, milestoneId?, title, assigneeEmployeeId?, status, dueDate, doneAt
ProjectMilestone id, projectId, title, amount?, dueDate, doneAt   (amount → can be invoiced)
Attachment      id, entityType, entityId, fileName, path, size, uploadedById   (one table for all)
Invoice         id, number (unique, never reused), companyId, contactId?, dealId?, projectId?,
                currency, issueDate, dueDate, status, subtotal, discountTotal, taxTotal, total,
                amountPaid, notes, terms, issuedAt, sentAt, cancelledAt, cancelReason,
                creditNoteForId? (credit notes are invoices with negative totals), pdfPath, snapshot JSON
InvoiceLine     id, invoiceId, description, quantity, unitPrice, discount, taxRateId?, taxAmount, lineTotal
TaxRate         id, name ("UK VAT 20%"), rate, country?, active
Payment         id, invoiceId, date, amount, currency (= invoice currency), method
                (BANK|WISE|PAYPAL|STRIPE|OTHER), reference (unique per method), feeAmount, notes,
                recordedById, reversedAt, saleEntryId?
EmailLog        id, invoiceId?, to, cc, bcc, subject, status, providerId, error, sentById, sentAt
CrmSetting      key/value JSON: invoice prefix & next number per year, default terms, bank accounts
                (encrypted), email template, lead sources, deal stages
Notification    id, userId, type, title, link, readAt, createdAt     (persisted; bell shows these too)
FxRate          id, currency, rateToUsd, date, source            (rates used for reports, kept)
```

Pipeline stages are data (`CrmSetting`), so they can be renamed later without a migration.

---

## 3. Features by module

### Leads (Marketing + Sales)
- Add / edit / view / archive; search; filters (status, source, owner, date, country).
- Statuses: New → Contacted → Qualified → Converted | Lost (reason required).
- Duplicate guard: same email, or same phone, or same company + name → warn and link to the existing lead/client.
- Import from CSV/XLSX with preview, per-row errors and duplicate report (pattern: employee import). Export.
- Assign / reassign owner (manager). Timeline of activities and notes.
- **Convert** a qualified lead → creates/links Company + Contact + Deal in one transaction.

### Clients (Companies & Contacts)
- One company page with tabs: contacts, leads, deals, projects, invoices, payments, activity, notes, files,
  plus totals: billed, paid, outstanding — **per currency**.

### Pipeline & Deals
- Kanban board (drag and drop, `@dnd-kit`), stages: Discovery → Proposal sent → Negotiation → Won | Lost.
  (Lead statuses and deal stages are separate on purpose — the original prompt mixed them.)
- Card: title, client, value + currency, owner, expected close, days in stage.
- Column totals per currency + weighted value (value × probability).
- Lost requires a reason. Won → "Create project" and/or "Create invoice".

### Activities & follow-ups
- Calls, emails, meetings, WhatsApp, notes, proposals, follow-ups; due date, assignee, done.
- "My day" list: today, overdue, upcoming. Bell notifications for due / overdue follow-ups.

### Projects
- Created from a won deal (copies client, value, currency) or by hand.
- Team from existing employees; tasks with assignee and due date; milestones (a milestone with an amount can
  be turned into an invoice line); progress = done tasks / milestones; status; files; comments; timeline;
  related invoices and payments.

### Invoices (Finance) — top priority
- Draft → Issued (number assigned, financial content frozen, PDF stored) → Sent → Partially paid → Paid;
  Overdue is computed from due date + balance; Cancelled / Void with reason.
- Numbering: `RFS-2026-0001`, per-year sequence, allocated inside a DB transaction with a row lock, never reused
  (a cancelled number stays cancelled).
- Correcting an issued invoice = **credit note** (full or partial) and, if needed, a new invoice. Never edit
  an issued invoice in place. Duplicate invoice = new draft.
- Lines: description, qty, unit price, discount, tax rate. Tax is per line from `TaxRate` (e.g. UK VAT 20%,
  0% / exempt for US and EU clients) — never assumed from the country.
- One currency per invoice (USD, GBP or EUR); no conversion on the invoice itself.
- PDF: A4, company logo, legal name, address, registration and VAT numbers (only those the admin entered),
  client block, line table, totals, bank details for that currency's account, payment reference = invoice
  number, footer. Preview in the browser before issuing.
- Email: send from the app with the PDF attached, editable subject / message, CC / BCC, log of every send.

### Payments (Finance)
- Full, partial, multiple per invoice; method, reference, date, fee. Duplicate guard on method + reference.
- Balance and status recalculate after every payment; reversal instead of delete.
- Receipt PDF.
- **Bridge to the existing Sales page:** recording a payment creates (or updates) the matching `SaleEntry`
  as *Received* for the deal owner, in the invoice currency, with the live/manual USD rate — so sales staff and
  the month-end sales report never need double entry. Payment reversal reverses that entry. Sales entered by
  hand on the Sales page keep working as today.

### Reports & dashboard
- CRM dashboard: leads (new / qualified), active deals, won / lost, pipeline value, revenue this period,
  projects active, invoices pending / paid / overdue, outstanding — with period filter (today, week, month,
  last month, quarter, year, custom).
- Charts: monthly revenue, conversion rate (lead → deal → won), leads by source, deals by stage, revenue by
  currency, performance by salesperson.
- Reports (Excel + PDF): revenue by client / project / salesperson / currency, aged receivables
  (0-30, 31-60, 61-90, 90+), payments collected, won/lost with reasons, forecast (weighted pipeline).
- Totals are shown **per currency**; a "consolidated in USD" toggle uses stored rates and says which.

### Notifications (persisted, in the existing bell)
Lead assigned, deal won / lost, follow-up due / overdue, project assigned, project deadline in 3 days,
invoice issued / sent, payment recorded, invoice overdue.

---

## 4. Releases (each one shippable, each one tested before the next)

| # | Release | Contents | Size |
|---|---|---|---|
| 0 | Foundation | Fix GitHub auto-deploy; fix local test runner (vitest); persisted notifications; permissions + roles above; settings page skeleton; email sending (SMTP) | S |
| 1 | **Clients + Invoices + Payments** | Companies, contacts, invoice drafts → issue → PDF → email, credit notes, payments, Sales-page bridge, receivables report | L |
| 2 | Leads + Pipeline | Leads with import / duplicates / convert, deals Kanban, activities & follow-ups, CRM dashboard | L |
| 3 | Projects | Projects from won deals, team, tasks, milestones → invoice, timeline, files | M |
| 4 | Analytics | Full reports, forecast, consolidated FX reporting, PDF exports | M |

After each release: unit tests for every calculation (totals, tax, balance, status, numbering), permission tests
per role, a regression pass on Sales / Payroll / Attendance, and a production check after deploy.

---

## 5. Information needed from the business before Release 1 goes live

1. Legal company name, registered address, company registration number (if any), VAT number (if registered).
2. Which currencies get which bank account: account name, bank, account number / sort code, IBAN, SWIFT/BIC,
   and for USD / EUR the receiving account (Wise / Payoneer details).
3. Logo file (or confirm the one already in Company settings) and brand colours.
4. Invoice number format and starting number; default payment terms (e.g. 7 / 14 / 30 days).
5. Tax rules actually used: is the company VAT-registered in the UK? Which clients get VAT?
6. A sending mailbox for invoices (e.g. accounts@ / billing@ on the company domain) — SMTP host, user, password.
7. Who gets which role (Marketing, Sales Manager, Project Manager, Finance).

No invoice is issued with placeholder company or bank details: issuing is blocked until 1–3 are filled in.
