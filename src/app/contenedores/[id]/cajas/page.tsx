import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { etiquetaMancuerna } from "@/lib/mancuernas";
import { urlCaja, type WmsCaja } from "@/lib/wms-cajas";
import type { Contenedor, PedidoChinaLinea, Producto } from "@/lib/tipos";
import { BotonImprimir } from "../imprimir/boton-imprimir";
import { EtiquetaCaja, HojaInstrucciones, type EtiquetaLista } from "./etiqueta-caja";

export const maxDuration = 60;

// WMS Daymart (0065): hoja de etiquetas QR de las cajas de un contenedor.
// Se imprime con el navegador ("Guardar como PDF") y se manda al proveedor.

type ClaveFormato = "a4" | "carta" | "rollo";

const FORMATOS: Record<ClaveFormato, { nombre: string; pagina: string; anchoPagina: number; altoPagina: number; ancho: number; alto: number; columnas: number; porHoja: number; qr: number }> = {
  a4: { nombre: "Hoja A4 · 4 por hoja (lo normal en China)", pagina: "A4", anchoPagina: 210, altoPagina: 297, ancho: 105, alto: 148.5, columnas: 2, porHoja: 4, qr: 56 },
  carta: { nombre: "Hoja carta · 4 por hoja", pagina: "letter", anchoPagina: 215.9, altoPagina: 279.4, ancho: 107.95, alto: 139.7, columnas: 2, porHoja: 4, qr: 50 },
  rollo: { nombre: "Rollo 10 × 15 cm (impresora térmica)", pagina: "100mm 150mm", anchoPagina: 100, altoPagina: 150, ancho: 100, alto: 150, columnas: 1, porHoja: 1, qr: 58 },
};

export default async function EtiquetasCajasPagina({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ formato?: string; producto?: string; instrucciones?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const claveFormato: ClaveFormato = sp.formato === "carta" || sp.formato === "rollo" ? sp.formato : "a4";
  const formato = FORMATOS[claveFormato];
  const conInstrucciones = sp.instrucciones !== "no" && claveFormato !== "rollo";
  const soloProducto = sp.producto || null;

  const supabase = await createClient();
  const [{ data: contenedor }, { data: productos }, { data: cajas, error }] = await Promise.all([
    supabase.from("contenedores").select("*").eq("id", id).maybeSingle<Contenedor>(),
    supabase.from("productos").select("*").eq("contenedor_id", id).order("orden", { ascending: true }).returns<Producto[]>(),
    supabase.from("wms_cajas").select("*").eq("contenedor_id", id).is("anulada_en", null).returns<WmsCaja[]>(),
  ]);
  if (!contenedor) notFound();
  const listaProductos = productos ?? [];

  // Referencia del proveedor (la descripción en inglés del PI): es lo que la
  // fábrica entiende para pegar cada etiqueta en la caja correcta.
  const idsLineas = listaProductos.map((p) => p.pedido_linea_id).filter((x): x is string => Boolean(x));
  const lineasPi = new Map<string, PedidoChinaLinea>();
  if (idsLineas.length) {
    const { data } = await supabase.from("pedidos_china_lineas").select("*").in("id", idsLineas).returns<PedidoChinaLinea[]>();
    for (const l of data ?? []) lineasPi.set(l.id, l);
  }
  const porId = new Map(listaProductos.map((p) => [p.id, p]));
  const ordenDe = new Map(listaProductos.map((p, i) => [p.id, i]));
  const referenciaDe = (p: Producto | undefined) => {
    const l = p?.pedido_linea_id ? lineasPi.get(p.pedido_linea_id) : undefined;
    if (!l) return null;
    return [l.codigo_proveedor, l.descripcion].filter(Boolean).join(" · ") || null;
  };

  // Agrupadas por producto (en el orden del contenedor) y luego caja 1, 2, 3…
  const ordenadas = (cajas ?? [])
    .filter((c) => !soloProducto || c.producto_id === soloProducto)
    .sort((a, b) => (ordenDe.get(a.producto_id ?? "") ?? 9999) - (ordenDe.get(b.producto_id ?? "") ?? 9999) || a.caja_de_producto - b.caja_de_producto);

  const etiquetas: EtiquetaLista[] = await Promise.all(
    ordenadas.map(async (caja) => {
      const p = caja.producto_id ? porId.get(caja.producto_id) : undefined;
      return {
        caja,
        qr: await QRCode.toString(urlCaja(caja.codigo), { type: "svg", margin: 0, errorCorrectionLevel: "M" }),
        referencia: referenciaDe(p),
        mancuerna: etiquetaMancuerna(p),
      };
    }),
  );

  // Resumen por producto para la hoja de instrucciones.
  const resumen = listaProductos
    .map((p) => {
      const suyas = etiquetas.filter((e) => e.caja.producto_id === p.id).map((e) => e.caja);
      if (!suyas.length) return null;
      const numeros = suyas.map((c) => c.numero);
      const primera = suyas.find((c) => c.numero === Math.min(...numeros))!;
      const ultima = suyas.find((c) => c.numero === Math.max(...numeros))!;
      return { producto: p, cajas: suyas.length, piezas: p.piezas_por_caja, primera: primera.codigo, ultima: ultima.codigo, referencia: referenciaDe(p) };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  const paginas: EtiquetaLista[][] = [];
  for (let i = 0; i < etiquetas.length; i += formato.porHoja) paginas.push(etiquetas.slice(i, i + formato.porHoja));

  const href = (cambios: Record<string, string | null>) => {
    const q = new URLSearchParams();
    const base = { formato: claveFormato, producto: soloProducto, instrucciones: sp.instrucciones ?? null, ...cambios };
    for (const [k, v] of Object.entries(base)) if (v) q.set(k, v);
    if (q.get("formato") === "a4") q.delete("formato");
    const s = q.toString();
    return `/contenedores/${id}/cajas${s ? `?${s}` : ""}`;
  };
  const productosConCajas = listaProductos.filter((p) => (cajas ?? []).some((c) => c.producto_id === p.id));

  return (
    <div className="min-h-screen bg-zinc-100 print:bg-white">
      <style>{`@page { size: ${formato.pagina}; margin: 0; } @media print { html, body { margin: 0 !important; padding: 0 !important; background: white !important; } .hoja-wms { margin: 0 !important; box-shadow: none !important; break-after: page; page-break-after: always; } .hoja-wms:last-child { break-after: auto; page-break-after: auto; } .area-wms { display: block !important; padding: 0 !important; gap: 0 !important; } }`}</style>

      <div className="mx-auto max-w-4xl space-y-4 px-4 py-6 print:hidden sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/contenedores/${id}`} className="text-sm font-medium text-zinc-500 hover:text-zinc-900">
            ← Volver al contenedor {contenedor.numero}
          </Link>
          {etiquetas.length > 0 && <BotonImprimir />}
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <h1 className="text-lg font-semibold text-zinc-900">Etiquetas QR de las cajas · Contenedor {contenedor.numero}</h1>
          <p className="mt-1 text-sm text-zinc-600">
            {etiquetas.length.toLocaleString("es-MX")} etiquetas{soloProducto ? " de este producto" : ""} · {paginas.length} hoja{paginas.length === 1 ? "" : "s"}.
            Dale <strong>Imprimir → Guardar como PDF</strong> (escala 100 %, sin márgenes) y mándale el PDF al proveedor.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {(Object.keys(FORMATOS) as ClaveFormato[]).map((k) => (
              <Link key={k} href={href({ formato: k })} className={`rounded-full px-3 py-1.5 ${k === claveFormato ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                {FORMATOS[k].nombre}
              </Link>
            ))}
          </div>
          {claveFormato !== "rollo" && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              <Link href={href({ instrucciones: null })} className={`rounded-full px-3 py-1.5 ${conInstrucciones ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                Con hoja de instrucciones (inglés / chino)
              </Link>
              <Link href={href({ instrucciones: "no" })} className={`rounded-full px-3 py-1.5 ${!conInstrucciones ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                Solo etiquetas
              </Link>
            </div>
          )}
          {productosConCajas.length > 1 && (
            <div className="mt-3 border-t border-zinc-100 pt-3">
              <p className="text-xs text-zinc-500">¿Reimprimir solo un producto?</p>
              <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                <Link href={href({ producto: null })} className={`rounded-full px-2.5 py-1 ${!soloProducto ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                  Todos
                </Link>
                {productosConCajas.map((p) => (
                  <Link key={p.id} href={href({ producto: p.id })} className={`rounded-full px-2.5 py-1 ${soloProducto === p.id ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                    {p.nombre}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
        {error && (
          <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
            {/wms_cajas/.test(error.message) ? "Falta correr el SQL 0065 en Supabase." : error.message}
          </p>
        )}
        {!error && etiquetas.length === 0 && (
          <p className="rounded-xl bg-white p-6 text-center text-sm text-zinc-500">
            Este contenedor todavía no tiene etiquetas. Créalas desde la tarjeta “Etiquetas QR de las cajas” del contenedor.
          </p>
        )}
        {etiquetas.length > 0 && <p className="text-xs font-medium text-zinc-500">Vista previa (así salen impresas)</p>}
      </div>

      <div className="area-wms flex flex-col items-center gap-6 px-4 pb-10 print:p-0">
        {conInstrucciones && etiquetas.length > 0 && (
          <section className="hoja-wms bg-white shadow-sm ring-1 ring-zinc-200 print:ring-0" style={{ width: `${formato.anchoPagina}mm`, minHeight: `${formato.altoPagina}mm`, padding: "14mm" }}>
            <HojaInstrucciones numero={contenedor.numero} resumen={resumen} total={etiquetas.length} />
          </section>
        )}
        {paginas.map((pagina, i) => (
          <section
            key={i}
            className="hoja-wms grid bg-white shadow-sm ring-1 ring-zinc-200 print:ring-0"
            style={{
              width: `${formato.anchoPagina}mm`,
              height: `${formato.altoPagina}mm`,
              gridTemplateColumns: `repeat(${formato.columnas}, ${formato.ancho}mm)`,
              gridAutoRows: `${formato.alto}mm`,
            }}
          >
            {pagina.map((e) => (
              <EtiquetaCaja key={e.caja.id} etiqueta={e} numeroContenedor={contenedor.numero} ancho={formato.ancho} alto={formato.alto} qr={formato.qr} conCorte={formato.porHoja > 1} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
