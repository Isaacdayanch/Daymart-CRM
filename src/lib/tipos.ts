export type Rol = "dueno" | "operadora";

export interface Perfil {
  id: string;
  rol: Rol;
  nombre: string | null;
  creado_en: string;
}

export type EstadoContenedor =
  | "CONFIGURANDOSE"
  | "EN_TRANSITO"
  | "RECIBIDO_PUERTO"
  | "LIBERADO_ADUANA"
  | "RECIBIDO_BODEGA";

export const ESTADOS_CONTENEDOR: { valor: EstadoContenedor; etiqueta: string }[] = [
  { valor: "CONFIGURANDOSE", etiqueta: "Configurándose" },
  { valor: "EN_TRANSITO", etiqueta: "En tránsito" },
  { valor: "RECIBIDO_PUERTO", etiqueta: "Recibido en puerto" },
  { valor: "LIBERADO_ADUANA", etiqueta: "Liberado de aduana" },
  { valor: "RECIBIDO_BODEGA", etiqueta: "Recibido en bodega" },
];

export interface Contenedor {
  id: string;
  numero: number;
  booking: string | null;
  estado: EstadoContenedor;
  flete_dolares: number;
  flete_tipo_cambio: number;
  aduana_pesos: number;
  otros_gastos_dolares: number;
  otros_gastos_tipo_cambio: number;
  fabrica_principal: string | null;
  proveedor_principal: string | null;
  ajuste_diferencia_pesos: number;
  ajuste_diferencia_nota: string | null;
  /** Días de crédito que da el proveedor, contados desde que el
   * contenedor pasa a "En tránsito". null = sin crédito. */
  credito_dias: number | null;
  /** true mientras el monto sea una estimación de Isaac (todavía no llega
   * la factura real) — se muestra en ámbar para que no se confunda. */
  flete_estimado: boolean;
  aduana_estimada: boolean;
  otros_gastos_estimado: boolean;
  /** Límite de peso de carga (kg) y capacidad útil (m³) del contenedor
   * (migración 0047). 21,000 kg = carretera México; 68 m³ = 40' alto. */
  limite_peso_kg?: number | null;
  capacidad_cbm?: number | null;
  /** Fecha estimada de llegada (YYYY-MM-DD, migración 0051): aviso cuando faltan ≤ 7 días. */
  fecha_estimada_llegada?: string | null;
  /** Tipo de cambio para el costo por pieza mientras no hay abonos (migración 0052, solo estimación). */
  tipo_cambio_estimado?: number | null;
  /** Isaac marcó "Terminar de configurar": el flete/aduana se reparte entre los m³ reales (migración 0052). */
  configuracion_terminada_en?: string | null;
  eliminado_en: string | null;
  stock_generado_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

export type TipoDocumento =
  | "TELEX"
  | "PACKING_LIST"
  | "INVOICE"
  | "TELEX_RELEASE"
  | "BL"
  | "HBL";

export const TIPOS_DOCUMENTO: { valor: TipoDocumento; etiqueta: string }[] = [
  { valor: "TELEX", etiqueta: "Telex" },
  { valor: "PACKING_LIST", etiqueta: "Packing list (proveedor)" },
  { valor: "INVOICE", etiqueta: "Invoice (proveedor)" },
  { valor: "TELEX_RELEASE", etiqueta: "Telex release" },
  { valor: "BL", etiqueta: "BL" },
  { valor: "HBL", etiqueta: "HBL" },
];

export interface DocumentoContenedor {
  id: string;
  contenedor_id: string;
  tipo: TipoDocumento;
  ruta_archivo: string;
  nombre_archivo: string;
  subido_en: string;
}

export interface HistorialEstado {
  id: string;
  contenedor_id: string;
  estado: EstadoContenedor;
  fecha: string;
}

export interface PagoMercancia {
  id: string;
  contenedor_id: string;
  monto_dolares: number;
  tipo_cambio: number;
  pagado: boolean;
  fecha: string | null;
  notas: string | null;
  cuenta_id: string | null;
  movimiento_financiero_id: string | null;
  /** Solo para abonos "Pendiente" con crédito: fecha de salida de China +
   * credito_dias del contenedor. Editable a mano. */
  fecha_limite: string | null;
  /** Cargo que este abono pendiente generó en Finanzas → Proveedores. */
  cargo_deuda_id: string | null;
  creado_en: string;
}

export interface Marca {
  id: string;
  nombre: string;
  /** 3 letras que encabezan el SKU (DAY, MAM…). */
  codigo: string;
  notas: string | null;
  creado_en: string;
  eliminado_en: string | null;
}

/** Un registro por SKU: la "ficha" del producto, fuera de cualquier
 * contenedor (migración 0038). */
export interface ProductoCatalogo {
  sku: string;
  nombre: string;
  marca_id: string | null;
  linea: string | null;
  categoria: string | null;
  imagen_url: string | null;
  piezas_por_caja: number;
  largo_cm: number;
  ancho_cm: number;
  alto_cm: number;
  memo: string | null;
  /** Peso por pieza en kg (migración 0047). */
  peso_kg?: number | null;
  /** Descripción / medidas de la PIEZA (no de la caja), para el catálogo de
   * vendedores. Migración 0043. */
  descripcion?: string | null;
  /** Precio de venta al público para vendedores (sin IVA). Null = sin
   * precio todavía. Migración 0044. */
  precio_venta?: number | null;
  /** Mancuernas / productos por peso (migración 0053). */
  es_mancuerna?: boolean | null;
  peso_unidad?: number | null;
  unidad_peso?: string | null;
  vendida_en_par?: boolean | null;
  precio_modo?: string | null;
  precio_capturado?: number | null;
  /** Código ML de Full capturado a mano para la etiqueta (migración 0054). */
  codigo_ml?: string | null;
  creado_en: string;
  actualizado_en: string;
  eliminado_en: string | null;
}

/** Vendedor externo (migración 0044): vende los productos de Daymart a sus
 * clientes y cobra comisión. Tiene un link privado y otro para sus clientes. */
export interface Vendedor {
  id: string;
  nombre: string;
  telefono: string | null;
  notas: string | null;
  comision_pct: number;
  comision_fija: number;
  token_vendedor: string;
  token_clientes: string;
  clientes_ven_precios: boolean;
  creado_en: string;
  ultimo_acceso_en: string | null;
  visitas: number;
  ultimo_acceso_clientes_en: string | null;
  visitas_clientes: number;
  revocado_en: string | null;
  eliminado_en: string | null;
}

/** Precio propio de un vendedor para un producto (≥ mínimo autorizado). */
export interface PrecioVendedor {
  vendedor_id: string;
  sku: string;
  precio: number;
  actualizado_en: string;
}

/** Comisión especial de un vendedor para un producto concreto. */
export interface ComisionVendedorProducto {
  vendedor_id: string;
  sku: string;
  comision_pct: number;
  comision_fija: number;
}

export interface Producto {
  id: string;
  /** null = está en la bolsa "Por asignar" del Planeador (sin contenedor; SQL 0065). */
  contenedor_id: string | null;
  categoria: string;
  /** Marca del producto (migración 0038); null en productos viejos. */
  marca_id?: string | null;
  fabrica: string | null;
  proveedor: string | null;
  imagen_url: string | null;
  sku: string;
  nombre: string;
  memo: string | null;
  cantidad: number;
  precio_dolares: number;
  piezas_por_caja: number;
  largo_cm: number;
  ancho_cm: number;
  alto_cm: number;
  /** Peso por pieza en kg (migración 0047); null = no capturado. */
  peso_kg?: number | null;
  /** Mancuernas / productos por peso (migración 0053, ver src/lib/mancuernas.ts).
   * cantidad, piezas_por_caja, precio_dolares y peso_kg SIEMPRE quedan en
   * piezas sueltas; esto guarda cómo lo capturó Isaac. */
  es_mancuerna?: boolean | null;
  peso_unidad?: number | null;
  unidad_peso?: string | null;
  vendida_en_par?: boolean | null;
  precio_modo?: string | null;
  precio_capturado?: number | null;
  /** Código ML de Full (inventory_id) capturado a mano para la etiqueta (migración 0054). */
  codigo_ml?: string | null;
  /** Urgencia para el planeador de contenedores (migración 0059). null = NORMAL. */
  prioridad?: PrioridadProducto | null;
  /** Línea del PI del proveedor de la que salió este producto (migración 0064). */
  pedido_linea_id?: string | null;
  orden: number;
  creado_en: string;
  actualizado_en: string;
}

/** Urgencia de un producto dentro del planeador de contenedores (0059). */
export type PrioridadProducto = "URGENTE" | "NORMAL" | "PUEDE_ESPERAR";

export const PRIORIDADES_PRODUCTO: { valor: PrioridadProducto; etiqueta: string }[] = [
  { valor: "URGENTE", etiqueta: "Urgente" },
  { valor: "NORMAL", etiqueta: "Normal" },
  { valor: "PUEDE_ESPERAR", etiqueta: "Puede esperar" },
];

/** Un traslado de piezas entre contenedores hecho desde el planeador (0059). */
export interface TrasladoProducto {
  id: string;
  producto_id: string | null;
  sku: string;
  nombre: string;
  cantidad: number;
  parcial: boolean;
  origen_contenedor_id: string | null;
  destino_contenedor_id: string | null;
  origen_numero: number | null;
  destino_numero: number | null;
  creado_en: string;
}

export interface Bodega {
  id: string;
  nombre: string;
  eliminado_en: string | null;
  creado_en: string;
}

export type TipoMovimiento = "ENTRADA" | "SALIDA" | "AJUSTE";

export interface MovimientoStock {
  id: string;
  tipo: TipoMovimiento;
  sku: string;
  nombre: string;
  bodega_id: string;
  cantidad: number;
  piezas_por_caja: number;
  imagen_url: string | null;
  costo_unitario_pesos: number;
  contenedor_id: string | null;
  producto_id: string | null;
  /** Venta directa que generó esta salida (Módulo Ventas). */
  venta_id: string | null;
  /** Orden de compra a un proveedor mexicano que generó esta entrada (migración 0055). */
  orden_compra_id?: string | null;
  /** Orden de Mercado Libre que generó esta salida (migración 0035). */
  orden_ml_id?: number | null;
  /** Envío a Full que generó esta salida (migración 0035). */
  envio_full_id?: string | null;
  recepcion_full_id?: string | null;
  destino: string | null;
  referencia: string | null;
  creado_en: string;
  /** Movimiento "de antes del sistema" (migración 0039): no cuenta para la rotación. */
  historico?: boolean;
  /** Envío a Full de Mercado Libre confirmado por Isaac (migración 0042). */
  inbound_ml_id?: string | null;
}

export const CATEGORIAS_SALIDA = ["Full", "Paquetería", "Piezas", "Muestra", "Devolución", "Ajuste"] as const;

export type EstadoPendienteChina = "PENDIENTE" | "ASIGNADA" | "CANCELADA";

export interface PendienteChina {
  id: string;
  contenedor_origen_id: string | null;
  sku: string;
  nombre: string;
  categoria: string | null;
  fabrica: string | null;
  proveedor: string | null;
  imagen_url: string | null;
  memo: string | null;
  precio_dolares: number;
  piezas_por_caja: number;
  largo_cm: number;
  ancho_cm: number;
  alto_cm: number;
  cantidad_pendiente: number;
  pagado: boolean;
  notas: string | null;
  estado: EstadoPendienteChina;
  contenedor_asignado_id: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface ConfiguracionStock {
  id: number;
  dias_espera: number;
  /** Desde qué fecha se generan salidas automáticas por ventas de ML (null = apagado). */
  salidas_ml_desde?: string | null;
}

export interface EnvioChina {
  id: string;
  estado: "PENDIENTE" | "COMPLETADO" | "CANCELADO";
  cuenta_origen_id: string | null;
  cuenta_puente_id: string | null;
  movimiento_transferencia_id: string | null;
  proveedor: string;
  moneda_proveedor: Moneda;
  contenedor_id: string | null;
  abono_pendiente_id: string | null;
  monto_pesos: number;
  comision_pesos: number | null;
  monto_dolares: number | null;
  fecha: string;
  notas: string | null;
  creado_en: string;
  completado_en: string | null;
  movimiento_envio_id: string | null;
}

export type EstadoEnvioFull = "PREPARADO" | "RECIBIDO" | "CANCELADO";

export interface EnvioFull {
  id: string;
  numero: number;
  fecha: string;
  bodega_id: string | null;
  color_etiqueta: string | null;
  notas: string | null;
  estado: EstadoEnvioFull;
  creado_en: string;
  cerrado_en: string | null;
}

export interface EnvioFullLinea {
  id: string;
  envio_id: string;
  sku: string;
  nombre: string;
  imagen_url: string | null;
  piezas_por_caja: number;
  cantidad_enviada: number;
  cantidad_recibida: number;
  merma: number;
  resuelta: boolean;
  creado_en: string;
}

export interface RecepcionFull {
  id: string;
  inventory_id: string;
  item_id: string | null;
  variation_id: number | null;
  titulo: string | null;
  sku_crm: string | null;
  cantidad: number;
  total_antes: number;
  total_despues: number;
  detectado_en: string;
  atendido_en: string | null;
  decision: "SALIDA" | "IGNORADA" | null;
  envio_id: string | null;
  movimiento_stock_id: string | null;
}

/** Flete / aduana / otros gastos del contenedor: a qué concepto va un pago. */
export type ConceptoGastoContenedor = "FLETE" | "ADUANA" | "OTROS";

export const CONCEPTOS_GASTO_CONTENEDOR: { valor: ConceptoGastoContenedor; etiqueta: string; enDolares: boolean }[] = [
  { valor: "FLETE", etiqueta: "Flete", enDolares: true },
  { valor: "ADUANA", etiqueta: "Aduana", enDolares: false },
  { valor: "OTROS", etiqueta: "Otros gastos", enDolares: true },
];

/** Pago de flete / aduana / otros gastos de un contenedor (migración 0062),
 * ligado a su movimiento de Finanzas con el mismo mecanismo que los abonos
 * de mercancía: una sola captura, nunca dos registros sueltos. */
export interface PagoGastoContenedor {
  id: string;
  contenedor_id: string;
  concepto: ConceptoGastoContenedor;
  fecha: string;
  /** Pesos que salieron de la cuenta, sin la comisión. */
  monto_pesos: number;
  comision_pesos: number;
  /** Dólares pagados (flete / otros gastos); la aduana va en pesos → null. */
  monto_dolares: number | null;
  proveedor: string | null;
  notas: string | null;
  cuenta_id: string | null;
  movimiento_financiero_id: string | null;
  abono_deuda_id: string | null;
  creado_en: string;
}

export type TipoCuentaFinanciera = "EFECTIVO" | "BANCO" | "OTRO";

export interface CuentaFinanciera {
  id: string;
  nombre: string;
  tipo: TipoCuentaFinanciera;
  // "De tránsito": no cuenta como saldo real en el Balance (ej. Mercado
  // Pago) — solo sirve para etiquetar de dónde salió un gasto.
  cuenta_transito: boolean;
  eliminado_en: string | null;
  creado_en: string;
}

export interface CategoriaFinanciera {
  id: string;
  nombre: string;
  fija: boolean;
  orden: number;
  eliminado_en: string | null;
  creado_en: string;
}

export type TipoMovimientoFinanciero = "ENTRADA" | "SALIDA" | "TRANSFERENCIA";
export type Moneda = "MXN" | "USD";

export interface MovimientoFinanciero {
  id: string;
  tipo: TipoMovimientoFinanciero;
  cuenta_id: string;
  cuenta_destino_id: string | null;
  categoria_id: string | null;
  monto: number;
  moneda: Moneda;
  fecha: string;
  contraparte: string | null;
  notas: string | null;
  referencia_tipo: string | null;
  referencia_id: string | null;
  /** true = falta registrar la comisión de esta transacción (migración 0036). */
  comision_pendiente?: boolean;
  creado_en: string;
}

export interface Socio {
  id: string;
  nombre: string;
  creado_en: string;
}

export type TipoMovimientoSocio = "APORTE" | "REPARTO";

export interface MovimientoSocio {
  id: string;
  socio_id: string;
  tipo: TipoMovimientoSocio;
  monto: number;
  moneda: Moneda;
  fecha: string;
  notas: string | null;
  cuenta_id: string | null;
  movimiento_financiero_id: string | null;
  creado_en: string;
}

export interface Prestamista {
  id: string;
  nombre: string;
  notas: string | null;
  creado_en: string;
}

export type TipoMovimientoPrestamista = "PRESTAMO" | "PAGO";

export interface MovimientoPrestamista {
  id: string;
  prestamista_id: string;
  tipo: TipoMovimientoPrestamista;
  monto: number;
  moneda: Moneda;
  fecha: string;
  notas: string | null;
  cuenta_id: string | null;
  movimiento_financiero_id: string | null;
  creado_en: string;
}

export type TipoMovimientoDeudaProveedor = "CARGO" | "ABONO";

export interface MovimientoDeudaProveedor {
  id: string;
  proveedor: string;
  tipo: TipoMovimientoDeudaProveedor;
  monto: number;
  moneda: Moneda;
  fecha: string;
  // Solo aplica a tipo CARGO — cada cargo tiene su propia fecha límite (no
  // una sola por proveedor). Los abonos se aplican al cargo más viejo
  // primero (FIFO) para saber cuál sigue abierto.
  fecha_limite: string | null;
  notas: string | null;
  contenedor_id: string | null;
  cuenta_id: string | null;
  movimiento_financiero_id: string | null;
  creado_en: string;
}

export interface RegistroGanancia {
  id: string;
  monto: number;
  fecha: string;
  notas: string | null;
  creado_en: string;
}

export interface FacturaPendiente {
  id: string;
  folio: string | null;
  proveedor: string;
  concepto: string | null;
  monto: number;
  moneda: Moneda;
  fecha_emision: string;
  fecha_limite: string | null;
  pagada: boolean;
  movimiento_financiero_id: string | null;
  notas: string | null;
  /** Cuenta por pagar generada por una orden de compra (Compras, migración 0055). */
  orden_compra_id?: string | null;
  creado_en: string;
}

export interface PagoFactura {
  id: string;
  factura_id: string;
  monto: number;
  fecha: string;
  /** null = pago de antes de usar el sistema, no toca ninguna cuenta real. */
  cuenta_id: string | null;
  categoria_id: string | null;
  notas: string | null;
  movimiento_financiero_id: string | null;
  creado_en: string;
}

export type EstadoResearch = "BORRADOR" | "CONVERTIDO" | "DESCARTADO";

export interface ResearchProducto {
  id: string;
  link_mercado_libre: string | null;
  nombre: string;
  imagen_url: string | null;
  categoria_ml_id: string | null;
  categoria_ml_nombre: string | null;
  precio_referencia_ml: number;
  ventas_ml: number | null;
  precio_venta: number;
  precio_compra_dolares: number;
  tipo_cambio_estimado: number;
  piezas_por_caja: number;
  largo_cm: number;
  ancho_cm: number;
  alto_cm: number;
  costo_por_cbm_pesos: number;
  paquete_largo_cm: number;
  paquete_ancho_cm: number;
  paquete_alto_cm: number;
  paquete_peso_fisico_kg: number | null;
  comision_ml_pct: number;
  envio_gratis: boolean;
  costo_envio_pesos: number;
  costo_estimado_pieza_pesos: number;
  margen_estimado_pesos: number;
  margen_estimado_pct: number;
  notas: string | null;
  estado: EstadoResearch;
  contenedor_asignado_id: string | null;
  creado_en: string;
  actualizado_en: string;
}

// ---------- Ventas directas (a clientes, fuera de Mercado Libre) ----------

export interface Cliente {
  id: string;
  nombre: string;
  telefono: string | null;
  notas: string | null;
  /** Días de crédito habituales: se proponen al hacerle una venta a crédito. */
  dias_credito: number | null;
  eliminado_en: string | null;
  creado_en: string;
}

export type FormaPagoVenta = "CONTADO" | "CREDITO";

export const FORMAS_PAGO_VENTA: { valor: FormaPagoVenta; etiqueta: string }[] = [
  { valor: "CONTADO", etiqueta: "De contado" },
  { valor: "CREDITO", etiqueta: "A crédito" },
];

export const IVA_PCT = 16;

export interface Venta {
  id: string;
  numero: number;
  cliente_id: string;
  bodega_id: string;
  fecha: string;
  forma_pago: FormaPagoVenta;
  /** true = al subtotal se le suma el IVA (los precios se capturan sin IVA). */
  con_iva: boolean;
  fecha_limite: string | null;
  notas: string | null;
  creado_en: string;
}

export interface VentaLinea {
  id: string;
  venta_id: string;
  sku: string;
  nombre: string;
  imagen_url: string | null;
  cantidad: number;
  precio_unitario: number;
  /** Costo promedio del SKU al momento de vender (para el margen). */
  costo_unitario: number;
  orden: number;
}

export interface CobroVenta {
  id: string;
  venta_id: string;
  monto: number;
  fecha: string;
  cuenta_id: string;
  notas: string | null;
  movimiento_financiero_id: string | null;
  creado_en: string;
}

// ---- Director de Mercado Libre (migración 0058) ----------------------------

export type AreaDirector = "RELAMPAGO" | "PROMOCION" | "PUBLICIDAD" | "PUBLICACION" | "FULL" | "LIGA" | "AVISO" | "OTRO";
export type EstadoPropuestaDirector = "PROPUESTA" | "APROBADA" | "RECHAZADA" | "EJECUTADA" | "FALLIDA" | "CADUCADA";

export interface PropuestaDirector {
  id: string;
  creado_en: string;
  fecha: string;
  lote: string;
  orden: number;
  area: AreaDirector;
  titulo: string;
  detalle: string | null;
  porque: string | null;
  datos: Record<string, unknown>;
  /** MANUAL = Isaac la hace a mano; los demás los ejecuta el CRM (fase 2). */
  accion_tipo: string;
  item_id: string | null;
  sku_crm: string | null;
  imagen_url: string | null;
  precio_propuesto: number | null;
  estado: EstadoPropuestaDirector;
  precio_aprobado: number | null;
  nota_isaac: string | null;
  decidido_en: string | null;
  decidido_desde: "CRM" | "CHAT" | null;
  ejecutado_en: string | null;
  resultado: string | null;
  error: string | null;
  reportada_en: string | null;
}

export interface BitacoraDirector {
  id: string;
  creado_en: string;
  origen: "DIRECTOR" | "ISAAC" | "CRM";
  accion: string;
  propuesta_id: string | null;
  detalle: Record<string, unknown>;
  resultado: string | null;
  error: string | null;
}

// ---------- Compras a proveedores mexicanos (migración 0055) ----------

export type CondicionesPago = "ANTICIPADO" | "AL_RECIBIR" | "CREDITO";

export const CONDICIONES_PAGO: { valor: CondicionesPago; etiqueta: string; descripcion: string }[] = [
  { valor: "ANTICIPADO", etiqueta: "Pago por adelantado", descripcion: "Pagas al hacer el pedido, antes de que te entreguen." },
  { valor: "AL_RECIBIR", etiqueta: "Pago al recibir", descripcion: "Pagas cuando te entregan la mercancía." },
  { valor: "CREDITO", etiqueta: "A crédito", descripcion: "Te dan N días para pagar desde que recibes." },
];

export interface ProveedorMx {
  id: string;
  nombre: string;
  contacto: string | null;
  telefono: string | null;
  correo: string | null;
  rfc: string | null;
  notas: string | null;
  condiciones_pago: CondicionesPago;
  dias_credito: number | null;
  eliminado_en: string | null;
  creado_en: string;
}

export type EstadoOrdenCompra = "PEDIDA" | "PARCIAL" | "RECIBIDA" | "CANCELADA";

export const ESTADOS_ORDEN_COMPRA: { valor: EstadoOrdenCompra; etiqueta: string }[] = [
  { valor: "PEDIDA", etiqueta: "Pedida" },
  { valor: "PARCIAL", etiqueta: "Recibida en parte" },
  { valor: "RECIBIDA", etiqueta: "Recibida" },
  { valor: "CANCELADA", etiqueta: "Cancelada" },
];

export interface OrdenCompra {
  id: string;
  numero: number;
  proveedor_id: string;
  bodega_id: string | null;
  fecha: string;
  fecha_entrega: string | null;
  estado: EstadoOrdenCompra;
  condiciones_pago: CondicionesPago;
  dias_credito: number | null;
  /** Flete local u otros gastos (con IVA incluido), repartido entre las piezas. */
  flete: number;
  notas_proveedor: string | null;
  notas: string | null;
  recibida_en: string | null;
  cancelada_en: string | null;
  creado_en: string;
}

export interface OrdenCompraLinea {
  id: string;
  orden_id: string;
  sku: string;
  nombre: string;
  imagen_url: string | null;
  piezas_por_caja: number;
  cantidad: number;
  /** Precio por pieza como lo da el proveedor (con IVA incluido). */
  precio_unitario: number;
  cantidad_recibida: number;
  orden: number;
}


// ---- Chat del Director dentro del CRM (migración 0060) ----------------------

export interface MensajeChatDirector {
  id: string;
  creado_en: string;
  rol: "ISAAC" | "DIRECTOR" | "SISTEMA";
  texto: string;
  /** Qué hizo el Director en ese turno (texto corto por acción). */
  acciones: string[];
  costo_usd: number | null;
  error: string | null;
  origen: "CHAT" | "MANANA";
}

export interface ConfigDirector {
  reglas: string | null;
  limite_diario_usd: number;
  lista_manana: boolean;
  hora_manana: string;
  ultima_manana: string | null;
}

export interface MensajeDirector {
  id: string;
  creado_en: string;
  wa_id: string | null;
  direccion: "ENTRADA" | "SALIDA";
  de: string | null;
  texto: string;
  tipo: "DECISION" | "ORDEN" | "CONSULTA" | "IGNORADO" | "AVISO";
  interpretacion: Record<string, unknown>;
  respuesta: string | null;
  error: string | null;
  atendido_en: string | null;
}

// ---------- Pedidos a China: PI del proveedor (migración 0064) ----------

export type TipoPedidoChina = "CONTENEDOR" | "MAESTRO";

/** Un PI (proforma invoice) subido al CRM. Hoy uno por contenedor; el PI
 * maestro (del que el proveedor saca los de cada contenedor) es la fase 3. */
export interface PedidoChina {
  id: string;
  tipo: TipoPedidoChina;
  numero: string | null;
  /** AAAA-MM-DD. */
  fecha: string | null;
  proveedor: string | null;
  contacto: string | null;
  total_usd: number;
  anticipo_pct: number | null;
  anticipo_usd: number | null;
  credito_dias: number | null;
  condiciones: string | null;
  cbm_total: number | null;
  peso_total_kg: number | null;
  archivo_ruta: string | null;
  archivo_nombre: string | null;
  contenedor_id: string | null;
  pedido_padre_id: string | null;
  extras: { texto: string; monto_usd: number | null; cbm: number | null; peso_kg: number | null }[];
  notas: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** Un renglón del PI tal cual lo leyó el sistema. */
export interface PedidoChinaLinea {
  id: string;
  pedido_id: string;
  orden: number;
  codigo_proveedor: string | null;
  ubicacion: string | null;
  nota: string | null;
  descripcion: string;
  spec: string | null;
  piezas_por_caja: number | null;
  cantidad: number;
  unidad: string | null;
  precio_usd: number;
  importe_usd: number;
  cartones: number | null;
  peso_carton_kg: number | null;
  largo_cm: number | null;
  ancho_cm: number | null;
  alto_cm: number | null;
  cbm: number | null;
  peso_kg: number | null;
  colores: { nombre: string; cantidad: number }[] | null;
  /** Foto sacada del PDF, si traía. */
  imagen_url?: string | null;
  creado_en: string;
}
