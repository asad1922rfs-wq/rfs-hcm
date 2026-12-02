"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Browser print → "Save as PDF" gives a PDF of the report as shown. */
export function PrintButton() {
  return <Button variant="outline" onClick={() => window.print()}><Printer className="size-4" /> Print / PDF</Button>;
}
