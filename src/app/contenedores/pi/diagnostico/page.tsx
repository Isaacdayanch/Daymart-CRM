import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { obtenerPerfilActual } from "@/lib/perfil";
import { diagnosticoLectorPi } from "@/lib/pi-diagnostico";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Prueba paso por paso el lector del PI en el servidor real (ver
 * `src/lib/pi-diagnostico.ts`). Isaac abre esta pantalla y manda la captura. */
export default async function DiagnosticoPi() {
  const [perfil, supabase] = await Promise.all([obtenerPerfilActual(), createClient()]);
  if (perfil?.rol !== "dueno") notFound();
  const { pasos, entorno } = await diagnosticoLectorPi(supabase);
  const fallas = pasos.filter((p) => !p.ok).length;

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900">Diagnóstico del lector de PI</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Prueba en este servidor, con un PDF chiquito de prueba, cada pieza que usa “Subir PI del proveedor”. Si algo sale en rojo, manda la captura de esta pantalla.
        </p>
      </div>
      <div className={`rounded-2xl border p-4 text-sm font-medium ${fallas === 0 ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
        {fallas === 0 ? "Todo pasó: el lector funciona en este servidor." : `${fallas} de ${pasos.length} pasos fallaron.`}
      </div>
      <ol className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 bg-white">
        {pasos.map((p, i) => (
          <li key={i} className="flex gap-3 px-4 py-3">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${p.ok ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>{p.ok ? "✓" : "✗"}</span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-900">{p.nombre}</p>
              <p className={`mt-0.5 break-words text-xs ${p.ok ? "text-zinc-500" : "text-red-700"}`}>{p.detalle}</p>
            </div>
          </li>
        ))}
      </ol>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-2xl bg-zinc-50 p-4 text-xs text-zinc-600">
        {Object.entries(entorno).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-medium text-zinc-500">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <Link href="/contenedores/pi" className="text-sm text-zinc-500 hover:text-zinc-900">
        ← Subir PI del proveedor
      </Link>
    </div>
  );
}
