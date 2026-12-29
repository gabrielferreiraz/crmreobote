"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Modal } from "@/components/modal";
import { EquipmentTermDocument, type TermDevice } from "@/lib/terms/equipment-term";
import { downloadEquipmentTermPdf } from "@/lib/terms/export-pdf";

type Doc = { name: string; dateLabel: string; signedAtLabel: string; devices: TermDevice[] };

export function SignedTermDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/terms/equipment/document?userId=${encodeURIComponent(userId)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!res.ok) setError(data.error ?? "Não foi possível abrir o termo.");
        else setDoc(data);
      })
      .catch(() => alive && setError("Falha de conexão."));
    return () => {
      alive = false;
    };
  }, [userId]);

  async function download() {
    const el = sheetRef.current?.querySelector<HTMLElement>("[data-equipment-term-sheet]");
    if (!el || !doc) return;
    setBusy(true);
    setError("");
    try {
      await downloadEquipmentTermPdf(el, doc.name);
    } catch {
      setError("Não foi possível gerar o PDF.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-4xl">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Termo assinado</h2>
        <button type="button" onClick={download} disabled={!doc || busy} className="btn-primary btn-sm">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Baixar termo como PDF
        </button>
      </div>
      {error && <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
      {!doc && !error && <p className="py-10 text-center text-sm text-neutral-500">Carregando…</p>}
      {doc && (
        <div ref={sheetRef} className="max-h-[70vh] overflow-y-auto bg-neutral-200 p-3 sm:p-5 dark:bg-neutral-800">
          <EquipmentTermDocument name={doc.name} dateLabel={doc.dateLabel} signedAtLabel={doc.signedAtLabel} devices={doc.devices} />
        </div>
      )}
    </Modal>
  );
}
