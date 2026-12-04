// Saca el texto con coordenadas de cada página de un PDF (pdfjs, solo en el
// servidor). Es lo único que toca la librería: la lectura del PI en sí vive
// en `pi-proveedor.ts`, que es pura y probada. Un PDF escaneado (pura
// imagen) no trae texto: regresa páginas vacías y el lector avisa.

import type { PaginaTexto } from "./pi-proveedor";

export async function paginasDePdf(bytes: Uint8Array, maxPaginas = 40): Promise<PaginaTexto[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const documento = await pdfjs.getDocument({ data: bytes, useSystemFonts: false, disableFontFace: true }).promise;
  const paginas: PaginaTexto[] = [];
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
      paginas.push({ items });
      pagina.cleanup();
    }
  } finally {
    await documento.destroy();
  }
  return paginas;
}
