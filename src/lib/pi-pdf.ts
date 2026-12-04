// Saca de un PDF el texto con coordenadas de cada página y las fotos que
// trae (pdfjs + sharp, solo en el servidor). Es lo único que toca esas
// librerías: la lectura del PI en sí vive en `pi-proveedor.ts`, que es pura
// y probada. Un PDF escaneado (pura imagen) no trae texto: regresa páginas
// vacías y el lector avisa.

import type { ImagenEnPagina, PaginaTexto } from "./pi-proveedor";

export interface ImagenPdf {
  /** JPEG listo para subir (máx. 600 px por lado). */
  jpeg: Buffer;
  ancho: number;
  alto: number;
}

export interface LecturaPdf {
  paginas: PaginaTexto[];
  /** Fotos por clave (`p<página>_<id>`), ya en JPEG. */
  imagenes: Map<string, ImagenPdf>;
  /** Para saber qué pasó con las fotos cuando "no jalan" (se muestra en pantalla). */
  diagnostico: { imagenesEnPdf: number; chicas: number; errores: string[] };
}

/** Fotos más chicas que esto son logos / adornos, no el producto. */
const LADO_MINIMO = 150;

type Matriz = [number, number, number, number, number, number];

function multiplicar(m: number[], n: Matriz): Matriz {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/** Pasa la imagen decodificada por pdfjs (RGB / RGBA / gris) a JPEG chico. */
async function aJpeg(imagen: { width: number; height: number; kind: number; data: Uint8ClampedArray | Uint8Array }): Promise<ImagenPdf | null> {
  const canales = imagen.kind === 1 ? 1 : imagen.kind === 2 ? 3 : 4;
  if (imagen.data.length < imagen.width * imagen.height * canales) return null;
  const sharp = (await import("sharp")).default;
  const buffer = Buffer.from(imagen.data.buffer, imagen.data.byteOffset, imagen.width * imagen.height * canales);
  const jpeg = await sharp(buffer, { raw: { width: imagen.width, height: imagen.height, channels: canales } })
    .resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return { jpeg, ancho: imagen.width, alto: imagen.height };
}

/**
 * pdfjs está pensado para el navegador: al cargarse crea un `DOMMatrix` y en
 * Node intenta tomarlo de `@napi-rs/canvas` (dependencia opcional con binario).
 * En Vercel ese paquete no viaja con la función y pdfjs tronaba al cargarse
 * ("DOMMatrix is not defined", 4 dic). Como aquí NO dibujamos nada (solo texto
 * y las fotos crudas), basta con versiones mínimas de esas tres clases.
 */
function prepararEntornoNode() {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.DOMMatrix === "undefined") {
    class MatrizMinima {
      a = 1;
      b = 0;
      c = 0;
      d = 1;
      e = 0;
      f = 0;
      readonly is2D = true;
      constructor(init?: number[] | MatrizMinima) {
        if (Array.isArray(init) && init.length >= 6) [this.a, this.b, this.c, this.d, this.e, this.f] = init;
        else if (init instanceof MatrizMinima) Object.assign(this, { a: init.a, b: init.b, c: init.c, d: init.d, e: init.e, f: init.f });
      }
      get isIdentity() {
        return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0;
      }
      private static producto(m: MatrizMinima, n: MatrizMinima) {
        return new MatrizMinima([m.a * n.a + m.b * n.c, m.a * n.b + m.b * n.d, m.c * n.a + m.d * n.c, m.c * n.b + m.d * n.d, m.e * n.a + m.f * n.c + n.e, m.e * n.b + m.f * n.d + n.f]);
      }
      private tomar(m: MatrizMinima) {
        Object.assign(this, { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f });
        return this;
      }
      multiply(otra: MatrizMinima) {
        return MatrizMinima.producto(otra, this);
      }
      multiplySelf(otra: MatrizMinima) {
        return this.tomar(MatrizMinima.producto(otra, this));
      }
      preMultiplySelf(otra: MatrizMinima) {
        return this.tomar(MatrizMinima.producto(this, otra));
      }
      translate(x = 0, y = 0) {
        return new MatrizMinima(this).translateSelf(x, y);
      }
      translateSelf(x = 0, y = 0) {
        return this.multiplySelf(new MatrizMinima([1, 0, 0, 1, x, y]));
      }
      scale(x = 1, y = x) {
        return new MatrizMinima(this).scaleSelf(x, y);
      }
      scaleSelf(x = 1, y = x) {
        return this.multiplySelf(new MatrizMinima([x, 0, 0, y, 0, 0]));
      }
      inverse() {
        return new MatrizMinima(this).invertSelf();
      }
      invertSelf() {
        const det = this.a * this.d - this.b * this.c;
        if (!det) return this.tomar(new MatrizMinima([NaN, NaN, NaN, NaN, NaN, NaN]));
        return this.tomar(new MatrizMinima([this.d / det, -this.b / det, -this.c / det, this.a / det, (this.c * this.f - this.d * this.e) / det, (this.b * this.e - this.a * this.f) / det]));
      }
      toFloat32Array() {
        return new Float32Array([this.a, this.b, this.c, this.d, this.e, this.f]);
      }
    }
    g.DOMMatrix = MatrizMinima;
  }
  if (typeof g.ImageData === "undefined") {
    g.ImageData = class ImageDataMinima {
      readonly colorSpace = "srgb";
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(datos: Uint8ClampedArray | number, ancho: number, alto?: number) {
        if (typeof datos === "number") {
          this.width = datos;
          this.height = ancho;
          this.data = new Uint8ClampedArray(datos * ancho * 4);
        } else {
          this.data = datos;
          this.width = ancho;
          this.height = alto ?? datos.length / (4 * ancho);
        }
      }
    };
  }
  if (typeof g.Path2D === "undefined") {
    // Solo se usa al dibujar; aquí nunca se dibuja.
    g.Path2D = class Path2DMinima {
      addPath() {}
      closePath() {}
      moveTo() {}
      lineTo() {}
      bezierCurveTo() {}
      quadraticCurveTo() {}
      arc() {}
      arcTo() {}
      ellipse() {}
      rect() {}
      roundRect() {}
    };
  }
}

export async function leerPdf(bytes: Uint8Array, { conImagenes = true, maxPaginas = 40 }: { conImagenes?: boolean; maxPaginas?: number } = {}): Promise<LecturaPdf> {
  prepararEntornoNode();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdfjs trabaja con un "worker" aparte; en Node lo carga él mismo con un
  // import dinámico de `pdf.worker.mjs` que el empaquetado de Vercel no
  // rastrea ("Cannot find module …/pdf.worker.mjs", 4 dic). Cargándolo aquí
  // con su nombre fijo el archivo sí viaja con la función y pdfjs lo usa
  // directo (`globalThis.pdfjsWorker`) sin buscarlo en disco.
  const g = globalThis as unknown as { pdfjsWorker?: unknown };
  if (!g.pdfjsWorker) g.pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  const documento = await pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true }).promise;
  const paginas: PaginaTexto[] = [];
  const imagenes = new Map<string, ImagenPdf>();
  const diagnostico = { imagenesEnPdf: 0, chicas: 0, errores: [] as string[] };
  const anotarError = (donde: string, e: unknown) => {
    if (diagnostico.errores.length < 4) diagnostico.errores.push(`${donde}: ${e instanceof Error ? e.message : String(e)}`);
  };
  try {
    const total = Math.min(documento.numPages, maxPaginas);
    for (let n = 1; n <= total; n++) {
      const pagina = await documento.getPage(n);
      const contenido = await pagina.getTextContent();
      const items: PaginaTexto["items"] = [];
      for (const i of contenido.items) {
        // Solo los textos (TextItem); los marcadores de contenido no traen `str`.
        if (!("str" in i) || typeof i.str !== "string" || !Array.isArray(i.transform)) continue;
        if (i.str.trim() === "") continue;
        items.push({ x: i.transform[4], y: i.transform[5], str: i.str });
      }

      const enPagina: ImagenEnPagina[] = [];
      if (conImagenes) {
        try {
          const ops = await pagina.getOperatorList();
          let ctm: Matriz = [1, 0, 0, 1, 0, 0];
          const pila: Matriz[] = [];
          const fallidas = new Set<string>();
          for (let i = 0; i < ops.fnArray.length; i++) {
            const fn = ops.fnArray[i];
            const args = ops.argsArray[i] as unknown[];
            if (fn === pdfjs.OPS.save) pila.push(ctm);
            else if (fn === pdfjs.OPS.restore) ctm = pila.pop() ?? ctm;
            else if (fn === pdfjs.OPS.transform) ctm = multiplicar(args as number[], ctm);
            else if (fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintImageXObjectRepeat) {
              const objId = String(args[0]);
              const clave = `p${n}_${objId}`;
              if (fallidas.has(clave)) continue;
              if (!imagenes.has(clave)) {
                diagnostico.imagenesEnPdf += 1;
                try {
                  const img = pagina.objs.get(objId) as { width: number; height: number; kind: number; data?: Uint8ClampedArray | Uint8Array; bitmap?: unknown } | null;
                  if (!img) {
                    anotarError(`imagen ${clave}`, "pdfjs no la entregó");
                    fallidas.add(clave);
                    continue;
                  }
                  if (img.width < LADO_MINIMO || img.height < LADO_MINIMO) {
                    diagnostico.chicas += 1;
                    fallidas.add(clave);
                    continue;
                  }
                  if (!img.data) {
                    anotarError(`imagen ${clave} (${img.width}×${img.height})`, img.bitmap ? "vino como bitmap, no como pixeles" : "sin pixeles");
                    fallidas.add(clave);
                    continue;
                  }
                  const codificada = await aJpeg({ width: img.width, height: img.height, kind: img.kind, data: img.data });
                  if (!codificada) {
                    anotarError(`imagen ${clave}`, `pixeles incompletos (${img.data.length} bytes para ${img.width}×${img.height}, tipo ${img.kind})`);
                    fallidas.add(clave);
                    continue;
                  }
                  imagenes.set(clave, codificada);
                } catch (e) {
                  anotarError(`imagen ${clave}`, e);
                  fallidas.add(clave);
                  continue;
                }
              }
              const ancho = Math.abs(ctm[0]) || Math.abs(ctm[1]);
              const alto = Math.abs(ctm[3]) || Math.abs(ctm[2]);
              // La matriz pone la esquina inferior izquierda; si viene volteada, el alto es negativo.
              const y = Math.min(ctm[5], ctm[5] + ctm[3]);
              enPagina.push({ clave, x: ctm[4], y, ancho, alto });
            }
          }
        } catch (e) {
          // Sin fotos no pasa nada: el PI se lee igual; se anota para la pantalla.
          anotarError(`página ${n}`, e);
        }
      }

      paginas.push({ items, imagenes: enPagina });
      pagina.cleanup();
    }
  } finally {
    await documento.destroy();
  }
  return { paginas, imagenes, diagnostico };
}

/** Solo el texto (para pruebas y para cuando no hacen falta fotos). */
export async function paginasDePdf(bytes: Uint8Array, maxPaginas = 40): Promise<PaginaTexto[]> {
  return (await leerPdf(bytes, { conImagenes: false, maxPaginas })).paginas;
}
