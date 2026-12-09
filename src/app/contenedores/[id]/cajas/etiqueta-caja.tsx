import type { WmsCaja } from "@/lib/wms-cajas";
import type { Producto } from "@/lib/tipos";

// WMS Daymart (0065): el dibujo de una etiqueta de caja y la hoja de
// instrucciones para el proveedor (inglés / chino).

export interface EtiquetaLista {
  caja: WmsCaja;
  qr: string;
  referencia: string | null;
  mancuerna: string | null;
}

export function EtiquetaCaja({ etiqueta, numeroContenedor, ancho, alto, qr, conCorte }: { etiqueta: EtiquetaLista; numeroContenedor: number; ancho: number; alto: number; qr: number; conCorte: boolean }) {
  const { caja } = etiqueta;
  const largoSku = caja.sku.length;
  const tamanoSku = largoSku <= 14 ? 22 : largoSku <= 20 ? 17 : 13;
  return (
    <div
      className="flex flex-col overflow-hidden text-black"
      style={{ width: `${ancho}mm`, height: `${alto}mm`, padding: "5mm", outline: conCorte ? "0.2mm dashed #c4c4c4" : undefined, outlineOffset: "-0.1mm", fontFamily: "Arial, Helvetica, sans-serif" }}
    >
      <div className="flex items-center justify-between" style={{ fontSize: "9pt" }}>
        <span className="font-bold">CONTENEDOR #{numeroContenedor}</span>
        <span className="font-mono">{caja.codigo}</span>
      </div>
      <div className="mt-[2mm] border-t-[0.6mm] border-black" />
      <p className="mt-[2mm] break-all font-mono font-bold leading-none" style={{ fontSize: `${tamanoSku}pt` }}>
        {caja.sku}
      </p>
      <p className="mt-[1.5mm] line-clamp-2 font-semibold leading-tight" style={{ fontSize: "12pt" }}>
        {caja.nombre}
      </p>
      {etiqueta.mancuerna && <p style={{ fontSize: "9pt" }}>{etiqueta.mancuerna}</p>}
      {etiqueta.referencia && (
        <p className="mt-[1mm] line-clamp-2 leading-tight text-zinc-700" style={{ fontSize: "8pt" }}>
          Ref: {etiqueta.referencia}
        </p>
      )}
      <div className="flex flex-1 items-center justify-center">
        <div className="[&>svg]:block [&>svg]:h-full [&>svg]:w-full" style={{ width: `${qr}mm`, height: `${qr}mm` }} dangerouslySetInnerHTML={{ __html: etiqueta.qr }} />
      </div>
      <div className="grid grid-cols-3 border-t-[0.6mm] border-black pt-[2mm] text-center leading-tight">
        <div>
          <p style={{ fontSize: "7pt" }}>PIEZAS / PCS</p>
          <p className="font-bold" style={{ fontSize: "16pt" }}>{caja.piezas}</p>
        </div>
        <div className="border-x-[0.3mm] border-black">
          <p style={{ fontSize: "7pt" }}>CAJA / CARTON</p>
          <p className="font-bold" style={{ fontSize: "16pt" }}>
            {caja.caja_de_producto}
            <span style={{ fontSize: "10pt" }}> de {caja.total_cajas_producto}</span>
          </p>
        </div>
        <div>
          <p style={{ fontSize: "7pt" }}>PESO / N.W.</p>
          <p className="font-bold" style={{ fontSize: caja.peso_kg ? "14pt" : "11pt" }}>{caja.peso_kg ? `${Number(caja.peso_kg).toLocaleString("es-MX", { maximumFractionDigits: 1 })} kg` : "—"}</p>
        </div>
      </div>
    </div>
  );
}

export function HojaInstrucciones({
  numero,
  resumen,
  total,
}: {
  numero: number;
  resumen: { producto: Producto; cajas: number; piezas: number; primera: string; ultima: string; referencia: string | null }[];
  total: number;
}) {
  return (
    <div className="text-black" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      <p style={{ fontSize: "18pt" }} className="font-bold">
        DAYMART · Container #{numero} — Carton labels
      </p>
      <p style={{ fontSize: "14pt" }} className="mt-1">纸箱标签</p>
      <div className="mt-5 space-y-2 rounded border border-black p-4" style={{ fontSize: "10.5pt" }}>
        <p>
          <strong>Please stick ONE label on EACH carton</strong> (on the side, not on top). Every label is unique: do not copy or reuse labels.
          Labels are grouped by product; check the product name and reference before sticking. Total: <strong>{total} labels</strong>.
        </p>
        <p>请在每个纸箱上贴一张标签（贴在侧面，不要贴在顶部）。每张标签都是唯一的，请勿复印或重复使用。标签按产品分组，贴之前请核对产品名称和参考信息。共 {total} 张标签。</p>
      </div>
      <table className="mt-5 w-full border-collapse" style={{ fontSize: "9pt" }}>
        <thead>
          <tr className="border-b-2 border-black text-left">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Product / 产品</th>
            <th className="py-1 pr-2 text-right">Pcs/ctn</th>
            <th className="py-1 pr-2 text-right">Cartons / 箱数</th>
            <th className="py-1">Labels / 标签</th>
          </tr>
        </thead>
        <tbody>
          {resumen.map((r, i) => (
            <tr key={r.producto.id} className="border-b border-zinc-300 align-top">
              <td className="py-1 pr-2">{i + 1}</td>
              <td className="py-1 pr-2">
                <p className="font-semibold">{r.referencia ?? r.producto.nombre}</p>
                <p className="font-mono text-zinc-700">{r.producto.sku}{r.referencia ? ` · ${r.producto.nombre}` : ""}</p>
              </td>
              <td className="py-1 pr-2 text-right">{r.piezas}</td>
              <td className="py-1 pr-2 text-right font-semibold">{r.cajas}</td>
              <td className="py-1 font-mono">{r.cajas === 1 ? r.primera : `${r.primera} → ${r.ultima}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
