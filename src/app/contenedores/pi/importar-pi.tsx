"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BotonGuardar } from "@/components/boton-guardar";
import { CampoFecha } from "@/components/campo-fecha";
import { CampoSugerencias } from "@/components/campo-sugerencias";
import { Miniatura } from "@/components/miniatura";
import { Selector } from "@/components/selector";
import { formatoDolares } from "@/lib/formato";
import { pesoPorPieza, type LineaPi, type PiLeido } from "@/lib/pi-proveedor";
import { colorEnEspanol, nombreEnEspanol, pesoEnTexto, renglonesIniciales, sugerirCruce, varianteDe, type DecisionRenglon, type EntradaConfirmarPi } from "@/lib/pi-cruce";
import type { Marca } from "@/lib/tipos";
import { confirmarPiAccion, leerPiAccion } from "./actions";

export interface ProductoContenedorPi {
  id: string;
  sku: string;
  nombre: string;
  cantidad: number;
  precio_dolares: number;
  imagen_url: string | null;
}

export interface ContenedorPi {
  id: string;
  numero: number;
  fabrica: string | null;
  productos: ProductoContenedorPi[];
  categoriaFrecuente: string | null;
}

export interface CatalogoPi {
  sku: string;
  nombre: string;
  imagen_url: string | null;
  piezas_por_caja: number;
  peso_kg: number | null;
}

interface RenglonUi {
  clave: string;
  lineaIndice: number;
  color: string | null;
  cantidad: string;
  nombre: string;
  variante: string;
  /** "NUEVO" | "OMITIR" | "p:<id del producto del contenedor>" | "c:<sku del catálogo>" */
  destino: string;
  usarCantidadPi: boolean;
  usarPrecioPi: boolean;
  /** Solo líneas por kilo: peso de cada pieza. */
  pesoPorKilo: string;
}

interface AjustesLinea {
  parEsDosPiezas: boolean;
  desglosada: boolean;
}

const claseCampo = "block w-full rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm focus:border-zinc-500 focus:ring-zinc-500";
let contadorClave = 0;
const nuevaClave = () => `r${++contadorClave}`;

function numeroDe(texto: string) {
  const n = Number(String(texto).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function ImportarPi({
  contenedores,
  catalogo,
  marcas,
  categorias,
  numeroSiguiente,
  contenedorInicial,
}: {
  contenedores: ContenedorPi[];
  catalogo: CatalogoPi[];
  marcas: Marca[];
  categorias: string[];
  numeroSiguiente: number;
  contenedorInicial: string | null;
}) {
  const router = useRouter();
  const [paso, setPaso] = useState<"subir" | "revisar">("subir");
  const [destinoTipo, setDestinoTipo] = useState<"NUEVO" | "EXISTENTE">(contenedorInicial && contenedores.some((c) => c.id === contenedorInicial) ? "EXISTENTE" : "NUEVO");
  const [contenedorId, setContenedorId] = useState(contenedorInicial && contenedores.some((c) => c.id === contenedorInicial) ? contenedorInicial : (contenedores[0]?.id ?? ""));
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lectura, setLectura] = useState<{ archivoRuta: string; archivoNombre: string; pi: PiLeido } | null>(null);

  // Encabezado editable.
  const [numero, setNumero] = useState("");
  const [fecha, setFecha] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [contacto, setContacto] = useState("");
  const [anticipoPct, setAnticipoPct] = useState("");
  const [creditoDias, setCreditoDias] = useState("");
  const marcaDefecto = marcas.find((m) => m.codigo === "MAM") ?? marcas[0] ?? null;
  const [marcaId, setMarcaId] = useState(marcaDefecto?.id ?? "");
  const [categoria, setCategoria] = useState("");
  const [renglones, setRenglones] = useState<RenglonUi[]>([]);
  const [ajustes, setAjustes] = useState<Record<number, AjustesLinea>>({});
  const [hechos, setHechos] = useState<string[] | null>(null);

  const contenedorDestino = destinoTipo === "EXISTENTE" ? (contenedores.find((c) => c.id === contenedorId) ?? null) : null;
  const productosDestino = useMemo(() => contenedorDestino?.productos ?? [], [contenedorDestino]);

  // Qué hacer con lo que el PI no cubre del contenedor existente: por defecto
  // se pasa al siguiente contenedor que se esté configurando (o a uno nuevo).
  const [sobrantesEleccion, setSobrantesEleccion] = useState<string | null>(null);
  // Por defecto a la bolsa "Por asignar" del Planeador (Isaac, 13 dic); las
  // otras opciones: el siguiente contenedor configurándose o uno nuevo.
  const sobrantesValor = sobrantesEleccion ?? "BOLSA";

  function iniciarRenglones(pi: PiLeido) {
    const filas: RenglonUi[] = [];
    const nuevosAjustes: Record<number, AjustesLinea> = {};
    pi.lineas.forEach((linea, i) => {
      const peso = pesoEnTexto(linea);
      const iniciales = renglonesIniciales(linea);
      nuevosAjustes[i] = { parEsDosPiezas: false, desglosada: iniciales.length > 1 };
      if (linea.porKilo) {
        filas.push({ clave: nuevaClave(), lineaIndice: i, color: null, cantidad: "", nombre: nombreEnEspanol(linea.descripcion.replace(/\bin kg\b/i, "").trim()), variante: "", destino: "NUEVO", usarCantidadPi: true, usarPrecioPi: true, pesoPorKilo: "" });
        return;
      }
      for (const r of iniciales) {
        const renglon = { descripcion: linea.descripcion, color: r.color, peso };
        const enContenedor = sugerirCruce(renglon, productosDestino);
        const enCatalogo = enContenedor ? null : sugerirCruce(renglon, catalogo.map((c) => ({ id: c.sku, sku: c.sku, nombre: c.nombre })), 2.5);
        filas.push({
          clave: nuevaClave(),
          lineaIndice: i,
          color: r.color,
          cantidad: String(r.cantidad),
          nombre: nombreEnEspanol(linea.descripcion),
          variante: varianteDe(r.color, peso) ?? "",
          destino: enContenedor ? `p:${enContenedor.id}` : enCatalogo ? `c:${enCatalogo.sku}` : "NUEVO",
          usarCantidadPi: true,
          usarPrecioPi: true,
          pesoPorKilo: "",
        });
      }
    });
    setRenglones(filas);
    setAjustes(nuevosAjustes);
  }

  async function subir(formData: FormData) {
    setCargando(true);
    setError(null);
    const r = await leerPiAccion(formData);
    setCargando(false);
    if (r.error || !r.pi || !r.archivoRuta) {
      setError(r.error ?? "No se pudo leer el PI.");
      return;
    }
    setLectura({ archivoRuta: r.archivoRuta, archivoNombre: r.archivoNombre ?? "pi.pdf", pi: r.pi });
    setNumero(r.pi.numero ?? "");
    setFecha(r.pi.fecha ?? "");
    setProveedor(r.pi.proveedor ?? "");
    setContacto(r.pi.contacto ?? "");
    setAnticipoPct(r.pi.anticipoPct !== null ? String(r.pi.anticipoPct) : "30");
    setCreditoDias(r.pi.creditoDias !== null ? String(r.pi.creditoDias) : "");
    setCategoria(contenedorDestino?.categoriaFrecuente ?? categorias.find((c) => /gym/i.test(c)) ?? categorias[0] ?? "");
    iniciarRenglones(r.pi);
    setPaso("revisar");
  }

  function cambiar(clave: string, cambios: Partial<RenglonUi>) {
    setRenglones((lista) => lista.map((r) => (r.clave === clave ? { ...r, ...cambios } : r)));
  }

  function renglonesDeLinea(i: number) {
    return renglones.filter((r) => r.lineaIndice === i);
  }

  function desglosar(i: number) {
    if (!lectura) return;
    const linea = lectura.pi.lineas[i];
    const base = renglonesDeLinea(i)[0];
    const peso = pesoEnTexto(linea);
    const nombres = linea.coloresLeidos?.map((c) => c.nombre) ?? ["", ""];
    const nuevos: RenglonUi[] = nombres.map((color) => ({
      clave: nuevaClave(),
      lineaIndice: i,
      color: color || null,
      cantidad: "",
      nombre: base?.nombre ?? nombreEnEspanol(linea.descripcion),
      variante: varianteDe(color || null, peso) ?? "",
      destino: "NUEVO",
      usarCantidadPi: true,
      usarPrecioPi: true,
      pesoPorKilo: "",
    }));
    setRenglones((lista) => [...lista.filter((r) => r.lineaIndice !== i), ...nuevos]);
    setAjustes((a) => ({ ...a, [i]: { ...(a[i] ?? { parEsDosPiezas: false }), desglosada: true } }));
  }

  function quitarDesglose(i: number) {
    if (!lectura) return;
    const linea = lectura.pi.lineas[i];
    const base = renglonesDeLinea(i)[0];
    const peso = pesoEnTexto(linea);
    const unico: RenglonUi = {
      clave: nuevaClave(),
      lineaIndice: i,
      color: null,
      cantidad: linea.porKilo ? "" : String(linea.cantidad),
      nombre: base?.nombre ?? nombreEnEspanol(linea.descripcion),
      variante: varianteDe(null, peso) ?? "",
      destino: "NUEVO",
      usarCantidadPi: true,
      usarPrecioPi: true,
      pesoPorKilo: "",
    };
    setRenglones((lista) => [...lista.filter((r) => r.lineaIndice !== i), unico]);
    setAjustes((a) => ({ ...a, [i]: { ...(a[i] ?? { parEsDosPiezas: false }), desglosada: false } }));
  }

  function agregarRenglon(i: number) {
    if (!lectura) return;
    const linea = lectura.pi.lineas[i];
    const base = renglonesDeLinea(i)[0];
    setRenglones((lista) => [
      ...lista,
      { clave: nuevaClave(), lineaIndice: i, color: null, cantidad: "", nombre: base?.nombre ?? nombreEnEspanol(linea.descripcion), variante: "", destino: "NUEVO", usarCantidadPi: true, usarPrecioPi: true, pesoPorKilo: "" },
    ]);
    setAjustes((a) => ({ ...a, [i]: { ...(a[i] ?? { parEsDosPiezas: false }), desglosada: true } }));
  }

  function quitarRenglon(clave: string) {
    setRenglones((lista) => lista.filter((r) => r.clave !== clave));
  }

  // Lo que entra al contenedor según las decisiones (para el resumen).
  const resumen = useMemo(() => {
    if (!lectura) return null;
    let nuevos = 0;
    let ligados = 0;
    let omitidos = 0;
    let usd = 0;
    for (const r of renglones) {
      const linea = lectura.pi.lineas[r.lineaIndice];
      if (r.destino === "OMITIR") {
        omitidos += 1;
        continue;
      }
      const cantidad = numeroDe(r.cantidad);
      if (linea.porKilo) usd += cantidad * numeroDe(r.pesoPorKilo) * linea.precioUsd;
      else usd += cantidad * linea.precioUsd;
      if (r.destino.startsWith("p:")) ligados += 1;
      else nuevos += 1;
    }
    return { nuevos, ligados, omitidos, usd };
  }, [lectura, renglones]);

  // Lo que sobra del contenedor existente: productos que el PI no trae y
  // piezas de más de los que sí trae (si se va a poner la cantidad del PI).
  const sobra = useMemo(() => {
    if (!lectura || destinoTipo !== "EXISTENTE") return null;
    const cubiertos = new Map<string, number>();
    for (const r of renglones) {
      if (!r.destino.startsWith("p:")) continue;
      const id = r.destino.slice(2);
      if (!r.usarCantidadPi) {
        cubiertos.set(id, Number.POSITIVE_INFINITY);
        continue;
      }
      const aj = ajustes[r.lineaIndice];
      const linea = lectura.pi.lineas[r.lineaIndice];
      const factor = aj?.parEsDosPiezas && linea.unidad?.startsWith("pair") ? 2 : 1;
      cubiertos.set(id, (cubiertos.get(id) ?? 0) + numeroDe(r.cantidad) * factor);
    }
    const sinCubrir = productosDestino.filter((p) => !cubiertos.has(p.id));
    const deMas = productosDestino
      .map((p) => ({ producto: p, piezas: p.cantidad - (cubiertos.get(p.id) ?? 0) }))
      .filter((x) => cubiertos.has(x.producto.id) && Number.isFinite(x.piezas) && x.piezas > 0);
    return { sinCubrir, deMas };
  }, [lectura, destinoTipo, renglones, ajustes, productosDestino]);
  const haySobra = Boolean(sobra && (sobra.sinCubrir.length > 0 || sobra.deMas.length > 0));

  async function confirmar() {
    if (!lectura) return;
    setError(null);
    const decisiones: DecisionRenglon[] = [];
    for (const r of renglones) {
      const linea = lectura.pi.lineas[r.lineaIndice];
      const aj = ajustes[r.lineaIndice] ?? { parEsDosPiezas: false, desglosada: false };
      const accion = r.destino === "OMITIR" ? "OMITIR" : r.destino.startsWith("p:") ? "EXISTENTE" : "NUEVO";
      const cantidad = numeroDe(r.cantidad);
      const kg = linea.porKilo ? numeroDe(r.pesoPorKilo) : null;
      if (accion !== "OMITIR") {
        if (cantidad <= 0) {
          setError(`La línea ${r.lineaIndice + 1} (${linea.descripcion || "sin nombre"}) tiene un renglón sin cantidad. Ponle piezas u omítelo.`);
          return;
        }
        if (linea.porKilo && (!kg || kg <= 0)) {
          setError(`La línea ${r.lineaIndice + 1} se compra por kilo: pon el peso de cada pieza para calcular su precio.`);
          return;
        }
        if (accion === "NUEVO" && !r.destino.startsWith("c:") && !r.nombre.trim()) {
          setError(`La línea ${r.lineaIndice + 1} necesita nombre para crear el producto.`);
          return;
        }
      }
      decisiones.push({
        lineaIndice: r.lineaIndice,
        accion,
        productoId: accion === "EXISTENTE" ? r.destino.slice(2) : null,
        skuCatalogo: accion === "NUEVO" && r.destino.startsWith("c:") ? r.destino.slice(2) : null,
        nombre: r.nombre.trim(),
        variante: r.variante.trim() || null,
        cantidad,
        precioUsd: linea.porKilo && kg ? Math.round(linea.precioUsd * kg * 10000) / 10000 : linea.precioUsd,
        pesoKgPieza: linea.porKilo ? kg : pesoPorPieza(linea),
        pesoPorKilo: linea.porKilo ? kg : null,
        usarCantidadPi: r.usarCantidadPi,
        usarPrecioPi: r.usarPrecioPi,
        parEsDosPiezas: aj.parEsDosPiezas && linea.unidad?.startsWith("pair") === true,
      });
    }
    const entrada: EntradaConfirmarPi = {
      archivoRuta: lectura.archivoRuta,
      archivoNombre: lectura.archivoNombre,
      encabezado: {
        numero: numero.trim() || null,
        fecha: fecha || null,
        proveedor: proveedor.trim() || null,
        contacto: contacto.trim() || null,
        condiciones: lectura.pi.condiciones,
        anticipoPct: numeroDe(anticipoPct) || null,
        creditoDias: Math.round(numeroDe(creditoDias)) || null,
        totalUsd: lectura.pi.totalUsd,
        anticipoUsd: lectura.pi.anticipoUsd,
        cbmTotal: lectura.pi.cbmTotal,
        pesoTotalKg: lectura.pi.pesoTotalKg,
      },
      lineas: lectura.pi.lineas,
      extras: lectura.pi.extras,
      destino: destinoTipo === "NUEVO" ? { tipo: "NUEVO" } : { tipo: "EXISTENTE", contenedorId },
      marcaId: marcaId || null,
      categoria: categoria.trim(),
      decisiones,
      sobrantes: destinoTipo === "EXISTENTE" && haySobra ? (sobrantesValor === "DEJAR" ? { accion: "DEJAR", destino: "" } : { accion: "MOVER", destino: sobrantesValor }) : undefined,
    };
    setCargando(true);
    const r = await confirmarPiAccion(entrada);
    setCargando(false);
    if (r.error || !r.contenedorId) {
      setError(r.error ?? "No se pudo guardar.");
      return;
    }
    setHechos(r.hechos ?? []);
    router.push(`/contenedores/${r.contenedorId}?pi=ok`);
  }

  if (paso === "subir") {
    return (
      <form action={subir} className="space-y-5">
        <div className="rounded-3xl border border-zinc-200 bg-white p-6">
          <p className="text-base font-semibold text-zinc-900">1. El PI del contenedor (PDF)</p>
          <p className="mt-1 text-sm text-zinc-500">
            El archivo que te manda el proveedor para ese contenedor. Se guarda en el CRM y de ahí salen los productos, cantidades, precios, cajas, medidas y pesos. Primero lo revisas; nada se guarda hasta que confirmes.
          </p>
          <input type="file" name="archivo" accept="application/pdf,.pdf" required className="mt-4 block w-full text-sm text-zinc-700 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-900 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-zinc-700" />
        </div>

        <div className="rounded-3xl border border-zinc-200 bg-white p-6">
          <p className="text-base font-semibold text-zinc-900">2. ¿A qué contenedor va?</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex overflow-hidden rounded-lg border border-zinc-300 text-sm">
              <button type="button" onClick={() => setDestinoTipo("NUEVO")} className={`px-3 py-2 ${destinoTipo === "NUEVO" ? "bg-zinc-900 text-white" : "bg-white text-zinc-600 hover:text-zinc-900"}`}>
                Contenedor nuevo (#{numeroSiguiente})
              </button>
              <button
                type="button"
                onClick={() => setDestinoTipo("EXISTENTE")}
                disabled={contenedores.length === 0}
                className={`px-3 py-2 disabled:opacity-40 ${destinoTipo === "EXISTENTE" ? "bg-zinc-900 text-white" : "bg-white text-zinc-600 hover:text-zinc-900"}`}
              >
                Ligar a uno que ya existe
              </button>
            </div>
            {destinoTipo === "EXISTENTE" && (
              <div className="w-64">
                <Selector
                  defaultValue={contenedorId}
                  onChange={setContenedorId}
                  opciones={contenedores.map((c) => ({ value: c.id, label: `Contenedor ${c.numero} · ${c.productos.length} productos` }))}
                />
              </div>
            )}
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            {destinoTipo === "NUEVO"
              ? "Se crea el contenedor configurándose (40' HQ: 68 m³ y 21,000 kg) con el proveedor y los días de crédito del PI."
              : "Cada línea del PI se cruza con los productos que ya tienes en ese contenedor (por nombre, color y peso) y te enseño dónde no cuadra."}
          </p>
        </div>

        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/contenedores" className="text-sm text-zinc-500 hover:text-zinc-900">
              ← Contenedores
            </Link>
            <Link href="/contenedores/pi/diagnostico" className="text-xs text-zinc-400 underline hover:text-zinc-700">
              ¿No jala? Probar el lector
            </Link>
          </div>
          <BotonGuardar cargando={cargando} textoCargando="Leyendo el PDF…" mostrarListo={false} className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700">
            Revisar el PI →
          </BotonGuardar>
        </div>
      </form>
    );
  }

  const pi = lectura!.pi;
  const lineasEntran = pi.lineas.length - (resumen?.omitidos ?? 0);

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-zinc-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">PI leído</p>
            <p className="mt-1 text-base font-semibold text-zinc-900">
              {pi.lineas.length} líneas · {formatoDolares(pi.totalUsd ?? 0)} USD
            </p>
            <p className="text-xs text-zinc-500">{lectura!.archivoNombre}</p>
          </div>
          <button type="button" onClick={() => setPaso("subir")} className="text-xs text-zinc-500 underline hover:text-zinc-900">
            subir otro archivo
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-zinc-500">Número del PI</label>
            <input type="text" value={numero} onChange={(e) => setNumero(e.target.value)} className={`mt-1 ${claseCampo}`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Fecha del PI</label>
            <CampoFecha key={fecha ? "con" : "sin"} defaultValue={fecha} onChange={setFecha} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Proveedor (fábrica)</label>
            <input type="text" value={proveedor} onChange={(e) => setProveedor(e.target.value)} className={`mt-1 ${claseCampo}`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Contacto</label>
            <input type="text" value={contacto} onChange={(e) => setContacto(e.target.value)} className={`mt-1 ${claseCampo}`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Anticipo (%)</label>
            <input type="number" min={0} max={100} step="0.5" value={anticipoPct} onChange={(e) => setAnticipoPct(e.target.value)} className={`mt-1 ${claseCampo}`} />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Días de crédito (desde que sale de China)</label>
            <input type="number" min={0} step="1" value={creditoDias} onChange={(e) => setCreditoDias(e.target.value)} className={`mt-1 ${claseCampo}`} />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          <Dato etiqueta="Total" valor={`${formatoDolares(pi.totalUsd ?? 0)} USD`} />
          <Dato etiqueta="Anticipo según el PI" valor={pi.anticipoUsd !== null ? `${formatoDolares(pi.anticipoUsd)} USD` : "—"} />
          <Dato etiqueta="Saldo" valor={pi.saldoUsd !== null ? `${formatoDolares(pi.saldoUsd)} USD` : "—"} />
          <Dato etiqueta="Volumen" valor={pi.cbmTotal !== null ? `${pi.cbmTotal.toLocaleString("es-MX")} m³` : "—"} />
          <Dato etiqueta="Peso" valor={pi.pesoTotalKg !== null ? `${pi.pesoTotalKg.toLocaleString("es-MX")} kg` : "—"} />
        </div>
        {pi.condiciones && <p className="mt-3 text-xs text-zinc-500">Condiciones del PI: “{pi.condiciones}”.</p>}
        {pi.extras.length > 0 && (
          <div className="mt-3 rounded-lg bg-zinc-50 p-3 text-xs text-zinc-600">
            <p className="font-medium text-zinc-700">Otros renglones del PI (no son productos; se guardan como nota):</p>
            <ul className="mt-1 list-disc pl-4">
              {pi.extras.map((x, i) => (
                <li key={i}>
                  {x.texto}
                  {x.montoUsd !== null ? ` · ${formatoDolares(x.montoUsd)} USD` : ""}
                  {x.cbm !== null ? ` · ${x.cbm} m³` : ""}
                  {x.pesoKg !== null ? ` · ${x.pesoKg.toLocaleString("es-MX")} kg` : ""}
                </li>
              ))}
            </ul>
            {pi.extras.some((x) => x.montoUsd) && <p className="mt-1">Los cargos en dólares (mold fees, etc.) los puedes poner en “Otros gastos” del contenedor para que se repartan al costo.</p>}
          </div>
        )}
        {pi.avisos.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            {pi.avisos.map((a, i) => (
              <li key={i}>⚠ {a}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-3xl border border-zinc-200 bg-white p-6">
        <p className="text-base font-semibold text-zinc-900">
          {destinoTipo === "NUEVO" ? `Productos para el contenedor nuevo #${numeroSiguiente}` : `Productos para el contenedor ${contenedorDestino?.numero ?? ""}`}
        </p>
        <p className="mt-1 text-sm text-zinc-500">
          Revisa cada renglón: nombre en español, color o peso como variante, y si es un producto nuevo, uno que ya tienes en el contenedor, uno del catálogo (restock) o si se queda fuera de este contenedor.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-zinc-500">Marca para los productos nuevos</label>
            <div className="mt-1">
              {marcas.length > 0 ? <Selector defaultValue={marcaId} onChange={setMarcaId} opciones={marcas.map((m) => ({ value: m.id, label: `${m.nombre} (${m.codigo})` }))} /> : <p className="text-xs text-amber-700">Sin marcas (falta el SQL 0038): el SKU se arma con la categoría.</p>}
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-500">Categoría para los productos nuevos</label>
            <CampoSugerencias value={categoria} onChange={setCategoria} sugerencias={categorias} placeholder="Ej. Gym" className={`mt-1 ${claseCampo}`} />
          </div>
        </div>
      </div>

      <ol className="space-y-4">
        {pi.lineas.map((linea, i) => (
          <LineaCard
            key={i}
            indice={i}
            linea={linea}
            renglones={renglonesDeLinea(i)}
            ajustes={ajustes[i] ?? { parEsDosPiezas: false, desglosada: false }}
            productosContenedor={productosDestino}
            catalogo={catalogo}
            contenedorNumero={contenedorDestino?.numero ?? null}
            onCambiar={cambiar}
            onDesglosar={() => desglosar(i)}
            onQuitarDesglose={() => quitarDesglose(i)}
            onAgregarRenglon={() => agregarRenglon(i)}
            onQuitarRenglon={quitarRenglon}
            onPar={(v) => setAjustes((a) => ({ ...a, [i]: { ...(a[i] ?? { desglosada: false }), parEsDosPiezas: v } }))}
          />
        ))}
      </ol>

      {sobra && haySobra && contenedorDestino && (
        <div className="rounded-3xl border border-sky-200 bg-sky-50 p-5">
          <p className="text-base font-semibold text-sky-900">Lo que sobra del contenedor {contenedorDestino.numero}</p>
          <p className="mt-1 text-sm text-sky-800">
            Esto está hoy en el contenedor {contenedorDestino.numero} pero el PI no lo cubre. Lo normal es pasarlo a la bolsa “Por asignar” del Planeador y de ahí irlo metiendo a los siguientes contenedores.
          </p>
          <ul className="mt-3 divide-y divide-sky-100 rounded-2xl bg-white/70">
            {sobra.sinCubrir.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                {p.imagen_url ? <Miniatura src={p.imagen_url} alt="" tamano={36} className="h-9 w-9 shrink-0 rounded-lg object-cover" /> : <div className="h-9 w-9 shrink-0 rounded-lg bg-zinc-100" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-zinc-900">{p.nombre}</p>
                  <p className="text-xs text-zinc-500">{p.sku} · no viene en el PI</p>
                </div>
                <p className="shrink-0 text-sm text-zinc-700">{p.cantidad.toLocaleString("es-MX")} pzas</p>
              </li>
            ))}
            {sobra.deMas.map(({ producto: p, piezas }) => (
              <li key={`${p.id}-demas`} className="flex items-center gap-3 px-3 py-2 text-sm">
                {p.imagen_url ? <Miniatura src={p.imagen_url} alt="" tamano={36} className="h-9 w-9 shrink-0 rounded-lg object-cover" /> : <div className="h-9 w-9 shrink-0 rounded-lg bg-zinc-100" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-zinc-900">{p.nombre}</p>
                  <p className="text-xs text-zinc-500">
                    {p.sku} · tienes {p.cantidad.toLocaleString("es-MX")} y el PI trae {(p.cantidad - piezas).toLocaleString("es-MX")}
                  </p>
                </div>
                <p className="shrink-0 text-sm text-zinc-700">{piezas.toLocaleString("es-MX")} pzas de más</p>
              </li>
            ))}
          </ul>
          <div className="mt-3 max-w-md">
            <label className="block text-xs font-medium text-sky-900">¿Qué hacemos con eso?</label>
            <div className="mt-1">
              <Selector
                key={sobrantesValor}
                defaultValue={sobrantesValor}
                onChange={setSobrantesEleccion}
                opciones={[
                  { value: "BOLSA", label: "Pasarlo a la bolsa “Por asignar” del Planeador" },
                  ...contenedores.filter((c) => c.id !== contenedorDestino.id).sort((a, b) => a.numero - b.numero).map((c) => ({ value: c.id, label: `Pasarlo al contenedor #${c.numero} (configurándose)` })),
                  { value: "NUEVO", label: `Pasarlo a un contenedor nuevo #${numeroSiguiente}` },
                  { value: "DEJAR", label: `Dejarlo en el contenedor ${contenedorDestino.numero}` },
                ]}
              />
            </div>
            {sobrantesValor === "BOLSA" && <p className="mt-1 text-xs text-sky-800">Se quedan sin contenedor, en la columna “Por asignar” del Planeador, listos para pasarlos al siguiente contenedor cuando llegue su PI.</p>}
            {sobrantesValor === "NUEVO" && <p className="mt-1 text-xs text-sky-800">El contenedor nuevo se crea configurándose, con el mismo proveedor y los estimados de flete, aduana y otros gastos copiados del {contenedorDestino.numero}.</p>}
            {sobra.deMas.length > 0 && sobrantesValor !== "DEJAR" && <p className="mt-1 text-xs text-sky-800">Las piezas de más se pasan como una copia del producto (misma ficha, foto y precio) con solo esas piezas.</p>}
          </div>
        </div>
      )}

      <div className="sticky bottom-0 rounded-3xl border border-zinc-200 bg-white/95 p-5 shadow-lg backdrop-blur">
        {resumen && (
          <p className="text-sm text-zinc-700">
            Entran <span className="font-semibold">{lineasEntran}</span> de {pi.lineas.length} líneas: <span className="font-semibold">{resumen.nuevos}</span> producto{resumen.nuevos === 1 ? "" : "s"} nuevo{resumen.nuevos === 1 ? "" : "s"}
            {resumen.ligados > 0 ? `, ${resumen.ligados} ligado${resumen.ligados === 1 ? "" : "s"} a los que ya tenías` : ""}
            {resumen.omitidos > 0 ? `, ${resumen.omitidos} fuera de este contenedor` : ""} · mercancía que entra: <span className="font-semibold">{formatoDolares(resumen.usd)} USD</span>
            {pi.totalUsd !== null && Math.abs(resumen.usd - pi.totalUsd) > 1 ? <span className="text-amber-700"> (el PI dice {formatoDolares(pi.totalUsd)})</span> : null}
          </p>
        )}
        {error && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {hechos && hechos.length > 0 && (
          <ul className="mt-2 text-sm text-emerald-700">
            {hechos.map((h, i) => (
              <li key={i}>✓ {h}</li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <button type="button" onClick={() => setPaso("subir")} className="text-sm text-zinc-500 hover:text-zinc-900">
            ← Cambiar archivo o contenedor
          </button>
          <BotonGuardar onClick={confirmar} cargando={cargando} textoCargando="Guardando…" className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-700">
            Guardar PI y productos
          </BotonGuardar>
        </div>
      </div>
    </div>
  );
}

function Dato({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="rounded-lg bg-zinc-50 px-3 py-2">
      <p className="text-[11px] text-zinc-500">{etiqueta}</p>
      <p className="font-medium text-zinc-900">{valor}</p>
    </div>
  );
}

function LineaCard({
  indice,
  linea,
  renglones,
  ajustes,
  productosContenedor,
  catalogo,
  contenedorNumero,
  onCambiar,
  onDesglosar,
  onQuitarDesglose,
  onAgregarRenglon,
  onQuitarRenglon,
  onPar,
}: {
  indice: number;
  linea: LineaPi;
  renglones: RenglonUi[];
  ajustes: AjustesLinea;
  productosContenedor: ProductoContenedorPi[];
  catalogo: CatalogoPi[];
  contenedorNumero: number | null;
  onCambiar: (clave: string, cambios: Partial<RenglonUi>) => void;
  onDesglosar: () => void;
  onQuitarDesglose: () => void;
  onAgregarRenglon: () => void;
  onQuitarRenglon: (clave: string) => void;
  onPar: (v: boolean) => void;
}) {
  const esPar = linea.unidad?.startsWith("pair") === true;
  const sumaRenglones = renglones.filter((r) => r.destino !== "OMITIR").reduce((s, r) => s + (linea.porKilo ? numeroDe(r.cantidad) * numeroDe(r.pesoPorKilo) : numeroDe(r.cantidad)), 0);
  const diferencia = Math.round((sumaRenglones - linea.cantidad) * 100) / 100;
  const todosOmitidos = renglones.length > 0 && renglones.every((r) => r.destino === "OMITIR");
  const medidas = [linea.largoCm, linea.anchoCm, linea.altoCm].every((m) => m) ? `${linea.largoCm} × ${linea.anchoCm} × ${linea.altoCm} cm` : "sin medidas";
  const pesoPieza = pesoPorPieza(linea);

  return (
    <li className={`rounded-3xl border bg-white p-5 ${todosOmitidos ? "border-zinc-200 opacity-70" : "border-zinc-200"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {linea.imagenUrl ? (
          <Miniatura src={linea.imagenUrl} alt="" tamano={56} className="h-14 w-14 shrink-0 rounded-xl border border-zinc-100 object-cover" />
        ) : (
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-[10px] text-zinc-400">sin foto</div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-zinc-900">
            <span className="mr-2 font-mono text-xs text-zinc-400">#{indice + 1}</span>
            {linea.descripcion || "(sin nombre en el PI)"}
            {linea.nombreHeredado && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">nombre tomado de la línea vecina</span>}
            {linea.nota && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">PI: {linea.nota}</span>}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {linea.cantidad.toLocaleString("es-MX")} {linea.unidad ?? ""} · {formatoDolares(linea.precioUsd)} USD {linea.porKilo ? "por kilo" : `por ${esPar ? "par" : linea.unidad === "set" ? "set" : "pieza"}`} = {formatoDolares(linea.importeUsd)} USD
            {linea.piezasPorCaja ? ` · ${linea.piezasPorCaja} por caja` : ""}
            {linea.cartones ? ` · ${linea.cartones.toLocaleString("es-MX")} cajas` : ""} · {medidas}
            {linea.cbm !== null ? ` · ${linea.cbm} m³` : ""}
            {linea.pesoKg !== null ? ` · ${linea.pesoKg.toLocaleString("es-MX")} kg` : ""}
            {pesoPieza !== null && !linea.porKilo ? ` (${pesoPieza} kg/pza)` : ""}
          </p>
          {linea.textoColores && !linea.colores && <p className="mt-1 text-xs text-zinc-500">Colores según el PI: {linea.textoColores}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!linea.porKilo && (ajustes.desglosada ? (
            <button type="button" onClick={onQuitarDesglose} className="rounded-lg border border-zinc-300 px-2.5 py-1 text-zinc-600 hover:text-zinc-900">
              Un solo producto
            </button>
          ) : (
            <button type="button" onClick={onDesglosar} className="rounded-lg border border-zinc-300 px-2.5 py-1 text-zinc-600 hover:text-zinc-900">
              Desglosar por color
            </button>
          ))}
          <button type="button" onClick={onAgregarRenglon} className="rounded-lg border border-zinc-300 px-2.5 py-1 text-zinc-600 hover:text-zinc-900">
            + renglón
          </button>
        </div>
      </div>
      {linea.spec && (
        <details className="mt-2 text-xs text-zinc-500">
          <summary className="cursor-pointer select-none">Ver lo que dice el PI de este producto</summary>
          <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-zinc-50 p-2 font-sans">{linea.spec}</pre>
        </details>
      )}
      {esPar && (
        <label className="mt-2 flex items-center gap-2 text-xs text-zinc-700">
          <input type="checkbox" checked={ajustes.parEsDosPiezas} onChange={(e) => onPar(e.target.checked)} className="h-4 w-4 rounded border-zinc-300" />
          Cada par son 2 piezas sueltas en mi bodega (mancuernas). Sin marcar, un par cuenta como una pieza (yoga blocks).
        </label>
      )}
      {linea.porKilo && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Esta línea se compra por kilo: pon un renglón por cada peso (kg por pieza y piezas). El precio por pieza sale solo: {formatoDolares(linea.precioUsd)} × kg.
        </p>
      )}

      <div className="mt-3 space-y-2">
        {renglones.map((r) => (
          <RenglonFila
            key={r.clave}
            renglon={r}
            linea={linea}
            productosContenedor={productosContenedor}
            catalogo={catalogo}
            contenedorNumero={contenedorNumero}
            parEsDosPiezas={ajustes.parEsDosPiezas && esPar}
            onCambiar={(cambios) => onCambiar(r.clave, cambios)}
            onQuitar={renglones.length > 1 ? () => onQuitarRenglon(r.clave) : null}
          />
        ))}
      </div>
      {renglones.length > 1 && !todosOmitidos && (
        <p className={`mt-2 text-xs ${Math.abs(diferencia) > 0.001 ? "text-amber-700" : "text-emerald-700"}`}>
          {linea.porKilo
            ? `Los renglones suman ${sumaRenglones.toLocaleString("es-MX")} kg de ${linea.cantidad.toLocaleString("es-MX")} kg del PI${Math.abs(diferencia) > 0.001 ? ` (${diferencia > 0 ? "sobran" : "faltan"} ${Math.abs(diferencia).toLocaleString("es-MX")} kg)` : " ✓"}.`
            : `Los renglones suman ${sumaRenglones.toLocaleString("es-MX")} de ${linea.cantidad.toLocaleString("es-MX")} ${linea.unidad ?? ""}${Math.abs(diferencia) > 0.001 ? ` (${diferencia > 0 ? "sobran" : "faltan"} ${Math.abs(diferencia).toLocaleString("es-MX")})` : " ✓"}.`}
        </p>
      )}
    </li>
  );
}

function RenglonFila({
  renglon,
  linea,
  productosContenedor,
  catalogo,
  contenedorNumero,
  parEsDosPiezas,
  onCambiar,
  onQuitar,
}: {
  renglon: RenglonUi;
  linea: LineaPi;
  productosContenedor: ProductoContenedorPi[];
  catalogo: CatalogoPi[];
  contenedorNumero: number | null;
  parEsDosPiezas: boolean;
  onCambiar: (cambios: Partial<RenglonUi>) => void;
  onQuitar: (() => void) | null;
}) {
  const esExistente = renglon.destino.startsWith("p:");
  const esCatalogo = renglon.destino.startsWith("c:");
  const esOmitido = renglon.destino === "OMITIR";
  const producto = esExistente ? productosContenedor.find((p) => p.id === renglon.destino.slice(2)) : null;
  const ficha = esCatalogo ? catalogo.find((c) => c.sku === renglon.destino.slice(2)) : null;
  const cantidadPi = numeroDe(renglon.cantidad);
  const kg = linea.porKilo ? numeroDe(renglon.pesoPorKilo) : null;
  const precioPieza = linea.porKilo ? (kg ? linea.precioUsd * kg : 0) : parEsDosPiezas ? linea.precioUsd / 2 : linea.precioUsd;
  const piezasReales = parEsDosPiezas ? cantidadPi * 2 : cantidadPi;
  const difCantidad = producto ? piezasReales - producto.cantidad : 0;
  const difPrecio = producto ? Math.round((precioPieza - producto.precio_dolares) * 10000) / 10000 : 0;

  return (
    <div className={`rounded-2xl border p-3 ${esOmitido ? "border-dashed border-zinc-200 bg-zinc-50" : "border-zinc-200"}`}>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-zinc-500">¿Qué producto es?</label>
          <SelectorDestino valor={renglon.destino} onChange={(v) => onCambiar({ destino: v })} productosContenedor={productosContenedor} catalogo={catalogo} contenedorNumero={contenedorNumero} />
        </div>
        <div className="flex items-end gap-2">
          {linea.porKilo && (
            <div className="w-24">
              <label className="block text-[11px] font-medium text-zinc-500">kg por pieza</label>
              <input type="number" step="0.5" min={0} value={renglon.pesoPorKilo} onChange={(e) => onCambiar({ pesoPorKilo: e.target.value, variante: e.target.value ? `${e.target.value}kg` : "" })} className={`mt-1 ${claseCampo}`} />
            </div>
          )}
          <div className="w-24">
            <label className="block text-[11px] font-medium text-zinc-500">{parEsDosPiezas ? "Pares" : linea.unidad === "set" ? "Sets" : "Piezas"}</label>
            <input type="number" step="1" min={0} value={renglon.cantidad} onChange={(e) => onCambiar({ cantidad: e.target.value })} disabled={esOmitido} className={`mt-1 ${claseCampo} disabled:bg-zinc-100`} />
          </div>
        </div>
      </div>
      {!esOmitido && !esExistente && !esCatalogo && (
        <div className="mt-2 grid gap-2 sm:grid-cols-[2fr_1fr]">
          <div>
            <label className="block text-[11px] font-medium text-zinc-500">Nombre del producto nuevo</label>
            <input type="text" value={renglon.nombre} onChange={(e) => onCambiar({ nombre: e.target.value })} className={`mt-1 ${claseCampo}`} />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-zinc-500">Variante (color, peso) → va en el SKU</label>
            <input type="text" value={renglon.variante} onChange={(e) => onCambiar({ variante: e.target.value })} placeholder="Ej. Carbón, 10kg" className={`mt-1 ${claseCampo}`} />
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-zinc-500">
        {esOmitido ? (
          "Se queda en el PI como no asignada a este contenedor (no se crea producto)."
        ) : (
          <>
            {renglon.color ? <span className="mr-2 rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-700">{colorEnEspanol(renglon.color)}</span> : null}
            {piezasReales > 0 ? `${piezasReales.toLocaleString("es-MX")} pzas` : "— pzas"} · {formatoDolares(precioPieza)} USD/pza
            {ficha ? ` · se reutiliza la ficha ${ficha.sku}${ficha.imagen_url ? " (con foto)" : ""}` : ""}
          </>
        )}
      </p>
      {producto && (
        <div className="mt-2 space-y-1 text-xs">
          <p className="text-zinc-600">
            En el contenedor: <span className="font-medium text-zinc-900">{producto.cantidad.toLocaleString("es-MX")} pzas a {formatoDolares(producto.precio_dolares)} USD</span>
            {Math.abs(difCantidad) > 0.001 ? <span className="ml-2 text-amber-700">· el PI trae {difCantidad > 0 ? `${difCantidad.toLocaleString("es-MX")} más` : `${Math.abs(difCantidad).toLocaleString("es-MX")} menos`}</span> : <span className="ml-2 text-emerald-700">· misma cantidad ✓</span>}
            {Math.abs(difPrecio) > 0.001 ? <span className="ml-2 text-amber-700">· precio del PI {formatoDolares(precioPieza)}</span> : null}
          </p>
          {Math.abs(difCantidad) > 0.001 && (
            <label className="flex items-center gap-2 text-zinc-700">
              <input type="checkbox" checked={renglon.usarCantidadPi} onChange={(e) => onCambiar({ usarCantidadPi: e.target.checked })} className="h-4 w-4 rounded border-zinc-300" />
              Poner la cantidad del PI ({piezasReales.toLocaleString("es-MX")} pzas) en el producto
            </label>
          )}
          {Math.abs(difPrecio) > 0.001 && (
            <label className="flex items-center gap-2 text-zinc-700">
              <input type="checkbox" checked={renglon.usarPrecioPi} onChange={(e) => onCambiar({ usarPrecioPi: e.target.checked })} className="h-4 w-4 rounded border-zinc-300" />
              Poner el precio del PI ({formatoDolares(precioPieza)} USD) en el producto
            </label>
          )}
        </div>
      )}
      {onQuitar && (
        <button type="button" onClick={onQuitar} className="mt-2 text-[11px] text-zinc-400 hover:text-red-600">
          quitar renglón
        </button>
      )}
    </div>
  );
}

/** Desplegable con buscador: producto nuevo, uno del contenedor (con foto),
 * uno del catálogo (restock) u omitir. */
function SelectorDestino({
  valor,
  onChange,
  productosContenedor,
  catalogo,
  contenedorNumero,
}: {
  valor: string;
  onChange: (v: string) => void;
  productosContenedor: ProductoContenedorPi[];
  catalogo: CatalogoPi[];
  contenedorNumero: number | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const buscadorRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function alClicFuera(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false);
    }
    function alEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    document.addEventListener("mousedown", alClicFuera);
    document.addEventListener("keydown", alEscape);
    return () => {
      document.removeEventListener("mousedown", alClicFuera);
      document.removeEventListener("keydown", alEscape);
    };
  }, []);
  useEffect(() => {
    if (abierto) buscadorRef.current?.focus();
  }, [abierto]);

  const q = busqueda.trim().toLowerCase();
  const coincide = (texto: string) => !q || texto.toLowerCase().includes(q);
  const skusEnContenedor = new Set(productosContenedor.map((p) => p.sku));
  const delContenedor = productosContenedor.filter((p) => coincide(`${p.nombre} ${p.sku}`));
  const delCatalogo = catalogo.filter((c) => !skusEnContenedor.has(c.sku) && coincide(`${c.nombre} ${c.sku}`)).slice(0, 60);

  let etiqueta: React.ReactNode = "Crear producto nuevo";
  let foto: string | null = null;
  if (valor === "OMITIR") etiqueta = "Omitir: no entra a este contenedor";
  else if (valor.startsWith("p:")) {
    const p = productosContenedor.find((x) => x.id === valor.slice(2));
    etiqueta = p ? `En el contenedor ${contenedorNumero ?? ""}: ${p.nombre}` : "Producto del contenedor";
    foto = p?.imagen_url ?? null;
  } else if (valor.startsWith("c:")) {
    const c = catalogo.find((x) => x.sku === valor.slice(2));
    etiqueta = c ? `Del catálogo: ${c.nombre}` : "Producto del catálogo";
    foto = c?.imagen_url ?? null;
  }

  const elegir = (v: string) => {
    onChange(v);
    setAbierto(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          setBusqueda("");
          setAbierto((v) => !v);
        }}
        className={`mt-1 flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left text-sm focus:ring-2 focus:ring-zinc-200 focus:outline-none ${valor.startsWith("p:") ? "border-emerald-300 bg-emerald-50" : valor.startsWith("c:") ? "border-sky-300 bg-sky-50" : valor === "OMITIR" ? "border-zinc-300 bg-zinc-100 text-zinc-500" : "border-zinc-300 bg-white"}`}
      >
        {foto ? <Miniatura src={foto} alt="" tamano={28} className="h-7 w-7 shrink-0 rounded-md object-cover" /> : null}
        <span className="flex-1 truncate">{etiqueta}</span>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="shrink-0 text-zinc-400">
          <path d="M3.5 5.5 7 9l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {abierto && (
        <div className="absolute left-0 z-30 mt-1.5 w-full min-w-72 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
          <div className="border-b border-zinc-100 p-2">
            <input ref={buscadorRef} type="text" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por nombre o SKU…" className="block w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-sm focus:border-zinc-500 focus:ring-1 focus:ring-zinc-300 focus:outline-none" />
          </div>
          <div className="max-h-80 overflow-y-auto py-1 text-sm">
            <button type="button" onClick={() => elegir("NUEVO")} className={`block w-full px-3 py-2 text-left hover:bg-zinc-100 ${valor === "NUEVO" ? "bg-zinc-50" : ""}`}>
              ＋ Crear producto nuevo
            </button>
            {delContenedor.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wide text-emerald-700 uppercase">En el contenedor {contenedorNumero ?? ""}</p>
                {delContenedor.map((p) => (
                  <button key={p.id} type="button" onClick={() => elegir(`p:${p.id}`)} className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-zinc-100 ${valor === `p:${p.id}` ? "bg-zinc-50" : ""}`}>
                    {p.imagen_url ? <Miniatura src={p.imagen_url} alt="" tamano={36} className="h-9 w-9 shrink-0 rounded-lg object-cover" /> : <div className="h-9 w-9 shrink-0 rounded-lg bg-zinc-100" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-zinc-900">{p.nombre}</span>
                      <span className="block font-mono text-xs text-zinc-400">
                        {p.sku} · {p.cantidad.toLocaleString("es-MX")} pzas · {formatoDolares(p.precio_dolares)}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
            {delCatalogo.length > 0 && (
              <>
                <p className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wide text-sky-700 uppercase">Del catálogo (restock)</p>
                {delCatalogo.map((c) => (
                  <button key={c.sku} type="button" onClick={() => elegir(`c:${c.sku}`)} className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-zinc-100 ${valor === `c:${c.sku}` ? "bg-zinc-50" : ""}`}>
                    {c.imagen_url ? <Miniatura src={c.imagen_url} alt="" tamano={36} className="h-9 w-9 shrink-0 rounded-lg object-cover" /> : <div className="h-9 w-9 shrink-0 rounded-lg bg-zinc-100" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-zinc-900">{c.nombre}</span>
                      <span className="block font-mono text-xs text-zinc-400">{c.sku}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
            <button type="button" onClick={() => elegir("OMITIR")} className={`mt-1 block w-full border-t border-zinc-100 px-3 py-2 text-left text-zinc-500 hover:bg-zinc-100 ${valor === "OMITIR" ? "bg-zinc-50" : ""}`}>
              Omitir: no entra a este contenedor
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
