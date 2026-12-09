import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { todasLasFilas } from "@/lib/cargar-todo";
import { stockActual } from "@/lib/calculos-stock";
import { obtenerPerfilActual } from "@/lib/perfil";
import { etiquetaMancuerna } from "@/lib/mancuernas";
import { Logo } from "@/components/logo";
import { MenuMas } from "@/app/menu-mas";
import type { WmsCaja } from "@/lib/wms-cajas";
import { ESTADOS_CONTENEDOR, type Contenedor, type MovimientoStock, type Producto, type ProductoCatalogo } from "@/lib/tipos";

// WMS Daymart (0065): lo que se abre al escanear el QR de una caja con la
// cámara del celular. Pensado para bodega: grande, claro, sin dinero.

export default async function CajaEscaneada({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo: crudo } = await params;
  const codigo = decodeURIComponent(crudo).trim().toUpperCase();
  const supabase = await createClient();

  const [perfil, { data: caja, error }] = await Promise.all([
    obtenerPerfilActual(),
    supabase.from("wms_cajas").select("*").eq("codigo", codigo).maybeSingle<WmsCaja>(),
  ]);

  const [{ data: contenedor }, { data: producto }, { data: ficha }, { data: movimientos }] = caja
    ? await Promise.all([
        supabase.from("contenedores").select("id, numero, estado").eq("id", caja.contenedor_id).maybeSingle<Pick<Contenedor, "id" | "numero" | "estado">>(),
        caja.producto_id
          ? supabase.from("productos").select("*").eq("id", caja.producto_id).maybeSingle<Producto>()
          : Promise.resolve({ data: null as Producto | null }),
        supabase.from("productos_catalogo").select("*").eq("sku", caja.sku).maybeSingle<ProductoCatalogo>(),
        todasLasFilas<MovimientoStock>((desde, hasta) =>
          supabase.from("movimientos_stock").select("tipo, cantidad, creado_en, id", { count: "exact" }).eq("sku", caja.sku).order("creado_en").order("id").range(desde, hasta) as never,
        ),
      ])
    : [{ data: null }, { data: null }, { data: null }, { data: null }];

  const foto = producto?.imagen_url || ficha?.imagen_url || null;
  const enBodega = movimientos ? stockActual(movimientos) : null;
  const estado = contenedor ? ESTADOS_CONTENEDOR.find((e) => e.valor === contenedor.estado)?.etiqueta ?? contenedor.estado : null;
  const mancuerna = etiquetaMancuerna(producto);

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="sticky top-0 z-10 border-b border-zinc-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-3">
          <Logo />
          <MenuMas rol={perfil?.rol} />
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <p className="font-mono text-xs text-zinc-500">Caja {codigo}</p>

        {!caja ? (
          <div className="rounded-3xl bg-white p-6 text-center shadow-sm ring-1 ring-zinc-200">
            <p className="text-lg font-semibold text-zinc-900">No encontré esta caja</p>
            <p className="mt-1 text-sm text-zinc-500">
              {error && /wms_cajas/.test(error.message)
                ? "Falta correr el SQL 0065 en Supabase."
                : "El código no existe en el sistema. Revisa que la etiqueta sea de Daymart."}
            </p>
          </div>
        ) : (
          <>
            {caja.anulada_en && (
              <div className="rounded-2xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
                <strong>Esta etiqueta ya no vale.</strong> La caja se quitó del contenedor (cambió la cantidad o se movió el producto). Avísale a Isaac.
              </div>
            )}

            <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-zinc-200">
              {foto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={foto} alt={caja.nombre} className="aspect-square w-full bg-zinc-100 object-contain" />
              ) : (
                <div className="flex aspect-[2/1] w-full items-center justify-center bg-zinc-100 text-sm text-zinc-400">Sin foto</div>
              )}
              <div className="space-y-1 p-5">
                <p className="text-2xl font-semibold leading-tight text-zinc-900">{caja.nombre}</p>
                <p className="font-mono text-lg text-zinc-700">{caja.sku}</p>
                {mancuerna && <p className="text-sm text-zinc-600">🏋️ {mancuerna}</p>}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <Dato titulo="Piezas en esta caja" valor={caja.piezas.toLocaleString("es-MX")} />
              <Dato titulo="Caja" valor={`${caja.caja_de_producto} de ${caja.total_cajas_producto}`} />
              <Dato titulo="Peso aprox." valor={caja.peso_kg ? `${Number(caja.peso_kg).toLocaleString("es-MX", { maximumFractionDigits: 1 })} kg` : "—"} />
            </div>

            <div className="space-y-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-zinc-200">
              {contenedor && (
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-zinc-500">Viene en el contenedor</p>
                    <p className="text-lg font-semibold text-zinc-900">#{contenedor.numero}</p>
                  </div>
                  <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700">{estado}</span>
                </div>
              )}
              {enBodega !== null && (
                <div className="border-t border-zinc-100 pt-3">
                  <p className="text-xs text-zinc-500">En bodega hoy (según el sistema)</p>
                  <p className="text-lg font-semibold text-zinc-900">{enBodega.toLocaleString("es-MX")} pzas</p>
                </div>
              )}
              <p className="border-t border-zinc-100 pt-3 text-xs text-zinc-400">Ubicación en bodega: próximamente (Fase 3 del WMS).</p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Link href={`/stock/producto/${encodeURIComponent(caja.sku)}`} className="flex-1 rounded-2xl bg-zinc-900 px-4 py-3 text-center text-sm font-medium text-white hover:bg-zinc-700">
                Ver ficha del producto
              </Link>
              {contenedor && (
                <Link href={`/contenedores/${contenedor.id}`} className="flex-1 rounded-2xl bg-white px-4 py-3 text-center text-sm font-medium text-zinc-800 ring-1 ring-zinc-200 hover:bg-zinc-50">
                  Ver contenedor
                </Link>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 text-center shadow-sm ring-1 ring-zinc-200">
      <p className="text-[11px] leading-tight text-zinc-500">{titulo}</p>
      <p className="mt-1 text-lg font-semibold text-zinc-900">{valor}</p>
    </div>
  );
}
