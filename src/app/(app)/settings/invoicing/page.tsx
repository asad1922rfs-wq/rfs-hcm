import { requirePagePermission } from "@/server/auth/session";
import { listCompanies } from "@/server/services/invoice-companies";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/common";
import { BankDialog, CompanyDialog, SmallAction } from "./companies-ui";
import { deleteBankAction, removeCompanyLogoAction } from "./actions";

export const metadata = { title: "Invoice settings" };

export default async function InvoiceSettingsPage() {
  await requirePagePermission("invoice.settings", "all");
  const companies = await listCompanies();
  return (
    <>
      <PageHeader
        title="Invoice settings"
        description="The companies you invoice from — each with its own logo, details, number series and bank accounts. On an invoice you pick the company and the bank account to print."
        actions={<CompanyDialog />}
      />
      {companies.length === 0 ? (
        <EmptyState title="No companies yet" description="Add the company you invoice from, then its bank accounts." />
      ) : (
        <div className="grid gap-6">
          {companies.map((c) => (
            <Card key={c.id} className={c.active ? undefined : "opacity-60"}>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  {c.logoPath ? (
                    // eslint-disable-next-line @next/next/no-img-element -- logo served by our own API
                    <img src={`/api/v1/invoice-companies/${c.id}/logo?v=${c.updatedAt.getTime()}`} alt="" className="size-14 rounded-md border object-contain p-1" />
                  ) : <div className="flex size-14 items-center justify-center rounded-md border text-xs text-muted-foreground">No logo</div>}
                  <div>
                    <CardTitle className="flex flex-wrap items-center gap-2 text-base">{c.name}{c.isDefault && <Badge variant="secondary">Default</Badge>}{!c.active && <Badge variant="outline">Inactive</Badge>}</CardTitle>
                    <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{[c.address, c.vatNumber, c.companyNumber ? `Company no. ${c.companyNumber}` : null].filter(Boolean).join("\n")}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Next invoice: <span className="font-medium text-foreground">{c.numberPrefix}{c.nextNumber}</span> · VAT {c.defaultTaxRate}% · terms {c.defaultTermsDays} days</p>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <CompanyDialog company={c} />
                  {c.logoPath && <SmallAction run={removeCompanyLogoAction.bind(null, c.id)} label="Remove logo" confirmText={`Remove the logo of ${c.name}?`} />}
                </div>
              </CardHeader>
              <CardContent>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-medium">Bank accounts</span>
                  <BankDialog companyId={c.id} />
                </div>
                {c.banks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No bank accounts — add one per currency you bill in (you can add several, e.g. Lloyds and Bank of America for GBP).</p>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {c.banks.map((b) => (
                      <div key={b.id} className={`rounded-md border p-3 text-sm ${b.active ? "" : "opacity-60"}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-medium">{b.label} <span className="text-xs text-muted-foreground">{b.currency}</span>{b.isDefault && <Badge variant="secondary" className="ml-2">Default</Badge>}{!b.active && <Badge variant="outline" className="ml-2">Off</Badge>}</div>
                          <div className="flex">
                            <BankDialog companyId={c.id} bank={b} />
                            <SmallAction run={deleteBankAction.bind(null, c.id, b.id)} label={`Delete ${b.label}`} confirmText={`Delete the bank account "${b.label}"? (If invoices use it, it is switched off instead.)`} icon="trash" />
                          </div>
                        </div>
                        <pre className="mt-2 whitespace-pre-wrap font-mono text-xs text-muted-foreground">{b.details}</pre>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
