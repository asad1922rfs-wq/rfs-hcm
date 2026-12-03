import "server-only";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { formatMoney, type SaleCurrency } from "@/core/sales/tracking";
import { balanceOf, taxByRate } from "@/core/invoices/calc";
import type { InvoicePdfData } from "@/server/services/invoices";

// A4 invoice in the layout of RFS's own invoices (INV-1058): logo + "Invoice" title, issuer, bill-to and dates,
// total callout, products table, totals box, comments with bank details, footer note.
// Built-in Helvetica covers £ and € and keeps the PDF small.

const INK = "#111111";
const GREY = "#6b6b6b";
const LINE = "#1f1f1f";
const SOFT = "#d9d9d9";
const HEAD_BG = "#f2f2f2";

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingBottom: 50, paddingHorizontal: 48, fontSize: 9.5, fontFamily: "Helvetica", color: INK, lineHeight: 1.35 },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 22 },
  logo: { width: 86, height: 56, objectFit: "contain", objectPosition: "left" },
  title: { fontSize: 26, fontFamily: "Helvetica-Bold", letterSpacing: 0.3, lineHeight: 1, textAlign: "right" },
  stamp: { marginTop: 10, alignSelf: "flex-end", lineHeight: 1.2, fontSize: 8, fontFamily: "Helvetica-Bold", paddingVertical: 2, paddingHorizontal: 6, borderWidth: 1, letterSpacing: 1 },
  issuerName: { fontFamily: "Helvetica-Bold", fontSize: 9.5, marginBottom: 2 },
  muted: { color: GREY },
  row: { flexDirection: "row" },
  billRow: { flexDirection: "row", marginTop: 18, marginBottom: 18 },
  label: { fontFamily: "Helvetica-Bold", marginBottom: 6 },
  metaLine: { flexDirection: "row", justifyContent: "flex-end", marginBottom: 5 },
  metaLabel: { fontFamily: "Helvetica-Bold", textAlign: "right", marginRight: 6 },
  metaValue: { width: 118 },
  totalCallout: { width: "50%", flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: LINE, paddingBottom: 4, marginBottom: 18 },
  bold: { fontFamily: "Helvetica-Bold" },
  table: { borderWidth: 1, borderColor: LINE },
  thead: { flexDirection: "row", backgroundColor: HEAD_BG, borderBottomWidth: 1, borderBottomColor: LINE, paddingVertical: 9, paddingHorizontal: 12 },
  th: { fontSize: 8.5, letterSpacing: 0.4 },
  tr: { flexDirection: "row", paddingVertical: 8, paddingHorizontal: 12, alignItems: "center" },
  trBorder: { borderTopWidth: 0.6, borderTopColor: SOFT },
  cDesc: { flex: 1, paddingRight: 8 },
  cQty: { width: 54, textAlign: "center" },
  cUnit: { width: 92, textAlign: "center" },
  cAmt: { width: 84, textAlign: "right" },
  lineTitle: { fontFamily: "Helvetica-Bold", fontSize: 9.5 },
  lineDesc: { fontSize: 7.5, color: GREY, marginTop: 2 },
  totalsWrap: { flexDirection: "row", justifyContent: "flex-end", marginTop: 18 },
  totals: { width: "50%", borderWidth: 1, borderColor: LINE },
  totalsRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, paddingHorizontal: 12 },
  totalsBorder: { borderTopWidth: 0.6, borderTopColor: SOFT },
  totalsStrong: { borderTopWidth: 1, borderTopColor: LINE },
  section: { marginTop: 22 },
  h2: { fontFamily: "Helvetica-Bold", fontSize: 11, marginBottom: 8 },
  para: { marginBottom: 8 },
  footer: { position: "absolute", bottom: 26, left: 48, right: 48, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: GREY },
});

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

const STAMP: Partial<Record<InvoicePdfData["status"], { text: string; color: string }>> = {
  DRAFT: { text: "DRAFT — NOT ISSUED", color: "#b45309" },
  PAID: { text: "PAID", color: "#15803d" },
  PARTIALLY_PAID: { text: "PART PAID", color: "#1d4ed8" },
  CANCELLED: { text: "CANCELLED", color: "#b91c1c" },
};

function InvoicePage({ d, logo }: { d: InvoicePdfData; logo: string | null }) {
  const m = (n: number) => formatMoney(n, d.currency as SaleCurrency);
  const { issuer, billTo, bank, footer } = d.snapshot;
  const taxes = taxByRate(d.lines);
  const stamp = STAMP[d.status];
  const balance = balanceOf(d.total, d.paid);
  const billLines = [billTo.contactName && billTo.contactName !== billTo.name ? billTo.contactName : null, billTo.name, ...(billTo.address ?? "").split("\n"), billTo.country, billTo.taxNumber ? `VAT / Tax no. ${billTo.taxNumber}` : null].filter((x): x is string => !!x && !!x.trim());
  const issuerLines = [...issuer.address.split("\n"), issuer.vatNumber, issuer.companyNumber ? `Company no. ${issuer.companyNumber}` : null].filter((x): x is string => !!x && !!x.trim());
  const contact = [issuer.email, issuer.phone, issuer.website].filter(Boolean).join("  ·  ");

  return (
    <Page size="A4" style={s.page}>
      <View style={s.top}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {logo ? <Image src={logo} style={s.logo} /> : <Text style={s.bold}>{issuer.name}</Text>}
        <View>
          <Text style={s.title}>Invoice</Text>
          {stamp && <Text style={[s.stamp, { color: stamp.color, borderColor: stamp.color }]}>{stamp.text}</Text>}
        </View>
      </View>

      <Text style={s.issuerName}>{issuer.name}</Text>
      {issuerLines.map((l, i) => <Text key={i}>{l}</Text>)}
      {contact ? <Text style={s.muted}>{contact}</Text> : null}

      <View style={s.billRow}>
        <View style={{ width: "50%" }}>
          <Text style={s.label}>Bill to</Text>
          {billLines.map((l, i) => <Text key={i} style={{ marginBottom: 3 }}>{l}</Text>)}
        </View>
        <View style={{ width: "50%" }}>
          <View style={s.metaLine}><Text style={s.metaLabel}>Invoice number</Text><Text style={s.metaValue}>{d.number ?? "Draft"}</Text></View>
          <View style={s.metaLine}><Text style={s.metaLabel}>Invoice date</Text><Text style={s.metaValue}>{longDate(d.issueDate)}</Text></View>
          <View style={s.metaLine}><Text style={s.metaLabel}>Due date</Text><Text style={s.metaValue}>{longDate(d.dueDate)}</Text></View>
        </View>
      </View>

      <View style={s.totalCallout}>
        <Text style={s.bold}>{balance > 0 && d.paid > 0 ? "Balance due" : "Total"}</Text>
        <Text style={s.bold}>{m(balance > 0 && d.paid > 0 ? balance : d.total)}</Text>
      </View>

      <View style={s.table}>
        <View style={s.thead} fixed>
          <Text style={[s.th, s.cDesc]}>PRODUCTS &amp; SERVICES</Text>
          <Text style={[s.th, s.cQty]}>QTY</Text>
          <Text style={[s.th, s.cUnit]}>UNIT PRICE</Text>
          <Text style={[s.th, s.cAmt]}>AMOUNT</Text>
        </View>
        {d.lines.map((l, i) => (
          <View key={i} style={[s.tr, i > 0 ? s.trBorder : {}]} wrap={false}>
            <View style={s.cDesc}>
              <Text style={s.lineTitle}>{l.title}</Text>
              {l.description ? <Text style={s.lineDesc}>{l.description}</Text> : null}
            </View>
            <Text style={s.cQty}>{qty(l.quantity)}</Text>
            <Text style={s.cUnit}>{m(l.unitPrice)}</Text>
            <Text style={s.cAmt}>{m(l.amount)}</Text>
          </View>
        ))}
      </View>

      <View style={s.totalsWrap} wrap={false}>
        <View style={s.totals}>
          <View style={s.totalsRow}><Text>Subtotal</Text><Text>{m(d.subtotal)}</Text></View>
          {taxes.length === 1 && <View style={[s.totalsRow, s.totalsBorder]}><Text>VAT</Text><Text>{m(d.taxTotal)}</Text></View>}
          {taxes.length > 1 && taxes.map((t) => <View key={t.rate} style={[s.totalsRow, s.totalsBorder]}><Text>VAT {t.rate}%</Text><Text>{m(t.tax)}</Text></View>)}
          <View style={[s.totalsRow, s.totalsStrong]}><Text style={s.bold}>Total</Text><Text style={s.bold}>{m(d.total)}</Text></View>
          {d.paid > 0 && (
            <>
              <View style={[s.totalsRow, s.totalsBorder]}><Text>Amount paid</Text><Text>−{m(d.paid)}</Text></View>
              <View style={[s.totalsRow, s.totalsStrong]}><Text style={s.bold}>Balance due</Text><Text style={s.bold}>{m(balance)}</Text></View>
            </>
          )}
        </View>
      </View>

      {d.comments ? (
        <View style={s.section}>
          <Text style={s.h2} minPresenceAhead={40}>Comments</Text>
          <Text style={s.para}>{d.comments}</Text>
        </View>
      ) : null}
      <View style={s.section}>
        {bank ? <Text style={s.h2} minPresenceAhead={60}>Bank details</Text> : null}
        {bank ? <Text style={s.para}>{bank}</Text> : null}
        {footer ? <Text>{footer}</Text> : null}
      </View>

      <View style={s.footer} fixed>
        <Text>{issuer.name}{issuer.vatNumber ? `  ·  ${issuer.vatNumber}` : ""}</Text>
        <Text render={({ pageNumber, totalPages }) => `${d.number ?? "Draft"}  ·  Page ${pageNumber} of ${totalPages}`} />
      </View>
    </Page>
  );
}

export async function renderInvoice(d: InvoicePdfData, logo: string | null): Promise<Buffer> {
  return renderToBuffer(
    <Document title={`Invoice ${d.number ?? "draft"}`} author={d.snapshot.issuer.name} creator="RFS HCM">
      <InvoicePage d={d} logo={logo} />
    </Document>,
  );
}
