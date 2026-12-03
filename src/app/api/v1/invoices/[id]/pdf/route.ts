import { NextResponse } from "next/server";
import { getActor } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { invoicePdfData } from "@/server/services/invoices";
import { pdfLogoDataUri } from "@/server/services/branding";
import { readInvoiceCompanyLogo } from "@/server/services/invoice-companies";
import { renderInvoice } from "@/server/pdf/invoice";

export const dynamic = "force-dynamic";

/** Invoice PDF. ?download=1 saves it, otherwise it opens in the browser. Drafts are marked DRAFT. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const data = await invoicePdfData(actor, (await params).id);
    const own = await readInvoiceCompanyLogo(data.snapshot.logoPath);
    const pdf = await renderInvoice(data, await pdfLogoDataUri(own));
    const filename = `${data.number ?? "invoice-draft"}.pdf`;
    const disposition = new URL(req.url).searchParams.get("download") ? "attachment" : "inline";
    return new NextResponse(new Uint8Array(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="${filename}"`, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
