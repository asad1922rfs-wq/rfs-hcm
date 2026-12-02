import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { recordAudit } from "@/server/audit";
import { AppError, ForbiddenError, NotFoundError } from "@/server/errors";
import { assertPermission, can, type Actor } from "@/server/auth/session";
import { assertOwner, ownerIds } from "@/server/auth/owner-scope";
import { resolveScope } from "@/server/auth/permissions";
import {
  ACTIVITY_LABEL, conversion, DEAL_STAGE_LABEL, emailKey, LEAD_SOURCES, LEAD_STATUSES, OPEN_STAGES, phoneKey, STAGE_PROBABILITY, weighted,
  type ActivityType, type DealStage, type LeadStatus, type Priority,
} from "@/core/crm/crm";
import { round2, SALE_CURRENCIES, type SaleCurrency } from "@/core/sales/tracking";
import { balanceOf } from "@/core/invoices/calc";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";

// Leads → deals (pipeline) → won (project / invoice), with activities and follow-ups on every record.
// Visibility follows the grants: "self" = records the employee owns (or created), "team" = their reports' too, "all".

const d0 = (iso: string) => new Date(`${iso}T00:00:00Z`);
const num = (v: Prisma.Decimal | number | null | undefined) => (v == null ? 0 : Number(v));
const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);
const isoOrNull = (d: Date | null) => (d ? toDateOnlyString(d) : null);

/** Next code like L-0007 / D-0012 / P-0003, row-locked so it is never handed out twice. */
export async function nextCode(tx: Prisma.TransactionClient, key: "L" | "D" | "P"): Promise<string> {
  await tx.$executeRaw`INSERT IGNORE INTO CrmCounter (\`key\`, \`next\`) VALUES (${key}, 1)`;
  const rows = await tx.$queryRaw<{ next: number }[]>`SELECT \`next\` FROM CrmCounter WHERE \`key\` = ${key} FOR UPDATE`;
  const n = Number(rows[0]?.next ?? 1);
  await tx.crmCounter.update({ where: { key }, data: { next: n + 1 } });
  return `${key}-${String(n).padStart(4, "0")}`;
}

async function visibleOwners(actor: Actor, perm: "crm.lead.read" | "crm.deal.read"): Promise<Prisma.CrmLeadWhereInput & Prisma.CrmDealWhereInput> {
  const ids = await ownerIds(actor, perm);
  if (ids === null) return {};
  return { OR: [{ ownerEmployeeId: { in: ids } }, { createdById: actor.userId }] };
}

/** Owner for a new or reassigned record: "self" managers always own their records; others may pick anyone in scope. */
async function ownerFor(actor: Actor, perm: "crm.lead.manage" | "crm.deal.manage", wanted: string | null | undefined): Promise<string | null> {
  const ids = await ownerIds(actor, perm);
  if (ids !== null && ids.length <= 1) return actor.employeeId;
  if (!wanted) return ids === null ? null : actor.employeeId;
  if (ids !== null && !ids.includes(wanted)) throw new ForbiddenError("You can only assign to yourself or your team.");
  const e = await db.employee.findUnique({ where: { id: wanted }, select: { id: true, status: true } });
  if (!e || e.status !== "ACTIVE") throw new AppError("Choose an active employee.");
  return e.id;
}

/** Employees a record can be assigned to, within the actor's scope. */
export async function assignableEmployees(actor: Actor, perm: "crm.lead.manage" | "crm.deal.manage" | "project.manage") {
  const ids = await ownerIds(actor, perm).catch(() => [] as string[]);
  return db.employee.findMany({
    where: { status: "ACTIVE", ...(ids === null ? {} : { id: { in: ids } }) },
    orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, isSales: true },
  });
}

// ───────────── Leads ─────────────

export type LeadInput = {
  name: string; companyName?: string | null; email?: string | null; phone?: string | null; country?: string | null; city?: string | null;
  website?: string | null; source: string; service?: string | null; budget?: number | null; currency: SaleCurrency; ownerEmployeeId?: string | null;
  status: LeadStatus; priority: Priority; notes?: string | null; nextFollowUpAt?: string | null; lostReason?: string | null;
};

function leadData(i: LeadInput) {
  if (!i.name.trim()) throw new AppError("Enter the lead's name.");
  if (i.status === "CONVERTED") throw new AppError("Use “Convert to deal” to convert a lead.");
  if (i.status === "LOST" && !i.lostReason?.trim()) throw new AppError("Give the reason the lead was lost.");
  if (i.budget != null && (!(i.budget >= 0) || i.budget > 100_000_000)) throw new AppError("Check the budget.");
  return {
    name: i.name.trim().slice(0, 160), companyName: clean(i.companyName, 200), email: clean(i.email, 160)?.toLowerCase() ?? null, phone: clean(i.phone, 40),
    country: clean(i.country, 80), city: clean(i.city, 80), website: clean(i.website, 200), source: (LEAD_SOURCES as readonly string[]).includes(i.source) ? i.source : "Other",
    service: clean(i.service, 200), budget: i.budget ?? null, currency: i.currency, status: i.status, priority: i.priority, notes: clean(i.notes, 10_000),
    nextFollowUpAt: i.nextFollowUpAt ? d0(i.nextFollowUpAt) : null, lostReason: i.status === "LOST" ? clean(i.lostReason, 500) : null,
  };
}

/** Existing leads or clients with the same email or phone (or the same company name), for the duplicate warning. */
export async function findDuplicates(input: { email?: string | null; phone?: string | null; companyName?: string | null }, exceptLeadId?: string) {
  const email = emailKey(input.email);
  const phone = phoneKey(input.phone);
  const company = input.companyName?.trim() || null;
  if (!email && !phone && !company) return [];
  const leads = await db.crmLead.findMany({
    where: { NOT: exceptLeadId ? { id: exceptLeadId } : undefined, OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone: { contains: phone.slice(-7) } }] : []), ...(company ? [{ companyName: company }] : [])] },
    select: { id: true, code: true, name: true, email: true, phone: true, companyName: true },
    take: 20,
  });
  const hits = leads.filter((l) => (email && emailKey(l.email) === email) || (phone && phoneKey(l.phone) === phone) || (company && l.companyName === company));
  const clients = await db.client.findMany({
    where: { OR: [...(email ? [{ email }] : []), ...(company ? [{ name: company }] : [])] },
    select: { id: true, name: true },
    take: 5,
  });
  return [...hits.map((l) => ({ kind: "lead" as const, id: l.id, label: `${l.code} · ${l.name}${l.companyName ? ` (${l.companyName})` : ""}` })), ...clients.map((c) => ({ kind: "client" as const, id: c.id, label: `Client · ${c.name}` }))];
}

async function followUpActivity(tx: Prisma.TransactionClient, actor: Actor, lead: { id: string; name: string; ownerEmployeeId: string | null; nextFollowUpAt: Date | null }) {
  if (!lead.nextFollowUpAt) return;
  const open = await tx.crmActivity.findFirst({ where: { leadId: lead.id, type: "FOLLOW_UP", doneAt: null, dueAt: lead.nextFollowUpAt } });
  if (open) return;
  await tx.crmActivity.create({
    data: { type: "FOLLOW_UP", subject: `Follow up ${lead.name}`, dueAt: lead.nextFollowUpAt, assigneeEmployeeId: lead.ownerEmployeeId ?? actor.employeeId, leadId: lead.id, createdById: actor.userId },
  });
}

export async function saveLead(actor: Actor, id: string | null, input: LeadInput & { allowDuplicate?: boolean }) {
  assertPermission(actor, "crm.lead.manage", "self");
  const data = leadData(input);
  const before = id ? await db.crmLead.findUnique({ where: { id } }) : null;
  if (id && !before) throw new NotFoundError("Lead not found.");
  if (before) {
    await assertOwner(actor, "crm.lead.manage", before.ownerEmployeeId, before.createdById);
    if (before.status === "CONVERTED") throw new AppError("This lead is converted; work on its deal instead.");
  }
  if (!input.allowDuplicate) {
    const dups = await findDuplicates(data, id ?? undefined);
    if (dups.length) throw new AppError(`Possible duplicate: ${dups.map((d) => d.label).join("; ")}. Tick “Save anyway” if it is a different person.`);
  }
  const owner = before && !input.ownerEmployeeId && resolveScope(actor.grants, "crm.lead.manage") === "self" ? before.ownerEmployeeId : await ownerFor(actor, "crm.lead.manage", input.ownerEmployeeId);
  const after = await db.$transaction(async (tx) => {
    const lead = before
      ? await tx.crmLead.update({ where: { id: before.id }, data: { ...data, ownerEmployeeId: owner } })
      : await tx.crmLead.create({ data: { ...data, ownerEmployeeId: owner, code: await nextCode(tx, "L"), createdById: actor.userId } });
    await followUpActivity(tx, actor, lead);
    return lead;
  });
  await recordAudit({ actor, action: before ? "crm.lead.update" : "crm.lead.create", entityType: "CrmLead", entityId: after.id, before, after });
  return after;
}

export async function deleteLead(actor: Actor, id: string) {
  assertPermission(actor, "crm.lead.manage", "self");
  const before = await db.crmLead.findUnique({ where: { id }, include: { deals: { select: { id: true } } } });
  if (!before) throw new NotFoundError("Lead not found.");
  await assertOwner(actor, "crm.lead.manage", before.ownerEmployeeId, before.createdById);
  if (before.deals.length) throw new AppError("This lead has a deal; it cannot be deleted.");
  await db.crmLead.delete({ where: { id } });
  await recordAudit({ actor, action: "crm.lead.delete", entityType: "CrmLead", entityId: id, before });
}

export type LeadFilter = { q?: string; status?: LeadStatus; source?: string; ownerId?: string; view?: "open" | "all" };

export async function listLeads(actor: Actor, f: LeadFilter = {}) {
  assertPermission(actor, "crm.lead.read", "self");
  const scope = await visibleOwners(actor, "crm.lead.read");
  const rows = await db.crmLead.findMany({
    where: {
      AND: [
        scope,
        f.status ? { status: f.status } : f.view === "all" ? {} : { status: { in: ["NEW", "CONTACTED", "QUALIFIED"] } },
        f.source ? { source: f.source } : {},
        f.ownerId ? { ownerEmployeeId: f.ownerId } : {},
        f.q ? { OR: [{ name: { contains: f.q } }, { companyName: { contains: f.q } }, { email: { contains: f.q } }, { phone: { contains: f.q } }, { code: { contains: f.q } }] } : {},
      ],
    },
    include: { owner: { select: { fullName: true } } },
    orderBy: [{ createdAt: "desc" }],
    take: 1000,
  });
  return rows.map((l) => ({ ...l, budget: l.budget == null ? null : num(l.budget), owner: l.owner?.fullName ?? null, nextFollowUpAt: isoOrNull(l.nextFollowUpAt) }));
}

export async function getLead(actor: Actor, id: string) {
  assertPermission(actor, "crm.lead.read", "self");
  const lead = await db.crmLead.findFirst({
    where: { AND: [{ id }, await visibleOwners(actor, "crm.lead.read")] },
    include: { owner: { select: { id: true, fullName: true } }, client: { select: { id: true, name: true } }, deals: { select: { id: true, code: true, title: true, stage: true } } },
  });
  if (!lead) throw new NotFoundError("Lead not found.");
  return { ...lead, budget: lead.budget == null ? null : num(lead.budget), nextFollowUpAt: isoOrNull(lead.nextFollowUpAt) };
}

/** Convert a lead: find or create the client, open a deal, mark the lead Converted — all in one transaction. */
export async function convertLead(actor: Actor, id: string, input: { title: string; value: number; currency: SaleCurrency; expectedCloseDate?: string | null; clientId?: string | null }) {
  assertPermission(actor, "crm.lead.manage", "self");
  assertPermission(actor, "crm.deal.manage", "self");
  const lead = await db.crmLead.findUnique({ where: { id } });
  if (!lead) throw new NotFoundError("Lead not found.");
  await assertOwner(actor, "crm.lead.manage", lead.ownerEmployeeId, lead.createdById);
  if (lead.status === "CONVERTED") throw new AppError("This lead is already converted.");
  if (!input.title.trim()) throw new AppError("Give the deal a title.");
  if (!(input.value >= 0)) throw new AppError("Check the deal value.");
  const clientName = (lead.companyName || lead.name).trim();
  const result = await db.$transaction(async (tx) => {
    let clientId = input.clientId || null;
    if (!clientId) {
      const existing = await tx.client.findFirst({ where: { archivedAt: null, OR: [...(lead.email ? [{ email: lead.email }] : []), { name: clientName }] }, select: { id: true } });
      clientId = existing?.id ?? null;
    }
    if (!clientId) {
      const c = await tx.client.create({
        data: {
          name: clientName.slice(0, 200), contactName: lead.companyName ? lead.name : null, email: lead.email, phone: lead.phone, country: lead.country,
          currency: input.currency, ownerEmployeeId: lead.ownerEmployeeId, createdById: actor.userId, notes: `From lead ${lead.code}`,
        },
      });
      clientId = c.id;
    }
    const deal = await tx.crmDeal.create({
      data: {
        code: await nextCode(tx, "D"), title: input.title.trim().slice(0, 200), clientId, leadId: lead.id, stage: "DISCOVERY", value: round2(input.value), currency: input.currency,
        probability: STAGE_PROBABILITY.DISCOVERY, expectedCloseDate: input.expectedCloseDate ? d0(input.expectedCloseDate) : null,
        ownerEmployeeId: lead.ownerEmployeeId ?? actor.employeeId, services: lead.service, createdById: actor.userId,
      },
    });
    await tx.crmLead.update({ where: { id: lead.id }, data: { status: "CONVERTED", clientId } });
    await tx.crmActivity.updateMany({ where: { leadId: lead.id, doneAt: null }, data: { dealId: deal.id } });
    await tx.crmActivity.create({ data: { type: "NOTE", subject: `Converted to deal ${deal.code}`, leadId: lead.id, dealId: deal.id, clientId, doneAt: new Date(), createdById: actor.userId } });
    return deal;
  });
  await recordAudit({ actor, action: "crm.lead.convert", entityType: "CrmLead", entityId: id, after: { deal: result.code } });
  return result;
}

export type ImportResult = { created: number; duplicates: string[]; errors: string[] };

/** Bulk import (rows already parsed from CSV / Excel). Duplicates are skipped and reported, never merged silently. */
export async function importLeads(actor: Actor, rows: Record<string, string>[], defaults: { source: string; ownerEmployeeId?: string | null; currency: SaleCurrency }): Promise<ImportResult> {
  assertPermission(actor, "crm.lead.manage", "self");
  if (rows.length > 2000) throw new AppError("Import at most 2,000 leads at a time.");
  const owner = await ownerFor(actor, "crm.lead.manage", defaults.ownerEmployeeId);
  const out: ImportResult = { created: 0, duplicates: [], errors: [] };
  const seenEmail = new Set<string>();
  const seenPhone = new Set<string>();
  const pick = (r: Record<string, string>, ...keys: string[]) => {
    for (const k of keys) {
      const hit = Object.keys(r).find((h) => h.trim().toLowerCase() === k);
      if (hit && r[hit]?.trim()) return r[hit]!.trim();
    }
    return null;
  };
  for (const [i, r] of rows.entries()) {
    const line = i + 2;
    const name = pick(r, "name", "lead name", "full name", "contact", "contact name");
    if (!name) {
      out.errors.push(`Row ${line}: no name`);
      continue;
    }
    const email = pick(r, "email", "email address", "e-mail");
    const phone = pick(r, "phone", "phone number", "mobile", "whatsapp");
    const ek = emailKey(email);
    const pk = phoneKey(phone);
    if ((ek && seenEmail.has(ek)) || (pk && seenPhone.has(pk))) {
      out.duplicates.push(`Row ${line}: ${name} (repeated in the file)`);
      continue;
    }
    const dups = await findDuplicates({ email, phone });
    if (dups.length) {
      out.duplicates.push(`Row ${line}: ${name} — ${dups[0]!.label}`);
      continue;
    }
    if (ek) seenEmail.add(ek);
    if (pk) seenPhone.add(pk);
    const budgetRaw = pick(r, "budget", "estimated budget");
    const budget = budgetRaw ? Number(budgetRaw.replace(/[^0-9.]/g, "")) : null;
    const source = pick(r, "source", "lead source") ?? defaults.source;
    try {
      await db.$transaction(async (tx) => {
        await tx.crmLead.create({
          data: {
            code: await nextCode(tx, "L"), name: name.slice(0, 160), companyName: pick(r, "company", "company name", "business")?.slice(0, 200) ?? null,
            email: ek, phone: phone?.slice(0, 40) ?? null, country: pick(r, "country")?.slice(0, 80) ?? null, city: pick(r, "city")?.slice(0, 80) ?? null,
            website: pick(r, "website", "url")?.slice(0, 200) ?? null, source: (LEAD_SOURCES as readonly string[]).find((s) => s.toLowerCase() === source.toLowerCase()) ?? "Other",
            service: pick(r, "service", "service interested in", "interest")?.slice(0, 200) ?? null, budget: budget && Number.isFinite(budget) ? budget : null,
            currency: defaults.currency, ownerEmployeeId: owner, notes: pick(r, "notes", "note", "comments"), createdById: actor.userId,
          },
        });
      });
      out.created++;
    } catch {
      out.errors.push(`Row ${line}: ${name} could not be saved`);
    }
  }
  await recordAudit({ actor, action: "crm.lead.import", entityType: "CrmLead", after: { created: out.created, duplicates: out.duplicates.length, errors: out.errors.length } });
  return out;
}

// ───────────── Deals ─────────────

export type DealInput = {
  title: string; clientId: string; value: number; currency: SaleCurrency; probability: number; expectedCloseDate?: string | null;
  ownerEmployeeId?: string | null; services?: string | null; description?: string | null;
};

export async function saveDeal(actor: Actor, id: string | null, input: DealInput) {
  assertPermission(actor, "crm.deal.manage", "self");
  if (!input.title.trim()) throw new AppError("Give the deal a title.");
  if (!input.clientId) throw new AppError("Choose the client.");
  if (!(input.value >= 0) || input.value > 100_000_000) throw new AppError("Check the deal value.");
  const before = id ? await db.crmDeal.findUnique({ where: { id } }) : null;
  if (id && !before) throw new NotFoundError("Deal not found.");
  if (before) await assertOwner(actor, "crm.deal.manage", before.ownerEmployeeId, before.createdById);
  const owner = before && !input.ownerEmployeeId && resolveScope(actor.grants, "crm.deal.manage") === "self" ? before.ownerEmployeeId : await ownerFor(actor, "crm.deal.manage", input.ownerEmployeeId);
  const data = {
    title: input.title.trim().slice(0, 200), clientId: input.clientId, value: round2(input.value), currency: input.currency,
    probability: Math.max(0, Math.min(100, Math.round(input.probability))), expectedCloseDate: input.expectedCloseDate ? d0(input.expectedCloseDate) : null,
    ownerEmployeeId: owner, services: clean(input.services, 300), description: clean(input.description, 10_000),
  };
  const after = before
    ? await db.crmDeal.update({ where: { id: before.id }, data })
    : await db.$transaction(async (tx) => tx.crmDeal.create({ data: { ...data, code: await nextCode(tx, "D"), createdById: actor.userId } }));
  await recordAudit({ actor, action: before ? "crm.deal.update" : "crm.deal.create", entityType: "CrmDeal", entityId: after.id, before, after });
  return after;
}

/** Move a deal to another stage (board drag or the stage menu). Lost needs a reason; Won / Lost are time-stamped. */
export async function moveDeal(actor: Actor, id: string, stage: DealStage, lostReason?: string | null) {
  assertPermission(actor, "crm.deal.manage", "self");
  const deal = await db.crmDeal.findUnique({ where: { id } });
  if (!deal) throw new NotFoundError("Deal not found.");
  await assertOwner(actor, "crm.deal.manage", deal.ownerEmployeeId, deal.createdById);
  if (deal.stage === stage) return deal;
  if (stage === "LOST" && !lostReason?.trim()) throw new AppError("Give the reason the deal was lost.");
  const last = await db.crmDeal.findFirst({ where: { stage }, orderBy: { position: "desc" }, select: { position: true } });
  // Keep a probability the owner set by hand; otherwise use the new stage's default.
  const probability = deal.probability === STAGE_PROBABILITY[deal.stage] || stage === "WON" || stage === "LOST" ? STAGE_PROBABILITY[stage] : deal.probability;
  const after = await db.crmDeal.update({
    where: { id },
    data: {
      stage, position: (last?.position ?? 0) + 1, probability, stageChangedAt: new Date(),
      wonAt: stage === "WON" ? new Date() : null, lostAt: stage === "LOST" ? new Date() : null, lostReason: stage === "LOST" ? lostReason!.trim().slice(0, 500) : null,
    },
  });
  await db.crmActivity.create({
    data: { type: "NOTE", subject: `Moved to ${DEAL_STAGE_LABEL[stage]}${stage === "LOST" ? `: ${lostReason}` : ""}`, dealId: id, clientId: deal.clientId, doneAt: new Date(), createdById: actor.userId },
  });
  await recordAudit({ actor, action: "crm.deal.stage", entityType: "CrmDeal", entityId: id, before: { stage: deal.stage }, after: { stage, lostReason } });
  return after;
}

export async function deleteDeal(actor: Actor, id: string) {
  assertPermission(actor, "crm.deal.manage", "self");
  const before = await db.crmDeal.findUnique({ where: { id }, include: { projects: { select: { id: true } }, invoices: { select: { id: true } } } });
  if (!before) throw new NotFoundError("Deal not found.");
  await assertOwner(actor, "crm.deal.manage", before.ownerEmployeeId, before.createdById);
  if (before.projects.length || before.invoices.length) throw new AppError("This deal has a project or invoice; mark it Lost instead of deleting it.");
  await db.crmDeal.delete({ where: { id } });
  await recordAudit({ actor, action: "crm.deal.delete", entityType: "CrmDeal", entityId: id, before });
}

export async function listDeals(actor: Actor, f: { q?: string; ownerId?: string; closedSince?: string } = {}) {
  assertPermission(actor, "crm.deal.read", "self");
  const since = f.closedSince ? d0(f.closedSince) : new Date(Date.now() - 90 * 86_400_000);
  const rows = await db.crmDeal.findMany({
    where: {
      AND: [
        await visibleOwners(actor, "crm.deal.read"),
        { OR: [{ stage: { in: [...OPEN_STAGES] } }, { stageChangedAt: { gte: since } }] },
        f.ownerId ? { ownerEmployeeId: f.ownerId } : {},
        f.q ? { OR: [{ title: { contains: f.q } }, { code: { contains: f.q } }, { client: { name: { contains: f.q } } }] } : {},
      ],
    },
    include: { client: { select: { id: true, name: true } }, owner: { select: { fullName: true } }, _count: { select: { activities: { where: { doneAt: null } } } } },
    orderBy: [{ position: "asc" }, { updatedAt: "desc" }],
    take: 1000,
  });
  return rows.map((d) => ({
    id: d.id, code: d.code, title: d.title, client: d.client, stage: d.stage as DealStage, value: num(d.value), currency: d.currency, probability: d.probability,
    weighted: weighted(num(d.value), d.probability), expectedCloseDate: isoOrNull(d.expectedCloseDate), owner: d.owner?.fullName ?? null, ownerEmployeeId: d.ownerEmployeeId,
    openActivities: d._count.activities, stageChangedAt: d.stageChangedAt,
  }));
}

export async function getDeal(actor: Actor, id: string) {
  assertPermission(actor, "crm.deal.read", "self");
  const deal = await db.crmDeal.findFirst({
    where: { AND: [{ id }, await visibleOwners(actor, "crm.deal.read")] },
    include: {
      client: true, lead: { select: { id: true, code: true, name: true, source: true } }, owner: { select: { id: true, fullName: true } },
      projects: { select: { id: true, code: true, name: true, status: true } },
      invoices: { select: { id: true, number: true, status: true, total: true, amountPaid: true, currency: true } },
    },
  });
  if (!deal) throw new NotFoundError("Deal not found.");
  return { ...deal, value: num(deal.value), expectedCloseDate: isoOrNull(deal.expectedCloseDate) };
}

// ───────────── Activities & follow-ups ─────────────

export type ActivityInput = {
  type: ActivityType; subject: string; body?: string | null; dueAt?: string | null; assigneeEmployeeId?: string | null;
  leadId?: string | null; dealId?: string | null; clientId?: string | null; projectId?: string | null; done?: boolean;
};

/** Log an activity or schedule a follow-up on a lead / deal / client / project the actor can work on. */
export async function addActivity(actor: Actor, input: ActivityInput) {
  if (!input.subject.trim()) throw new AppError("Write a subject.");
  if (input.projectId) {
    if (!can(actor, "project.read", "self")) throw new ForbiddenError();
  } else assertPermission(actor, input.leadId && !input.dealId ? "crm.lead.manage" : "crm.deal.manage", "self");
  if (input.leadId) {
    const l = await db.crmLead.findUnique({ where: { id: input.leadId }, select: { ownerEmployeeId: true, createdById: true } });
    if (!l) throw new NotFoundError("Lead not found.");
    await assertOwner(actor, "crm.lead.manage", l.ownerEmployeeId, l.createdById);
  }
  if (input.dealId) {
    const d = await db.crmDeal.findUnique({ where: { id: input.dealId }, select: { ownerEmployeeId: true, createdById: true, clientId: true } });
    if (!d) throw new NotFoundError("Deal not found.");
    await assertOwner(actor, "crm.deal.manage", d.ownerEmployeeId, d.createdById);
    input.clientId ??= d.clientId;
  }
  const dueAt = input.dueAt ? new Date(input.dueAt.length === 10 ? `${input.dueAt}T09:00:00+05:00` : input.dueAt) : null;
  if (dueAt && Number.isNaN(dueAt.getTime())) throw new AppError("Check the due date.");
  const a = await db.crmActivity.create({
    data: {
      type: input.type, subject: input.subject.trim().slice(0, 200), body: clean(input.body, 10_000), dueAt,
      doneAt: input.done || (!dueAt && input.type !== "FOLLOW_UP") ? new Date() : null, assigneeEmployeeId: input.assigneeEmployeeId || actor.employeeId,
      leadId: input.leadId || null, dealId: input.dealId || null, clientId: input.clientId || null, projectId: input.projectId || null, createdById: actor.userId,
    },
  });
  if (input.leadId && input.type !== "NOTE") {
    await db.crmLead.updateMany({ where: { id: input.leadId, status: "NEW" }, data: { status: "CONTACTED" } });
    if (dueAt && !a.doneAt) await db.crmLead.update({ where: { id: input.leadId }, data: { nextFollowUpAt: d0(toDateOnlyString(dueAt)) } });
  }
  return a;
}

export async function setActivityDone(actor: Actor, id: string, done: boolean) {
  const a = await db.crmActivity.findUnique({ where: { id } });
  if (!a) throw new NotFoundError("Activity not found.");
  const mine = a.assigneeEmployeeId === actor.employeeId || a.createdById === actor.userId;
  if (!mine && !can(actor, "crm.deal.manage", "team") && !can(actor, "crm.lead.manage", "team") && !can(actor, "project.manage", "team")) throw new ForbiddenError();
  await db.crmActivity.update({ where: { id }, data: { doneAt: done ? new Date() : null } });
}

export async function deleteActivity(actor: Actor, id: string) {
  const a = await db.crmActivity.findUnique({ where: { id } });
  if (!a) throw new NotFoundError("Activity not found.");
  if (a.createdById !== actor.userId && !can(actor, "crm.deal.manage", "all")) throw new ForbiddenError("Only the person who logged it can delete it.");
  await db.crmActivity.delete({ where: { id } });
}

/** Timeline of one record, newest first. */
export async function timeline(where: { leadId?: string; dealId?: string; clientId?: string; projectId?: string }) {
  const rows = await db.crmActivity.findMany({
    where: { OR: Object.entries(where).filter(([, v]) => v).map(([k, v]) => ({ [k]: v })) },
    include: { assignee: { select: { fullName: true } } },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, displayName: true } });
  const name = new Map(users.map((u) => [u.id, u.displayName]));
  return rows.map((r) => ({ ...r, typeLabel: ACTIVITY_LABEL[r.type as ActivityType], assignee: r.assignee?.fullName ?? null, by: name.get(r.createdById) ?? null }));
}

/** Follow-ups and to-dos: the actor's own, or everyone's in scope for managers. */
export async function listFollowUps(actor: Actor, f: { view: "overdue" | "today" | "upcoming" | "done"; everyone?: boolean }) {
  if (!can(actor, "crm.lead.read", "self") && !can(actor, "crm.deal.read", "self")) throw new ForbiddenError();
  const ids = f.everyone ? await ownerIds(actor, can(actor, "crm.deal.read", "self") ? "crm.deal.read" : "crm.lead.read") : actor.employeeId ? [actor.employeeId] : [];
  const today = toDateOnlyString(todayInPKT());
  const startToday = new Date(`${today}T00:00:00+05:00`);
  const endToday = new Date(startToday.getTime() + 86_400_000);
  const when: Prisma.CrmActivityWhereInput =
    f.view === "done" ? { doneAt: { not: null, gte: new Date(Date.now() - 30 * 86_400_000) } }
      : f.view === "overdue" ? { doneAt: null, dueAt: { lt: startToday } }
        : f.view === "today" ? { doneAt: null, dueAt: { gte: startToday, lt: endToday } }
          : { doneAt: null, OR: [{ dueAt: { gte: endToday } }, { dueAt: null }] };
  const rows = await db.crmActivity.findMany({
    where: { AND: [when, { projectId: null }, ids === null ? {} : { OR: [{ assigneeEmployeeId: { in: ids } }, { createdById: actor.userId }] }] },
    include: {
      assignee: { select: { fullName: true } }, lead: { select: { id: true, code: true, name: true } }, deal: { select: { id: true, code: true, title: true } },
      client: { select: { id: true, name: true } },
    },
    orderBy: f.view === "done" ? { doneAt: "desc" } : { dueAt: "asc" },
    take: 300,
  });
  return rows.map((r) => ({ ...r, typeLabel: ACTIVITY_LABEL[r.type as ActivityType], assignee: r.assignee?.fullName ?? null }));
}

/** Counts for the bell: the actor's follow-ups due today or overdue. */
export async function dueFollowUpCount(actor: Actor): Promise<number> {
  if (!actor.employeeId || (!can(actor, "crm.lead.read", "self") && !can(actor, "crm.deal.read", "self"))) return 0;
  const endToday = new Date(new Date(`${toDateOnlyString(todayInPKT())}T00:00:00+05:00`).getTime() + 86_400_000);
  return db.crmActivity.count({ where: { assigneeEmployeeId: actor.employeeId, doneAt: null, projectId: null, dueAt: { lt: endToday } } });
}

// ───────────── Dashboard ─────────────

type Money = Record<SaleCurrency, number>;
const zero = (): Money => ({ USD: 0, GBP: 0, EUR: 0 });

export async function crmDashboard(actor: Actor, from: string, to: string) {
  assertPermission(actor, "crm.report.read", "team");
  const ids = await ownerIds(actor, "crm.report.read");
  const own = ids === null ? {} : { ownerEmployeeId: { in: ids } };
  const range = { gte: d0(from), lt: new Date(d0(to).getTime() + 86_400_000) };
  const seeInvoices = can(actor, "invoice.read", "all");
  const [leads, openDeals, closed, sales, projects, invoices, payments] = await Promise.all([
    db.crmLead.findMany({ where: { ...own, createdAt: range }, select: { status: true, source: true } }),
    db.crmDeal.findMany({ where: { ...own, stage: { in: [...OPEN_STAGES] } }, select: { stage: true, value: true, currency: true, probability: true } }),
    db.crmDeal.findMany({ where: { ...own, stage: { in: ["WON", "LOST"] }, stageChangedAt: range }, select: { stage: true, value: true, currency: true, ownerEmployeeId: true } }),
    db.saleEntry.findMany({
      where: { status: "RECEIVED", saleDate: { gte: d0(from), lte: d0(to) }, ...(ids === null ? {} : { ownerEmployeeId: { in: ids } }) },
      select: { netUsd: true, grossAmount: true, currency: true, ownerEmployeeId: true, owner: { select: { fullName: true } } },
    }),
    db.project.findMany({ where: ids === null ? {} : { managerEmployeeId: { in: ids } }, select: { status: true } }),
    seeInvoices ? db.invoice.findMany({ where: { status: { in: ["ISSUED", "PARTIALLY_PAID"] } }, select: { total: true, amountPaid: true, currency: true, dueDate: true } }) : [],
    seeInvoices ? db.invoice.count({ where: { status: "PAID", updatedAt: range } }) : 0,
  ]);
  const today = toDateOnlyString(todayInPKT());
  const pipeline = zero(), weightedPipe = zero(), wonValue = zero(), revenueGross = zero(), revenueUsdByCurrency = zero(), outstanding = zero();
  for (const d of openDeals) {
    pipeline[d.currency] = round2(pipeline[d.currency] + num(d.value));
    weightedPipe[d.currency] = round2(weightedPipe[d.currency] + weighted(num(d.value), d.probability));
  }
  for (const d of closed) if (d.stage === "WON") wonValue[d.currency] = round2(wonValue[d.currency] + num(d.value));
  let revenueUsd = 0;
  const people = new Map<string, { name: string; revenueUsd: number; won: number }>();
  for (const s of sales) {
    revenueUsd += num(s.netUsd);
    revenueGross[s.currency] = round2(revenueGross[s.currency] + num(s.grossAmount));
    revenueUsdByCurrency[s.currency] = round2(revenueUsdByCurrency[s.currency] + num(s.netUsd));
    const key = s.ownerEmployeeId ?? "—";
    const p = people.get(key) ?? { name: s.owner?.fullName ?? "Unassigned", revenueUsd: 0, won: 0 };
    p.revenueUsd = round2(p.revenueUsd + num(s.netUsd));
    people.set(key, p);
  }
  const ownerNames = await db.employee.findMany({ where: { id: { in: closed.map((c) => c.ownerEmployeeId).filter((x): x is string => !!x) } }, select: { id: true, fullName: true } });
  for (const d of closed) {
    if (d.stage !== "WON") continue;
    const key = d.ownerEmployeeId ?? "—";
    const p = people.get(key) ?? { name: ownerNames.find((o) => o.id === key)?.fullName ?? "Unassigned", revenueUsd: 0, won: 0 };
    p.won++;
    people.set(key, p);
  }
  let overdue = 0;
  for (const i of invoices) {
    const bal = balanceOf(num(i.total), num(i.amountPaid));
    outstanding[i.currency] = round2(outstanding[i.currency] + bal);
    if (toDateOnlyString(i.dueDate) < today && bal > 0) overdue++;
  }
  const bySource = new Map<string, number>();
  for (const l of leads) bySource.set(l.source, (bySource.get(l.source) ?? 0) + 1);
  const won = closed.filter((d) => d.stage === "WON").length;
  const lost = closed.filter((d) => d.stage === "LOST").length;
  return {
    leads: { total: leads.length, new: leads.filter((l) => l.status === "NEW").length, qualified: leads.filter((l) => l.status === "QUALIFIED").length, converted: leads.filter((l) => l.status === "CONVERTED").length },
    deals: { active: openDeals.length, won, lost, byStage: OPEN_STAGES.map((s) => ({ stage: s, count: openDeals.filter((d) => d.stage === s).length })) },
    pipeline, weightedPipe, wonValue, revenueUsd: round2(revenueUsd), revenueGross, revenueUsdByCurrency,
    conversion: conversion({ leads: leads.length, convertedLeads: leads.filter((l) => l.status === "CONVERTED").length, won, lost }),
    projects: { total: projects.length, active: projects.filter((p) => p.status === "IN_PROGRESS").length },
    invoices: seeInvoices ? { pending: invoices.length, overdue, paid: payments, outstanding } : null,
    bySource: [...bySource.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
    byPerson: [...people.values()].sort((a, b) => b.revenueUsd - a.revenueUsd),
  };
}

/** Received revenue per month (net USD, and gross per billing currency), last `months` months. */
export async function monthlyRevenue(actor: Actor, months = 12) {
  assertPermission(actor, "crm.report.read", "team");
  const ids = await ownerIds(actor, "crm.report.read");
  const end = toDateOnlyString(todayInPKT());
  const startMonth = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - months, 1));
  const rows = await db.saleEntry.findMany({
    where: { status: "RECEIVED", saleDate: { gte: startMonth }, ...(ids === null ? {} : { ownerEmployeeId: { in: ids } }) },
    select: { saleDate: true, netUsd: true, grossAmount: true, currency: true },
  });
  const out: { month: string; label: string; usd: number; GBP: number; USD: number; EUR: number }[] = [];
  for (let i = 1; i <= months; i++) {
    const m = new Date(Date.UTC(startMonth.getUTCFullYear(), startMonth.getUTCMonth() + i, 1));
    const key = m.toISOString().slice(0, 7);
    out.push({ month: key, label: m.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }), usd: 0, GBP: 0, USD: 0, EUR: 0 });
  }
  for (const r of rows) {
    const row = out.find((o) => o.month === toDateOnlyString(r.saleDate).slice(0, 7));
    if (!row) continue;
    row.usd = round2(row.usd + num(r.netUsd));
    row[r.currency] = round2(row[r.currency] + num(r.grossAmount));
  }
  return out;
}

export { LEAD_STATUSES, SALE_CURRENCIES };
