import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { obtenerPerfilActual } from "@/lib/perfil";
import { obtenerCatalogo, obtenerMarcas } from "@/lib/catalogo";
import { obtenerSugerenciasCatalogo } from "@/lib/catalogo-proveedores";
import { siguienteNumeroContenedor } from "@/lib/planeador";
import { Logo } from "@/components/logo";
import { MenuMas } from "../../menu-mas";
import type { Contenedor } from "@/lib/tipos";
import { ImportarPi, type CatalogoPi, type ContenedorPi, type ProductoContenedorPi } from "./importar-pi";

// Leer un PDF de varias páginas y subirlo al bucket puede pasar de los 10 s
// por defecto de Vercel.
export const maxDuration = 60;

export default async function SubirPi({ searchParams }: { searchParams: Promise<{ contenedor?: string }> }) {
  const { contenedor: contenedorInicial } = await searchParams;
  const supabase = await createClient();
  const [perfil, { data: contenedores }, { data: todos }, catalogo, marcas, sugerencias] = await Promise.all([
    obtenerPerfilActual(),
    supabase.from("contenedores").select("*").is("eliminado_en", null).eq("estado", "CONFIGURANDOSE").order("numero", { ascending: false }).returns<Contenedor[]>(),
    supabase.from("contenedores").select("numero").returns<Pick<Contenedor, "numero">[]>(),
    obtenerCatalogo(supabase).catch(() => []),
    obtenerMarcas(supabase).catch(() => []),
    obtenerSugerenciasCatalogo(supabase),
  ]);
  if (perfil?.rol !== "dueno") notFound();

  const ids = (contenedores ?? []).map((c) => c.id);
  const { data: productos } =
    ids.length > 0
      ? await supabase.from("productos").select("id, contenedor_id, sku, nombre, cantidad, precio_dolares, imagen_url, categoria").in("contenedor_id", ids).order("orden").returns<(ProductoContenedorPi & { contenedor_id: string; categoria: string })[]>()
      : { data: [] as (ProductoContenedorPi & { contenedor_id: string; categoria: string })[] };

  const listaContenedores: ContenedorPi[] = (contenedores ?? []).map((c) => ({
    id: c.id,
    numero: c.numero,
    fabrica: c.fabrica_principal,
    productos: (productos ?? []).filter((p) => p.contenedor_id === c.id).map(({ id, sku, nombre, cantidad, precio_dolares, imagen_url }) => ({ id, sku, nombre, cantidad, precio_dolares, imagen_url })),
    categoriaFrecuente: categoriaFrecuente((productos ?? []).filter((p) => p.contenedor_id === c.id).map((p) => p.categoria)),
  }));
  const listaCatalogo: CatalogoPi[] = catalogo.map((p) => ({ sku: p.sku, nombre: p.nombre, imagen_url: p.imagen_url, piezas_por_caja: p.piezas_por_caja, peso_kg: p.peso_kg ?? null }));

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <Logo />
            <h1 className="mt-1 text-lg font-semibold text-zinc-900">Subir PI del proveedor</h1>
          </div>
          <MenuMas rol={perfil?.rol} />
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <ImportarPi
          contenedores={listaContenedores}
          catalogo={listaCatalogo}
          marcas={marcas}
          categorias={sugerencias.categorias}
          numeroSiguiente={siguienteNumeroContenedor(todos ?? [])}
          contenedorInicial={contenedorInicial ?? null}
        />
      </main>
    </div>
  );
}

function categoriaFrecuente(categorias: string[]): string | null {
  const conteo = new Map<string, number>();
  for (const c of categorias) if (c) conteo.set(c, (conteo.get(c) ?? 0) + 1);
  let mejor: string | null = null;
  let max = 0;
  for (const [c, n] of conteo) {
    if (n > max) {
      max = n;
      mejor = c;
    }
  }
  return mejor;
}
