"use client";

import { Printer } from "lucide-react";
import { useT } from "@/lib/i18n/client";

export function PrintButton({ label }: { label?: string }) {
  const t = useT();
  return <button className="btn-secondary no-print" onClick={() => window.print()}><Printer className="size-4" /> {label ?? t("طباعة")}</button>;
}
