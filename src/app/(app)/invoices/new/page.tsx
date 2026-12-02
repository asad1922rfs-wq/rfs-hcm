import Link from "next/link";
import { requirePagePermission } from "@/server/auth/session";
import { clientOptions, invoiceSalespeople, invoiceSettings } from "@/server/services/invoices";
import { addDaysIso } from "@/core/attendance/engine";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/common";
import { todayInPKT, toDateOnlyString } from "@/lib/dates";
import { InvoiceEditor } from "../invoice-client";

export const metadata = { title: "New invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  await requirePagePermission("invoice.manage", "all");
  const sp = await searchParams;
  const [clients, people, settings] = await Promise.all([clientOptions(), invoiceSalespeople(), invoiceSettings()]);
  const today = toDateOnlyString(todayInPKT());
  const client = clients.find((c) => c.id === sp.client);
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
              defaultTaxRate={settings.defaultTaxRate}
              defaultTermsDays={settings.defaultTermsDays}
              draft={{
                id: null, clientId: client?.id ?? "", currency: client?.currency ?? "GBP", issueDate: today,
                dueDate: addDaysIso(today, client?.paymentTermsDays ?? settings.defaultTermsDays), department: client?.department ?? "FRONT",
                salespersonId: client?.ownerEmployeeId ?? null, comments: "", lines: [],
              }}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
