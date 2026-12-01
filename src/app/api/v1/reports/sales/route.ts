import { z } from "zod";
import { salesWorkbook } from "@/server/services/sales-tracking";
import { dateParam, xlsxReport } from "../xlsx-response";

export const dynamic = "force-dynamic";

const schema = z.object({ from: dateParam, to: dateParam });

/** Sales workbook: Suheb Sales, Freelance (Platform), Grand Summary. ?from=YYYY-MM-DD&to=YYYY-MM-DD */
export function GET(req: Request) {
  return xlsxReport(req, schema, (actor, q) => salesWorkbook(actor, q.from, q.to));
}
