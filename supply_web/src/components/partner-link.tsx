"use client";

import Link from "next/link";
import { useCan } from "@/components/can";

/** A partner's name; opens their page for who may see it. */
export function PartnerLink({ partner, kind }: { partner: { id: number; name: string }; kind: "customer" | "vendor" }) {
  const can = useCan();
  const name = partner.name || "—";
  return can.has("partners.view") && partner.id ? <Link className="tap font-bold text-ink underline decoration-line decoration-2 underline-offset-4 hover:text-brand-700" href={`/partners/${kind}/${partner.id}`}>{name}</Link> : <b className="text-ink">{name}</b>;
}
