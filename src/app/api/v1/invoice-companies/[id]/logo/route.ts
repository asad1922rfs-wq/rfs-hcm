import { NextResponse } from "next/server";
import { can, getActor } from "@/server/auth/session";
import { db } from "@/server/db";
import { readInvoiceCompanyLogo } from "@/server/services/invoice-companies";

export const dynamic = "force-dynamic";

/** Logo of an invoicing company (for the settings page and invoice form). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor || !can(actor, "invoice.read", "self")) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const c = await db.invoiceCompany.findUnique({ where: { id: (await params).id }, select: { logoPath: true } });
  const logo = await readInvoiceCompanyLogo(c?.logoPath);
  if (!logo) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new NextResponse(new Uint8Array(logo.data), { headers: { "Content-Type": logo.mime, "Cache-Control": "private, max-age=300" } });
}
