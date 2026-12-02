import { requirePagePermission } from "@/server/auth/session";
import { invoiceSettings } from "@/server/services/invoices";
import { PageHeader } from "@/components/common";
import { InvoiceSettingsForm } from "./settings-form";

export const metadata = { title: "Invoice settings" };

export default async function InvoiceSettingsPage() {
  await requirePagePermission("invoice.settings", "all");
  const s = await invoiceSettings();
  return (
    <>
      <PageHeader
        title="Invoice settings"
        description="The company shown on invoices (Red Feather Solutions (RFS) Ltd, UK), numbering, defaults and the bank details printed for each currency. Changes apply to invoices issued from now on; issued invoices keep their details."
      />
      <InvoiceSettingsForm s={s} />
    </>
  );
}
