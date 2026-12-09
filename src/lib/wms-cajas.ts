// WMS Daymart — Fase 1 (migración 0065): una etiqueta QR por cada caja master
// de un contenedor. La caja es lo que el proveedor empaca en China: con
// `cantidad` y `piezas_por_caja` del producto ya sabemos cuántas son.
//
// Reglas:
// - Cada caja tiene un código único "DM-<contenedor>-<consecutivo>" que NUNCA
//   se reutiliza (si una caja se anula, su número se queda apartado).
// - Si cambia la cantidad de un producto: sube → se crean cajas nuevas al final;
//   baja → se anulan las últimas. Las que siguen valiendo conservan su código.
// - La última caja de un producto puede traer menos piezas (el sobrante).
// - Si el producto se quita o se mueve a otro contenedor, sus cajas se anulan.

import type { SupabaseClient } from "@supabase/supabase-js";

/** El QR siempre apunta a la página real (aunque se generen desde una vista previa). */
export const SITIO_CRM = "https://daymart-crm.vercel.app";

export const TOPE_CAJAS_CONTENEDOR = 5000;

export interface WmsCaja {
  id: string;
  codigo: string;
  contenedor_id: string;
  producto_id: string | null;
  numero: number;
  caja_de_producto: number;
  total_cajas_producto: number;
  sku: string;
  nombre: string;
  piezas: number;
  peso_kg: number | null;
  anulada_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface ProductoParaCajas {
  id: string;
  sku: string;
  nombre: string;
  cantidad: number;
  piezas_por_caja: number;
  peso_kg?: number | null;
}

type CamposCaja = Pick<WmsCaja, "caja_de_producto" | "total_cajas_producto" | "sku" | "nombre" | "piezas" | "peso_kg">;

export interface PlanCajas {
  crear: (CamposCaja & { codigo: string; numero: number; producto_id: string })[];
  actualizar: (CamposCaja & { id: string })[];
  anular: string[];
  /** Productos con cantidad pero sin "piezas por caja": no se les puede sacar etiqueta. */
  sinPiezasPorCaja: { sku: string; nombre: string }[];
  totalVivas: number;
}

export function codigoCaja(numeroContenedor: number, consecutivo: number) {
  return `DM-${numeroContenedor}-${String(consecutivo).padStart(4, "0")}`;
}

export function urlCaja(codigo: string) {
  return `${SITIO_CRM}/w/${encodeURIComponent(codigo)}`;
}

/** Cuántas cajas trae un producto y cuántas piezas lleva cada una (la última, el sobrante). */
export function cajasDeProducto(cantidad: number, piezasPorCaja: number): number[] {
  const cant = Math.max(0, Math.round(Number(cantidad) || 0));
  const ppc = Math.max(0, Math.round(Number(piezasPorCaja) || 0));
  if (!cant || !ppc) return [];
  const total = Math.ceil(cant / ppc);
  return Array.from({ length: total }, (_, i) => (i < total - 1 ? ppc : cant - ppc * (total - 1)));
}

function redondeo(n: number) {
  return Math.round(n * 100) / 100;
}

/** Calcula qué cajas crear, corregir y anular (puro: no toca la base). */
export function planearCajas(numeroContenedor: number, productos: ProductoParaCajas[], existentes: WmsCaja[]): PlanCajas {
  let consecutivo = existentes.reduce((m, c) => Math.max(m, c.numero), 0);
  const vivas = existentes.filter((c) => !c.anulada_en);
  const plan: PlanCajas = { crear: [], actualizar: [], anular: [], sinPiezasPorCaja: [], totalVivas: 0 };
  const idsProductos = new Set(productos.map((p) => p.id));

  for (const p of productos) {
    const piezasPorCaja = cajasDeProducto(p.cantidad, p.piezas_por_caja);
    if (!piezasPorCaja.length && Number(p.cantidad) > 0) plan.sinPiezasPorCaja.push({ sku: p.sku, nombre: p.nombre });
    const mias = vivas
      .filter((c) => c.producto_id === p.id)
      .sort((a, b) => a.caja_de_producto - b.caja_de_producto || a.numero - b.numero);
    const pesoPieza = Number(p.peso_kg) || 0;

    piezasPorCaja.forEach((piezas, i) => {
      const campos: CamposCaja = {
        caja_de_producto: i + 1,
        total_cajas_producto: piezasPorCaja.length,
        sku: p.sku,
        nombre: p.nombre,
        piezas,
        peso_kg: pesoPieza > 0 ? redondeo(pesoPieza * piezas) : null,
      };
      const actual = mias[i];
      if (actual) {
        const cambio =
          actual.caja_de_producto !== campos.caja_de_producto ||
          actual.total_cajas_producto !== campos.total_cajas_producto ||
          actual.sku !== campos.sku ||
          actual.nombre !== campos.nombre ||
          actual.piezas !== campos.piezas ||
          (Number(actual.peso_kg) || null) !== campos.peso_kg;
        if (cambio) plan.actualizar.push({ id: actual.id, ...campos });
      } else {
        consecutivo += 1;
        plan.crear.push({ ...campos, codigo: codigoCaja(numeroContenedor, consecutivo), numero: consecutivo, producto_id: p.id });
      }
    });
    for (const sobra of mias.slice(piezasPorCaja.length)) plan.anular.push(sobra.id);
    plan.totalVivas += piezasPorCaja.length;
  }

  for (const c of vivas) if (!c.producto_id || !idsProductos.has(c.producto_id)) plan.anular.push(c.id);
  return plan;
}

export interface ResultadoCajas {
  error: string | null;
  faltaSql?: boolean;
  creadas: number;
  actualizadas: number;
  anuladas: number;
  total: number;
  sinPiezasPorCaja: { sku: string; nombre: string }[];
}

function esFaltaSql(mensaje: string) {
  return /wms_cajas/.test(mensaje) && /(does not exist|schema cache|not find)/i.test(mensaje);
}

/** Crea / corrige / anula las cajas de un contenedor según sus productos de hoy. */
export async function sincronizarCajasContenedor(supabase: SupabaseClient, contenedorId: string): Promise<ResultadoCajas> {
  const vacio = { creadas: 0, actualizadas: 0, anuladas: 0, total: 0, sinPiezasPorCaja: [] };
  const [{ data: contenedor, error: e1 }, { data: productos, error: e2 }, { data: existentes, error: e3 }] = await Promise.all([
    supabase.from("contenedores").select("id, numero").eq("id", contenedorId).maybeSingle<{ id: string; numero: number }>(),
    supabase.from("productos").select("id, sku, nombre, cantidad, piezas_por_caja, peso_kg, orden").eq("contenedor_id", contenedorId).order("orden", { ascending: true }).returns<ProductoParaCajas[]>(),
    supabase.from("wms_cajas").select("*").eq("contenedor_id", contenedorId).returns<WmsCaja[]>(),
  ]);
  if (e3) return { ...vacio, error: esFaltaSql(e3.message) ? "Falta correr el SQL 0065 en Supabase para crear las etiquetas de las cajas." : e3.message, faltaSql: esFaltaSql(e3.message) };
  if (e1 || e2 || !contenedor) return { ...vacio, error: e1?.message ?? e2?.message ?? "No encontré el contenedor." };

  const plan = planearCajas(contenedor.numero, productos ?? [], existentes ?? []);
  if (plan.totalVivas > TOPE_CAJAS_CONTENEDOR) {
    return { ...vacio, error: `Saldrían ${plan.totalVivas.toLocaleString("es-MX")} cajas: revisa las "piezas por caja" de los productos (el tope es ${TOPE_CAJAS_CONTENEDOR.toLocaleString("es-MX")}).` };
  }

  const ahora = new Date().toISOString();
  for (let i = 0; i < plan.crear.length; i += 500) {
    const lote = plan.crear.slice(i, i + 500).map((c) => ({ ...c, contenedor_id: contenedorId }));
    const { error } = await supabase.from("wms_cajas").insert(lote);
    if (error) return { ...vacio, error: `No se pudieron crear las cajas: ${error.message}` };
  }
  for (let i = 0; i < plan.actualizar.length; i += 20) {
    const resultados = await Promise.all(
      plan.actualizar.slice(i, i + 20).map(({ id, ...campos }) => supabase.from("wms_cajas").update({ ...campos, actualizado_en: ahora }).eq("id", id)),
    );
    const fallo = resultados.find((r) => r.error);
    if (fallo?.error) return { ...vacio, error: `No se pudieron corregir las cajas: ${fallo.error.message}` };
  }
  if (plan.anular.length) {
    for (let i = 0; i < plan.anular.length; i += 300) {
      const { error } = await supabase.from("wms_cajas").update({ anulada_en: ahora, actualizado_en: ahora }).in("id", plan.anular.slice(i, i + 300));
      if (error) return { ...vacio, error: `No se pudieron anular las cajas que sobran: ${error.message}` };
    }
  }
  return {
    error: null,
    creadas: plan.crear.length,
    actualizadas: plan.actualizar.length,
    anuladas: plan.anular.length,
    total: plan.totalVivas,
    sinPiezasPorCaja: plan.sinPiezasPorCaja,
  };
}

/** Frase corta de lo que pasó, para mostrar en pantalla. */
export function textoResultadoCajas(r: ResultadoCajas): string {
  if (r.error) return r.error;
  const partes: string[] = [];
  if (r.creadas) partes.push(`${r.creadas} nuevas`);
  if (r.actualizadas) partes.push(`${r.actualizadas} corregidas`);
  if (r.anuladas) partes.push(`${r.anuladas} anuladas (ya no van)`);
  const cambios = partes.length ? partes.join(", ") : "sin cambios";
  const sin = r.sinPiezasPorCaja.length
    ? ` Ojo: ${r.sinPiezasPorCaja.length} producto(s) no tienen "piezas por caja" y se quedaron sin etiqueta: ${r.sinPiezasPorCaja.map((p) => p.sku).join(", ")}.`
    : "";
  return `Listo: ${r.total.toLocaleString("es-MX")} cajas con etiqueta (${cambios}).${sin}`;
}
