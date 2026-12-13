"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { obtenerPerfilActual } from "@/lib/perfil";
import { columnaFaltante, sinColumnasFaltantes } from "@/lib/columnas-faltantes";
import { BOLSA, camposCopiadosDe, piezasAMover, siguienteNumeroContenedor } from "@/lib/planeador";
import type { Contenedor, PrioridadProducto, Producto } from "@/lib/tipos";

async function soloDueno() {
  const perfil = await obtenerPerfilActual();
  return perfil?.rol === "dueno";
}

function revalidarPlaneador(contenedorIds: string[]) {
  revalidatePath("/contenedores/planeador");
  revalidatePath("/contenedores");
  revalidatePath("/contenedores/productos");
  for (const id of contenedorIds) revalidatePath(`/contenedores/${id}`);
}

function faltaSql0059(mensaje: string | null | undefined) {
  return /traslados_producto|prioridad/.test(mensaje ?? "") && /does not exist|schema cache|Could not find/.test(mensaje ?? "");
}

/** Sin el SQL 0065, `contenedor_id` no acepta vacío y Postgres lo dice así. */
function textoErrorBolsa(mensaje: string) {
  return /null value in column "contenedor_id"|not-null constraint/i.test(mensaje) ? "Falta correr el SQL 0065 en Supabase (la bolsa “Por asignar” del Planeador)." : mensaje;
}

/** El siguiente número de orden dentro de un contenedor (o de la bolsa). */
async function siguienteOrden(supabase: Awaited<ReturnType<typeof createClient>>, contenedorId: string | null) {
  const consulta = supabase.from("productos").select("orden");
  const { data } = await (contenedorId ? consulta.eq("contenedor_id", contenedorId) : consulta.is("contenedor_id", null))
    .order("orden", { ascending: false })
    .limit(1)
    .maybeSingle<{ orden: number }>();
  return (data?.orden ?? 0) + 1;
}

/** Pasa `cantidad` piezas de un producto a otro contenedor que también se
 * está configurando, o a la bolsa "Por asignar" (`destinoId = BOLSA`), o de
 * la bolsa a un contenedor. Si se mueven TODAS, el producto cambia de lugar
 * (se va al final de la lista del destino). Si solo una parte, se crea en
 * el destino una fila igual con esas piezas y el original se queda con el
 * resto. Nunca se borra nada. Los abonos de mercancía NO se mueven (son
 * dinero real del contenedor de origen); el planeador avisa si quedan de más. */
export async function moverProductoAContenedor(
  productoId: string,
  destinoId: string,
  cantidadPedida: number,
): Promise<{ error: string | null; parcial?: boolean; cantidad?: number }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede mover productos entre contenedores." };
  const supabase = await createClient();

  const { data: producto, error: errorProducto } = await supabase.from("productos").select("*").eq("id", productoId).maybeSingle<Producto>();
  if (errorProducto || !producto) return { error: `No se encontró el producto${errorProducto ? `: ${errorProducto.message}` : ""}.` };
  const aBolsa = destinoId === BOLSA;
  const origenId = producto.contenedor_id;
  if ((origenId ?? BOLSA) === destinoId) return { error: aBolsa ? "Ese producto ya está en la bolsa." : "Ese producto ya está en ese contenedor." };

  const ids = [origenId, aBolsa ? null : destinoId].filter((x): x is string => Boolean(x));
  const { data: contenedores } = ids.length > 0 ? await supabase.from("contenedores").select("*").in("id", ids).returns<Contenedor[]>() : { data: [] as Contenedor[] };
  const origen = origenId ? (contenedores?.find((c) => c.id === origenId) ?? null) : null;
  const destino = aBolsa ? null : (contenedores?.find((c) => c.id === destinoId) ?? null);
  if (origenId && !origen) return { error: "No se encontró el contenedor de origen." };
  if (!aBolsa && !destino) return { error: "No se encontró el contenedor de destino." };
  if (destino?.eliminado_en) return { error: `El contenedor #${destino.numero} está en la papelera.` };
  if (origen && origen.estado !== "CONFIGURANDOSE") return { error: `El contenedor #${origen.numero} ya no está configurándose: no se puede sacar mercancía de él.` };
  if (destino && destino.estado !== "CONFIGURANDOSE") return { error: `El contenedor #${destino.numero} ya no está configurándose: solo se puede mover a uno que todavía se esté armando.` };

  const cantidad = piezasAMover(producto, cantidadPedida);
  if (cantidad <= 0) return { error: "Pon cuántas piezas quieres mover (al menos 1)." };
  const parcial = cantidad < producto.cantidad;
  const nombreOrigen = origen ? `#${origen.numero}` : "la bolsa";
  const nombreDestino = destino ? `#${destino.numero}` : "la bolsa";

  const nuevoContenedorId = destino ? destino.id : null;
  const orden = await siguienteOrden(supabase, nuevoContenedorId);

  let productoDestinoId = productoId;
  if (!parcial) {
    const { error } = await supabase.from("productos").update({ contenedor_id: nuevoContenedorId, orden }).eq("id", productoId);
    if (error) return { error: `No se pudo mover el producto: ${textoErrorBolsa(error.message)}` };
  } else {
    // Misma ficha (foto, precio, medidas, mancuerna, código ML…) con las
    // piezas que se van; el original se queda con el resto.
    const ficha: Record<string, unknown> = { ...producto };
    delete ficha.id;
    delete ficha.creado_en;
    delete ficha.actualizado_en;
    const creado = { id: null as string | null };
    const { error } = await sinColumnasFaltantes({ ...ficha, contenedor_id: nuevoContenedorId, cantidad, orden }, async (fila) => {
      const r = await supabase.from("productos").insert(fila).select("id").single<{ id: string }>();
      creado.id = r.data?.id ?? null;
      return r;
    });
    if (error) return { error: `No se pudo crear el producto en ${nombreDestino}: ${textoErrorBolsa(error)}` };
    productoDestinoId = creado.id ?? productoId;
    const { error: errorResto } = await supabase.from("productos").update({ cantidad: producto.cantidad - cantidad }).eq("id", productoId);
    if (errorResto) {
      return { error: `Se copiaron ${cantidad} piezas a ${nombreDestino}, pero no se pudo descontar de ${nombreOrigen}: ${errorResto.message}. Corrige la cantidad a mano.` };
    }
  }

  // Historial del traslado (si falta el SQL 0059 no truena: el movimiento ya se hizo).
  await supabase.from("traslados_producto").insert({
    producto_id: productoDestinoId,
    sku: producto.sku,
    nombre: producto.nombre,
    cantidad,
    parcial,
    origen_contenedor_id: origen?.id ?? null,
    destino_contenedor_id: destino?.id ?? null,
    origen_numero: origen?.numero ?? null,
    destino_numero: destino?.numero ?? null,
  });

  revalidarPlaneador([origen?.id, destino?.id].filter((x): x is string => Boolean(x)));
  return { error: null, parcial, cantidad };
}

/** Pasa TODOS los productos de un contenedor configurándose a la bolsa
 * "Por asignar" (Isaac, 13 dic: "que no se pierda ningún producto ni por
 * nada"): solo cambia a qué lugar pertenecen, nada se borra, y al final se
 * verifica que el contenedor quedó en cero. */
export async function vaciarContenedorABolsa(contenedorId: string): Promise<{ error: string | null; movidos: number; numero?: number }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede vaciar un contenedor.", movidos: 0 };
  const supabase = await createClient();
  const { data: contenedor } = await supabase.from("contenedores").select("*").eq("id", contenedorId).maybeSingle<Contenedor>();
  if (!contenedor) return { error: "No se encontró el contenedor.", movidos: 0 };
  if (contenedor.eliminado_en) return { error: `El contenedor #${contenedor.numero} está en la papelera.`, movidos: 0 };
  if (contenedor.estado !== "CONFIGURANDOSE") return { error: `El contenedor #${contenedor.numero} ya no está configurándose: no se puede vaciar.`, movidos: 0 };

  const { data: productos, error: errorLista } = await supabase.from("productos").select("*").eq("contenedor_id", contenedorId).order("orden", { ascending: true }).returns<Producto[]>();
  if (errorLista) return { error: `No se pudieron leer los productos: ${errorLista.message}`, movidos: 0 };
  if (!productos || productos.length === 0) return { error: `El contenedor #${contenedor.numero} ya está vacío.`, movidos: 0, numero: contenedor.numero };

  let orden = await siguienteOrden(supabase, null);
  let movidos = 0;
  for (const p of productos) {
    const { error } = await supabase.from("productos").update({ contenedor_id: null, orden: orden++ }).eq("id", p.id);
    if (error) return { error: `Se pasaron ${movidos} de ${productos.length} productos y falló “${p.nombre}”: ${textoErrorBolsa(error.message)}`, movidos, numero: contenedor.numero };
    movidos += 1;
  }
  // Doble revisión: no debe quedar ninguno en el contenedor.
  const { count } = await supabase.from("productos").select("id", { count: "exact", head: true }).eq("contenedor_id", contenedorId);
  if ((count ?? 0) > 0) return { error: `Se pasaron ${movidos} productos, pero el contenedor #${contenedor.numero} todavía marca ${count}. Recarga y revisa.`, movidos, numero: contenedor.numero };

  await supabase.from("traslados_producto").insert(
    productos.map((p) => ({
      producto_id: p.id,
      sku: p.sku,
      nombre: p.nombre,
      cantidad: p.cantidad,
      parcial: false,
      origen_contenedor_id: contenedor.id,
      destino_contenedor_id: null,
      origen_numero: contenedor.numero,
      destino_numero: null,
    })),
  );
  revalidarPlaneador([contenedor.id]);
  return { error: null, movidos, numero: contenedor.numero };
}

/** Crea el siguiente contenedor (número más alto + 1) en "Configurándose"
 * copiando del de origen el proveedor, el límite de peso, la capacidad y
 * los gastos estimados (ver `camposCopiadosDe`). */
export async function crearContenedorSiguiente(desdeId: string | null): Promise<{ error: string | null; id: string | null; numero: number | null }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede crear contenedores.", id: null, numero: null };
  const supabase = await createClient();

  const { data: todos, error: errorLista } = await supabase.from("contenedores").select("*").returns<Contenedor[]>();
  if (errorLista) return { error: `No se pudieron leer los contenedores: ${errorLista.message}`, id: null, numero: null };
  // Sin origen (solo hay bolsa) se crea con los valores por defecto (40' HQ).
  const origen = desdeId ? (todos ?? []).find((c) => c.id === desdeId) : null;
  if (desdeId && !origen) return { error: "No se encontró el contenedor de origen.", id: null, numero: null };
  const numero = siguienteNumeroContenedor(todos ?? []);

  const creado = { id: null as string | null };
  const { error } = await sinColumnasFaltantes(
    { numero, booking: null, estado: "CONFIGURANDOSE", ...(origen ? camposCopiadosDe(origen) : {}) },
    async (fila) => {
      const r = await supabase.from("contenedores").insert(fila).select("id").single<{ id: string }>();
      creado.id = r.data?.id ?? null;
      return r;
    },
  );
  if (error || !creado.id) return { error: `No se pudo crear el contenedor #${numero}: ${error ?? "sin respuesta"}`, id: null, numero: null };

  await supabase.from("historial_estados_contenedor").insert({ contenedor_id: creado.id, estado: "CONFIGURANDOSE" });

  revalidarPlaneador([creado.id]);
  revalidatePath("/");
  return { error: null, id: creado.id, numero };
}

/** Urgencia del producto (Urgente / Normal / Puede esperar). */
export async function cambiarPrioridadProducto(productoId: string, prioridad: PrioridadProducto): Promise<{ error: string | null }> {
  if (!(await soloDueno())) return { error: "Solo el dueño puede cambiar la urgencia." };
  if (!["URGENTE", "NORMAL", "PUEDE_ESPERAR"].includes(prioridad)) return { error: "Urgencia no válida." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("productos").update({ prioridad }).eq("id", productoId).select("contenedor_id").maybeSingle<{ contenedor_id: string | null }>();
  if (error) {
    if (columnaFaltante(error.message) === "prioridad" || faltaSql0059(error.message)) {
      return { error: "Falta correr el SQL 0059 en Supabase para poder guardar la urgencia." };
    }
    return { error: `No se pudo guardar la urgencia: ${error.message}` };
  }
  revalidarPlaneador(data?.contenedor_id ? [data.contenedor_id] : []);
  return { error: null };
}
