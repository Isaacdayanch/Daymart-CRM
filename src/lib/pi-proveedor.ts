// Lector del PI (proforma invoice) de un proveedor chino, a partir del texto
// del PDF con coordenadas (lo da `pi-pdf.ts` con pdfjs). Puro: sin base de
// datos ni archivos, para poder probarlo con los PI reales de Isaac
// (TOPKO: maestro TOP260921594 y el PI del contenedor 1).
//
// Cómo lee la tabla: cada renglón de producto tiene UNA línea con sus
// números (piezas por caja, cantidad, unidad, precio, importe, cartones,
// peso por cartón, largo, ancho, alto, CBM, peso). Las columnas se ubican por
// la posición horizontal (x) de los encabezados ("Quantity", "UNIT", "US$",
// "Amount"…) y cada número se asigna a la columna más cercana. La
// descripción y el "spec" (material, colores, empaque) viven en celdas de
// varias líneas: el bloque de líneas entre un producto y el siguiente se
// corta en el hueco vertical más grande.

export interface ItemTexto {
  x: number;
  y: number;
  str: string;
}

/** Una foto pintada en la página: esquina inferior izquierda y tamaño en
 * puntos del PDF; `clave` apunta a la imagen ya extraída. */
export interface ImagenEnPagina {
  clave: string;
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

export interface PaginaTexto {
  items: ItemTexto[];
  imagenes?: ImagenEnPagina[];
}

export interface ColorPi {
  nombre: string;
  cantidad: number;
}

export interface LineaPi {
  orden: number;
  /** Código del proveedor (columna "TOPKO Item"), si lo trae. */
  codigoProveedor: string | null;
  /** Columna "Location" (S / N) tal cual. */
  ubicacion: string | null;
  /** Texto suelto junto a la línea, ej. "ship to north". */
  nota: string | null;
  descripcion: string;
  /** true = el PI no traía nombre en esa celda y se tomó el de la línea vecina. */
  nombreHeredado: boolean;
  spec: string | null;
  piezasPorCaja: number | null;
  cantidad: number;
  /** pcs | pair | set | kg, como lo escribe el proveedor. */
  unidad: string | null;
  precioUsd: number;
  importeUsd: number;
  cartones: number | null;
  pesoCartonKg: number | null;
  largoCm: number | null;
  anchoCm: number | null;
  altoCm: number | null;
  cbm: number | null;
  pesoKg: number | null;
  /** Desglose por color leído del spec, solo si la suma cuadra con la cantidad. */
  colores: ColorPi[] | null;
  /** Colores leídos aunque la suma NO cuadre (para proponer los nombres). */
  coloresLeidos: ColorPi[] | null;
  /** Lo que el PI dice de colores, tal cual. */
  textoColores: string | null;
  /** La unidad es "kg": el precio es por kilo y la cantidad son kilos. */
  porKilo: boolean;
  /** Foto del PDF que cae en este renglón (clave de `PaginaTexto.imagenes`). */
  imagenClave: string | null;
  /** La misma foto ya subida al bucket (la pone el servidor; null si no hay). */
  imagenUrl: string | null;
}

export interface ExtraPi {
  texto: string;
  montoUsd: number | null;
  cbm: number | null;
  pesoKg: number | null;
}

export interface PiLeido {
  numero: string | null;
  /** AAAA-MM-DD. */
  fecha: string | null;
  proveedor: string | null;
  contacto: string | null;
  condiciones: string | null;
  anticipoPct: number | null;
  creditoDias: number | null;
  totalUsd: number | null;
  anticipoUsd: number | null;
  saldoUsd: number | null;
  cbmTotal: number | null;
  pesoTotalKg: number | null;
  lineas: LineaPi[];
  extras: ExtraPi[];
  avisos: string[];
}

interface LineaTexto {
  y: number;
  items: ItemTexto[];
}

/** Posición horizontal (x) de cada columna. Los valores por defecto son los
 * del formato de TOPKO; se afinan con los encabezados cuando aparecen. */
interface Columnas {
  descripcion: number;
  pic: number;
  spec: number;
  pcsCaja: number;
  cantidad: number;
  unidad: number;
  precio: number;
  importe: number;
  cartones: number;
  pesoCarton: number;
  largo: number;
  ancho: number;
  alto: number;
  cbm: number;
  peso: number;
}

const COLUMNAS_DEFECTO: Columnas = {
  descripcion: 83,
  pic: 143,
  spec: 183,
  pcsCaja: 258,
  cantidad: 280,
  unidad: 304,
  precio: 324,
  importe: 352,
  cartones: 388,
  pesoCarton: 408,
  largo: 430,
  ancho: 453,
  alto: 476,
  cbm: 500,
  peso: 520,
};

const COLUMNAS_NUMERICAS: (keyof Columnas)[] = ["pcsCaja", "cantidad", "unidad", "precio", "importe", "cartones", "pesoCarton", "largo", "ancho", "alto", "cbm", "peso"];
const TOLERANCIA_COLUMNA = 12;
const PATRON_UNIDAD = /^(pcs|pc|pcs\.|pairs?|sets?|kgs?|pzas?|units?)$/i;

/** Agrupa los textos por renglón (misma altura, tolerancia de 2.5 pt) y los
 * ordena de arriba hacia abajo y de izquierda a derecha. */
export function agruparLineas(items: ItemTexto[], tolerancia = 2.5): LineaTexto[] {
  const ordenados = items.filter((i) => i.str.trim() !== "").slice().sort((a, b) => b.y - a.y || a.x - b.x);
  const lineas: LineaTexto[] = [];
  for (const it of ordenados) {
    const ultima = lineas[lineas.length - 1];
    if (ultima && Math.abs(ultima.y - it.y) <= tolerancia) ultima.items.push(it);
    else lineas.push({ y: it.y, items: [it] });
  }
  for (const l of lineas) l.items.sort((a, b) => a.x - b.x);
  return lineas;
}

/** "1,980.00" → 1980; "$3,444.00" → 3444; "2,5" → 2.5; "39008.9" → 39008.9. */
export function numeroDeTexto(texto: string): number | null {
  let t = texto.replace(/[$€¥\s]/g, "").replace(/，/g, ",");
  if (!t) return null;
  if (/^-?\d+,\d{1,2}$/.test(t)) t = t.replace(",", ".");
  else t = t.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function esNumero(str: string) {
  return numeroDeTexto(str.trim()) !== null && /\d/.test(str);
}

function limpiar(texto: string) {
  return texto.replace(/\s+/g, " ").trim();
}

/** Afina las columnas con los encabezados de la tabla ("Quantity", "UNIT"…). */
function columnasDesdeEncabezado(lineas: LineaTexto[], base: Columnas): { columnas: Columnas; yEncabezado: number | null } {
  const lineaCantidad = lineas.find((l) => l.items.some((i) => /^Quantity/i.test(i.str.trim())) && l.items.some((i) => /^UNIT$/i.test(i.str.trim())));
  if (!lineaCantidad) return { columnas: base, yEncabezado: null };
  const columnas = { ...base };
  const cerca = lineas.filter((l) => Math.abs(l.y - lineaCantidad.y) <= 16);
  const items = cerca.flatMap((l) => l.items).map((i) => ({ x: i.x, str: i.str.trim() }));
  const buscar = (prueba: (s: string, x: number) => boolean) => items.find((i) => prueba(i.str, i.x))?.x;
  const asignar = (clave: keyof Columnas, x: number | undefined) => {
    if (typeof x === "number") columnas[clave] = x;
  };
  asignar("descripcion", buscar((s) => /^Description/i.test(s)));
  asignar("pic", buscar((s) => /^Pic$/i.test(s)));
  asignar("spec", buscar((s) => /^Spec/i.test(s)));
  asignar("pcsCaja", buscar((s) => /^PCS\s*Per/i.test(s)));
  asignar("cantidad", buscar((s) => /^Quantity/i.test(s)));
  asignar("unidad", buscar((s) => /^UNIT$/i.test(s)));
  asignar("precio", buscar((s) => /^US\$/i.test(s)));
  asignar("importe", buscar((s) => /^Amount/i.test(s)));
  asignar("cartones", buscar((s, x) => /^Carton/i.test(s) && x > columnas.importe + 15 && x < columnas.importe + 70));
  asignar("pesoCarton", buscar((s) => /^GW\s*per/i.test(s)));
  asignar("largo", buscar((s) => /^Length/i.test(s)));
  asignar("ancho", buscar((s) => /^Width/i.test(s)));
  asignar("alto", buscar((s) => /^Height/i.test(s)));
  asignar("cbm", buscar((s) => /^CBM$/i.test(s)));
  asignar("peso", buscar((s) => /^Weight/i.test(s)));
  // La altura del encabezado: la línea más baja del bloque ("#", "Packing,Remark)").
  const yEncabezado = Math.min(...cerca.map((l) => l.y));
  return { columnas, yEncabezado };
}

function columnaMasCercana(x: number, columnas: Columnas): keyof Columnas | null {
  let mejor: keyof Columnas | null = null;
  let distancia = Infinity;
  for (const c of COLUMNAS_NUMERICAS) {
    const d = Math.abs(columnas[c] - x);
    if (d < distancia) {
      distancia = d;
      mejor = c;
    }
  }
  return distancia <= TOLERANCIA_COLUMNA ? mejor : null;
}

function numeroEnColumna(linea: LineaTexto, columnas: Columnas, col: keyof Columnas): number | null {
  for (const i of linea.items) {
    if (columnaMasCercana(i.x, columnas) !== col) continue;
    const n = numeroDeTexto(i.str.trim());
    if (n !== null && /\d/.test(i.str)) return n;
  }
  return null;
}

function esRenglonDeNumeros(linea: LineaTexto, columnas: Columnas) {
  const unidad = linea.items.some((i) => columnaMasCercana(i.x, columnas) === "unidad" && PATRON_UNIDAD.test(i.str.trim()));
  return unidad && numeroEnColumna(linea, columnas, "cantidad") !== null && numeroEnColumna(linea, columnas, "precio") !== null;
}

/** Línea del pie: un monto en la columna del importe (Total, Deposit, mold
 * fee…) o un número en CBM / peso, sin cantidad ni unidad de producto. */
function esLineaPie(linea: LineaTexto, columnas: Columnas) {
  if (esRenglonDeNumeros(linea, columnas) || numeroEnColumna(linea, columnas, "cantidad") !== null) return false;
  if (numeroEnColumna(linea, columnas, "importe") !== null) return true;
  return (numeroEnColumna(linea, columnas, "cbm") !== null || numeroEnColumna(linea, columnas, "peso") !== null) && numeroEnColumna(linea, columnas, "largo") === null;
}

function esLineaTotal(linea: LineaTexto, columnas: Columnas, palabra: RegExp) {
  return linea.items.some((i) => palabra.test(i.str.trim()) && Math.abs(i.x - columnas.precio) <= 20) && numeroEnColumna(linea, columnas, "importe") !== null;
}

const NOMBRES_QUE_NO_SON_COLOR = new Set([
  "height", "width", "length", "size", "weight", "dimension", "dimensions", "capacity", "thickness", "shaft", "sleeve", "flywheel", "approx", "about", "model", "mold", "fee", "qty", "quantity", "total", "per", "pcs", "pieces", "piece", "kg", "kgs", "cm", "mm", "inches", "inch", "load", "net", "gross", "ctn", "carton", "cartons", "packing", "package", "box", "boxes", "pack", "unit", "price", "set", "sets", "pair", "pairs", "logo", "fcl", "lcl", "order", "each", "with", "and", "same", "the", "for", "one", "two", "three", "color", "colour", "colors", "colours",
]);

/** Desglose por color leído del spec: "Carbon-1200 Grafito-300 Rosa-300",
 * "purple 102, beige 102, grey102", "black-90,rose-90, light brown-48".
 * `colores` solo se da por bueno si la suma es exactamente la cantidad de
 * la línea; `coloresLeidos` trae lo encontrado aunque no cuadre. */
export function leerColores(spec: string | null, cantidad: number): { colores: ColorPi[] | null; coloresLeidos: ColorPi[] | null; textoColores: string | null } {
  if (!spec) return { colores: null, coloresLeidos: null, textoColores: null };
  // Texto de colores: desde la línea que dice "Color:" hasta la siguiente
  // etiqueta ("Weight:", "Logo:", "3. Packaging…").
  const lineasSpec = spec.split("\n").map((l) => l.trim());
  const partesColor: string[] = [];
  let dentro = false;
  for (const l of lineasSpec) {
    if (/colou?rs?\s*:/i.test(l) || (!dentro && /^colou?rs?\b/i.test(l))) {
      partesColor.push(l.replace(/^.*?colou?rs?\s*:?\s*/i, ""));
      dentro = true;
      continue;
    }
    if (!dentro) continue;
    if (/^(\d+\s*[.)]\s*)?[A-Za-z][A-Za-z /]{0,24}:/.test(l)) {
      dentro = false;
      continue;
    }
    partesColor.push(l);
  }
  const textoColores = partesColor.length > 0 ? limpiar(partesColor.join(" ")).replace(/\s*,\s*$/, "") || null : null;

  const patron = /\b([A-Za-zÁ-ÿ][a-zá-ÿ]+(?:\s[A-Za-zá-ÿ]+)?)\s*-?\s*(\d{2,5})(?:\s*(?:pcs|pairs?|sets?))?\b/g;
  const encontrados: ColorPi[] = [];
  const fuente = textoColores && /\d/.test(textoColores) ? textoColores : spec;
  for (const m of fuente.matchAll(patron)) {
    const nombre = limpiar(m[1]);
    const palabras = nombre.toLowerCase().split(" ");
    if (palabras.some((p) => NOMBRES_QUE_NO_SON_COLOR.has(p))) continue;
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n <= 0) continue;
    const previo = encontrados.find((c) => c.nombre.toLowerCase() === nombre.toLowerCase());
    if (previo) previo.cantidad += n;
    else encontrados.push({ nombre, cantidad: n });
  }
  const suma = encontrados.reduce((s, c) => s + c.cantidad, 0);
  const coloresLeidos = encontrados.length >= 2 ? encontrados : null;
  const colores = coloresLeidos && Math.abs(suma - cantidad) < 0.001 ? coloresLeidos : null;
  return { colores, coloresLeidos, textoColores };
}

interface Banda {
  lineas: LineaTexto[];
  renglon: LineaTexto;
}

/** Corta las líneas de la tabla en un bloque por producto: entre dos
 * renglones de números, el corte va en el hueco vertical más grande. */
function bandas(lineasTabla: LineaTexto[], columnas: Columnas): Banda[] {
  const indicesRenglon = lineasTabla.map((l, i) => (esRenglonDeNumeros(l, columnas) ? i : -1)).filter((i) => i >= 0);
  const resultado: Banda[] = [];
  let inicio = 0;
  for (let k = 0; k < indicesRenglon.length; k++) {
    const r = indicesRenglon[k];
    const siguiente = indicesRenglon[k + 1];
    let fin = lineasTabla.length; // exclusivo
    if (siguiente !== undefined) {
      let mejorCorte = -1;
      let mejorHueco = 0;
      for (let i = r; i < siguiente; i++) {
        const hueco = lineasTabla[i].y - lineasTabla[i + 1].y;
        if (hueco > mejorHueco) {
          mejorHueco = hueco;
          mejorCorte = i + 1;
        }
      }
      if (mejorCorte > 0 && mejorHueco >= 9) fin = mejorCorte;
      else {
        const mitad = (lineasTabla[r].y + lineasTabla[siguiente].y) / 2;
        fin = r + 1;
        while (fin < siguiente && lineasTabla[fin].y > mitad) fin++;
      }
    }
    resultado.push({ lineas: lineasTabla.slice(inicio, fin), renglon: lineasTabla[r] });
    inicio = fin;
  }
  return resultado;
}

function leerBanda(banda: Banda, columnas: Columnas, orden: number): LineaPi {
  const limiteIzquierda = columnas.descripcion - 10;
  const limiteDescripcion = columnas.pic - 5;
  const inicioSpec = columnas.spec - 8;
  const finSpec = columnas.pcsCaja - 8;

  const palabrasDescripcion: string[] = [];
  const palabrasNota: string[] = [];
  const partesCodigo: string[] = [];
  let ubicacion: string | null = null;
  const lineasSpec: string[] = [];
  const numeros = new Map<keyof Columnas, number>();
  let unidad: string | null = null;

  const leerNumeros = (linea: LineaTexto, soloSiFalta: boolean) => {
    for (const it of linea.items) {
      if (it.x < finSpec) continue;
      const s = it.str.trim();
      const col = columnaMasCercana(it.x, columnas);
      if (!col) continue;
      if (col === "unidad") {
        if (PATRON_UNIDAD.test(s) && (!soloSiFalta || !unidad)) unidad = s.toLowerCase().replace(/\.$/, "");
        continue;
      }
      const n = numeroDeTexto(s);
      if (n === null || !/\d/.test(s)) continue;
      if (!soloSiFalta || !numeros.has(col)) numeros.set(col, n);
    }
  };
  // Primero el renglón de números (manda), luego lo que falte en el bloque.
  leerNumeros(banda.renglon, false);
  for (const l of banda.lineas) if (l !== banda.renglon) leerNumeros(l, true);

  for (const l of banda.lineas) {
    const spec: string[] = [];
    for (const it of l.items) {
      const s = it.str.trim();
      if (!s) continue;
      if (it.x < limiteIzquierda) {
        if (/^[SN]$/.test(s)) ubicacion = s;
        else if (/^TOP|^[A-Z]{2,5}\d|^\d+$/.test(s)) partesCodigo.push(s);
        else palabrasNota.push(s);
      } else if (it.x < limiteDescripcion) {
        palabrasDescripcion.push(s);
      } else if (it.x >= inicioSpec && it.x < finSpec) {
        spec.push(s);
      }
    }
    if (spec.length > 0) lineasSpec.push(spec.join(" "));
  }

  const cantidad = numeros.get("cantidad") ?? 0;
  const spec = lineasSpec.length > 0 ? lineasSpec.join("\n") : null;
  const { colores, coloresLeidos, textoColores } = leerColores(spec, cantidad);
  const valor = (c: keyof Columnas) => numeros.get(c) ?? null;
  const piezasPorCaja = valor("pcsCaja");
  let cartones = valor("cartones");
  // Excel a veces imprime "######" en lugar del número: se deriva.
  if (cartones === null && piezasPorCaja && piezasPorCaja > 0 && cantidad > 0 && unidad !== "kg") cartones = Math.round((cantidad / piezasPorCaja) * 100) / 100;
  const codigo = partesCodigo.join("");
  return {
    orden,
    codigoProveedor: /[A-Za-z]/.test(codigo) && codigo.length >= 4 ? codigo : null,
    ubicacion,
    nota: palabrasNota.length > 0 ? limpiar(palabrasNota.join(" ")) : null,
    descripcion: limpiar(palabrasDescripcion.join(" ")),
    nombreHeredado: false,
    spec,
    piezasPorCaja,
    cantidad,
    unidad,
    precioUsd: numeros.get("precio") ?? 0,
    importeUsd: numeros.get("importe") ?? 0,
    cartones,
    pesoCartonKg: valor("pesoCarton"),
    largoCm: valor("largo"),
    anchoCm: valor("ancho"),
    altoCm: valor("alto"),
    cbm: valor("cbm"),
    pesoKg: valor("peso"),
    colores,
    coloresLeidos,
    textoColores,
    porKilo: unidad === "kg" || unidad === "kgs",
    imagenClave: null,
    imagenUrl: null,
  };
}

/** Reparte las fotos de la página entre los renglones: cada foto va al
 * renglón cuyo número queda más cerca (en altura) de su centro, y si a un
 * renglón le caen varias se queda con la más grande. Una misma foto pintada
 * varias veces (las mancuernas) es una entrada por cada vez que aparece. */
function repartirImagenes(bandas: Banda[], imagenes: ImagenEnPagina[], columnas: Columnas): Map<Banda, string> {
  const candidatas = new Map<Banda, { clave: string; area: number }[]>();
  for (const img of imagenes) {
    if (img.x >= columnas.spec - 10 || img.x + img.ancho <= columnas.descripcion - 15) continue;
    const centro = img.y + img.alto / 2;
    let mejor: { banda: Banda; distancia: number } | null = null;
    for (const banda of bandas) {
      const distancia = Math.abs(centro - banda.renglon.y);
      if (distancia <= 45 && (!mejor || distancia < mejor.distancia)) mejor = { banda, distancia };
    }
    if (!mejor) continue;
    const lista = candidatas.get(mejor.banda) ?? [];
    lista.push({ clave: img.clave, area: img.ancho * img.alto });
    candidatas.set(mejor.banda, lista);
  }
  const resultado = new Map<Banda, string>();
  for (const [banda, lista] of candidatas) {
    lista.sort((a, b) => b.area - a.area);
    resultado.set(banda, lista[0].clave);
  }
  return resultado;
}

/** "202611/16" → "2026-11-16"; "2026/11/16", "2026-11-16", "16/11/2026". */
export function fechaDeTexto(texto: string): string | null {
  const t = texto.trim();
  let m = t.match(/^(\d{4})[\/\-.]?(\d{2})[\/\-.](\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{2})[\/\-.](\d{2})[\/\-.](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

const ETIQUETAS_PROVEEDOR = /^(Company Name|Contact Person|Street Address|Address|Phone|email|SELLER|BUYER|Tel)/i;

function leerEncabezado(lineas: LineaTexto[], yTabla: number | null) {
  const arriba = yTabla === null ? lineas : lineas.filter((l) => l.y > yTabla);
  const todos = arriba.flatMap((l) => l.items.map((i) => ({ ...i, str: i.str.trim() })));

  const numero = todos.find((i) => /^[A-Z]{2,6}\d{6,}$/.test(i.str))?.str ?? null;

  let fecha: string | null = null;
  const lineaFecha = arriba.find((l) => l.items.some((i) => /^DATE\s*:?$/i.test(i.str.trim())));
  if (lineaFecha) {
    const etiqueta = lineaFecha.items.find((i) => /^DATE\s*:?$/i.test(i.str.trim()))!;
    const valor = lineaFecha.items.find((i) => i.x > etiqueta.x && fechaDeTexto(i.str));
    if (valor) fecha = fechaDeTexto(valor.str);
  }
  if (!fecha) {
    const suelto = todos.find((i) => fechaDeTexto(i.str));
    if (suelto) fecha = fechaDeTexto(suelto.str);
  }

  // Bloque del vendedor: entre "SELLER" y "Phone:", columna izquierda.
  let proveedor: string | null = null;
  let contacto: string | null = null;
  const lineaSeller = arriba.find((l) => l.items.some((i) => /^SELLER$/i.test(i.str.trim())));
  const buyerX = lineaSeller?.items.find((i) => /^BUYER$/i.test(i.str.trim()))?.x ?? 300;
  if (lineaSeller) {
    const bloque = arriba.filter((l) => l.y < lineaSeller.y && l.y > lineaSeller.y - 90);
    const valores: string[] = [];
    for (const l of bloque) {
      const esContacto = l.items.some((i) => /^Contact Person/i.test(i.str.trim()));
      for (const it of l.items) {
        const s = it.str.trim();
        if (it.x < 95 || it.x > buyerX - 40 || ETIQUETAS_PROVEEDOR.test(s) || /@|^\(?\+?\d/.test(s)) continue;
        if (esContacto && !contacto) contacto = s;
        else if (!esContacto) valores.push(s);
      }
      if (l.items.some((i) => /^Phone/i.test(i.str.trim()))) break;
    }
    proveedor = valores[0] ?? null;
  }

  // Condiciones de pago: el texto debajo del encabezado "Payment Terms",
  // acotado a su columna (hasta el siguiente encabezado a la derecha).
  let condiciones: string | null = null;
  const lineaPago = arriba.find((l) => l.items.some((i) => /^Payment Terms/i.test(i.str.trim())));
  if (lineaPago) {
    const etiqueta = lineaPago.items.find((i) => /^Payment Terms/i.test(i.str.trim()))!;
    const vecinos = arriba.filter((l) => Math.abs(l.y - lineaPago.y) <= 12).flatMap((l) => l.items).filter((i) => i.x > etiqueta.x + 20 && i.str.trim().length > 1);
    const derecha = vecinos.length > 0 ? Math.min(...vecinos.map((i) => i.x)) - 5 : etiqueta.x + 110;
    const partes: string[] = [];
    for (const l of arriba) {
      if (l.y >= lineaPago.y - 2 || l.y < lineaPago.y - 40) continue;
      for (const it of l.items) {
        const s = it.str.trim();
        if (it.x >= etiqueta.x - 20 && it.x < derecha && !/^[\/\-–—|]+$/.test(s)) partes.push(s);
      }
    }
    condiciones = partes.length > 0 ? limpiar(partes.join(" ")) : null;
  }
  const anticipoPct = condiciones ? Number(condiciones.match(/(\d+(?:\.\d+)?)\s*%/)?.[1] ?? NaN) : NaN;
  const creditoDias = condiciones ? Number(condiciones.match(/(\d+)\s*days?/i)?.[1] ?? NaN) : NaN;

  return {
    numero,
    fecha,
    proveedor,
    contacto,
    condiciones,
    anticipoPct: Number.isFinite(anticipoPct) ? anticipoPct : null,
    creditoDias: Number.isFinite(creditoDias) ? creditoDias : null,
  };
}

function leerPie(pie: LineaTexto[], columnas: Columnas) {
  let totalUsd: number | null = null;
  let anticipoUsd: number | null = null;
  let saldoUsd: number | null = null;
  let cbmTotal: number | null = null;
  let pesoTotalKg: number | null = null;
  const extras: ExtraPi[] = [];
  // Dos "carriles": izquierda (texto junto al precio + monto en importe, ej.
  // "mold fee $371") y derecha (texto + CBM/peso, ej. "Square dumbbell left 2,5 4,460").
  let izquierda: ExtraPi | null = null;
  let derecha: ExtraPi | null = null;
  const limite = columnas.cartones - 10;
  const esTotalDepositoBalance = /^(Total|Deposit|Balance)$/i;

  for (const l of pie) {
    const esTotal = esLineaTotal(l, columnas, /^Total$/i);
    const esDeposito = esLineaTotal(l, columnas, /^Deposit$/i);
    const esBalance = esLineaTotal(l, columnas, /^Balance$/i);
    const monto = numeroEnColumna(l, columnas, "importe");
    const cbm = numeroEnColumna(l, columnas, "cbm");
    const peso = numeroEnColumna(l, columnas, "peso");
    if (esTotal) {
      totalUsd = monto;
      pesoTotalKg = peso;
    }
    if (esDeposito) anticipoUsd = monto;
    if (esBalance) saldoUsd = monto;
    if ((esTotal || esDeposito || esBalance) && cbm !== null) cbmTotal = cbm;

    const textosIzq = l.items.filter((i) => i.x < limite && !esNumero(i.str) && !esTotalDepositoBalance.test(i.str.trim()) && columnaMasCercana(i.x, columnas) !== "unidad");
    const textosDer = l.items.filter((i) => i.x >= limite && !esNumero(i.str));

    if (textosIzq.length > 0) {
      const texto = limpiar(textosIzq.map((i) => i.str).join(" "));
      const montoExtra = esTotal || esDeposito || esBalance ? null : monto;
      // "mold fee" otra vez (mismas palabras con que empezó el anterior) =
      // es otro cargo, no la continuación del de arriba.
      const repiteInicio = izquierda !== null && izquierda.montoUsd !== null && izquierda.texto.toLowerCase().startsWith(texto.toLowerCase());
      if (izquierda && izquierda.montoUsd === null && montoExtra !== null) {
        izquierda.montoUsd = montoExtra;
        izquierda.texto = limpiar(`${izquierda.texto} ${texto}`);
      } else if (izquierda && montoExtra === null && !repiteInicio) {
        izquierda.texto = limpiar(`${izquierda.texto} ${texto}`);
      } else {
        izquierda = { texto, montoUsd: montoExtra, cbm: null, pesoKg: null };
        extras.push(izquierda);
      }
    } else if (monto !== null && !esTotal && !esDeposito && !esBalance && izquierda && izquierda.montoUsd === null) {
      izquierda.montoUsd = monto;
    }

    if (textosDer.length > 0) {
      const texto = limpiar(textosDer.map((i) => i.str).join(" "));
      const pesoExtra = esTotal || esDeposito || esBalance ? null : peso;
      if (cbm !== null || pesoExtra !== null) {
        derecha = { texto, montoUsd: null, cbm, pesoKg: pesoExtra };
        extras.push(derecha);
      } else if (derecha) {
        derecha.texto = limpiar(`${derecha.texto} ${texto}`);
      }
    }
  }
  return { totalUsd, anticipoUsd, saldoUsd, cbmTotal, pesoTotalKg, extras: extras.filter((e) => e.texto && (e.montoUsd !== null || e.cbm !== null || e.pesoKg !== null)) };
}

/** Lee el PI completo a partir del texto con coordenadas de cada página. */
export function leerPi(paginas: PaginaTexto[]): PiLeido {
  const avisos: string[] = [];
  let columnas = COLUMNAS_DEFECTO;
  const lineas: LineaPi[] = [];
  let extras: ExtraPi[] = [];
  let encabezado: ReturnType<typeof leerEncabezado> | null = null;
  let totales: ReturnType<typeof leerPie> | null = null;

  for (const pagina of paginas) {
    const lineasPagina = agruparLineas(pagina.items);
    if (lineasPagina.length === 0) continue;
    const { columnas: cols, yEncabezado } = columnasDesdeEncabezado(lineasPagina, columnas);
    columnas = cols;
    if (!encabezado && yEncabezado !== null) encabezado = leerEncabezado(lineasPagina, yEncabezado);

    const bajoEncabezado = lineasPagina.filter((l) => yEncabezado === null || l.y < yEncabezado - 2);
    // El pie empieza en la primera línea "de pie" (monto en importe o número
    // en CBM/peso sin cantidad) que va DESPUÉS del último renglón de producto.
    const indicesRenglon = bajoEncabezado.map((l, i) => (esRenglonDeNumeros(l, columnas) ? i : -1)).filter((i) => i >= 0);
    const ultimoRenglon = indicesRenglon.length > 0 ? indicesRenglon[indicesRenglon.length - 1] : -1;
    let inicioPie = bajoEncabezado.findIndex((l, i) => i > ultimoRenglon && esLineaPie(l, columnas));
    const indiceBalance = bajoEncabezado.findIndex((l) => esLineaTotal(l, columnas, /^Balance$/i));
    const indiceTotal = bajoEncabezado.findIndex((l) => esLineaTotal(l, columnas, /^Total$/i));
    if (indiceTotal < 0) inicioPie = -1; // sin "Total" en esta página no hay pie
    const lineasTabla = inicioPie >= 0 ? bajoEncabezado.slice(0, inicioPie) : bajoEncabezado;

    const bandasPagina = bandas(lineasTabla, columnas);
    const fotos = pagina.imagenes && pagina.imagenes.length > 0 ? repartirImagenes(bandasPagina, pagina.imagenes, columnas) : new Map<Banda, string>();
    for (const banda of bandasPagina) {
      const linea = leerBanda(banda, columnas, lineas.length + 1);
      linea.imagenClave = fotos.get(banda) ?? null;
      lineas.push(linea);
    }

    if (inicioPie >= 0) {
      const finPie = indiceBalance >= 0 ? indiceBalance + 1 : indiceTotal + 1;
      totales = leerPie(bajoEncabezado.slice(inicioPie, Math.max(finPie, inicioPie + 1)), columnas);
      extras = totales.extras;
    }
  }

  // Celda de nombre combinada en el PI (un nombre para dos o tres renglones):
  // la línea sin nombre toma el de la vecina cuyo spec empieza igual.
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (l.descripcion) continue;
    const inicio = (s: string | null) => (s ?? "").slice(0, 6).toLowerCase();
    const vecinas = [lineas[i + 1], lineas[i - 1]].filter((v): v is LineaPi => Boolean(v && v.descripcion));
    const parecida = vecinas.find((v) => inicio(v.spec) && inicio(v.spec) === inicio(l.spec));
    if (parecida) {
      l.descripcion = parecida.descripcion;
      l.nombreHeredado = true;
      avisos.push(`La línea ${l.orden} no traía nombre en el PI: se tomó "${parecida.descripcion}" de la línea vecina. Revísalo.`);
    } else {
      avisos.push(`La línea ${l.orden} (${l.cantidad} ${l.unidad ?? ""}, $${l.precioUsd}) no trae nombre en el PI: ponle uno.`);
    }
  }

  // Foto en celda combinada (tres medidas del mismo rodillo, una sola foto):
  // la línea sin foto toma la de la vecina que se llama igual.
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (l.imagenClave) continue;
    const vecina = [lineas[i - 1], lineas[i + 1]].find((v) => v && v.imagenClave && v.descripcion.toLowerCase() === l.descripcion.toLowerCase());
    if (vecina) l.imagenClave = vecina.imagenClave;
  }

  const totalUsd = totales?.totalUsd ?? null;
  if (totalUsd !== null) {
    const suma = lineas.reduce((s, l) => s + l.importeUsd, 0);
    const extrasUsd = extras.reduce((s, e) => s + (e.montoUsd ?? 0), 0);
    if (Math.abs(suma + extrasUsd - totalUsd) > 1) {
      const dinero = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      avisos.push(`Las líneas suman $${dinero(suma)} USD${extrasUsd ? ` más $${dinero(extrasUsd)} de cargos extra` : ""}, pero el PI dice $${dinero(totalUsd)}: revisa que no falte un renglón.`);
    }
  }
  if (lineas.length === 0) avisos.push("No se encontró ningún renglón de producto. ¿Es un PI con la tabla de productos? Si el PDF es una foto escaneada, el sistema no lo puede leer.");

  return {
    numero: encabezado?.numero ?? null,
    fecha: encabezado?.fecha ?? null,
    proveedor: encabezado?.proveedor ?? null,
    contacto: encabezado?.contacto ?? null,
    condiciones: encabezado?.condiciones ?? null,
    anticipoPct: encabezado?.anticipoPct ?? null,
    creditoDias: encabezado?.creditoDias ?? null,
    totalUsd,
    anticipoUsd: totales?.anticipoUsd ?? null,
    saldoUsd: totales?.saldoUsd ?? null,
    cbmTotal: totales?.cbmTotal ?? null,
    pesoTotalKg: totales?.pesoTotalKg ?? null,
    lineas,
    extras,
    avisos,
  };
}

/** Peso por pieza (kg) a partir del peso por cartón y las piezas por caja. */
export function pesoPorPieza(linea: Pick<LineaPi, "pesoCartonKg" | "piezasPorCaja" | "pesoKg" | "cantidad">): number | null {
  if (linea.pesoCartonKg && linea.piezasPorCaja && linea.piezasPorCaja > 0) return Math.round((linea.pesoCartonKg / linea.piezasPorCaja) * 1000) / 1000;
  if (linea.pesoKg && linea.cantidad > 0) return Math.round((linea.pesoKg / linea.cantidad) * 1000) / 1000;
  return null;
}
