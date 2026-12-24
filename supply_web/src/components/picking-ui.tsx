"use client";

import { Badge } from "@/components/badge";
import { useT } from "@/lib/i18n/client";
import { PICKING_STATE } from "./labels";
import type { PickingState } from "@/lib/types";

export { KIND, PICKING_STATE } from "./labels";

export function PickingStateBadge({ state }: { state: PickingState }) {
  const t = useT();
  const [label, tone] = PICKING_STATE[state] ?? [state, "slate"];
  return <Badge tone={tone}>{t(label)}</Badge>;
}
