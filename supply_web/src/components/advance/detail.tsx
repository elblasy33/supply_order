import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { redactAdvance } from "@/lib/prices";
import { Badge, ErrorBox, PageHeader, formatDate } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { AdvanceDoc, AdvanceKind, AdvanceOptions } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { AdvanceForm } from "./form";
import { ADVANCE, ADVANCE_STATE } from "./labels";
import { AdvanceWorkspace } from "./workspace";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TZ || "Africa/Cairo" }).format(new Date());

export async function AdvanceNew({ kind }: { kind: AdvanceKind }) {
  const t = await getT();
  const L = ADVANCE[kind];
  const user = await requirePermission(`${L.perm}.edit` as Permission);
  const loaded = await attempt(() => odooData<AdvanceOptions>("advance_options", { kind }, { extUserId: user.odooExtId }));
  return (
    <>
      <PageHeader title={t(L.newTitle)} subtitle={t(L.subtitle)} />
      {loaded.ok ? <AdvanceForm kind={kind} can={[...user.permissions]} options={loaded.data} today={today()} /> : <ErrorBox message={loaded.error} />}
    </>
  );
}

export async function AdvanceDetail({ kind, params }: { kind: AdvanceKind; params: Promise<{ id: string }> }) {
  const t = await getT();
  const L = ADVANCE[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const loaded = await attempt(() => Promise.all([
    odooData<AdvanceDoc>("advance_read", { kind, id }, { extUserId: user.odooExtId }),
    odooData<AdvanceOptions>("advance_options", { kind }, { extUserId: user.odooExtId }),
  ]));
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <><PageHeader title={t(L.one)} /><ErrorBox message={loaded.error} /></>;
  }
  const doc = redactAdvance(loaded.data[0], user.permissions);
  return (
    <>
      <Link href={L.base} className="tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t(L.title)}</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{doc.name} <Badge tone={ADVANCE_STATE[doc.state].tone}>{t(ADVANCE_STATE[doc.state].label)}</Badge></span>}
        subtitle={<span className="flex flex-wrap gap-x-3"><b className="text-ink">{doc.partner.name}</b><span>{t(L.one)}</span><span>{formatDate(doc.date)}</span><span>{doc.warehouse.name}</span></span>}
      />
      <AdvanceWorkspace doc={doc} options={loaded.data[1]} can={[...user.permissions]} today={today()} />
    </>
  );
}
