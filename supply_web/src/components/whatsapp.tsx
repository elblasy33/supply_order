"use client";

import { useEffect, useState } from "react";
import { FileDown, MessageCircle, Send, Share2 } from "lucide-react";
import { partnerUpdate } from "@/app/actions/partners";
import { useCan } from "@/components/can";
import { Dialog } from "@/components/dialog";
import { useAction } from "@/components/use-action";
import { Field } from "@/components/ui";
import { waLink, waNumber } from "@/lib/whatsapp";
import { useT } from "@/lib/i18n/client";

type Props = { partnerId: number; phone: string; text: string; /** a document of this app to send along */ pdf?: { url: string; name: string } };

/** Opens WhatsApp with the message written; nothing is sent until the user presses send there. */
export function WhatsAppButton(props: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-secondary no-print" onClick={() => setOpen(true)}><MessageCircle className="size-4" /> {t("واتساب")}</button>
      {open && <WhatsAppDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function WhatsAppDialog({ partnerId, phone: known, text: start, pdf, onClose }: Props & { onClose: () => void }) {
  const t = useT();
  const can = useCan();
  const { run } = useAction();
  const [phone, setPhone] = useState(known);
  const [text, setText] = useState(start);
  const [keep, setKeep] = useState(!known);
  // the file is fetched before it is asked for: a phone only opens its share sheet straight from a tap
  const [file, setFile] = useState<File | null>(null);
  const url = pdf?.url, name = pdf?.name;
  useEffect(() => {
    if (!url || !name || typeof navigator.canShare !== "function" || !navigator.canShare({ files: [new File([], name, { type: "application/pdf" })] })) return;
    let live = true;
    fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (live && b) setFile(new File([b], name, { type: "application/pdf" })); }).catch(() => {});
    return () => { live = false; };
  }, [url, name]);
  const ready = waNumber(phone) !== "";
  const mayKeep = can.has("partners.edit") && phone.trim() !== known.trim();
  function opened() {
    if (ready && mayKeep && keep) void run(`phone-${partnerId}`, (k) => partnerUpdate(partnerId, { phone }, k), { success: t("حُفظ الرقم في ملف العميل.") });
    onClose();
  }
  return (
    <Dialog open onClose={onClose} title={t("إرسال بالواتساب")} footer={<>
      <button className="btn-ghost" onClick={onClose}>{t("تراجع")}</button>
      {file && <button className="btn-secondary" onClick={() => { navigator.share({ files: [file], text }).catch(() => {}); }}><Share2 className="size-4" /> {t("مشاركة ملف PDF")}</button>}
      {ready ? <a className="btn-primary" target="_blank" rel="noreferrer" href={waLink(phone, text)} onClick={opened}><Send className="size-4" /> {t("فتح واتساب")}</a>
        : <button className="btn-primary" disabled><Send className="size-4" /> {t("فتح واتساب")}</button>}
    </>}>
      <div className="space-y-4">
        <Field label={t("رقم الواتساب")}><input className="input num" type="tel" inputMode="tel" dir="ltr" placeholder="01001234567" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        {mayKeep && ready && <label className="tap flex items-center gap-2 text-sm"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> {t("احفظ الرقم في ملف العميل")}</label>}
        <Field label={t("الرسالة")}><textarea className="input min-h-40" value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <p className="text-xs leading-5 text-muted">{t("يفتح واتساب والرسالة مكتوبة، ولا تُرسل إلا بعد أن تضغط إرسال هناك.")}</p>
        {pdf && !file && <a className="tap inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline" href={pdf.url} download><FileDown className="size-4" /> {t("نزّل ملف PDF لترفقه بالمحادثة")}</a>}
      </div>
    </Dialog>
  );
}
