"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { obtenerPerfilActual } from "@/lib/perfil";
import { nombreArchivoSeguro } from "@/lib/form-helpers";
import { leerPdf } from "@/lib/pi-pdf";
import { leerPi, type PiLeido } from "@/lib/pi-proveedor";
import type { DecisionRenglon, EntradaConfirmarPi } from "@/lib/pi-cruce";
import { sinColumnasFaltantes } from "@/lib/columnas-faltantes";
import { guardarEnCatalogo, skusExistentes } from "@/lib/catalogo";
import { CAPACIDAD_CBM_DEFAULT, LIMITE_PESO_KG_DEFAULT, skuLibre, skuNuevo, skuSugerido } from "@/lib/calculos";
import { camposCopiadosDe, siguienteNumeroContenedor } from "@/lib/planeador";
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
  let fotos: Awaited<ReturnType<typeof leerPdf>>["imagenes"];
  let diagnosticoFotos: Awaited<ReturnType<typeof leerPdf>>["diagnostico"];
  try {
    const lectura = await leerPdf(bytes);
    fotos = lectura.imagenes;
    diagnosticoFotos = lectura.diagnostico;
    pi = leerPi(lectura.paginas);
  } catch (e) {
    console.error("[PI] No se pudo leer el PDF", e);
    return { error: `El archivo se guardó, pero no se pudo leer como PDF: ${e instanceof Error ? e.message : String(e)}. Abre “¿No jala? Probar el lector” (abajo) y manda la captura.` };
  }

  // Las fotos que cayeron en algún renglón se suben al bucket público de
  // productos (igual que las fotos de celular) y la línea se queda con su link.
  const claves = Array.from(new Set(pi.lineas.map((l) => l.imagenClave).filter((c): c is string => Boolean(c) && fotos.has(c!))));
  const urls = new Map<string, string>();
  const erroresSubida: string[] = [];
  if (claves.length > 0) {
    const carpeta = `pi/${crypto.randomUUID()}`;
    for (let i = 0; i < claves.length; i += 6) {
      await Promise.all(
        claves.slice(i, i + 6).map(async (clave) => {
          const foto = fotos.get(clave)!;
          const rutaFoto = `${carpeta}/${clave.replace(/[^a-zA-Z0-9_-]/g, "")}.jpg`;
          try {
            // Mismo bucket y misma forma que las fotos de Mercado Libre (`copiarImagenMl`).
            const cuerpo = foto.jpeg.buffer.slice(foto.jpeg.byteOffset, foto.jpeg.byteOffset + foto.jpeg.byteLength) as ArrayBuffer;
            const { error } = await supabase.storage.from("productos").upload(rutaFoto, cuerpo, { contentType: "image/jpeg" });
            if (error) {
              if (erroresSubida.length < 3) erroresSubida.push(error.message);
              return;
            }
            urls.set(clave, supabase.storage.from("productos").getPublicUrl(rutaFoto).data.publicUrl);
          } catch (e) {
            if (erroresSubida.length < 3) erroresSubida.push(e instanceof Error ? e.message : String(e));
          }
        }),
      );
    }
    for (const linea of pi.lineas) linea.imagenUrl = linea.imagenClave ? (urls.get(linea.imagenClave) ?? null) : null;
  }
  // Diagnóstico de fotos en la pantalla (4 dic, Isaac: "no me jalan"): dice
  // cuántas trae el PDF, cuántas cayeron en un renglón y cuántas se guardaron.
  const conFoto = pi.lineas.filter((l) => l.imagenUrl).length;
  const partes = [`Fotos: el PDF trae ${diagnosticoFotos.imagenesEnPdf} imagen${diagnosticoFotos.imagenesEnPdf === 1 ? "" : "es"}`];
  if (diagnosticoFotos.chicas > 0) partes.push(`${diagnosticoFotos.chicas} chica${diagnosticoFotos.chicas === 1 ? "" : "s"} (logos) se ignoran`);
  partes.push(`${fotos.size} usable${fotos.size === 1 ? "" : "s"}`, `${claves.length} cayeron en algún renglón`, `${urls.size} guardada${urls.size === 1 ? "" : "s"}`, `${conFoto} de ${pi.lineas.length} líneas con foto`);
  let textoFotos = partes.join(" · ") + ".";
  if (diagnosticoFotos.errores.length > 0) textoFotos += ` Problemas al leerlas: ${diagnosticoFotos.errores.join(" | ")}.`;
  if (erroresSubida.length > 0) textoFotos += ` Problemas al guardarlas: ${erroresSubida.join(" | ")}.`;
  if (conFoto < pi.lineas.length || diagnosticoFotos.errores.length > 0 || erroresSubida.length > 0) pi.avisos.push(textoFotos);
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
    imagen_url: l.imagenUrl,
  }));
  let { data: lineasGuardadas, error: errorLineas } = await supabase.from("pedidos_china_lineas").insert(filasLineas).select("id, orden").returns<{ id: string; orden: number }[]>();
  if (errorLineas && /imagen_url/.test(errorLineas.message)) {
    // El SQL 0064 viejo no traía la columna de la foto: se guardan sin ella.
    ({ data: lineasGuardadas, error: errorLineas } = await supabase
      .from("pedidos_china_lineas")
      .insert(filasLineas.map((f) => {
        const sinFoto: Record<string, unknown> = { ...f };
        delete sinFoto.imagen_url;
        return sinFoto;
      }))
      .select("id, orden")
      .returns<{ id: string; orden: number }[]>());
  }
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
  const idsLigados = new Set<string>();
  /** Piezas que el contenedor tenía de más respecto al PI (para moverlas). */
  const sobrasPorProducto = new Map<string, { producto: Producto; piezas: number }>();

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
      if (d.usarCantidadPi) {
        cambios.cantidad = cantidadPi;
        if (actual.cantidad > cantidadPi) sobrasPorProducto.set(actual.id, { producto: actual, piezas: actual.cantidad - cantidadPi });
      }
      if (d.usarPrecioPi) cambios.precio_dolares = precioPi;
      if (!actual.imagen_url && linea.imagenUrl) cambios.imagen_url = linea.imagenUrl;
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
      idsLigados.add(actual.id);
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
      imagen_url: ficha?.imagen_url ?? linea.imagenUrl ?? null,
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

  // Lo que el PI no cubre se va a la bolsa "Por asignar" del Planeador o a
  // otro contenedor (Isaac, 4 dic: "le subo el PDF al 16 y mover el resto…
  // irlo recorriendo"; 13 dic: la bolsa).
  const idsTocados = new Set([...idsLigados, ...idsCreados]);
  if (entrada.destino.tipo === "EXISTENTE" && entrada.sobrantes?.accion === "MOVER") {
    const { data: enContenedor } = await supabase.from("productos").select("*").eq("contenedor_id", contenedorId).order("orden").returns<Producto[]>();
    const sinCubrir = (enContenedor ?? []).filter((p) => !idsTocados.has(p.id));
    const sobras = Array.from(sobrasPorProducto.values());
    if (sinCubrir.length > 0 || sobras.length > 0) {
      const aBolsa = entrada.sobrantes.destino === "BOLSA";
      let destino: Contenedor | null = null;
      let destinoValido = aBolsa;
      if (entrada.sobrantes.destino === "NUEVO") {
        const numero = siguienteNumeroContenedor(contenedoresTodos ?? []);
        const creado = { fila: null as Contenedor | null };
        const { error } = await sinColumnasFaltantes({ numero, booking: null, estado: "CONFIGURANDOSE", ...camposCopiadosDe(contenedor) }, async (f) => {
          const r = await supabase.from("contenedores").insert(f).select("*").single<Contenedor>();
          creado.fila = r.data ?? null;
          return r;
        });
        if (error || !creado.fila) {
          hechos.push(`⚠ No se pudo crear el contenedor #${numero} para lo que sobra: ${error ?? "sin respuesta"}. Lo que sobra se quedó en el #${contenedor.numero}.`);
        } else {
          destino = creado.fila;
          destinoValido = true;
          await supabase.from("historial_estados_contenedor").insert({ contenedor_id: destino.id, estado: "CONFIGURANDOSE" });
          hechos.push(`Se creó el contenedor #${numero} (configurándose) para lo que sobra.`);
        }
      } else if (!aBolsa) {
        destino = (contenedoresTodos ?? []).find((c) => c.id === entrada.sobrantes!.destino && !c.eliminado_en && c.estado === "CONFIGURANDOSE") ?? null;
        if (!destino) hechos.push(`⚠ El contenedor elegido para lo que sobra ya no se está configurando: todo se quedó en el #${contenedor.numero}.`);
        else destinoValido = true;
      }
      if (destinoValido) {
        const destinoId = destino?.id ?? null;
        const nombreDestino = destino ? `el contenedor #${destino.numero}` : "la bolsa “Por asignar” del Planeador";
        const textoError = (m: string) => (/null value in column "contenedor_id"|not-null constraint/i.test(m) ? "falta correr el SQL 0065 (la bolsa del Planeador)" : m);
        const consultaUltimo = supabase.from("productos").select("orden");
        const { data: ultimoDestino } = await (destinoId ? consultaUltimo.eq("contenedor_id", destinoId) : consultaUltimo.is("contenedor_id", null))
          .order("orden", { ascending: false })
          .limit(1)
          .maybeSingle<{ orden: number }>();
        let ordenDestino = (ultimoDestino?.orden ?? 0) + 1;
        let movidos = 0;
        let piezasMovidas = 0;
        const traslados: Record<string, unknown>[] = [];
        for (const p of sinCubrir) {
          const { error } = await supabase.from("productos").update({ contenedor_id: destinoId, orden: ordenDestino++ }).eq("id", p.id);
          if (error) {
            hechos.push(`⚠ No se pudo mover ${p.nombre}: ${textoError(error.message)}`);
            continue;
          }
          movidos += 1;
          traslados.push({ producto_id: p.id, sku: p.sku, nombre: p.nombre, cantidad: p.cantidad, parcial: false, origen_contenedor_id: contenedor.id, destino_contenedor_id: destinoId, origen_numero: contenedor.numero, destino_numero: destino?.numero ?? null });
        }
        for (const { producto, piezas } of sobras) {
          // Misma ficha con las piezas de más; el original ya quedó con lo del PI.
          const ficha: Record<string, unknown> = { ...producto };
          delete ficha.id;
          delete ficha.creado_en;
          delete ficha.actualizado_en;
          delete ficha.pedido_linea_id;
          const creado = { id: null as string | null };
          const { error } = await sinColumnasFaltantes({ ...ficha, contenedor_id: destinoId, cantidad: piezas, orden: ordenDestino++ }, async (f) => {
            const r = await supabase.from("productos").insert(f).select("id").single<{ id: string }>();
            creado.id = r.data?.id ?? null;
            return r;
          });
          if (error) {
            hechos.push(`⚠ No se pudieron pasar ${piezas} pzas de ${producto.nombre} a ${nombreDestino}: ${textoError(error)}`);
            continue;
          }
          piezasMovidas += piezas;
          traslados.push({ producto_id: creado.id, sku: producto.sku, nombre: producto.nombre, cantidad: piezas, parcial: true, origen_contenedor_id: contenedor.id, destino_contenedor_id: destinoId, origen_numero: contenedor.numero, destino_numero: destino?.numero ?? null });
        }
        if (traslados.length > 0) await supabase.from("traslados_producto").insert(traslados);
        if (movidos > 0) hechos.push(`${movidos} producto${movidos === 1 ? "" : "s"} que no vienen en el PI se pasaron a ${nombreDestino}.`);
        if (piezasMovidas > 0) hechos.push(`${piezasMovidas.toLocaleString("es-MX")} piezas de más (según el PI) se pasaron a ${nombreDestino}.`);
        if (destino) revalidatePath(`/contenedores/${destino.id}`);
      }
    }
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

