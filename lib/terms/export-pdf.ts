/** "Baixar PDF" do termo: fotografa a folha (A4) e monta o PDF — igual em qualquer computador. */
export async function downloadEquipmentTermPdf(sheet: HTMLElement, personName: string): Promise<void> {
  await document.fonts.ready;
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const canvas = await html2canvas(sheet, {
    backgroundColor: "#ffffff",
    logging: false,
    scale: 3,
    windowWidth: 1200,
    onclone: (doc) => {
      const el = doc.querySelector<HTMLElement>("[data-equipment-term-sheet]");
      el?.style.setProperty("box-shadow", "none");
      el?.style.setProperty("width", "794px");
      el?.style.setProperty("min-height", "1123px");
      // O PDF é para imprimir e assinar à caneta: sem a linha "Assinado digitalmente".
      el?.querySelector("[data-term-signed-line]")?.remove();
      el?.querySelector<HTMLElement>("[data-term-signature]")?.style.setProperty("margin-top", "62pt");
    },
  });
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const h = Math.min(297, (canvas.height / canvas.width) * 210);
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.95), "JPEG", 0, 0, 210, h, "term", "MEDIUM");
  const clean = personName.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim();
  pdf.setProperties({ title: "Termo de Compromisso de Utilização dos Equipamentos" });
  pdf.save(`Termo de Compromisso - ${clean || "usuario"}.pdf`);
}
