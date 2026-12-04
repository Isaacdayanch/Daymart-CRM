// El worker de pdfjs no trae declaración de tipos; solo se precarga para que
// viaje con la función de Vercel (ver `leerPdf` en pi-pdf.ts).
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
