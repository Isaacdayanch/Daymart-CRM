"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { nombreArchivoSeguro, texto } from "@/lib/form-helpers";
import { obtenerPerfilActual } from "@/lib/perfil";
import { completarColumnasOmitidas, insertarMovimientosStock } from "@/lib/movimientos-stock";
import { guardarEnCatalogo } from "@/lib/catalogo";
import { todasLasFilas } from "@/lib/cargar-todo";
import { stockActual } from "@/lib/calculos-stock";
import { costoUnitarioConFlete, estadoSegunRecibido, fechaLimitePago, montoRecibido, totalOrden } from "@/lib/calculos-compras";
import { registrarPagoFactura } from "@/app/finanzas/actions";
import type { CondicionesPago, FacturaPendiente, MovimientoStock, OrdenCompra, OrdenCompraLinea, PagoFactura, ProveedorMx } from "@/lib/tipos";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const CONDICIONES: CondicionesPago[] = ["ANTICIPADO", "AL_RECIBIR", "CREDITO"];

async function soloDueno() {
  const perfil = await obtenerPerfilActual();
  return perfil?.rol === "dueno";
}

function fechaDesdeFormulario(valor: FormDataEntryValue | null, siVacio: string | null = new Date().toISOString()) {
  return typeof valor === "string" && valor ? new Date(`${valor}T12:00:00`).toISOString() : siVacio;
}

/** Sin el SQL 0056 las tablas no existen: se dice claro en vez de un error críptico. */
function mensajeError(mensaje: string) {
  return /does not exist|schema cache|relation .* ordenes_compra|proveedores_mx/i.test(mensaje) ? `Falta correr el SQL 0056 en Supabase para activar Compras (${mensaje}).` : mensaje;
}

function refrescarCompras(ordenId?: string) {
  for (const ruta of ["/compras", "/compras/por-recibir", "/compras/proveedores", "/compras/nueva", "/finanzas", "/finanzas/facturas", "/stock", "/stock/movimientos", "/stock/restock", "/"]) revalidatePath(ruta);
  if (ordenId) {
    revalidatePath(`/compras/${ordenId}`);
    revalidatePath(`/compras/${ordenId}/editar`);
    revalidatePath(`/compras/${ordenId}/imprimir`);
  }
}

function leerCondiciones(formData: FormData): { condiciones: CondicionesPago; dias: number | null } {
  const c = texto(formData, "condiciones_pago") as CondicionesPago | null;
  const condiciones = c && CONDICIONES.includes(c) ? c : "AL_RECIBIR";
  const diasNum = Number(formData.get("dias_credito"));
  const dias = condiciones === "CREDITO" && Number.isFinite(diasNum) && diasNum > 0 ? Math.round(diasNum) : null;
  return { condiciones, dias };
}

// ---------- Proveedores ----------

function datosProveedor(formData: FormData) {
  const { condiciones, dias } = leerCondiciones(formData);
  return {
    nombre: texto(formData, "nombre"),
    contacto: texto(formData, "contacto"),
    telefono: texto(formData, "telefono"),
    correo: texto(formData, "correo"),
    rfc: texto(formData, "rfc"),
    notas: texto(formData, "notas"),
    condiciones_pago: condiciones,
    dias_credito: dias,
  };
}

export async function crearProveedor(formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto.", id: null };
  const supabase = await createClient();
  const datos = datosProveedor(formData);
  if (!datos.nombre) return { error: "Falta el nombre del proveedor.", id: null };
  const { data, error } = await supabase.from("proveedores_mx").insert(datos).select("id").single<{ id: string }>();
  if (error || !data) return { error: mensajeError(error?.message ?? "No se pudo guardar el proveedor."), id: null };
  refrescarCompras();
  return { error: null, id: data.id };
}

export async function actualizarProveedor(proveedorId: string, formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = datosProveedor(formData);
  if (!datos.nombre) return { error: "Falta el nombre del proveedor." };
  const { data: previo } = await supabase.from("proveedores_mx").select("nombre").eq("id", proveedorId).maybeSingle<{ nombre: string }>();
  const { error } = await supabase.from("proveedores_mx").update(datos).eq("id", proveedorId);
  if (error) return { error: mensajeError(error.message) };
  // Si cambió el nombre, sus cuentas por pagar en Finanzas lo siguen (es el
  // mismo proveedor).
  if (previo && previo.nombre !== datos.nombre) {
    const { data: ordenes } = await supabase.from("ordenes_compra").select("id").eq("proveedor_id", proveedorId).returns<{ id: string }[]>();
    const ids = (ordenes ?? []).map((o) => o.id);
    if (ids.length) await supabase.from("facturas_pendientes").update({ proveedor: datos.nombre }).in("orden_compra_id", ids);
  }
  refrescarCompras();
  return { error: null };
}

/** Lo manda a "eliminado" (sus órdenes pasadas lo siguen necesitando). Solo
 * si no tiene órdenes abiertas ni cuentas por pagar con saldo. */
export async function eliminarProveedor(proveedorId: string) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const { count } = await supabase.from("ordenes_compra").select("id", { count: "exact", head: true }).eq("proveedor_id", proveedorId).in("estado", ["PEDIDA", "PARCIAL"]);
  if (count && count > 0) return { error: "Este proveedor tiene órdenes sin recibir — recíbelas o cancélalas antes de quitarlo." };
  const { error } = await supabase.from("proveedores_mx").update({ eliminado_en: new Date().toISOString() }).eq("id", proveedorId);
  if (error) return { error: mensajeError(error.message) };
  refrescarCompras();
  return { error: null };
}

// ---------- Órdenes de compra ----------

interface LineaEntrada {
  sku: string;
  nombre: string;
  imagenUrl: string | null;
  piezasPorCaja: number;
  cantidad: number;
  precioUnitario: number;
  /** Producto que no existe todavía en el CRM: se da de alta al guardar la orden. */
  nuevo?: { marcaId: string | null; categoria: string | null } | null;
  /** Al editar: id de la línea que ya existía en la orden (null = línea nueva). */
  lineaId?: string | null;
}

function leerLineas(formData: FormData): { lineas: LineaEntrada[] | null; error: string | null } {
  const crudo = formData.get("lineas");
  let lineas: LineaEntrada[];
  try {
    lineas = typeof crudo === "string" ? JSON.parse(crudo) : [];
  } catch {
    return { lineas: null, error: "No se pudieron leer los productos de la orden." };
  }
  if (!Array.isArray(lineas) || lineas.length === 0) return { lineas: null, error: "Agrega al menos un producto a la orden." };
  for (const l of lineas) {
    l.sku = (l.sku ?? "").trim().toUpperCase();
    if (!l.sku || !l.nombre || !(Number(l.cantidad) > 0)) return { lineas: null, error: "Hay un producto sin SKU, sin nombre o con cantidad inválida." };
    if (!Number.isFinite(Number(l.precioUnitario)) || Number(l.precioUnitario) < 0) return { lineas: null, error: `El precio de ${l.nombre} no es válido.` };
    l.cantidad = Number(l.cantidad);
    l.precioUnitario = Number(l.precioUnitario);
    l.piezasPorCaja = Number(l.piezasPorCaja) > 0 ? Number(l.piezasPorCaja) : 1;
  }
  return { lineas, error: null };
}

async function subirFotoProducto(supabase: Supabase, archivo: FormDataEntryValue | null, sku: string) {
  if (!(archivo instanceof File) || archivo.size === 0) return { url: null, error: null };
  const ruta = `compras/${sku}-${crypto.randomUUID().slice(0, 8)}-${nombreArchivoSeguro(archivo.name)}`;
  const { error } = await supabase.storage.from("productos").upload(ruta, archivo);
  if (error) return { url: null, error: error.message };
  return { url: supabase.storage.from("productos").getPublicUrl(ruta).data.publicUrl, error: null };
}

/** Da de alta en el catálogo los productos nuevos de la orden (con su foto)
 * y deja la URL de la foto en la línea. */
async function darDeAltaNuevos(supabase: Supabase, lineas: LineaEntrada[], formData: FormData) {
  for (const l of lineas) {
    if (!l.nuevo) continue;
    const { url, error } = await subirFotoProducto(supabase, formData.get(`imagen_${l.sku}`), l.sku);
    if (error) return { error: `No se pudo subir la foto de ${l.nombre}: ${error}` };
    if (url) l.imagenUrl = url;
    const r = await guardarEnCatalogo(supabase, {
      sku: l.sku,
      nombre: l.nombre,
      marca_id: l.nuevo.marcaId,
      categoria: l.nuevo.categoria,
      imagen_url: l.imagenUrl,
      piezas_por_caja: l.piezasPorCaja,
    });
    if (r.error) return { error: `No se pudo dar de alta ${l.nombre} en el catálogo: ${r.error}` };
  }
  return { error: null };
}

async function resolverProveedor(supabase: Supabase, formData: FormData): Promise<{ proveedor: ProveedorMx | null; error: string | null }> {
  const proveedorId = texto(formData, "proveedor_id");
  const nuevoNombre = texto(formData, "nuevo_proveedor_nombre");
  if (proveedorId) {
    const { data } = await supabase.from("proveedores_mx").select("*").eq("id", proveedorId).maybeSingle<ProveedorMx>();
    return data ? { proveedor: data, error: null } : { proveedor: null, error: "No se encontró el proveedor." };
  }
  if (!nuevoNombre) return { proveedor: null, error: "Elige el proveedor (o escribe el nombre de uno nuevo)." };
  const { condiciones, dias } = leerCondiciones(formData);
  const { data, error } = await supabase
    .from("proveedores_mx")
    .insert({ nombre: nuevoNombre, telefono: texto(formData, "nuevo_proveedor_telefono"), condiciones_pago: condiciones, dias_credito: dias })
    .select("*")
    .single<ProveedorMx>();
  if (error || !data) return { proveedor: null, error: mensajeError(error?.message ?? "No se pudo crear el proveedor.") };
  return { proveedor: data, error: null };
}

function leerCabecera(formData: FormData) {
  const { condiciones, dias } = leerCondiciones(formData);
  const flete = Number(formData.get("flete"));
  return {
    bodega_id: texto(formData, "bodega_id"),
    fecha: fechaDesdeFormulario(formData.get("fecha")) as string,
    fecha_entrega: fechaDesdeFormulario(formData.get("fecha_entrega"), null),
    condiciones_pago: condiciones,
    dias_credito: dias,
    flete: Number.isFinite(flete) && flete > 0 ? flete : 0,
    notas_proveedor: texto(formData, "notas_proveedor"),
    notas: texto(formData, "notas"),
  };
}

/** Registra la orden completa en una sola operación: proveedor (nuevo si
 * hace falta), productos nuevos en el catálogo, la orden con sus líneas y
 * su cuenta por pagar en Finanzas → Facturas. Si algo falla a medio
 * camino, se deshace lo que ya se había guardado. */
export async function registrarOrden(formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto.", id: null };
  const supabase = await createClient();

  const { lineas, error: errorLineas } = leerLineas(formData);
  if (!lineas) return { error: errorLineas, id: null };
  const cabecera = leerCabecera(formData);
  if (cabecera.condiciones_pago === "CREDITO" && !cabecera.dias_credito) return { error: "Pon cuántos días de crédito te da el proveedor.", id: null };

  const { proveedor, error: errorProveedor } = await resolverProveedor(supabase, formData);
  if (!proveedor) return { error: errorProveedor, id: null };

  const alta = await darDeAltaNuevos(supabase, lineas, formData);
  if (alta.error) return { error: alta.error, id: null };

  const { data: orden, error: errorOrden } = await supabase
    .from("ordenes_compra")
    .insert({ proveedor_id: proveedor.id, ...cabecera, estado: "PEDIDA" })
    .select("id, numero")
    .single<{ id: string; numero: number }>();
  if (errorOrden || !orden) return { error: mensajeError(errorOrden?.message ?? "No se pudo guardar la orden."), id: null };

  async function deshacer(mensaje: string) {
    await supabase.from("facturas_pendientes").delete().eq("orden_compra_id", orden!.id);
    await supabase.from("ordenes_compra").delete().eq("id", orden!.id);
    return { error: mensaje, id: null };
  }

  const { error: errorInsertLineas } = await supabase.from("orden_compra_lineas").insert(
    lineas.map((l, i) => ({
      orden_id: orden.id,
      sku: l.sku,
      nombre: l.nombre,
      imagen_url: l.imagenUrl,
      piezas_por_caja: l.piezasPorCaja,
      cantidad: l.cantidad,
      precio_unitario: l.precioUnitario,
      orden: i,
    })),
  );
  if (errorInsertLineas) return deshacer(`No se pudieron guardar los productos: ${errorInsertLineas.message}`);

  const lineasCalculo = lineas.map((l) => ({ cantidad: l.cantidad, precio_unitario: l.precioUnitario }));
  const totalPedido = totalOrden(cabecera, lineasCalculo);
  // Una orden que vale $0 (muestras, regalo) no genera cuenta por pagar.
  if (totalPedido <= 0) {
    refrescarCompras(orden.id);
    return { error: null, id: orden.id };
  }
  const { error: errorFactura } = await supabase.from("facturas_pendientes").insert({
    proveedor: proveedor.nombre,
    concepto: `Orden de compra #${orden.numero}`,
    monto: totalPedido,
    moneda: "MXN",
    fecha_emision: cabecera.fecha,
    fecha_limite: fechaLimitePago(cabecera.condiciones_pago, cabecera.dias_credito, cabecera.fecha, cabecera.fecha_entrega, null),
    notas: "Cuenta por pagar de la orden de compra (sin folio todavía).",
    orden_compra_id: orden.id,
  });
  if (errorFactura) return deshacer(`Se guardó la orden pero no su cuenta por pagar en Finanzas: ${mensajeError(errorFactura.message)}`);

  refrescarCompras(orden.id);
  return { error: null, id: orden.id };
}

async function cargarOrden(supabase: Supabase, ordenId: string) {
  const [{ data: orden }, { data: lineas }, { data: factura }] = await Promise.all([
    supabase.from("ordenes_compra").select("*").eq("id", ordenId).maybeSingle<OrdenCompra>(),
    supabase.from("orden_compra_lineas").select("*").eq("orden_id", ordenId).order("orden").returns<OrdenCompraLinea[]>(),
    supabase.from("facturas_pendientes").select("*").eq("orden_compra_id", ordenId).maybeSingle<FacturaPendiente>(),
  ]);
  if (!orden) return null;
  const { data: proveedor } = await supabase.from("proveedores_mx").select("*").eq("id", orden.proveedor_id).maybeSingle<ProveedorMx>();
  return { orden, lineas: lineas ?? [], factura, proveedor };
}

/** Corrige una orden: productos, cantidades, precios, fechas y condiciones.
 * Su cuenta por pagar se actualiza igual. Si la orden YA recibió mercancía
 * (Isaac, 11 dic: "las compras de Seb se tienen que poder editar incluso
 * cuando ya las recibí"), el stock se ajusta solo: ver
 * `actualizarOrdenRecibida`. */
export async function actualizarOrden(ordenId: string, formData: FormData): Promise<{ error: string | null; hechos?: string[] }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  if (datos.orden.estado === "CANCELADA") return { error: "Esta orden está cancelada: ya no se edita." };

  const { lineas, error: errorLineas } = leerLineas(formData);
  if (!lineas) return { error: errorLineas };
  const cabecera = leerCabecera(formData);
  if (cabecera.condiciones_pago === "CREDITO" && !cabecera.dias_credito) return { error: "Pon cuántos días de crédito te da el proveedor." };
  const { proveedor, error: errorProveedor } = await resolverProveedor(supabase, formData);
  if (!proveedor) return { error: errorProveedor };
  const alta = await darDeAltaNuevos(supabase, lineas, formData);
  if (alta.error) return { error: alta.error };

  const yaRecibio = datos.orden.estado !== "PEDIDA" || datos.lineas.some((l) => l.cantidad_recibida > 0);
  if (yaRecibio) return actualizarOrdenRecibida(supabase, { orden: datos.orden, viejas: datos.lineas, factura: datos.factura, proveedor }, lineas, cabecera);

  const { error: errorOrden } = await supabase.from("ordenes_compra").update({ proveedor_id: proveedor.id, ...cabecera }).eq("id", ordenId);
  if (errorOrden) return { error: errorOrden.message };
  const { error: errorBorrar } = await supabase.from("orden_compra_lineas").delete().eq("orden_id", ordenId);
  if (errorBorrar) return { error: errorBorrar.message };
  const { error: errorInsert } = await supabase.from("orden_compra_lineas").insert(
    lineas.map((l, i) => ({ orden_id: ordenId, sku: l.sku, nombre: l.nombre, imagen_url: l.imagenUrl, piezas_por_caja: l.piezasPorCaja, cantidad: l.cantidad, precio_unitario: l.precioUnitario, orden: i })),
  );
  if (errorInsert) return { error: `No se pudieron guardar los productos: ${errorInsert.message}` };

  const lineasCalculo = lineas.map((l) => ({ cantidad: l.cantidad, precio_unitario: l.precioUnitario }));
  const cambiosFactura = {
    proveedor: proveedor.nombre,
    monto: totalOrden(cabecera, lineasCalculo),
    fecha_emision: cabecera.fecha,
    fecha_limite: fechaLimitePago(cabecera.condiciones_pago, cabecera.dias_credito, cabecera.fecha, cabecera.fecha_entrega, null),
  };
  if (datos.factura && cambiosFactura.monto > 0) {
    const { error } = await supabase.from("facturas_pendientes").update(cambiosFactura).eq("id", datos.factura.id);
    if (error) return { error: `La orden se guardó pero no se pudo actualizar su cuenta por pagar: ${error.message}` };
  } else if (datos.factura) {
    await supabase.from("facturas_pendientes").delete().eq("id", datos.factura.id);
  } else if (cambiosFactura.monto > 0) {
    await supabase.from("facturas_pendientes").insert({ ...cambiosFactura, concepto: `Orden de compra #${datos.orden.numero}`, moneda: "MXN", orden_compra_id: ordenId });
  }
  refrescarCompras(ordenId);
  return { error: null };
}

type Cabecera = ReturnType<typeof leerCabecera>;

/** Sube o baja las ENTRADAS de stock de un producto de la orden hasta
 * `objetivo` piezas. Si faltan, inserta una entrada más (misma bodega y
 * fecha que la última); si sobran, se quitan de la entrada más reciente
 * hacia atrás (borrándola si queda en cero). El costo se recalcula después
 * para todas las entradas de la orden. */
async function ajustarEntradasOrden(
  supabase: Supabase,
  entradas: MovimientoStock[],
  objetivo: number,
  plantilla: { sku: string; nombre: string; imagen_url: string | null; piezas_por_caja: number; bodega_id: string | null; referencia: string; orden_compra_id: string; creado_en: string; costo: number },
): Promise<{ error: string | null; hecho: string | null }> {
  const actual = entradas.reduce((s, e) => s + e.cantidad, 0);
  const diferencia = objetivo - actual;
  if (diferencia === 0) return { error: null, hecho: null };
  if (diferencia > 0) {
    const ultima = entradas[entradas.length - 1];
    const fila: Record<string, unknown> = {
      tipo: "ENTRADA",
      sku: plantilla.sku,
      nombre: plantilla.nombre,
      bodega_id: ultima?.bodega_id ?? plantilla.bodega_id,
      cantidad: diferencia,
      piezas_por_caja: plantilla.piezas_por_caja || 1,
      imagen_url: plantilla.imagen_url,
      costo_unitario_pesos: plantilla.costo,
      destino: null,
      referencia: plantilla.referencia,
      orden_compra_id: plantilla.orden_compra_id,
      creado_en: ultima?.creado_en ?? plantilla.creado_en,
    };
    const { data, error, columnasOmitidas } = await insertarMovimientosStock(supabase, [fila]);
    if (error) return { error: `No se pudo dar entrada a ${diferencia} pzas de "${plantilla.nombre}": ${error}`, hecho: null };
    if (data && columnasOmitidas.length) await completarColumnasOmitidas(supabase, data.map((i) => i.id), [fila], columnasOmitidas);
    return { error: null, hecho: `entraron ${diferencia} pzas más de ${plantilla.nombre} al stock` };
  }
  let restante = -diferencia;
  for (const e of [...entradas].reverse()) {
    if (restante <= 0) break;
    const quitar = Math.min(e.cantidad, restante);
    const { error } =
      quitar === e.cantidad
        ? await supabase.from("movimientos_stock").delete().eq("id", e.id)
        : await supabase.from("movimientos_stock").update({ cantidad: e.cantidad - quitar }).eq("id", e.id);
    if (error) return { error: `No se pudo corregir la entrada de "${plantilla.nombre}" en Stock: ${error.message}`, hecho: null };
    restante -= quitar;
  }
  return { error: null, hecho: `salieron ${-diferencia} pzas de ${plantilla.nombre} del stock (se corrigió su entrada)` };
}

/** Edita una orden que YA recibió mercancía (parcial o completa). Reglas:
 * - Producto que ya existía: si estaba recibido completo, lo recibido sigue
 *   a las piezas nuevas (20 → 15 = quedan 15 recibidas y 15 en stock); si
 *   estaba a medias, lo recibido se conserva (tope: las piezas nuevas). Si
 *   cambias el producto (otro SKU), las piezas que habían entrado pasan al
 *   SKU nuevo.
 * - Producto quitado: sus entradas salen del stock.
 * - Producto agregado: en una orden ya RECIBIDA entra al stock de una vez
 *   (se te había pasado capturarlo); en una PARCIAL queda por recibir.
 * - Nada se hace si alguna baja dejaría el stock en negativo (ya vendiste
 *   esas piezas): se avisa antes de tocar nada.
 * - Después se recalcula el costo de TODAS las entradas de la orden (precio
 *   + flete repartido) y la cuenta por pagar (los pagos se respetan). */
async function actualizarOrdenRecibida(
  supabase: Supabase,
  datos: { orden: OrdenCompra; viejas: OrdenCompraLinea[]; factura: FacturaPendiente | null; proveedor: ProveedorMx },
  lineas: LineaEntrada[],
  cabecera: Cabecera,
): Promise<{ error: string | null; hechos?: string[] }> {
  const { orden, viejas, factura, proveedor } = datos;
  const hechos: string[] = [];
  const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const viejasPorId = new Map(viejas.map((l) => [l.id, l]));
  const idsQueSiguen = new Set(lineas.map((l) => l.lineaId).filter((id): id is string => Boolean(id)));
  const quitadas = viejas.filter((v) => !idsQueSiguen.has(v.id));

  const { data: entradasOrden, error: errorEntradas } = await supabase
    .from("movimientos_stock")
    .select("*")
    .eq("orden_compra_id", orden.id)
    .eq("tipo", "ENTRADA")
    .order("creado_en")
    .returns<MovimientoStock[]>();
  if (errorEntradas) return { error: `No se pudo leer el stock de esta orden: ${errorEntradas.message}` };
  const entradasDe = (sku: string) => (entradasOrden ?? []).filter((e) => e.sku === sku);

  // Plan por línea: qué queda recibido y cuánto baja del stock de cada SKU.
  type Plan = { vieja: OrdenCompraLinea | null; nueva: LineaEntrada | null; indice: number; recibida: number };
  const planes: Plan[] = lineas.map((l, i) => {
    const vieja = l.lineaId ? (viejasPorId.get(l.lineaId) ?? null) : null;
    let recibida: number;
    if (vieja) recibida = vieja.cantidad_recibida >= vieja.cantidad ? l.cantidad : Math.min(vieja.cantidad_recibida, l.cantidad);
    else recibida = orden.estado === "RECIBIDA" ? l.cantidad : 0;
    return { vieja, nueva: l, indice: i, recibida };
  });
  for (const q of quitadas) planes.push({ vieja: q, nueva: null, indice: -1, recibida: 0 });

  const bajaPorSku = new Map<string, number>();
  for (const p of planes) {
    if (!p.vieja) continue;
    const actual = entradasDe(p.vieja.sku).reduce((s, e) => s + e.cantidad, 0);
    const cambiaSku = p.nueva !== null && p.nueva.sku !== p.vieja.sku;
    const baja = !p.nueva || cambiaSku ? actual : Math.max(actual - p.recibida, 0);
    if (baja > 0) bajaPorSku.set(p.vieja.sku, (bajaPorSku.get(p.vieja.sku) ?? 0) + baja);
  }
  if (bajaPorSku.size > 0) {
    const skus = Array.from(bajaPorSku.keys());
    const { data: movs, error } = await todasLasFilas<MovimientoStock>((desde, hasta) =>
      supabase.from("movimientos_stock").select("*", { count: "exact" }).in("sku", skus).order("creado_en").order("id").range(desde, hasta),
    );
    if (error) return { error: `No se pudo revisar el stock: ${error.message}` };
    for (const [sku, baja] of bajaPorSku) {
      const stock = stockActual((movs ?? []).filter((m) => m.sku === sku));
      if (stock - baja < 0) {
        const nombre = viejas.find((v) => v.sku === sku)?.nombre ?? sku;
        return {
          error: `No se puede: ya saliste de piezas de "${nombre}" que entraron con esta orden (quitarle ${baja} dejaría el stock en ${stock - baja}). Corrige primero esas salidas en Stock.`,
        };
      }
    }
  }

  // 1) Cabecera (el log de lo que cambió se agrega a las notas al final).
  const { error: errorOrden } = await supabase.from("ordenes_compra").update({ proveedor_id: proveedor.id, ...cabecera }).eq("id", orden.id);
  if (errorOrden) return { error: errorOrden.message };

  // 2) Líneas y stock.
  const referencia = `Orden de compra #${orden.numero} — ${proveedor.nombre}`;
  const fechaEntrada = orden.recibida_en ?? new Date().toISOString();
  const bodegaEntrada = cabecera.bodega_id ?? orden.bodega_id;
  const lineasFinales: OrdenCompraLinea[] = [];
  const skusTocados = new Set<string>();
  for (const p of planes) {
    if (p.nueva && p.vieja) {
      const l = p.nueva;
      const v = p.vieja;
      const campos = { sku: l.sku, nombre: l.nombre, imagen_url: l.imagenUrl ?? v.imagen_url, piezas_por_caja: l.piezasPorCaja, cantidad: l.cantidad, precio_unitario: l.precioUnitario, orden: p.indice, cantidad_recibida: p.recibida };
      const { error } = await supabase.from("orden_compra_lineas").update(campos).eq("id", v.id);
      if (error) return { error: `No se pudo guardar “${l.nombre}”: ${error.message}`, hechos };
      lineasFinales.push({ ...v, ...campos });
      skusTocados.add(v.sku);
      skusTocados.add(l.sku);
      const entradas = entradasDe(v.sku);
      if (l.sku !== v.sku && entradas.length > 0) {
        const { error: errorMover } = await supabase
          .from("movimientos_stock")
          .update({ sku: l.sku, nombre: l.nombre, imagen_url: campos.imagen_url, piezas_por_caja: l.piezasPorCaja })
          .in("id", entradas.map((e) => e.id));
        if (errorMover) return { error: `La orden se guardó, pero no se pudo pasar el stock de ${v.sku} a ${l.sku}: ${errorMover.message}`, hechos };
        hechos.push(`${entradas.reduce((s, e) => s + e.cantidad, 0)} pzas que habían entrado como ${v.sku} ahora son ${l.sku}`);
      }
      const ajuste = await ajustarEntradasOrden(supabase, entradas, p.recibida, {
        sku: l.sku, nombre: l.nombre, imagen_url: campos.imagen_url, piezas_por_caja: l.piezasPorCaja, bodega_id: bodegaEntrada, referencia, orden_compra_id: orden.id, creado_en: fechaEntrada, costo: l.precioUnitario,
      });
      if (ajuste.error) return { error: ajuste.error, hechos };
      if (ajuste.hecho) hechos.push(ajuste.hecho);
      if (v.cantidad !== l.cantidad) hechos.push(`${l.nombre}: ${v.cantidad} → ${l.cantidad} pzas`);
      if (Math.abs(v.precio_unitario - l.precioUnitario) > 0.004) hechos.push(`${l.nombre}: ${pesos(v.precio_unitario)} → ${pesos(l.precioUnitario)} por pieza`);
      if (v.nombre !== l.nombre || v.sku !== l.sku) hechos.push(`${v.nombre} (${v.sku}) → ${l.nombre} (${l.sku})`);
    } else if (p.nueva) {
      const l = p.nueva;
      const { data: creada, error } = await supabase
        .from("orden_compra_lineas")
        .insert({ orden_id: orden.id, sku: l.sku, nombre: l.nombre, imagen_url: l.imagenUrl, piezas_por_caja: l.piezasPorCaja, cantidad: l.cantidad, precio_unitario: l.precioUnitario, orden: p.indice, cantidad_recibida: p.recibida })
        .select("*")
        .single<OrdenCompraLinea>();
      if (error || !creada) return { error: `No se pudo agregar “${l.nombre}”: ${error?.message ?? "sin respuesta"}`, hechos };
      lineasFinales.push(creada);
      skusTocados.add(l.sku);
      if (p.recibida > 0) {
        const ajuste = await ajustarEntradasOrden(supabase, [], p.recibida, {
          sku: l.sku, nombre: l.nombre, imagen_url: l.imagenUrl, piezas_por_caja: l.piezasPorCaja, bodega_id: bodegaEntrada, referencia, orden_compra_id: orden.id, creado_en: fechaEntrada, costo: l.precioUnitario,
        });
        if (ajuste.error) return { error: ajuste.error, hechos };
      }
      hechos.push(`Se agregó ${l.nombre} (${l.cantidad} pzas${p.recibida > 0 ? ", ya en stock" : ", por recibir"})`);
    } else if (p.vieja) {
      const v = p.vieja;
      const entradas = entradasDe(v.sku);
      if (entradas.length > 0) {
        const { error } = await supabase.from("movimientos_stock").delete().in("id", entradas.map((e) => e.id));
        if (error) return { error: `No se pudo quitar del stock “${v.nombre}”: ${error.message}`, hechos };
      }
      const { error } = await supabase.from("orden_compra_lineas").delete().eq("id", v.id);
      if (error) return { error: `No se pudo quitar “${v.nombre}” de la orden: ${error.message}`, hechos };
      skusTocados.add(v.sku);
      const piezas = entradas.reduce((s, e) => s + e.cantidad, 0);
      hechos.push(`Se quitó ${v.nombre}${piezas > 0 ? ` y sus ${piezas} pzas salieron del stock` : ""}`);
    }
  }
  lineasFinales.sort((a, b) => a.orden - b.orden);

  // 3) Costo de TODAS las entradas de la orden (precio + flete repartido).
  const ordenNueva = { ...orden, ...cabecera };
  for (const l of lineasFinales) {
    if (l.cantidad_recibida <= 0) continue;
    const costo = Math.round(costoUnitarioConFlete(l, lineasFinales, ordenNueva.flete) * 100) / 100;
    const { error } = await supabase.from("movimientos_stock").update({ costo_unitario_pesos: costo }).eq("orden_compra_id", orden.id).eq("sku", l.sku).eq("tipo", "ENTRADA");
    if (error) return { error: `La orden quedó guardada, pero no se pudo actualizar el costo en Stock de “${l.nombre}”: ${error.message}`, hechos };
  }

  // 4) Estado y fecha de recepción.
  const estado = estadoSegunRecibido(lineasFinales);
  const recibidaEn = estado === "RECIBIDA" ? (orden.recibida_en ?? fechaEntrada) : orden.recibida_en;
  const { error: errorEstado } = await supabase.from("ordenes_compra").update({ estado, recibida_en: recibidaEn }).eq("id", orden.id);
  if (errorEstado) return { error: `La orden quedó guardada, pero no se pudo actualizar su estado: ${errorEstado.message}`, hechos };
  if (estado !== orden.estado) hechos.push(`La orden pasó de ${orden.estado} a ${estado}`);

  // 5) Cuenta por pagar: lo recibido (si ya llegó algo) o el total; los pagos se respetan.
  const recibioAlgo = lineasFinales.some((l) => l.cantidad_recibida > 0);
  const monto = recibioAlgo ? montoRecibido(ordenNueva, lineasFinales) : totalOrden(ordenNueva, lineasFinales);
  const cambiosFactura = {
    proveedor: proveedor.nombre,
    monto: Math.max(monto, 0.01),
    fecha_emision: cabecera.fecha,
    fecha_limite: fechaLimitePago(cabecera.condiciones_pago, cabecera.dias_credito, cabecera.fecha, cabecera.fecha_entrega, recibidaEn ?? null),
  };
  if (factura) {
    const { error } = await supabase.from("facturas_pendientes").update(cambiosFactura).eq("id", factura.id);
    if (error) return { error: `La orden y el stock quedaron bien, pero no se pudo actualizar la cuenta por pagar: ${error.message}`, hechos };
    if (Math.abs(factura.monto - cambiosFactura.monto) > 0.004) hechos.push(`Cuenta por pagar: ${pesos(factura.monto)} → ${pesos(cambiosFactura.monto)}`);
  } else if (monto > 0) {
    const { error } = await supabase.from("facturas_pendientes").insert({ ...cambiosFactura, concepto: `Orden de compra #${orden.numero}`, moneda: "MXN", orden_compra_id: orden.id });
    if (error) return { error: `La orden y el stock quedaron bien, pero no se pudo crear la cuenta por pagar: ${error.message}`, hechos };
    hechos.push(`Se creó la cuenta por pagar por ${pesos(monto)}`);
  }

  // 6) Que quede anotado en la orden.
  if (hechos.length > 0) {
    const fechaTexto = new Date().toLocaleDateString("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "short", year: "numeric" });
    const nota = `Orden editada el ${fechaTexto} (ya con mercancía recibida): ${hechos.join("; ")}.`;
    await supabase.from("ordenes_compra").update({ notas: cabecera.notas ? `${cabecera.notas}\n${nota}` : nota }).eq("id", orden.id);
  }

  refrescarCompras(orden.id);
  for (const sku of skusTocados) revalidatePath(`/stock/producto/${encodeURIComponent(sku)}`);
  revalidatePath("/stock");
  return { error: null, hechos };
}

/** Recibe mercancía de la orden (completa o en partes): genera las ENTRADAS
 * de stock con el costo por pieza (precio + flete repartido), suma lo
 * recibido en cada línea, actualiza el estado y ajusta la cuenta por pagar a
 * lo que de verdad llegó. */
export async function recibirOrden(ordenId: string, formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  const { orden, lineas, factura, proveedor } = datos;
  if (orden.estado === "CANCELADA") return { error: "Esta orden está cancelada." };
  if (orden.estado === "RECIBIDA") return { error: "Esta orden ya está cerrada." };

  const bodegaId = texto(formData, "bodega_id") ?? orden.bodega_id;
  if (!bodegaId) return { error: "Elige a qué bodega entra la mercancía." };
  const fecha = fechaDesdeFormulario(formData.get("fecha")) as string;
  let recibidas: { lineaId: string; cantidad: number }[];
  try {
    const crudo = formData.get("recibidas");
    recibidas = typeof crudo === "string" ? JSON.parse(crudo) : [];
  } catch {
    return { error: "No se pudo leer qué llegó." };
  }
  const conAlgo = recibidas.filter((r) => Number(r.cantidad) > 0);
  if (!conAlgo.length) return { error: "Pon cuántas piezas llegaron de al menos un producto." };

  const entradas: Record<string, unknown>[] = [];
  const nuevasRecibidas = new Map<string, number>();
  for (const r of conAlgo) {
    const linea = lineas.find((l) => l.id === r.lineaId);
    if (!linea) return { error: "Una de las líneas ya no existe en la orden." };
    const cantidad = Number(r.cantidad);
    nuevasRecibidas.set(linea.id, linea.cantidad_recibida + cantidad);
    entradas.push({
      tipo: "ENTRADA",
      sku: linea.sku,
      nombre: linea.nombre,
      bodega_id: bodegaId,
      cantidad,
      piezas_por_caja: linea.piezas_por_caja || 1,
      imagen_url: linea.imagen_url,
      costo_unitario_pesos: Math.round(costoUnitarioConFlete(linea, lineas, orden.flete) * 100) / 100,
      destino: null,
      referencia: `Orden de compra #${orden.numero} — ${proveedor?.nombre ?? "proveedor"}`,
      orden_compra_id: orden.id,
      creado_en: fecha,
    });
  }

  const { data: insertados, error: errorStock, columnasOmitidas } = await insertarMovimientosStock(supabase, entradas);
  if (errorStock) return { error: `No se pudo dar entrada al stock: ${errorStock}` };
  if (insertados && columnasOmitidas.length) await completarColumnasOmitidas(supabase, insertados.map((i) => i.id), entradas, columnasOmitidas);

  for (const [lineaId, total] of nuevasRecibidas) {
    const { error } = await supabase.from("orden_compra_lineas").update({ cantidad_recibida: total }).eq("id", lineaId);
    if (error) return { error: `El stock sí entró, pero no se pudo anotar lo recibido en la orden: ${error.message}` };
  }
  const lineasActualizadas = lineas.map((l) => ({ ...l, cantidad_recibida: nuevasRecibidas.get(l.id) ?? l.cantidad_recibida }));
  const estado = estadoSegunRecibido(lineasActualizadas);
  const recibidaEn = estado === "RECIBIDA" ? fecha : (orden.recibida_en ?? fecha);
  const { error: errorEstado } = await supabase
    .from("ordenes_compra")
    .update({ estado, recibida_en: recibidaEn, bodega_id: bodegaId })
    .eq("id", ordenId);
  if (errorEstado) return { error: `El stock sí entró, pero no se pudo actualizar el estado de la orden: ${errorEstado.message}` };

  if (factura) {
    await supabase
      .from("facturas_pendientes")
      .update({
        monto: Math.max(montoRecibido(orden, lineasActualizadas), 0.01),
        fecha_limite: fechaLimitePago(orden.condiciones_pago, orden.dias_credito, orden.fecha, orden.fecha_entrega, recibidaEn),
      })
      .eq("id", factura.id);
  }

  refrescarCompras(ordenId);
  for (const l of lineasActualizadas) revalidatePath(`/stock/producto/${encodeURIComponent(l.sku)}`);
  return { error: null, estado };
}

/** Corrige el precio por pieza de los productos y/o el flete de una orden
 * AUNQUE ya haya recibido mercancía (Isaac, 2 nov: "¿cómo edito el costo de
 * productos de compras?"). En una sola operación: el precio en la orden, el
 * costo de las piezas que ya entraron a Stock (el costo promedio del
 * producto se recalcula solo porque siempre se calcula del libro de
 * movimientos) y el monto de la cuenta por pagar en Finanzas (los pagos ya
 * registrados se respetan: solo cambia el saldo). Queda anotado en las notas
 * internas de la orden qué cambió y cuándo. */
export async function corregirCostosOrden(
  ordenId: string,
  formData: FormData,
): Promise<{ error: string | null; hechos?: string[] }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  const { orden, lineas, factura, proveedor } = datos;
  if (orden.estado === "CANCELADA") return { error: "Esta orden está cancelada: no hay costo que corregir." };

  const fleteCrudo = formData.get("flete");
  const fleteNuevo = typeof fleteCrudo === "string" && fleteCrudo.trim() !== "" ? Number(fleteCrudo) : orden.flete || 0;
  if (!Number.isFinite(fleteNuevo) || fleteNuevo < 0) return { error: "El flete no puede ser negativo." };

  const cambiosPrecio: { linea: OrdenCompraLinea; precio: number }[] = [];
  for (const linea of lineas) {
    const crudo = formData.get(`precio_${linea.id}`);
    if (typeof crudo !== "string" || crudo.trim() === "") continue;
    const precio = Number(crudo);
    if (!Number.isFinite(precio) || precio < 0) return { error: `El precio de “${linea.nombre}” no es válido.` };
    if (Math.abs(precio - linea.precio_unitario) > 0.004) cambiosPrecio.push({ linea, precio });
  }
  const cambiaFlete = Math.abs(fleteNuevo - (orden.flete || 0)) > 0.004;
  if (!cambiosPrecio.length && !cambiaFlete) return { error: "No cambiaste ningún precio ni el flete." };

  const hechos: string[] = [];
  const pesos = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // 1) La orden: precios por línea y flete.
  for (const c of cambiosPrecio) {
    const { error } = await supabase.from("orden_compra_lineas").update({ precio_unitario: c.precio }).eq("id", c.linea.id);
    if (error) return { error: `No se pudo guardar el precio de “${c.linea.nombre}”: ${error.message}`, hechos };
    hechos.push(`${c.linea.nombre}: ${pesos(c.linea.precio_unitario)} → ${pesos(c.precio)} por pieza`);
  }
  if (cambiaFlete) {
    const { error } = await supabase.from("ordenes_compra").update({ flete: fleteNuevo }).eq("id", ordenId);
    if (error) return { error: `No se pudo guardar el flete: ${error.message}`, hechos };
    hechos.push(`Flete: ${pesos(orden.flete || 0)} → ${pesos(fleteNuevo)}`);
  }

  // 2) El stock: las ENTRADAS que generó esta orden toman el costo nuevo
  //    (precio + flete repartido), igual que se calculó al recibir. Como el
  //    flete se reparte entre TODAS las líneas, cambiar una mueve el costo de
  //    las demás también: se recalculan todas las que ya entraron.
  const lineasNuevas = lineas.map((l) => {
    const cambio = cambiosPrecio.find((c) => c.linea.id === l.id);
    return cambio ? { ...l, precio_unitario: cambio.precio } : l;
  });
  const ordenNueva = { ...orden, flete: fleteNuevo };
  let movimientos = 0;
  for (const l of lineasNuevas) {
    if (l.cantidad_recibida <= 0) continue;
    const costo = Math.round(costoUnitarioConFlete(l, lineasNuevas, fleteNuevo) * 100) / 100;
    const { data, error } = await supabase
      .from("movimientos_stock")
      .update({ costo_unitario_pesos: costo })
      .eq("orden_compra_id", ordenId)
      .eq("sku", l.sku)
      .eq("tipo", "ENTRADA")
      .select("id");
    if (error) return { error: `La orden ya quedó corregida, pero no se pudo actualizar el costo en Stock de “${l.nombre}”: ${error.message}`, hechos };
    movimientos += data?.length ?? 0;
  }
  if (movimientos > 0) hechos.push(`Se actualizó el costo de ${movimientos} entrada(s) de stock`);

  // 3) La cuenta por pagar en Finanzas: lo recibido (si ya llegó algo) o el
  //    total de la orden (si todavía no); los pagos se quedan como están.
  const recibioAlgo = lineasNuevas.some((l) => l.cantidad_recibida > 0);
  const monto = recibioAlgo ? montoRecibido(ordenNueva, lineasNuevas) : totalOrden(ordenNueva, lineasNuevas);
  if (factura) {
    const { error } = await supabase.from("facturas_pendientes").update({ monto: Math.max(monto, 0.01) }).eq("id", factura.id);
    if (error) return { error: `La orden y el stock quedaron corregidos, pero no se pudo actualizar la cuenta por pagar: ${error.message}`, hechos };
    hechos.push(`Cuenta por pagar: ${pesos(factura.monto)} → ${pesos(Math.max(monto, 0.01))}`);
  } else if (monto > 0) {
    const { error } = await supabase.from("facturas_pendientes").insert({
      proveedor: proveedor?.nombre ?? "Proveedor",
      concepto: `Orden de compra #${orden.numero}`,
      monto,
      moneda: "MXN",
      fecha_emision: orden.fecha,
      fecha_limite: fechaLimitePago(orden.condiciones_pago, orden.dias_credito, orden.fecha, orden.fecha_entrega, orden.recibida_en ?? null),
      orden_compra_id: ordenId,
    });
    if (error) return { error: `La orden y el stock quedaron corregidos, pero no se pudo crear la cuenta por pagar: ${error.message}`, hechos };
    hechos.push(`Se creó la cuenta por pagar por ${pesos(monto)}`);
  }

  // 4) Que quede anotado en la orden.
  const fechaTexto = new Date().toLocaleDateString("es-MX", { timeZone: "America/Mexico_City", day: "numeric", month: "short", year: "numeric" });
  const nota = `Costo corregido el ${fechaTexto}: ${hechos.filter((h) => !h.startsWith("Se ") && !h.startsWith("Cuenta")).join("; ")}.`;
  await supabase.from("ordenes_compra").update({ notas: orden.notas ? `${orden.notas}\n${nota}` : nota }).eq("id", ordenId);

  refrescarCompras(ordenId);
  for (const l of lineasNuevas) revalidatePath(`/stock/producto/${encodeURIComponent(l.sku)}`);
  return { error: null, hechos };
}

/** "Lo que falta ya no va a llegar": cierra la orden con lo recibido; la
 * cuenta por pagar se queda en lo que sí llegó. */
export async function cerrarOrden(ordenId: string) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  const { orden, lineas, factura } = datos;
  if (orden.estado !== "PEDIDA" && orden.estado !== "PARCIAL") return { error: "Esta orden ya está cerrada o cancelada." };
  const recibido = montoRecibido(orden, lineas);
  if (lineas.every((l) => l.cantidad_recibida <= 0)) return { error: "No has recibido nada de esta orden: si ya no va a llegar, cancélala." };
  const recibidaEn = orden.recibida_en ?? new Date().toISOString();
  const { error } = await supabase.from("ordenes_compra").update({ estado: "RECIBIDA", recibida_en: recibidaEn }).eq("id", ordenId);
  if (error) return { error: error.message };
  if (factura) {
    await supabase
      .from("facturas_pendientes")
      .update({ monto: Math.max(recibido, 0.01), fecha_limite: fechaLimitePago(orden.condiciones_pago, orden.dias_credito, orden.fecha, orden.fecha_entrega, recibidaEn) })
      .eq("id", factura.id);
  }
  refrescarCompras(ordenId);
  return { error: null };
}

/** Cancela la orden: quita sus entradas de stock (si las hubo y el stock no
 * queda en negativo) y su cuenta por pagar (solo si no tiene pagos). */
export async function cancelarOrden(ordenId: string) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  const { orden, lineas, factura } = datos;
  if (orden.estado === "CANCELADA") return { error: "Esta orden ya está cancelada." };

  if (factura) {
    const { count } = await supabase.from("pagos_factura").select("id", { count: "exact", head: true }).eq("factura_id", factura.id);
    if (count && count > 0) return { error: "Esta orden ya tiene pagos registrados. Quita primero esos pagos en Finanzas → Facturas (o déjala cerrada)." };
  }

  // Las entradas que ya se habían generado se quitan, siempre que el stock
  // de cada producto no quede en negativo (si ya vendiste de eso, no se puede).
  const { data: entradas } = await supabase.from("movimientos_stock").select("*").eq("orden_compra_id", ordenId).returns<MovimientoStock[]>();
  if (entradas?.length) {
    const skus = Array.from(new Set(entradas.map((e) => e.sku)));
    const { data: movs } = await supabase.from("movimientos_stock").select("*").in("sku", skus).returns<MovimientoStock[]>();
    for (const sku of skus) {
      const sinEstas = (movs ?? []).filter((m) => m.sku === sku && m.orden_compra_id !== ordenId);
      if (stockActual(sinEstas) < 0) {
        const nombre = lineas.find((l) => l.sku === sku)?.nombre ?? sku;
        return { error: `No se puede cancelar: ya saliste de piezas de "${nombre}" que entraron con esta orden (el stock quedaría en negativo).` };
      }
    }
    const { error } = await supabase.from("movimientos_stock").delete().eq("orden_compra_id", ordenId);
    if (error) return { error: `No se pudieron quitar las entradas de stock: ${error.message}` };
  }
  if (factura) {
    const { error } = await supabase.from("facturas_pendientes").delete().eq("id", factura.id);
    if (error) return { error: `No se pudo quitar la cuenta por pagar: ${error.message}` };
  }
  const { error } = await supabase.from("ordenes_compra").update({ estado: "CANCELADA", cancelada_en: new Date().toISOString() }).eq("id", ordenId);
  if (error) return { error: error.message };
  refrescarCompras(ordenId);
  for (const l of lineas) revalidatePath(`/stock/producto/${encodeURIComponent(l.sku)}`);
  return { error: null };
}

/** Folio de la factura del proveedor (o "sin factura") y fecha límite de
 * pago de la cuenta por pagar de la orden. */
export async function guardarFacturaOrden(ordenId: string, formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const datos = await cargarOrden(supabase, ordenId);
  if (!datos) return { error: "No se encontró la orden." };
  if (!datos.factura) return { error: "Esta orden no tiene cuenta por pagar (está cancelada)." };
  const sinFactura = formData.get("sin_factura") === "true";
  const folio = sinFactura ? null : texto(formData, "folio");
  const fechaLimite = fechaDesdeFormulario(formData.get("fecha_limite"), null);
  const { error } = await supabase
    .from("facturas_pendientes")
    .update({
      folio,
      notas: sinFactura ? "Sin factura (nota de remisión)." : folio ? `Factura ${folio} de la orden de compra #${datos.orden.numero}.` : "Cuenta por pagar de la orden de compra (sin folio todavía).",
      ...(fechaLimite ? { fecha_limite: fechaLimite } : {}),
    })
    .eq("id", datos.factura.id);
  if (error) return { error: error.message };
  refrescarCompras(ordenId);
  return { error: null };
}

/** Registra un pago (anticipo, al recibir o abono a crédito) de la orden:
 * es exactamente el mismo mecanismo de Finanzas → Facturas → "Registrar
 * pago de factura" (sale el dinero real de la cuenta y se abona a la
 * cuenta por pagar). */
export async function registrarPagoOrden(ordenId: string, formData: FormData) {
  if (!(await soloDueno())) return { error: "Solo el dueño puede hacer esto." };
  const supabase = await createClient();
  const { data: factura } = await supabase.from("facturas_pendientes").select("*").eq("orden_compra_id", ordenId).maybeSingle<FacturaPendiente>();
  if (!factura) return { error: "Esta orden no tiene cuenta por pagar." };
  const { data: pagos } = await supabase.from("pagos_factura").select("*").eq("factura_id", factura.id).returns<PagoFactura[]>();
  const saldo = factura.monto - (pagos ?? []).reduce((s, p) => s + p.monto, 0);
  const monto = Number(formData.get("monto"));
  if (!Number.isFinite(monto) || monto <= 0) return { error: "El monto no es válido." };
  if (monto > saldo + 0.01) return { error: `Solo faltan ${saldo.toLocaleString("es-MX", { style: "currency", currency: "MXN" })} por pagar de esta orden.` };
  // La cuenta se elige a propósito (Isaac, 4 nov: "que me pregunte de qué
  // parte de Finanzas quiero que salga"): sin elegir nada no se guarda, y
  // "SIN_CUENTA" es un pago de antes de usar el sistema (solo abona a la
  // cuenta por pagar, sin movimiento de Finanzas).
  const cuentaId = texto(formData, "cuenta_id");
  if (!cuentaId) return { error: "Elige de qué cuenta salió el pago (o \"Sin cuenta\" si fue antes de usar el sistema)." };
  if (cuentaId === "SIN_CUENTA") formData.set("cuenta_id", "");
  formData.set("factura_id", factura.id);
  // Categoría fija en Finanzas para estos pagos (se crea la primera vez).
  if (!texto(formData, "categoria_id") && !texto(formData, "categoria_nueva")) formData.set("categoria_nueva", "Compras a proveedores de México");
  const r = await registrarPagoFactura(formData);
  if (r?.error) return { error: r.error };
  refrescarCompras(ordenId);
  return { error: null };
}
