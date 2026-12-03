import Link from "next/link";
import { can, requirePagePermission } from "@/server/auth/session";
import { invoiceSalespeople, listClients } from "@/server/services/invoices";
import { formatMoney } from "@/core/sales/tracking";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, PageHeader } from "@/components/common";
import { ClientFormDialog } from "../invoices/invoice-client";

export const metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; archived?: string }> }) {
  const actor = await requirePagePermission("client.read", "self");
  const canManage = can(actor, "client.manage", "self");
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 80) || undefined;
  const archived = sp.archived === "1";
  const [clients, people] = await Promise.all([listClients(actor, { q, archived }), canManage ? invoiceSalespeople() : []]);

  return (
    <>
      <PageHeader
        title="Clients"
        description="Who you bill. Each client's billing details, currency and payment terms are used on new invoices."
        actions={canManage && <ClientFormDialog people={people} />}
      />
      <form className="mb-4 flex flex-wrap items-center gap-2" role="search">
        <input name="q" defaultValue={q} placeholder="Name, contact or email" className="h-9 w-64 rounded-md border bg-transparent px-3 text-sm" aria-label="Search clients" />
        {archived && <input type="hidden" name="archived" value="1" />}
        <Button type="submit" variant="secondary" size="sm" className="h-9">Search</Button>
        <Link href={archived ? "/clients" : "/clients?archived=1"} className="ml-auto text-sm text-muted-foreground underline">{archived ? "Show active clients" : "Show archived"}</Link>
      </form>

      {clients.length === 0 ? (
        <EmptyState title={archived ? "No archived clients" : "No clients yet"} description={canManage && !archived ? "Add a client, then create an invoice for them." : undefined} />
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead className="hidden md:table-cell">Email / phone</TableHead>
                <TableHead className="hidden sm:table-cell">Currency</TableHead>
                <TableHead className="hidden lg:table-cell">Salesperson</TableHead>
                <TableHead className="text-right">Billed</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/clients/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                    {c.contactName && <span className="block text-xs text-muted-foreground">{c.contactName}{c.country ? ` · ${c.country}` : ""}</span>}
                  </TableCell>
                  <TableCell className="hidden text-sm md:table-cell">{c.email ?? "—"}{c.phone && <span className="block text-xs text-muted-foreground">{c.phone}</span>}</TableCell>
                  <TableCell className="hidden sm:table-cell">{c.currency}</TableCell>
                  <TableCell className="hidden lg:table-cell">{c.owner ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.totals.length ? c.totals.map((t) => <div key={t.currency}>{formatMoney(t.billed, t.currency)}</div>) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.totals.some((t) => t.outstanding > 0) ? c.totals.filter((t) => t.outstanding > 0).map((t) => <div key={t.currency} className="font-medium">{formatMoney(t.outstanding, t.currency)}</div>) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}
