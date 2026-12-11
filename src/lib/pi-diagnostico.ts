// Diagnóstico del lector de PI (4–11 dic; Isaac: "subo el pedido y no me
// jala"). Desde el ambiente de desarrollo no se puede llamar a Vercel, así
// que esta prueba corre EN el servidor real, paso por paso, con un PDF
// chiquito armado aquí mismo (texto + una foto) y dice exactamente qué falla:
// sharp, pdfjs, la foto, el bucket de fotos, el bucket de documentos y las
// tablas del SQL 0064. Solo la ve el dueño en /contenedores/pi/diagnostico.

import type { SupabaseClient } from "@supabase/supabase-js";
import { leerPdf } from "./pi-pdf";
import { leerPi } from "./pi-proveedor";

export interface PasoDiagnostico {
  nombre: string;
  ok: boolean;
  detalle: string;
}

function mensajeDe(e: unknown): string {
  if (e instanceof Error) {
    const pista = (e.stack ?? "").split("\n").slice(1, 3).map((l) => l.trim()).join(" · ");
    return pista ? `${e.message} — ${pista}` : e.message;
  }
  return String(e);
}

const TEXTO_PRUEBA = "Prueba Daymart 1234 pcs 5.50";

/** Arma un PDF mínimo: una página con una línea de texto y, si se le da,
 * una imagen JPEG de ancho × alto. Sin librerías: se escribe a mano. */
export function pdfDePrueba(jpeg: Buffer | null, ancho = 0, alto = 0): Uint8Array {
  const partes: Buffer[] = [];
  const offsets: number[] = [];
  let total = 0;
  const push = (b: Buffer | string) => {
    const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b;
    partes.push(buf);
    total += buf.length;
  };
  push("%PDF-1.4\n");
  const contenido = `BT /F1 12 Tf 72 700 Td (${TEXTO_PRUEBA}) Tj ET\n${jpeg ? "q 200 0 0 200 72 400 cm /Im1 Do Q\n" : ""}`;
  const objetos: (Buffer | string)[][] = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> ${jpeg ? "/XObject << /Im1 5 0 R >> " : ""}>> /Contents 6 0 R >>`],
    ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    jpeg
      ? [`<< /Type /XObject /Subtype /Image /Width ${ancho} /Height ${alto} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream"]
      : ["<< /Type /XObject /Subtype /Form /BBox [0 0 1 1] /Length 0 >>\nstream\n\nendstream"],
    [`<< /Length ${Buffer.byteLength(contenido, "latin1")} >>\nstream\n${contenido}endstream`],
  ];
  objetos.forEach((o, i) => {
    offsets.push(total);
    push(`${i + 1} 0 obj\n`);
    for (const p of o) push(p);
    push("\nendobj\n");
  });
  const xref = total;
  push(`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`);
  for (const off of offsets) push(`${String(off).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(Buffer.concat(partes));
}

/** Un cuadro azul de 240 × 240 en JPEG, hecho con sharp (la misma librería
 * que convierte las fotos del PDF). */
export async function jpegDePrueba(): Promise<{ jpeg: Buffer; version: string }> {
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp({ create: { width: 240, height: 240, channels: 3, background: { r: 20, g: 103, b: 214 } } })
    .jpeg({ quality: 80 })
    .toBuffer();
  const version = (sharp as unknown as { versions?: Record<string, string> }).versions?.sharp ?? "?";
  return { jpeg, version };
}

export async function diagnosticoLectorPi(supabase: SupabaseClient): Promise<{ pasos: PasoDiagnostico[]; entorno: Record<string, string> }> {
  const pasos: PasoDiagnostico[] = [];
  const entorno: Record<string, string> = {
    "Node": process.version,
    "Vercel": process.env.VERCEL ? `sí · región ${process.env.VERCEL_REGION ?? "?"}` : "no (ambiente local)",
    "Fecha": new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City" }),
  };

  // 1) sharp: la librería que convierte las fotos del PDF a JPEG.
  let jpeg: Buffer | null = null;
  try {
    const r = await jpegDePrueba();
    jpeg = r.jpeg;
    pasos.push({ nombre: "sharp (convertir las fotos)", ok: true, detalle: `versión ${r.version} · JPEG de prueba de ${jpeg.length} bytes` });
  } catch (e) {
    pasos.push({ nombre: "sharp (convertir las fotos)", ok: false, detalle: mensajeDe(e) });
  }

  // 2) pdfjs: cargar el lector y su worker, leer texto y foto.
  try {
    const pdf = pdfDePrueba(jpeg, 240, 240);
    const tamano = pdf.length; // pdfjs se queda con el buffer: medir antes.
    const t0 = Date.now();
    const lectura = await leerPdf(pdf);
    const ms = Date.now() - t0;
    pasos.push({ nombre: "pdfjs: cargar el lector y su worker", ok: true, detalle: `${ms} ms · PDF de prueba de ${tamano} bytes` });
    const texto = (lectura.paginas[0]?.items ?? []).map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();
    const okTexto = texto.includes("Prueba") && texto.includes("1234");
    pasos.push({ nombre: "Leer el texto del PDF", ok: okTexto, detalle: okTexto ? `leyó: “${texto}”` : `leyó: “${texto || "(nada)"}” — esperaba “${TEXTO_PRUEBA}”` });
    if (jpeg) {
      const d = lectura.diagnostico;
      const okFoto = lectura.imagenes.size === 1;
      pasos.push({
        nombre: "Sacar la foto del PDF",
        ok: okFoto,
        detalle: `${d.imagenesEnPdf} imagen(es) en el PDF · ${lectura.imagenes.size} convertida(s)${d.chicas ? ` · ${d.chicas} chica(s)` : ""}${d.errores.length ? ` · problemas: ${d.errores.join(" | ")}` : ""}`,
      });
    } else {
      pasos.push({ nombre: "Sacar la foto del PDF", ok: false, detalle: "no se probó porque sharp falló" });
    }
    try {
      const pi = leerPi(lectura.paginas);
      pasos.push({ nombre: "Interpretar el PDF como PI (no debe tronar)", ok: true, detalle: `${pi.lineas.length} líneas, ${pi.avisos.length} aviso(s) — es un PDF de prueba, no un PI real` });
    } catch (e) {
      pasos.push({ nombre: "Interpretar el PDF como PI (no debe tronar)", ok: false, detalle: mensajeDe(e) });
    }
  } catch (e) {
    pasos.push({ nombre: "pdfjs: cargar el lector y leer el PDF", ok: false, detalle: mensajeDe(e) });
  }

  // 3) Bucket público de fotos (ahí se guardan las fotos del PDF).
  if (jpeg) {
    const ruta = `pi/diagnostico/${crypto.randomUUID()}.jpg`;
    try {
      const cuerpo = jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength) as ArrayBuffer;
      const { error } = await supabase.storage.from("productos").upload(ruta, cuerpo, { contentType: "image/jpeg" });
      if (error) pasos.push({ nombre: "Guardar una foto en el bucket “productos”", ok: false, detalle: error.message });
      else {
        const url = supabase.storage.from("productos").getPublicUrl(ruta).data.publicUrl;
        pasos.push({ nombre: "Guardar una foto en el bucket “productos”", ok: true, detalle: `subió y se borró de nuevo · ${url}` });
        await supabase.storage.from("productos").remove([ruta]);
      }
    } catch (e) {
      pasos.push({ nombre: "Guardar una foto en el bucket “productos”", ok: false, detalle: mensajeDe(e) });
    }
  }

  // 4) Bucket privado de documentos (ahí se guarda el PDF del PI).
  {
    const ruta = `pi/diagnostico/${crypto.randomUUID()}.txt`;
    try {
      const { error } = await supabase.storage.from("documentos").upload(ruta, Buffer.from("prueba").buffer as ArrayBuffer, { contentType: "text/plain" });
      if (error) pasos.push({ nombre: "Guardar el PDF en el bucket “documentos”", ok: false, detalle: error.message });
      else {
        pasos.push({ nombre: "Guardar el PDF en el bucket “documentos”", ok: true, detalle: "subió y se borró de nuevo" });
        await supabase.storage.from("documentos").remove([ruta]);
      }
    } catch (e) {
      pasos.push({ nombre: "Guardar el PDF en el bucket “documentos”", ok: false, detalle: mensajeDe(e) });
    }
  }

  // 5) Tablas del SQL 0064.
  {
    const { error } = await supabase.from("pedidos_china").select("id").limit(1);
    pasos.push({ nombre: "Tabla pedidos_china (SQL 0064)", ok: !error, detalle: error ? `${error.message} → falta correr el SQL 0064` : "lista" });
  }
  {
    const { error } = await supabase.from("pedidos_china_lineas").select("id, imagen_url").limit(1);
    pasos.push({
      nombre: "Tabla pedidos_china_lineas con la columna de foto (SQL 0064 actualizado)",
      ok: !error,
      detalle: error ? (/imagen_url/.test(error.message) ? `${error.message} → el SQL 0064 está en su versión vieja: vuélvelo a correr (es seguro)` : `${error.message} → falta correr el SQL 0064`) : "lista",
    });
  }
  {
    const { error } = await supabase.from("productos").select("pedido_linea_id").limit(1);
    pasos.push({ nombre: "Columna productos.pedido_linea_id (SQL 0064)", ok: !error, detalle: error ? `${error.message} → falta correr el SQL 0064` : "lista" });
  }

  return { pasos, entorno };
}
