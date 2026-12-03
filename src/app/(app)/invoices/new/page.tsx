import Link from "next/link";
import { requirePagePermission } from "@/server/auth/session";
import { companyOptions } from "@/server/services/invoice-companies";
import { clientOptions, invoiceSalespeople, invoiceSettings } from "@/server/services/invoices";
import { getDeal } from "@/server/services/crm";
import { can } from "@/server/auth/session";
import { addDaysIso } from "@/core/attendance/engine";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { InvoiceEditor } from "../invoice-client";

export const metadata = { title: "New invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ client?: string; deal?: string }> }) {
  const actor = await requirePagePermission("invoice.manage", "self");
  const sp = await searchParams;
  const deal = sp.deal && can(actor, "crm.deal.read", "self") ? await getDeal(actor, sp.deal).catch(() => null) : null;
  const [clients, people, settings, companies] = await Promise.all([clientOptions(actor), invoiceSalespeople(), invoiceSettings(), companyOptions()]);
  const co = companies[0];
  const today = toDateOnlyString(todayInPKT());
  const client = clients.find((c) => c.id === (deal?.clientId ?? sp.client));
  return (
    <>
      <PageHeader title="New invoice" description="Saved as a draft first. Check it with Preview PDF, then Issue it to give it a number." />
      {clients.length === 0 ? (
        <p className="text-sm text-muted-foreground">Add a client first on the <Link href="/clients" className="underline">Clients</Link> page.</p>
      ) : (
        <Card>
          <CardContent>
            <InvoiceEditor
              clients={clients}
              people={people}
              companies={companies}
              defaultTaxRate={co?.defaultTaxRate ?? settings.defaultTaxRate}
              defaultTermsDays={co?.defaultTermsDays ?? settings.defaultTermsDays}
              draft={{
                id: null, clientId: client?.id ?? "", currency: deal?.currency ?? client?.currency ?? "GBP", issueDate: today, dealId: deal?.id ?? null,
                dueDate: addDaysIso(today, client?.paymentTermsDays ?? settings.defaultTermsDays), department: client?.department ?? "FRONT",
                salespersonId: deal?.ownerEmployeeId ?? client?.ownerEmployeeId ?? null, comments: "",
                lines: deal ? [{ title: deal.title, description: deal.services, quantity: 1, unitPrice: deal.value, taxRate: settings.defaultTaxRate }] : [],
              }}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
