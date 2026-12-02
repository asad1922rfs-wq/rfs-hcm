import { z } from "zod";
import { listLeads } from "@/server/services/crm";
import { addRows, addSheet, companyName, newWorkbook, toFile, type Column } from "@/server/services/reports";
import { LEAD_STATUS_LABEL, LEAD_STATUSES, PRIORITY_LABEL } from "@/core/crm/crm";
import { formatDate } from "@/lib/format";
import { xlsxReport } from "../xlsx-response";

export const dynamic = "force-dynamic";

const schema = z.object({ status: z.enum(LEAD_STATUSES).optional(), view: z.enum(["open", "all"]).optional(), source: z.string().max(40).optional(), q: z.string().max(80).optional() });

/** Leads the user can see, with the same filters as the Leads page. */
export function GET(req: Request) {
  return xlsxReport(req, schema, async (actor, q) => {
    const leads = await listLeads(actor, { status: q.status, view: q.view, source: q.source, q: q.q });
    const cols: Column[] = [
      { header: "Code", key: "code", width: 9 }, { header: "Name", key: "name", width: 24 }, { header: "Company", key: "company", width: 24 }, { header: "Email", key: "email", width: 26 },
      { header: "Phone", key: "phone", width: 16 }, { header: "Country", key: "country", width: 14 }, { header: "City", key: "city", width: 14 }, { header: "Website", key: "website", width: 22 },
      { header: "Source", key: "source", width: 13 }, { header: "Service", key: "service", width: 22 }, { header: "Budget", key: "budget", width: 12 }, { header: "Currency", key: "currency", width: 9 },
      { header: "Owner", key: "owner", width: 18 }, { header: "Status", key: "status", width: 11 }, { header: "Priority", key: "priority", width: 9 }, { header: "Next follow-up", key: "follow", width: 13 },
      { header: "Created", key: "created", width: 12 }, { header: "Notes", key: "notes", width: 40 },
    ];
    const wb = newWorkbook();
    const ws = addSheet(wb, "Leads", { company: await companyName(), title: "Leads", period: `${leads.length} leads` }, cols);
    addRows(ws, cols, leads.map((l) => ({
      code: l.code, name: l.name, company: l.companyName ?? "", email: l.email ?? "", phone: l.phone ?? "", country: l.country ?? "", city: l.city ?? "", website: l.website ?? "",
      source: l.source, service: l.service ?? "", budget: l.budget ?? "", currency: l.currency, owner: l.owner ?? "", status: LEAD_STATUS_LABEL[l.status], priority: PRIORITY_LABEL[l.priority],
      follow: l.nextFollowUpAt ? formatDate(new Date(`${l.nextFollowUpAt}T00:00:00Z`)) : "", created: formatDate(l.createdAt), notes: l.notes ?? "",
    })));
    return toFile(wb, `rfs-leads-${new Date().toISOString().slice(0, 10)}.xlsx`);
  });
}
