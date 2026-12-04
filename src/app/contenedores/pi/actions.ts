"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { obtenerPerfilActual } from "@/lib/perfil";
import { nombreArchivoSeguro } from "@/lib/form-helpers";
import { paginasDePdf } from "@/lib/pi-pdf";
import { leerPi, type PiLeido } from "@/lib/pi-proveedor";
import type { DecisionRenglon, EntradaConfirmarPi } from "@/lib/pi-cruce";
import { sinColumnasFaltantes } from "@/lib/columnas-faltantes";
import { guardarEnCatalogo, skusExistentes } from "@/lib/catalogo";
import { CAPACIDAD_CBM_DEFAULT, LIMITE_PESO_KG_DEFAULT, skuLibre, skuNuevo, skuSugerido } from "@/lib/calculos";
import { siguienteNumeroContenedor } from "@/lib/planeador";
import type { Contenedor, Marca, Producto, ProductoCatalogo } from "@/lib/tipos";

const TAMANO_MAXIMO = 10 * 1024 * 1024;

async function soloDueno() {
  const perfil = await obtenerPerfilActual();
  return perfil?.rol === "dueno";
}

function faltaSql0064(mensaje: string | null | undefined) {
  return /pedidos_china|pedido_linea_id/.test(mensaje ?? "") && /does not exist|schema cache|Could not find/.test(mensaje ?? "");
}

export interface LecturaPi {
  error: string | null;
  archivoRuta?: string;
  archivoNombre?: string;
  pi?: PiLeido;
}

/** Paso 1: sube el PDF al bucket privado `documentos` (carpeta `pi/`) y lo
 * lee. No guarda nada en la base todavía: la vista previa manda. */
export async function leerPiAccion(formData: FormData): Promise<LecturaPi> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede subir un PI." };
  const archivo = formData.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) return { error: "Elige el PDF del PI." };
  if (archivo.size > TAMANO_MAXIMO) return { error: "El PDF pesa más de 10 MB. Pídele al proveedor uno más ligero o compártelo sin fotos." };
  const nombre = nombreArchivoSeguro(archivo.name || "pi.pdf");
  if (!/\.pdf$/i.test(nombre) && archivo.type !== "application/pdf") return { error: "Por ahora solo se lee el PI en PDF." };

  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const supabase = await createClient();
  const ruta = `pi/${crypto.randomUUID()}/${nombre}`;
  const { error: errorSubida } = await supabase.storage.from("documentos").upload(ruta, bytes, { contentType: "application/pdf", upsert: false });
  if (errorSubida) return { error: `No se pudo guardar el archivo: ${errorSubida.message}` };

  let pi: PiLeido;
  try {
    pi = leerPi(await paginasDePdf(bytes));
  } catch (e) {
    return { error: `El archivo se guardó, pero no se pudo leer como PDF: ${e instanceof Error ? e.message : String(e)}` };
  }
  return { error: null, archivoRuta: ruta, archivoNombre: nombre, pi };
}

function redondear(n: number, decimales = 4) {
  const f = 10 ** decimales;
  return Math.round(n * f) / f;
}

/** Paso 2: guarda el PI y sus líneas, crea (o liga) el contenedor y da de
 * alta / liga los productos según lo que Isaac decidió en la vista previa.
 * Si algo truena a medio camino se borra lo que alcanzó a guardarse. */
export async function confirmarPiAccion(entrada: EntradaConfirmarPi): Promise<{ error: string | null; contenedorId?: string; numero?: number; hechos?: string[] }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede registrar un PI." };
  const supabase = await createClient();
  const hechos: string[] = [];
  const deshacer: (() => PromiseLike<unknown>)[] = [];
  const fallar = async (mensaje: string) => {
    for (const d of deshacer.reverse()) await Promise.resolve(d()).catch(() => null);
    return { error: mensaje };
  };

  const { data: contenedoresTodos, error: errorLista } = await supabase.from("contenedores").select("*").returns<Contenedor[]>();
  if (errorLista) return { error: `No se pudieron leer los contenedores: ${errorLista.message}` };

  // 1) Contenedor destino: nuevo (número siguiente, 40' HQ) o uno existente.
  let contenedor: Contenedor | null = null;
  if (entrada.destino.tipo === "NUEVO") {
    const numero = siguienteNumeroContenedor(contenedoresTodos ?? []);
    const fila = {
      numero,
      booking: null,
      estado: "CONFIGURANDOSE",
      flete_dolares: 0,
      flete_tipo_cambio: 0,
      aduana_pesos: 0,
      otros_gastos_dolares: 0,
      otros_gastos_tipo_cambio: 0,
      fabrica_principal: entrada.encabezado.proveedor,
      proveedor_principal: entrada.encabezado.contacto,
      credito_dias: entrada.encabezado.creditoDias || null,
      limite_peso_kg: LIMITE_PESO_KG_DEFAULT,
      capacidad_cbm: CAPACIDAD_CBM_DEFAULT,
    };
    const creado = { fila: null as Contenedor | null };
    const { error } = await sinColumnasFaltantes(fila, async (f) => {
      const r = await supabase.from("contenedores").insert(f).select("*").single<Contenedor>();
      creado.fila = r.data ?? null;
      return r;
    });
    if (error || !creado.fila) return { error: `No se pudo crear el contenedor #${numero}: ${error ?? "sin respuesta"}` };
    contenedor = creado.fila;
    const id = contenedor.id;
    deshacer.push(() => supabase.from("contenedores").delete().eq("id", id));
    await supabase.from("historial_estados_contenedor").insert({ contenedor_id: id, estado: "CONFIGURANDOSE" });
    hechos.push(`Se creó el contenedor #${numero} (configurándose).`);
  } else {
    const destinoId = entrada.destino.contenedorId;
    contenedor = (contenedoresTodos ?? []).find((c) => c.id === destinoId) ?? null;
    if (!contenedor) return { error: "No se encontró el contenedor elegido." };
    if (contenedor.estado !== "CONFIGURANDOSE") return { error: `El contenedor #${contenedor.numero} ya salió de China: un PI solo se liga a un contenedor que se está configurando.` };
    const cambios: Record<string, unknown> = {};
    if (!contenedor.fabrica_principal && entrada.encabezado.proveedor) cambios.fabrica_principal = entrada.encabezado.proveedor;
    if (!contenedor.proveedor_principal && entrada.encabezado.contacto) cambios.proveedor_principal = entrada.encabezado.contacto;
    if (!contenedor.credito_dias && entrada.encabezado.creditoDias) cambios.credito_dias = entrada.encabezado.creditoDias;
    if (Object.keys(cambios).length > 0) await supabase.from("contenedores").update(cambios).eq("id", contenedor.id);
  }
  const contenedorId = contenedor.id;

  // 2) El PI y sus líneas.
  const e = entrada.encabezado;
  const { data: pedido, error: errorPedido } = await supabase
    .from("pedidos_china")
    .insert({
      tipo: "CONTENEDOR",
      numero: e.numero,
      fecha: e.fecha,
      proveedor: e.proveedor,
      contacto: e.contacto,
      total_usd: e.totalUsd ?? entrada.lineas.reduce((s, l) => s + l.importeUsd, 0),
      anticipo_pct: e.anticipoPct,
      anticipo_usd: e.anticipoUsd,
      credito_dias: e.creditoDias,
      condiciones: e.condiciones,
      cbm_total: e.cbmTotal,
      peso_total_kg: e.pesoTotalKg,
      archivo_ruta: entrada.archivoRuta,
      archivo_nombre: entrada.archivoNombre,
      contenedor_id: contenedorId,
      extras: entrada.extras.map((x) => ({ texto: x.texto, monto_usd: x.montoUsd, cbm: x.cbm, peso_kg: x.pesoKg })),
    })
    .select("id")
    .single<{ id: string }>();
  if (errorPedido || !pedido) {
    return fallar(faltaSql0064(errorPedido?.message) ? "Falta correr el SQL 0064 (pedidos_china) en Supabase." : `No se pudo guardar el PI: ${errorPedido?.message ?? "sin respuesta"}`);
  }
  deshacer.push(() => supabase.from("pedidos_china").delete().eq("id", pedido.id));

  const filasLineas = entrada.lineas.map((l, i) => ({
    pedido_id: pedido.id,
    orden: i + 1,
    codigo_proveedor: l.codigoProveedor,
    ubicacion: l.ubicacion,
    nota: l.nota,
    descripcion: l.descripcion || `Línea ${i + 1} sin nombre`,
    spec: l.spec,
    piezas_por_caja: l.piezasPorCaja,
    cantidad: l.cantidad,
    unidad: l.unidad,
    precio_usd: l.precioUsd,
    importe_usd: l.importeUsd,
    cartones: l.cartones,
    peso_carton_kg: l.pesoCartonKg,
    largo_cm: l.largoCm,
    ancho_cm: l.anchoCm,
    alto_cm: l.altoCm,
    cbm: l.cbm,
    peso_kg: l.pesoKg,
    colores: l.colores,
  }));
  const { data: lineasGuardadas, error: errorLineas } = await supabase.from("pedidos_china_lineas").insert(filasLineas).select("id, orden").returns<{ id: string; orden: number }[]>();
  if (errorLineas || !lineasGuardadas) return fallar(`No se pudieron guardar las líneas del PI: ${errorLineas?.message ?? "sin respuesta"}`);
  const idLinea = new Map<number, string>();
  for (const l of lineasGuardadas) idLinea.set(l.orden - 1, l.id);
  hechos.push(`PI ${e.numero ?? "sin número"} guardado con ${filasLineas.length} líneas y el archivo.`);

  // 3) Productos: nuevos, ligados a los que ya estaban, u omitidos.
  const [{ data: marcas }, { data: catalogoCrudo }, { data: ultimoOrden }] = await Promise.all([
    supabase.from("marcas").select("*").is("eliminado_en", null).returns<Marca[]>(),
    supabase.from("productos_catalogo").select("*").is("eliminado_en", null).returns<ProductoCatalogo[]>(),
    supabase.from("productos").select("orden").eq("contenedor_id", contenedorId).order("orden", { ascending: false }).limit(1).maybeSingle<{ orden: number }>(),
  ]);
  const marca = (marcas ?? []).find((m) => m.id === entrada.marcaId) ?? null;
  const catalogo = new Map((catalogoCrudo ?? []).map((p) => [p.sku, p]));
  const existentes = await skusExistentes(supabase);
  let orden = (ultimoOrden?.orden ?? 0) + 1;
  let nuevos = 0;
  let ligados = 0;
  let omitidos = 0;
  const idsCreados: string[] = [];

  for (const d of entrada.decisiones as DecisionRenglon[]) {
    const linea = entrada.lineas[d.lineaIndice];
    if (!linea) continue;
    const lineaId = idLinea.get(d.lineaIndice) ?? null;
    if (d.accion === "OMITIR") {
      omitidos += 1;
      continue;
    }
    if (d.cantidad <= 0) continue;

    if (d.accion === "EXISTENTE" && d.productoId) {
      const cambios: Record<string, unknown> = { pedido_linea_id: lineaId };
      const { data: actual } = await supabase.from("productos").select("*").eq("id", d.productoId).maybeSingle<Producto>();
      if (!actual) return fallar("Uno de los productos del contenedor ya no existe. Vuelve a revisar el PI.");
      const cantidadPi = d.parEsDosPiezas ? d.cantidad * 2 : d.cantidad;
      const precioPi = d.parEsDosPiezas ? redondear(d.precioUsd / 2) : d.precioUsd;
      if (d.usarCantidadPi) cambios.cantidad = cantidadPi;
      if (d.usarPrecioPi) cambios.precio_dolares = precioPi;
      if (!actual.piezas_por_caja || actual.piezas_por_caja <= 1) {
        if (linea.piezasPorCaja) cambios.piezas_por_caja = d.parEsDosPiezas ? linea.piezasPorCaja * 2 : linea.piezasPorCaja;
      }
      if (!actual.largo_cm && linea.largoCm) cambios.largo_cm = linea.largoCm;
      if (!actual.ancho_cm && linea.anchoCm) cambios.ancho_cm = linea.anchoCm;
      if (!actual.alto_cm && linea.altoCm) cambios.alto_cm = linea.altoCm;
      if (!actual.peso_kg && d.pesoKgPieza) cambios.peso_kg = d.pesoKgPieza;
      const { error } = await sinColumnasFaltantes(cambios, (f) => supabase.from("productos").update(f).eq("id", d.productoId!));
      if (error) return fallar(`No se pudo ligar el producto ${actual.sku}: ${error}`);
      ligados += 1;
      continue;
    }

    // NUEVO: ficha del catálogo (restock) o producto desde cero.
    const ficha = d.skuCatalogo ? (catalogo.get(d.skuCatalogo) ?? null) : null;
    const nombre = (d.nombre || linea.descripcion || `Producto línea ${d.lineaIndice + 1}`).trim();
    let sku = ficha?.sku ?? "";
    if (!sku) {
      sku = marca ? skuNuevo(marca.codigo, nombre, d.variante) : skuSugerido(entrada.categoria || "PROD", nombre);
      sku = skuLibre(sku, existentes);
    }
    existentes.add(sku);
    const porKilo = d.pesoPorKilo !== null && d.pesoPorKilo > 0;
    const cantidad = d.parEsDosPiezas ? d.cantidad * 2 : d.cantidad;
    const precio = d.parEsDosPiezas ? redondear(d.precioUsd / 2) : d.precioUsd;
    const piezasPorCaja = d.parEsDosPiezas ? (linea.piezasPorCaja ?? 1) * 2 : (linea.piezasPorCaja ?? ficha?.piezas_por_caja ?? 1);
    const pesoKg = porKilo ? d.pesoPorKilo : (d.pesoKgPieza ?? ficha?.peso_kg ?? null);
    const memo = [linea.nota ? `PI: ${linea.nota}` : null, linea.spec ? linea.spec.replace(/\n/g, " · ").slice(0, 600) : null].filter(Boolean).join(" · ") || null;
    const datos = {
      categoria: entrada.categoria || ficha?.categoria || "",
      fabrica: e.proveedor,
      proveedor: e.contacto,
      imagen_url: ficha?.imagen_url ?? null,
      sku,
      nombre: ficha?.nombre ?? nombre,
      memo,
      cantidad,
      precio_dolares: precio,
      piezas_por_caja: piezasPorCaja || 1,
      largo_cm: linea.largoCm ?? ficha?.largo_cm ?? 0,
      ancho_cm: linea.anchoCm ?? ficha?.ancho_cm ?? 0,
      alto_cm: linea.altoCm ?? ficha?.alto_cm ?? 0,
    };
    const mancuerna = porKilo || d.parEsDosPiezas
      ? {
          es_mancuerna: true,
          peso_unidad: porKilo ? d.pesoPorKilo : pesoKg,
          unidad_peso: "KG",
          vendida_en_par: d.parEsDosPiezas,
          precio_modo: porKilo ? "KG" : "PAR",
          precio_capturado: porKilo ? linea.precioUsd : d.precioUsd,
        }
      : {};
    const creado = { id: null as string | null };
    const { error } = await sinColumnasFaltantes(
      { contenedor_id: contenedorId, ...datos, marca_id: marca?.id ?? ficha?.marca_id ?? null, peso_kg: pesoKg, ...mancuerna, pedido_linea_id: lineaId, orden },
      async (f) => {
        const r = await supabase.from("productos").insert(f).select("id").single<{ id: string }>();
        creado.id = r.data?.id ?? null;
        return r;
      },
    );
    if (error || !creado.id) return fallar(`No se pudo crear el producto "${nombre}": ${error ?? "sin respuesta"}`);
    idsCreados.push(creado.id);
    const idCreado = creado.id;
    deshacer.push(() => supabase.from("productos").delete().eq("id", idCreado));
    orden += 1;
    nuevos += 1;
    await guardarEnCatalogo(supabase, { ...datos, marca_id: marca?.id ?? ficha?.marca_id ?? null, peso_kg: pesoKg, ...mancuerna });
  }

  if (nuevos > 0) hechos.push(`${nuevos} producto${nuevos === 1 ? "" : "s"} nuevo${nuevos === 1 ? "" : "s"} en el contenedor #${contenedor.numero}.`);
  if (ligados > 0) hechos.push(`${ligados} producto${ligados === 1 ? "" : "s"} que ya tenías quedaron ligados a su línea del PI.`);
  if (omitidos > 0) hechos.push(`${omitidos} renglón${omitidos === 1 ? "" : "es"} del PI se dejaron fuera de este contenedor.`);

  revalidatePath(`/contenedores/${contenedorId}`);
  revalidatePath("/contenedores");
  revalidatePath("/contenedores/productos");
  revalidatePath("/contenedores/planeador");
  revalidatePath("/");
  return { error: null, contenedorId, numero: contenedor.numero, hechos };
}

/** Quita un PI del contenedor: se borra el registro y sus líneas (los
 * productos se quedan, solo pierden la liga) y el archivo del bucket. */
export async function quitarPiAccion(pedidoId: string): Promise<{ error: string | null }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede quitar un PI." };
  const supabase = await createClient();
  const { data: pedido } = await supabase.from("pedidos_china").select("id, contenedor_id, archivo_ruta").eq("id", pedidoId).maybeSingle<{ id: string; contenedor_id: string | null; archivo_ruta: string | null }>();
  if (!pedido) return { error: "No se encontró el PI." };
  const { error } = await supabase.from("pedidos_china").delete().eq("id", pedidoId);
  if (error) return { error: `No se pudo quitar el PI: ${error.message}` };
  if (pedido.archivo_ruta) await supabase.storage.from("documentos").remove([pedido.archivo_ruta]).catch(() => null);
  if (pedido.contenedor_id) revalidatePath(`/contenedores/${pedido.contenedor_id}`);
  revalidatePath("/contenedores");
  return { error: null };
}

