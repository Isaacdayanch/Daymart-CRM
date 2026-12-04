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

export async function leerPdf(bytes: Uint8Array, { conImagenes = true, maxPaginas = 40 }: { conImagenes?: boolean; maxPaginas?: number } = {}): Promise<LecturaPdf> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const documento = await pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true }).promise;
  const paginas: PaginaTexto[] = [];
  const imagenes = new Map<string, ImagenPdf>();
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
                try {
                  const img = pagina.objs.get(objId) as { width: number; height: number; kind: number; data?: Uint8ClampedArray | Uint8Array } | null;
                  if (!img || !img.data || img.width < LADO_MINIMO || img.height < LADO_MINIMO) {
                    fallidas.add(clave);
                    continue;
                  }
                  const codificada = await aJpeg({ width: img.width, height: img.height, kind: img.kind, data: img.data });
                  if (!codificada) {
                    fallidas.add(clave);
                    continue;
                  }
                  imagenes.set(clave, codificada);
                } catch {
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
        } catch {
          // Sin fotos no pasa nada: el PI se lee igual.
        }
      }

      paginas.push({ items, imagenes: enPagina });
      pagina.cleanup();
    }
  } finally {
    await documento.destroy();
  }
  return { paginas, imagenes };
}

/** Solo el texto (para pruebas y para cuando no hacen falta fotos). */
export async function paginasDePdf(bytes: Uint8Array, maxPaginas = 40): Promise<PaginaTexto[]> {
  return (await leerPdf(bytes, { conImagenes: false, maxPaginas })).paginas;
}
