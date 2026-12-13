// Cruce de las líneas de un PI con los productos del CRM (puro, para usarlo
// en el navegador y en el servidor): nombre en español propuesto, variante
// (color / peso) y "creo que es este producto" contra los productos de un
// contenedor o del catálogo. Isaac siempre puede cambiar la propuesta.

import type { ColorPi, LineaPi } from "./pi-proveedor";

/** Frases completas conocidas (inglés del proveedor → nombre en español). */
const FRASES: [RegExp, string][] = [
  [/^yoga block/i, "Bloque de yoga"],
  [/square dumbbell/i, "Mancuerna cuadrada"],
  [/octagonal cement dumbbell/i, "Mancuerna octagonal de cemento"],
  [/new cement dumbbell/i, "Mancuerna de cemento nueva"],
  [/cement dumbbell/i, "Mancuerna de cemento"],
  [/hex dumbbell/i, "Mancuerna hexagonal"],
  [/adjustable dumbbell/i, "Mancuerna ajustable"],
  [/pvc dumbbell/i, "Mancuerna de PVC"],
  [/dumbbell rack/i, "Rack para mancuernas"],
  [/squat rack/i, "Rack de sentadillas"],
  [/pull ?up rack/i, "Rack de dominadas"],
  [/adjustable dip bar/i, "Barras paralelas ajustables"],
  [/dip bar/i, "Barras paralelas"],
  [/roman chair/i, "Silla romana"],
  [/battle rope/i, "Cuerda de batalla"],
  [/climber machine/i, "Escaladora"],
  [/inversion table/i, "Tabla de inversión"],
  [/power plate/i, "Plataforma vibratoria"],
  [/spin+ing bike/i, "Bicicleta de spinning"],
  [/foam roller/i, "Rodillo de espuma"],
  [/massage set/i, "Set de masaje"],
  [/yoga mat/i, "Tapete de yoga"],
  [/yoga ring/i, "Aro de yoga"],
  [/yoga bag/i, "Bolsa para tapete de yoga"],
  [/resistance band loop/i, "Ligas de resistencia"],
  [/power band set/i, "Set de bandas de poder"],
  [/ankle weight/i, "Tobilleras con peso"],
  [/running vest/i, "Chaleco con peso"],
  [/silicone weight/i, "Pesa de silicón"],
  [/weight plate/i, "Disco de peso"],
  [/olympic bar/i, "Barra olímpica"],
  [/kettlebell/i, "Pesa rusa"],
];

const PALABRAS: Record<string, string> = {
  dumbbell: "mancuerna",
  dumbbells: "mancuernas",
  rack: "rack",
  bar: "barra",
  bars: "barras",
  mat: "tapete",
  weight: "peso",
  plate: "disco",
  bike: "bicicleta",
  band: "liga",
  bands: "ligas",
  rope: "cuerda",
  chair: "silla",
  block: "bloque",
  ring: "aro",
  bag: "bolsa",
  vest: "chaleco",
  set: "set",
  adjustable: "ajustable",
  cement: "cemento",
  hex: "hexagonal",
  square: "cuadrada",
  roller: "rodillo",
  foam: "espuma",
  machine: "máquina",
  table: "mesa",
  inversion: "inversión",
  curved: "curva",
  curlved: "curva",
  without: "sin",
  bearing: "balero",
  in: "en",
  kg: "kg",
};

const COLORES: Record<string, string> = {
  carbon: "Carbón",
  charcoal: "Carbón",
  grafito: "Grafito",
  graphite: "Grafito",
  rosa: "Rosa",
  pink: "Rosa",
  rose: "Rosa",
  black: "Negro",
  negro: "Negro",
  blue: "Azul",
  azul: "Azul",
  grey: "Gris",
  gray: "Gris",
  gris: "Gris",
  purple: "Morado",
  morado: "Morado",
  beige: "Beige",
  red: "Rojo",
  rojo: "Rojo",
  green: "Verde",
  verde: "Verde",
  white: "Blanco",
  blanco: "Blanco",
  brown: "Café",
  coffee: "Café",
  cafe: "Café",
  navy: "Marino",
  olive: "Olivo",
  olivo: "Olivo",
  wine: "Vino",
  vino: "Vino",
  crema: "Crema",
  cream: "Crema",
  arena: "Arena",
  sand: "Arena",
  cacao: "Cacao",
  yellow: "Amarillo",
  orange: "Naranja",
  light: "Claro",
  dark: "Oscuro",
};

function sinAcentos(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function capitalizar(texto: string) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** "Square dumbbell" → "Mancuerna cuadrada"; lo que no se conoce se deja igual. */
export function nombreEnEspanol(descripcion: string): string {
  const limpio = descripcion.replace(/\bin kgs?\b/i, " ").replace(/\s+/g, " ").trim();
  if (!limpio) return "";
  const traducirPalabras = (texto: string) =>
    texto
      .split(" ")
      .filter(Boolean)
      .map((p) => PALABRAS[p.toLowerCase()] ?? p)
      .join(" ");
  for (const [patron, nombre] of FRASES) {
    const m = limpio.match(patron);
    if (m) {
      // Lo que queda alrededor de la frase (ej. "10kg", "1.2m") se conserva.
      const resto = traducirPalabras(limpio.replace(patron, " ").replace(/\s+/g, " ").trim());
      return resto ? `${nombre} ${resto}` : nombre;
    }
  }
  return capitalizar(traducirPalabras(limpio));
}

/** "Carbon" → "Carbón", "light brown" → "Café claro"; desconocido → como viene. */
const COLORES_FRASE: Record<string, string> = {
  "navy blue": "Azul marino",
  "light grey": "Gris claro",
  "light gray": "Gris claro",
  "dark grey": "Gris oscuro",
  "dark gray": "Gris oscuro",
  "light brown": "Café claro",
  "dark brown": "Café oscuro",
  "charcoal grey": "Gris carbón",
  "charcoal gray": "Gris carbón",
  "light blue": "Azul claro",
  "dark blue": "Azul oscuro",
  "light pink": "Rosa claro",
};

export function colorEnEspanol(nombre: string): string {
  const frase = COLORES_FRASE[sinAcentos(nombre.trim().toLowerCase()).replace(/\s+/g, " ")];
  if (frase) return frase;
  const partes = nombre.trim().split(/\s+/);
  const traducidas = partes.map((p) => COLORES[sinAcentos(p.toLowerCase())] ?? capitalizar(p));
  // "Claro"/"Oscuro" van después en español ("Café claro").
  if (traducidas.length === 2 && (traducidas[0] === "Claro" || traducidas[0] === "Oscuro")) return `${traducidas[1]} ${traducidas[0].toLowerCase()}`;
  return traducidas.join(" ");
}

/** Peso que trae la línea en el nombre o en el spec: "Cement dumbbell 10kg",
 * "1kg: Carbon-1200…" → "10kg" / "1kg". */
export function pesoEnTexto(linea: Pick<LineaPi, "descripcion" | "spec">): string | null {
  const m = `${linea.descripcion}\n${linea.spec ?? ""}`.match(/(\d+(?:[.,]\d+)?)\s*(kg|lb|lbs)\b\s*:?/i);
  if (!m) return null;
  return `${m[1].replace(",", ".")}${m[2].toLowerCase().replace("lbs", "lb")}`;
}

function tokens(texto: string): Set<string> {
  return new Set(
    sinAcentos(texto)
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter((t) => t.length >= 3 && !["DE", "DEL", "LA", "EL", "LOS", "LAS", "PARA", "CON", "SET", "THE", "AND", "WITH", "MAM", "DAY", "GYM"].includes(t)),
  );
}

/** "10kg" / "10 kg" / "10KG" → "10KG" para comparar pesos. */
function tokenPeso(texto: string): string | null {
  const m = sinAcentos(texto).match(/(\d+(?:[.,]\d+)?)\s*(KG|LB)S?\b/i);
  return m ? `${m[1].replace(",", ".")}${m[2].toUpperCase()}` : null;
}

export interface CandidatoCruce {
  id: string;
  sku: string;
  nombre: string;
}

/** Puntos de parecido entre un renglón del PI (nombre + color + peso) y un
 * producto del CRM (nombre + SKU). Un peso distinto descarta; un color que
 * el producto no trae resta. */
export function puntosCruce(renglon: { descripcion: string; color: string | null; peso: string | null }, candidato: CandidatoCruce): number {
  const nombreEs = nombreEnEspanol(renglon.descripcion);
  const a = new Set([...tokens(renglon.descripcion), ...tokens(nombreEs)]);
  const textoCandidato = `${candidato.nombre} ${candidato.sku.replace(/-/g, " ")}`;
  const b = tokens(textoCandidato);
  let puntos = 0;
  for (const t of a) if (b.has(t)) puntos += 1;
  // Partes del SKU que empiezan igual que una palabra del PI (BLOQ ↔ BLOQUE).
  for (const parte of candidato.sku.toUpperCase().split("-")) {
    if (parte.length < 4) continue;
    for (const t of a) if (t.startsWith(parte) || parte.startsWith(t.slice(0, 4))) puntos += 0.5;
  }
  if (renglon.peso) {
    const pesoRenglon = tokenPeso(renglon.peso);
    const pesoCandidato = tokenPeso(textoCandidato);
    if (pesoCandidato && pesoRenglon && pesoCandidato !== pesoRenglon) return 0;
    if (pesoCandidato && pesoRenglon && pesoCandidato === pesoRenglon) puntos += 1.5;
  }
  if (renglon.color) {
    const colorTokens = new Set([...tokens(renglon.color), ...tokens(colorEnEspanol(renglon.color))]);
    const tieneColor = [...colorTokens].some((t) => b.has(t) || [...b].some((x) => x.startsWith(t.slice(0, 4))));
    puntos += tieneColor ? 1.5 : -1;
  }
  return puntos;
}

export function sugerirCruce(renglon: { descripcion: string; color: string | null; peso: string | null }, candidatos: CandidatoCruce[], minimo = 1.5): CandidatoCruce | null {
  let mejor: { candidato: CandidatoCruce; puntos: number } | null = null;
  for (const c of candidatos) {
    const puntos = puntosCruce(renglon, c);
    if (puntos >= minimo && (!mejor || puntos > mejor.puntos)) mejor = { candidato: c, puntos };
  }
  return mejor?.candidato ?? null;
}

/** Variante propuesta para el SKU: color en español y/o peso ("Carbón", "10kg", "Carbón 1kg"). */
export function varianteDe(color: string | null, peso: string | null): string | null {
  const partes = [color ? colorEnEspanol(color) : null, peso].filter((p): p is string => Boolean(p));
  return partes.length > 0 ? partes.join(" ") : null;
}

/** Renglones iniciales de una línea: uno por color si el PI trae el desglose
 * y cuadra; si no, uno solo con toda la cantidad. */
export function renglonesIniciales(linea: LineaPi): { color: string | null; cantidad: number }[] {
  if (linea.colores && linea.colores.length > 0) return linea.colores.map((c: ColorPi) => ({ color: c.nombre, cantidad: c.cantidad }));
  return [{ color: null, cantidad: linea.cantidad }];
}

// ---- Lo que viaja del navegador al servidor al confirmar el PI ----------

export type AccionRenglon = "NUEVO" | "EXISTENTE" | "OMITIR";

export interface DecisionRenglon {
  /** Índice de la línea del PI (0…) a la que pertenece. */
  lineaIndice: number;
  accion: AccionRenglon;
  /** EXISTENTE: producto del contenedor al que corresponde. */
  productoId: string | null;
  /** NUEVO: ficha del catálogo que se reutiliza (restock), si se eligió. */
  skuCatalogo: string | null;
  nombre: string;
  variante: string | null;
  /** Piezas de este renglón (ya en piezas sueltas si "par = 2 piezas"). */
  cantidad: number;
  /** Precio por pieza suelta en USD. */
  precioUsd: number;
  pesoKgPieza: number | null;
  /** Mancuerna por kilo: peso de cada pieza en kg (null si no aplica). */
  pesoPorKilo: number | null;
  /** EXISTENTE: reemplazar la cantidad / el precio del producto con los del PI. */
  usarCantidadPi: boolean;
  usarPrecioPi: boolean;
  /** "pair" contado como 2 piezas sueltas en bodega (mancuernas). */
  parEsDosPiezas: boolean;
}

export interface EncabezadoPi {
  numero: string | null;
  fecha: string | null;
  proveedor: string | null;
  contacto: string | null;
  condiciones: string | null;
  anticipoPct: number | null;
  creditoDias: number | null;
  totalUsd: number | null;
  anticipoUsd: number | null;
  cbmTotal: number | null;
  pesoTotalKg: number | null;
}

export interface EntradaConfirmarPi {
  archivoRuta: string;
  archivoNombre: string;
  encabezado: EncabezadoPi;
  lineas: LineaPi[];
  extras: { texto: string; montoUsd: number | null; cbm: number | null; pesoKg: number | null }[];
  destino: { tipo: "NUEVO" } | { tipo: "EXISTENTE"; contenedorId: string };
  marcaId: string | null;
  categoria: string;
  decisiones: DecisionRenglon[];
  /** Solo al ligar a un contenedor existente: qué hacer con lo que el PI no
   * cubre (productos que no vienen y piezas de más de los que sí vienen).
   * destino = "BOLSA" (la bolsa "Por asignar" del Planeador, sin contenedor),
   * id de otro contenedor configurándose, o "NUEVO" para crear el siguiente. */
  sobrantes?: { accion: "DEJAR" | "MOVER"; destino: string };
}
