import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { requirePermission } from "@/lib/auth";
import { odooData } from "@/lib/odoo";
import { attempt } from "@/lib/safe";
import { redactReturn, redactReturnSource } from "@/lib/prices";
import { Badge, ErrorBox, PageHeader, formatDate } from "@/components/ui";
import type { Permission } from "@/lib/permissions";
import type { ReturnDoc, ReturnKind, ReturnSource, WarehouseRef } from "@/lib/types";
import { today } from "@/lib/tz";
import { getT } from "@/lib/i18n/server";
import { ReturnForm } from "./form";
import { RETURN, RETURN_STATE } from "./labels";
import { ReturnWorkspace } from "./workspace";

type Options = { warehouses: WarehouseRef[] };

export async function ReturnNew({ kind, searchParams }: { kind: ReturnKind; searchParams: Promise<{ invoice?: string }> }) {
  const t = await getT();
  const L = RETURN[kind];
  const user = await requirePermission(`${L.perm}.edit` as Permission);
  const invoice = Number((await searchParams).invoice);
  const extUserId = user.odooExtId;
  const loaded = await attempt(() => Promise.all([
    odooData<Options>("return_options", {}, { extUserId }),
    Number.isInteger(invoice) && invoice > 0 ? odooData<ReturnSource>("return_invoice", { kind, invoice_id: invoice }, { extUserId }) : null,
  ]));
  return (
    <>
      <PageHeader title={t(L.newTitle)} subtitle={t(L.subtitle)} />
      {loaded.ok ? <ReturnForm kind={kind} can={[...user.permissions]} warehouses={loaded.data[0].warehouses} today={today()}
        source={loaded.data[1] ? redactReturnSource(loaded.data[1], kind, user.permissions) : undefined} /> : <ErrorBox message={loaded.error} />}
    </>
  );
}

export async function ReturnDetail({ kind, params }: { kind: ReturnKind; params: Promise<{ id: string }> }) {
  const t = await getT();
  const L = RETURN[kind];
  const user = await requirePermission(`${L.perm}.view` as Permission);
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const extUserId = user.odooExtId;
  const loaded = await attempt(async () => {
    const [doc, options] = await Promise.all([odooData<ReturnDoc>("return_read", { kind, id }, { extUserId }), odooData<Options>("return_options", {}, { extUserId })]);
    // the other items of its invoice, for whoever edits the draft
    const edits = doc.state === "draft" && doc.invoice && user.permissions.has(`${L.perm}.edit` as Permission);
    return { doc, options, source: edits ? await odooData<ReturnSource>("return_invoice", { kind, invoice_id: doc.invoice!.id }, { extUserId }) : null };
  });
  if (!loaded.ok) {
    if (loaded.code === "not_found") notFound();
    return <><PageHeader title={t(L.one)} /><ErrorBox message={loaded.error} /></>;
  }
  const doc = redactReturn(loaded.data.doc, user.permissions), source = loaded.data.source;
  return (
    <>
      <Link href={L.base} className="tap mb-3 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ChevronRight className="size-4 ltr:rotate-180" /> {t(L.title)}</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{doc.name} <Badge tone={RETURN_STATE[doc.state].tone}>{t(RETURN_STATE[doc.state].label)}</Badge></span>}
        subtitle={<span className="flex flex-wrap gap-x-3"><b className="text-ink">{doc.partner.name}</b><span>{t(L.one)}</span><span>{formatDate(doc.date)}</span><span>{doc.warehouse.name}</span></span>}
      />
      <ReturnWorkspace doc={doc} warehouses={loaded.data.options.warehouses} can={[...user.permissions]} today={today()}
        source={source ? redactReturnSource(source, kind, user.permissions) : undefined} />
    </>
  );
}
