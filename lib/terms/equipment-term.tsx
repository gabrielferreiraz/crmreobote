// Documento do Termo de Compromisso de Utilização dos Equipamentos.
// Reprodução fiel do modelo "Termo de Compromisso de Utilização dos Equipamentos.docx"
// (folha A4 branca, Times New Roman 12 pt, mesmos textos e linhas).
// Edite SÓ este arquivo para mudar o texto. Não coloque senhas nem IMEI aqui.

export const EQUIPMENT_TERM_TITLE = "Termo de Compromisso de Utilização dos Equipamentos";

export type TermDevice = { kind: "CELULAR" | "TABLET"; model: string };

/** Linha em branco para preencher à mão (igual aos sublinhados do modelo). */
function Blank({ w = "100%" }: { w?: string }) {
  return <span className="inline-block h-[1em] border-b border-black align-baseline" style={{ width: w }} />;
}

export function EquipmentTermDocument({
  name,
  dateLabel,
  devices,
  signedAtLabel,
}: {
  name: string;
  dateLabel: string;
  devices: TermDevice[];
  /** Preenchido quando o termo já foi assinado digitalmente. */
  signedAtLabel?: string;
}) {
  const tablets = devices.filter((d) => d.kind === "TABLET");
  const phones = devices.filter((d) => d.kind === "CELULAR");

  return (
    // Papel: A4 (210 × 297 mm); margens do modelo: topo 23 mm, lados ~28 mm.
    <div
      data-equipment-term-sheet
      className="mx-auto w-full max-w-[210mm] bg-white text-black shadow-md"
      style={{
        fontFamily: '"Times New Roman", Times, serif',
        fontSize: "12pt",
        lineHeight: 1.15,
        minHeight: "297mm",
        padding: "23mm clamp(14px, 13.6%, 28.5mm) 10mm",
      }}
    >
      <h1 className="text-center font-normal" style={{ fontSize: "14pt" }}>
        {EQUIPMENT_TERM_TITLE}
      </h1>

      <div style={{ marginTop: "28pt" }}>
        <p>Patrimônio n°:</p>
        <p style={{ marginTop: "9pt" }}>Data: {dateLabel}</p>
        <p style={{ marginTop: "9pt" }}>Equipamento (s):</p>
        {tablets.length > 0 ? (
          tablets.map((d, i) => <p key={`t${i}`}>Modelo Tablet: {d.model}</p>)
        ) : (
          <p>Modelo Tablet:</p>
        )}
        {phones.length > 0 ? (
          phones.map((d, i) => <p key={`c${i}`}>Modelo Celular: {d.model}</p>)
        ) : (
          <p>Modelo Celular:</p>
        )}
      </div>

      <p className="text-center" style={{ marginTop: "30pt" }}>
        Declaração
      </p>

      <p style={{ marginTop: "9pt", lineHeight: 1.28 }}>
        Declaro para fins de RESPONSABILIDADE, que recebi nesta data o(s) equipamento(s) acima citado(s) em perfeitas
        condições de uso, para fins de:
      </p>
      <div style={{ marginTop: "18pt" }}>
        <Blank />
      </div>
      <div style={{ marginTop: "18pt" }}>
        <Blank />
      </div>
      <p style={{ marginTop: "6pt", lineHeight: 1.28 }}>
        , devendo zelar pela sua guarda, conservação e devolução no prazo devido, e nas condições de liberação,
        comprometendo-me a substituí-lo em caso de perda ou estrago irreparável, por idêntico ou similar.
      </p>

      <p style={{ marginTop: "8pt" }}>Nome Completo: {name}</p>
      <p style={{ marginTop: "8pt" }}>
        Fone: <Blank w="45%" />
      </p>

      <p style={{ marginTop: "30pt", lineHeight: 1.28 }}>
        RECEBI O EQUIPAMENTO/MATERIAL DESTA SOLICITAÇÃO EM PERFEITAS CONDIÇÕES.
      </p>

      {/* Linha de assinatura (198 pt de largura, centralizada, como no modelo). */}
      <div data-term-signature style={{ marginTop: signedAtLabel ? "30pt" : "62pt" }}>
        {signedAtLabel && (
          <p data-term-signed-line className="mx-auto text-center" style={{ fontSize: "10pt", marginBottom: "6pt" }}>
            Assinado digitalmente por {name} em {signedAtLabel}
          </p>
        )}
        <div className="mx-auto border-t border-black" style={{ width: "198pt", maxWidth: "100%" }} />
        <p className="text-center" style={{ marginTop: "9pt" }}>
          Assinatura do solicitante
        </p>
      </div>

      <p style={{ marginTop: "28pt" }}>
        Liberado por: <Blank w="55%" />
      </p>

      <p style={{ marginTop: "22pt", lineHeight: 2 }}>
        PREVISÃO DE DEVOLUÇÃO: <Blank w="2.2em" /> / <Blank w="2.2em" /> / <Blank w="2.8em" /> DATA DA DEVOLUÇÃO:{" "}
        <Blank w="2.2em" /> / <Blank w="2.2em" /> / <Blank w="2.8em" />
      </p>
    </div>
  );
}
