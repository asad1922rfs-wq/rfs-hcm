import { z } from "zod";
import { salesReportWorkbook } from "@/server/services/crm-reports";
import { SALE_CURRENCIES } from "@/core/sales/tracking";
import { dateParam, optionalId, xlsxReport } from "../xlsx-response";

export const dynamic = "force-dynamic";

const schema = z.object({ from: dateParam, to: dateParam, currency: z.enum(SALE_CURRENCIES).optional(), owner: optionalId, client: z.string().max(80).optional() });

/** Sales & revenue report workbook (summary, revenue groupings, won/lost, receivables, payments, forecast, pipeline). */
export function GET(req: Request) {
  return xlsxReport(req, schema, (actor, q) => salesReportWorkbook(actor, { from: q.from, to: q.to, currency: q.currency, ownerId: q.owner, clientQ: q.client || undefined }));
}
