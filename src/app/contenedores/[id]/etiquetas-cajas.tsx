"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { generarEtiquetasCajas } from "./actions";

/** WMS Daymart (0065): tarjeta "Etiquetas QR de las cajas" del contenedor. */
export function EtiquetasCajas({
  contenedorId,
  totalCajas,
  productosConCajas,
  cajasSegunProductos,
  hayCambios,
  terminada,
  faltaSql,
  sinPiezasPorCaja,
  puedeEditar,
}: {
  contenedorId: string;
  /** Cajas con etiqueta vigente. */
  totalCajas: number;
  productosConCajas: number;
  /** Cuántas cajas salen hoy con los productos del contenedor. */
  cajasSegunProductos: number;
  /** Los productos cambiaron desde que se crearon las etiquetas. */
  hayCambios: boolean;
  terminada: boolean;
  faltaSql: boolean;
  sinPiezasPorCaja: { sku: string; nombre: string }[];
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const [trabajando, setTrabajando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generar() {
    setTrabajando(true);
    setMensaje(null);
    setError(null);
    const r = await generarEtiquetasCajas(contenedorId);
    setTrabajando(false);
    if (r.error) setError(r.error);
    else setMensaje(r.mensaje);
    router.refresh();
  }

  const botonGenerar = (texto: string, destacado: boolean) => (
    <button
      type="button"
      onClick={generar}
      disabled={trabajando}
      className={
        destacado
          ? "rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50"
          : "text-xs font-medium text-zinc-500 underline-offset-2 hover:text-zinc-900 hover:underline disabled:opacity-50"
      }
    >
      {trabajando ? "Creando etiquetas…" : texto}
    </button>
  );

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-zinc-900">Etiquetas QR de las cajas</p>
          <p className="text-xs text-zinc-500">WMS Daymart · una etiqueta única por cada caja master</p>
        </div>
        {totalCajas > 0 && (
          <div className="text-right">
            <p className="text-lg font-semibold text-zinc-900">{totalCajas.toLocaleString("es-MX")} cajas</p>
            <p className="text-xs text-zinc-500">{productosConCajas} producto{productosConCajas === 1 ? "" : "s"}</p>
          </div>
        )}
      </div>

      {faltaSql ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          Falta correr el SQL 0065 en Supabase para poder crear las etiquetas de las cajas.
        </p>
      ) : totalCajas === 0 ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-zinc-600">
            {terminada
              ? "Este contenedor todavía no tiene etiquetas."
              : "Al darle “Terminar de configurar” se crean solas."}{" "}
            Con los productos de hoy salen <strong>{cajasSegunProductos.toLocaleString("es-MX")} cajas</strong>.
          </p>
          {puedeEditar && cajasSegunProductos > 0 && botonGenerar(terminada ? "Crear etiquetas" : "Crear etiquetas ya", true)}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {hayCambios && (
            <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              Cambiaste productos o cantidades desde que se crearon (con lo de hoy salen {cajasSegunProductos.toLocaleString("es-MX")} cajas).
              Actualízalas antes de mandarlas: las cajas que siguen igual conservan su código.
              {puedeEditar && <div className="mt-2">{botonGenerar("Actualizar etiquetas", true)}</div>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={`/contenedores/${contenedorId}/cajas`}
              className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700"
            >
              Ver e imprimir etiquetas →
            </Link>
            {puedeEditar && !hayCambios && botonGenerar("volver a revisar contra los productos", false)}
          </div>
          <p className="text-xs text-zinc-500">
            Guárdalas como PDF y mándaselas al proveedor por WeChat, WhatsApp o correo para que pegue una en cada caja antes de cargar.
            En bodega, se escanea el QR con la cámara del celular y abre el producto en el CRM.
          </p>
        </div>
      )}

      {sinPiezasPorCaja.length > 0 && !faltaSql && (
        <p className="mt-3 text-xs text-amber-800">
          Sin etiqueta porque no tienen “piezas por caja”: {sinPiezasPorCaja.map((p) => `${p.nombre} (${p.sku})`).join(", ")}. Ponlo en el producto y actualiza.
        </p>
      )}
      {mensaje && <p className="mt-3 text-xs text-emerald-700">{mensaje}</p>}
      {error && <p className="mt-3 text-xs text-red-700">{error}</p>}
    </div>
  );
}
