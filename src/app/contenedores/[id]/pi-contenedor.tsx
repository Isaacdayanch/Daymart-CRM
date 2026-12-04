"use client";

import { Miniatura } from "@/components/miniatura";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatoDolares, formatoFecha } from "@/lib/formato";
import type { CuentaFinanciera, PedidoChina, PedidoChinaLinea } from "@/lib/tipos";
import type { UltimosPagos } from "@/lib/ultimos-pagos";
import { FormularioEnvioChina } from "../../finanzas/formulario-envio-china";
import { quitarPiAccion } from "../pi/actions";

export interface LineaPiPantalla extends PedidoChinaLinea {
  /** Productos del contenedor que salieron de esta línea. */
  productos: { id: string; sku: string; nombre: string; cantidad: number }[];
}

/** Tarjeta "PI del proveedor" en el contenedor: el archivo, sus líneas y el
 * semáforo del anticipo (lo pagado contra el % que pide el PI). El pago se
 * registra ahí mismo con el formulario de "Pagar a proveedores". */
export function PiContenedor({
  contenedorId,
  contenedorNumero,
  pedido,
  lineas,
  urlArchivo,
  pagadoUsd,
  pendienteUsd,
  cuentas,
  ultimos,
  abonosPendientes,
  fabrica,
}: {
  contenedorId: string;
  contenedorNumero: number;
  pedido: PedidoChina;
  lineas: LineaPiPantalla[];
  urlArchivo: string | null;
  pagadoUsd: number;
  pendienteUsd: number;
  cuentas: CuentaFinanciera[];
  ultimos: UltimosPagos;
  abonosPendientes: { id: string; contenedor_id: string; monto_dolares: number; fecha_limite: string | null }[];
  fabrica: string | null;
}) {
  const router = useRouter();
  const [pagar, setPagar] = useState(false);
  const [quitando, setQuitando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = pedido.total_usd || lineas.reduce((s, l) => s + l.importe_usd, 0);
  const anticipoPct = pedido.anticipo_pct ?? 30;
  const anticipoUsd = pedido.anticipo_usd ?? Math.round(total * anticipoPct) / 100;
  const pct = total > 0 ? (pagadoUsd / total) * 100 : 0;
  const cubierto = total > 0 && pagadoUsd + 0.01 >= anticipoUsd;
  const falta = Math.max(0, anticipoUsd - pagadoUsd);
  const asignadas = lineas.filter((l) => l.productos.length > 0).length;

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-zinc-700">PI del proveedor</p>
          <p className="mt-1 text-lg font-semibold text-zinc-900">
            {pedido.numero ?? "Sin número"} <span className="text-sm font-normal text-zinc-500">· {pedido.proveedor ?? fabrica ?? ""}{pedido.fecha ? ` · ${formatoFecha(pedido.fecha)}` : ""}</span>
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {lineas.length} líneas · {asignadas} con producto en este contenedor
            {pedido.cbm_total ? ` · ${pedido.cbm_total.toLocaleString("es-MX")} m³` : ""}
            {pedido.peso_total_kg ? ` · ${pedido.peso_total_kg.toLocaleString("es-MX")} kg` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {urlArchivo && (
            <a href={urlArchivo} target="_blank" rel="noreferrer" className="rounded-lg border border-zinc-300 px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50">
              Ver PDF del PI
            </a>
          )}
          <Link href={`/contenedores/pi?contenedor=${contenedorId}`} className="text-zinc-500 underline hover:text-zinc-900">
            subir otro PI
          </Link>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-zinc-50 px-3 py-2">
          <p className="text-[11px] text-zinc-500">Total del PI</p>
          <p className="text-sm font-semibold text-zinc-900">{formatoDolares(total)} USD</p>
        </div>
        <div className="rounded-lg bg-zinc-50 px-3 py-2">
          <p className="text-[11px] text-zinc-500">Pagado</p>
          <p className="text-sm font-semibold text-zinc-900">{formatoDolares(pagadoUsd)} USD</p>
          <p className="text-[11px] text-zinc-500">{pct.toFixed(0)} % del PI</p>
        </div>
        <div className={`rounded-lg px-3 py-2 ${cubierto ? "bg-emerald-50" : "bg-amber-50"}`}>
          <p className={`text-[11px] ${cubierto ? "text-emerald-700" : "text-amber-800"}`}>Anticipo del {anticipoPct} %</p>
          <p className={`text-sm font-semibold ${cubierto ? "text-emerald-800" : "text-amber-900"}`}>{cubierto ? "Cubierto: ya puede salir de China" : `Faltan ${formatoDolares(falta)} USD`}</p>
          <p className={`text-[11px] ${cubierto ? "text-emerald-700" : "text-amber-800"}`}>= {formatoDolares(anticipoUsd)} USD</p>
        </div>
        <div className="rounded-lg bg-zinc-50 px-3 py-2">
          <p className="text-[11px] text-zinc-500">Por pagar</p>
          <p className="text-sm font-semibold text-zinc-900">{formatoDolares(Math.max(0, total - pagadoUsd))} USD</p>
          {pedido.credito_dias ? <p className="text-[11px] text-zinc-500">el saldo vence {pedido.credito_dias} días después de salir</p> : null}
          {pendienteUsd > 0 && <p className="text-[11px] text-zinc-500">{formatoDolares(pendienteUsd)} USD ya como abono pendiente</p>}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setPagar((v) => !v)} className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700">
          {pagar ? "Cerrar" : "Registrar pago al proveedor"}
        </button>
        <p className="text-xs text-zinc-500">Sale de la cuenta que elijas en Finanzas, abona a la deuda del proveedor y queda como abono de este contenedor con su tipo de cambio real.</p>
      </div>
      {pagar && (
        <div className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
          <FormularioEnvioChina
            cuentas={cuentas}
            datos={{
              proveedores: [pedido.proveedor ?? fabrica ?? ""].filter(Boolean),
              ultimos,
              contenedores: [{ id: contenedorId, numero: contenedorNumero, proveedor: pedido.proveedor ?? fabrica }],
              abonosPendientes,
            }}
            facturas={[]}
            contenedorInicial={contenedorId}
            proveedorInicial={pedido.proveedor ?? fabrica ?? ""}
            dolaresIniciales={!cubierto && falta > 0 ? String(Math.round(falta * 100) / 100) : ""}
            alRegistrar={() => setPagar(false)}
          />
        </div>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer select-none text-xs font-medium text-zinc-600 hover:text-zinc-900">Ver las {lineas.length} líneas del PI</summary>
        <ul className="mt-2 divide-y divide-zinc-100">
          {lineas.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
              {l.imagen_url ? <Miniatura src={l.imagen_url} alt="" tamano={32} className="h-8 w-8 shrink-0 rounded-lg object-cover" /> : null}
              <div className="min-w-0 flex-1">
                <p className="font-medium text-zinc-900">
                  <span className="mr-1 font-mono text-zinc-400">#{l.orden}</span>
                  {l.descripcion}
                  {l.nota && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-800">{l.nota}</span>}
                </p>
                <p className="text-zinc-500">
                  {l.cantidad.toLocaleString("es-MX")} {l.unidad ?? ""} · {formatoDolares(l.precio_usd)} = {formatoDolares(l.importe_usd)} USD
                  {l.cbm !== null ? ` · ${l.cbm} m³` : ""}
                  {l.peso_kg !== null ? ` · ${l.peso_kg.toLocaleString("es-MX")} kg` : ""}
                </p>
              </div>
              <p className={`text-right ${l.productos.length > 0 ? "text-emerald-700" : "text-zinc-400"}`}>
                {l.productos.length > 0 ? l.productos.map((p) => `${p.nombre} (${p.cantidad.toLocaleString("es-MX")})`).join(" · ") : "sin producto en este contenedor"}
              </p>
            </li>
          ))}
        </ul>
        {pedido.extras.length > 0 && (
          <p className="mt-2 text-xs text-zinc-500">
            Otros renglones del PI: {pedido.extras.map((x) => `${x.texto}${x.monto_usd ? ` ${formatoDolares(x.monto_usd)} USD` : ""}${x.cbm ? ` ${x.cbm} m³` : ""}${x.peso_kg ? ` ${x.peso_kg.toLocaleString("es-MX")} kg` : ""}`).join(" · ")}
          </p>
        )}
        <button
          type="button"
          disabled={quitando}
          onClick={async () => {
            if (!window.confirm("¿Quitar este PI del contenedor? Los productos se quedan; solo se borra el registro del PI y su archivo.")) return;
            setQuitando(true);
            setError(null);
            const r = await quitarPiAccion(pedido.id);
            setQuitando(false);
            if (r.error) setError(r.error);
            else router.refresh();
          }}
          className="mt-3 text-[11px] text-zinc-400 hover:text-red-600 disabled:opacity-50"
        >
          quitar este PI
        </button>
        {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      </details>
    </div>
  );
}
