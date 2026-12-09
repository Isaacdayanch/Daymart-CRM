import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  baseCostoContenedor,
  cbmTotalContenedor,
  costoTotalContenedor,
  ocupacionContenedor,
  totalUsdProducto,
} from "@/lib/calculos";
import { ConfiguracionCosto } from "./configuracion-costo";
import { reconciliacionContenedor } from "@/lib/calculos-stock";
import { obtenerSugerenciasCatalogo } from "@/lib/catalogo-proveedores";
import { obtenerMarcas } from "@/lib/catalogo";
import { formatoFecha, formatoPesos } from "@/lib/formato";
import { obtenerPerfilActual } from "@/lib/perfil";
import { saldoProveedor, proveedoresConDeuda } from "@/lib/calculos-socios-deuda";
import { estadoGasto } from "@/lib/pagos-gastos";
import { ultimosPagosPorProveedor } from "@/lib/ultimos-pagos";
import { Logo } from "@/components/logo";
import { MenuMas } from "../../menu-mas";
import {
  type Contenedor,
  type CuentaFinanciera,
  type DocumentoContenedor,
  type MovimientoDeudaProveedor,
  type PagoGastoContenedor,
  type PedidoChina,
  type PedidoChinaLinea,
  type HistorialEstado,
  type MovimientoStock,
  type PagoMercancia,
  type PendienteChina,
  type Producto,
  type TipoDocumento,
} from "@/lib/tipos";
import { FormularioContenedor } from "./formulario-contenedor";
import { Abonos } from "./abonos";
import { PagosGastos, type DeudaAbierta, type SugerenciasPagos } from "./pagos-gastos";
import { Productos } from "./productos";
import { TarjetaOcupacion } from "./ocupacion-contenedor";
import { Documentos } from "./documentos";
import { TarjetaEstado } from "./tarjeta-estado";
import { cargarCodigosMl, codigosMlDesde } from "@/lib/etiquetas";
import { BotonRecalcularCosto } from "./boton-recalcular-costo";
import { AjusteDiferencia } from "./ajuste-diferencia";
import { Historial } from "./historial";
import { PiContenedor, type LineaPiPantalla } from "./pi-contenedor";
import { EtiquetasCajas } from "./etiquetas-cajas";
import { planearCajas, type WmsCaja } from "@/lib/wms-cajas";

export default async function DetalleContenedor({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  // Velocidad: perfil, contenedor, productos, catálogo, historial y la copia
  // de Mercado Libre (códigos de Full) salen todos de una vez.
  const [
    perfil,
    { data: contenedor },
    { data: abonos },
    { data: productos },
    { data: documentos },
    { data: historial },
    { data: catalogoCrudo },
    { data: movimientosEntrada },
    { data: pendientesChina },
    datosCodigosMl,
    { data: pagosGastosTodos },
    { data: cuentas },
    { data: movimientosDeuda },
    { data: pedidoPi },
    ultimosPagos,
    { data: cajasWms, error: errorCajasWms },
  ] = await Promise.all([
    obtenerPerfilActual(),
    supabase.from("contenedores").select("*").eq("id", id).maybeSingle<Contenedor>(),
    supabase
      .from("pagos_mercancia")
      .select("*")
      .eq("contenedor_id", id)
      .returns<PagoMercancia[]>(),
    supabase
      .from("productos")
      .select("*")
      .eq("contenedor_id", id)
      .order("orden", { ascending: true })
      .returns<Producto[]>(),
    supabase
      .from("documentos_contenedor")
      .select("*")
      .eq("contenedor_id", id)
      .returns<DocumentoContenedor[]>(),
    supabase
      .from("historial_estados_contenedor")
      .select("*")
      .eq("contenedor_id", id)
      .returns<HistorialEstado[]>(),
    supabase
      .from("productos")
      .select("*")
      .order("creado_en", { ascending: false })
      .returns<Producto[]>(),
    supabase
      .from("movimientos_stock")
      .select("*")
      .eq("contenedor_id", id)
      .returns<MovimientoStock[]>(),
    supabase
      .from("pendientes_china")
      .select("*")
      .eq("estado", "PENDIENTE")
      .order("creado_en", { ascending: true })
      .returns<PendienteChina[]>(),
    cargarCodigosMl(),
    // Pagos de flete/aduana/otros gastos (0062): los de TODOS los contenedores,
    // para proponer el último forwarder/cuenta usados (la tabla es chica).
    supabase.from("pagos_gastos_contenedor").select("*").order("fecha", { ascending: true }).returns<PagoGastoContenedor[]>(),
    supabase.from("cuentas_financieras").select("*").is("eliminado_en", null).order("nombre").returns<CuentaFinanciera[]>(),
    supabase.from("movimientos_deuda_proveedor").select("*").returns<MovimientoDeudaProveedor[]>(),
    // PI del proveedor (0064): sin el SQL la consulta falla y simplemente no hay tarjeta.
    supabase.from("pedidos_china").select("*").eq("contenedor_id", id).order("creado_en", { ascending: false }).limit(1).maybeSingle<PedidoChina>(),
    ultimosPagosPorProveedor(supabase).catch(() => ({})),
    // WMS (0065): etiquetas QR de las cajas. Sin el SQL la consulta falla y la tarjeta lo dice.
    supabase.from("wms_cajas").select("*").eq("contenedor_id", id).returns<WmsCaja[]>(),
  ]);
  if (!contenedor) notFound();
  const verDinero = perfil?.rol !== "operadora";

  const listaAbonos = abonos ?? [];
  const listaProductos = productos ?? [];
  const listaDocumentos = documentos ?? [];
  const listaHistorial = historial ?? [];

  // Catálogo para "restock": un producto por SKU, el más reciente de
  // cualquier contenedor, para poder rellenar el formulario sin volver
  // a capturar todo desde cero.
  const catalogoPorSku = new Map<string, Producto>();
  for (const p of catalogoCrudo ?? []) {
    if (!catalogoPorSku.has(p.sku)) catalogoPorSku.set(p.sku, p);
  }
  const catalogo = Array.from(catalogoPorSku.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  // Código ML de Full por SKU (etiquetas, 0054): el de la liga con Mercado
  // Libre, para mostrarlo junto al campo y en la tabla cuando no se capturó.
  const codigosMlLista = codigosMlDesde(datosCodigosMl, new Set([...listaProductos.map((p) => p.sku), ...catalogo.map((p) => p.sku)]));
  const codigosMl: Record<string, string> = {};
  for (const [sku, lista] of codigosMlLista) if (lista[0]) codigosMl[sku] = lista[0];

  const documentosPorTipo: Partial<Record<TipoDocumento, DocumentoContenedor & { url: string | null }>> = {};
  for (const doc of listaDocumentos) {
    const { data: firmado } = await supabase.storage
      .from("documentos")
      .createSignedUrl(doc.ruta_archivo, 60 * 10);
    documentosPorTipo[doc.tipo] = { ...doc, url: firmado?.signedUrl ?? null };
  }

  const { fabricas, proveedores, categorias } = await obtenerSugerenciasCatalogo(supabase);
  const marcas = await obtenerMarcas(supabase).catch(() => []);

  // Líneas del PI con los productos del contenedor que salieron de cada una,
  // y el link firmado (10 min) al PDF guardado en el bucket privado.
  let lineasPi: LineaPiPantalla[] = [];
  let urlPi: string | null = null;
  if (pedidoPi) {
    const [{ data: lineas }, firmado] = await Promise.all([
      supabase.from("pedidos_china_lineas").select("*").eq("pedido_id", pedidoPi.id).order("orden").returns<PedidoChinaLinea[]>(),
      pedidoPi.archivo_ruta ? supabase.storage.from("documentos").createSignedUrl(pedidoPi.archivo_ruta, 60 * 10) : Promise.resolve(null),
    ]);
    urlPi = firmado?.data?.signedUrl ?? null;
    lineasPi = (lineas ?? []).map((l) => ({
      ...l,
      productos: listaProductos.filter((p) => p.pedido_linea_id === l.id).map((p) => ({ id: p.id, sku: p.sku, nombre: p.nombre, cantidad: p.cantidad })),
    }));
  }
  const pagadoUsdPi = listaAbonos.filter((a) => a.pagado).reduce((s, a) => s + a.monto_dolares, 0);
  const pendienteUsdPi = listaAbonos.filter((a) => !a.pagado).reduce((s, a) => s + a.monto_dolares, 0);

  const cbmTotal = cbmTotalContenedor(listaProductos);
  const ocupacion = ocupacionContenedor(contenedor, listaProductos);
  // Costo por CBM y tipo de cambio: exactos si el contenedor ya se terminó de
  // configurar; estimados (capacidad llena / tipo de cambio estimado) mientras
  // se arma (migración 0052).
  const base = baseCostoContenedor(contenedor, listaProductos, listaAbonos);
  const costoPorCbm = base.costoPorCbm;
  const tipoCambioMercancia = base.tipoCambio;
  const costoTotal = costoTotalContenedor(contenedor, listaAbonos);
  const valorEntradoStock = reconciliacionContenedor(id, movimientosEntrada ?? []);
  const diferenciaBruta = costoTotal - valorEntradoStock;
  const diferenciaFinal = diferenciaBruta - contenedor.ajuste_diferencia_pesos;

  const etiquetasEstimados = [
    contenedor.flete_estimado ? "flete" : null,
    contenedor.aduana_estimada ? "aduana" : null,
    contenedor.otros_gastos_estimado ? "otros gastos" : null,
  ].filter((e): e is string => Boolean(e));
  const hayEstimados = etiquetasEstimados.length > 0;
  const costoAproximado = hayEstimados || base.estimado;

  // Pagos de flete / aduana / otros gastos de ESTE contenedor + lo que se
  // recuerda del último pago de cada concepto (cualquier contenedor).
  const pagosGastos = (pagosGastosTodos ?? []).filter((p) => p.contenedor_id === id);
  const sugerenciasPagos: SugerenciasPagos = { proveedores: [], ultimoProveedor: {}, ultimaCuenta: {} };
  for (const p of pagosGastosTodos ?? []) {
    if (p.proveedor && !sugerenciasPagos.proveedores.includes(p.proveedor)) sugerenciasPagos.proveedores.push(p.proveedor);
    if (p.proveedor) sugerenciasPagos.ultimoProveedor[p.concepto] = p.proveedor;
    if (p.cuenta_id) sugerenciasPagos.ultimaCuenta[p.concepto] = p.cuenta_id;
  }
  sugerenciasPagos.proveedores.sort((a, b) => a.localeCompare(b));
  const listaDeuda = movimientosDeuda ?? [];
  const deudasAbiertas: DeudaAbierta[] = [];
  for (const proveedor of proveedoresConDeuda(listaDeuda)) {
    for (const moneda of ["MXN", "USD"] as const) {
      const saldo = saldoProveedor(listaDeuda, proveedor, moneda);
      if (saldo > 0.01) deudasAbiertas.push({ proveedor, moneda, saldo });
    }
  }
  // WMS: cuántas cajas tienen etiqueta y si los productos cambiaron desde entonces.
  const cajasVivas = (cajasWms ?? []).filter((c) => !c.anulada_en);
  const planCajas = planearCajas(contenedor.numero, listaProductos, cajasWms ?? []);
  const hayCambiosCajas = cajasVivas.length > 0 && (planCajas.crear.length + planCajas.actualizar.length + planCajas.anular.length > 0);

  const conceptosPagados = {
    flete: estadoGasto(contenedor, "FLETE", pagosGastos) === "PAGADO",
    aduana: estadoGasto(contenedor, "ADUANA", pagosGastos) === "PAGADO",
    otros: estadoGasto(contenedor, "OTROS", pagosGastos) === "PAGADO",
  };

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <Logo />
            <h1 className="mt-1 text-lg font-semibold text-zinc-900">Contenedor {contenedor.numero}</h1>
          </div>
          <MenuMas rol={perfil?.rol} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <TarjetaEstado
            contenedorId={contenedor.id}
            estado={contenedor.estado}
            stockGeneradoEn={contenedor.stock_generado_en}
            creditoDias={contenedor.credito_dias}
            fechaEstimadaLlegada={contenedor.fecha_estimada_llegada ?? null}
            soloLectura={!verDinero}
          />
          <div className="rounded-xl border border-zinc-200 bg-white p-4">
            <p className="text-xs text-zinc-500">CBM total</p>
            <p className="mt-1 text-sm font-semibold text-zinc-900">{cbmTotal.toFixed(2)} m³</p>
          </div>
          {verDinero && (
            <div className={`rounded-xl border p-4 ${costoAproximado ? "border-amber-200 bg-amber-50" : "border-zinc-200 bg-white"}`}>
              <p className={`text-xs ${costoAproximado ? "text-amber-800" : "text-zinc-500"}`}>Costo por CBM{base.enConfiguracion ? " (estimado)" : ""}</p>
              <p className={`mt-1 text-sm font-semibold ${costoAproximado ? "text-amber-900" : "text-zinc-900"}`}>
                {formatoPesos(costoPorCbm)}
              </p>
              {base.enConfiguracion && <p className="text-[11px] text-amber-700">sobre {base.cbmBase} m³ (contenedor lleno)</p>}
            </div>
          )}
          {verDinero && (
            <div className={`rounded-xl border p-4 ${hayEstimados ? "border-amber-200 bg-amber-50" : "border-zinc-200 bg-white"}`}>
              <p className={`text-xs ${hayEstimados ? "text-amber-800" : "text-zinc-500"}`}>Costo total contenedor</p>
              <p className={`mt-1 text-sm font-semibold ${hayEstimados ? "text-amber-900" : "text-zinc-900"}`}>
                {formatoPesos(costoTotal)}
              </p>
            </div>
          )}
        </div>

        <TarjetaOcupacion ocupacion={ocupacion} />
        {verDinero && contenedor.estado === "CONFIGURANDOSE" && (
          <p className="-mt-3 text-xs text-zinc-500">
            {ocupacion.nivel === "excedido" ? "¿Se pasa? " : ""}
            <Link href="/contenedores/planeador" className="font-medium text-zinc-700 underline hover:text-zinc-900">
              Reparte productos entre contenedores en el Planeador →
            </Link>
          </p>
        )}

        {verDinero && <ConfiguracionCosto contenedorId={contenedor.id} base={base} estado={contenedor.estado} terminadaEn={contenedor.configuracion_terminada_en ?? null} />}

        {verDinero && pedidoPi && (
          <PiContenedor
            contenedorId={contenedor.id}
            contenedorNumero={contenedor.numero}
            pedido={pedidoPi}
            lineas={lineasPi}
            urlArchivo={urlPi}
            pagadoUsd={pagadoUsdPi}
            pendienteUsd={pendienteUsdPi}
            cuentas={cuentas ?? []}
            ultimos={ultimosPagos}
            abonosPendientes={listaAbonos.filter((a) => !a.pagado).map((a) => ({ id: a.id, contenedor_id: a.contenedor_id, monto_dolares: a.monto_dolares, fecha_limite: a.fecha_limite }))}
            fabrica={contenedor.fabrica_principal}
          />
        )}
        {verDinero && !pedidoPi && contenedor.estado === "CONFIGURANDOSE" && (
          <p className="-mt-3 text-xs text-zinc-500">
            ¿Ya tienes el PI del proveedor de este contenedor?{" "}
            <Link href={`/contenedores/pi?contenedor=${contenedor.id}`} className="font-medium text-zinc-700 underline hover:text-zinc-900">
              Súbelo y de ahí se llenan los productos →
            </Link>
          </p>
        )}

        {(cajasVivas.length > 0 || contenedor.estado !== "RECIBIDO_BODEGA") && <EtiquetasCajas
          contenedorId={contenedor.id}
          totalCajas={cajasVivas.length}
          productosConCajas={new Set(cajasVivas.map((c) => c.producto_id)).size}
          cajasSegunProductos={planCajas.totalVivas}
          hayCambios={hayCambiosCajas}
          terminada={Boolean(contenedor.configuracion_terminada_en) || contenedor.estado !== "CONFIGURANDOSE"}
          faltaSql={Boolean(errorCajasWms && /wms_cajas/.test(errorCajasWms.message))}
          sinPiezasPorCaja={planCajas.sinPiezasPorCaja}
          puedeEditar={verDinero}
        />}

        {verDinero && hayEstimados && (
          <p className="-mt-3 text-xs text-amber-800">
            ⚠ Incluye montos estimados: {etiquetasEstimados.join(", ")}. Regístrale su pago en la tarjeta de abajo y el
            contenedor toma el monto real — el costo por pieza se recalcula solo.
          </p>
        )}

        {verDinero && (
          <PagosGastos
            contenedorId={contenedor.id}
            contenedor={contenedor}
            pagos={pagosGastos}
            cuentas={(cuentas ?? []).map((c) => ({ id: c.id, nombre: c.nombre }))}
            sugerencias={sugerenciasPagos}
            deudas={deudasAbiertas}
          />
        )}

        {verDinero && contenedor.credito_dias && contenedor.credito_dias > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs text-amber-800">Crédito del proveedor</p>
                <p className="mt-1 text-sm font-semibold text-amber-900">{contenedor.credito_dias} días desde que sale de China</p>
              </div>
              <div>
                <p className="text-xs text-amber-800">Pendiente de pagar</p>
                <p className="mt-1 text-sm font-semibold text-amber-900">
                  ${listaAbonos.filter((a) => !a.pagado).reduce((s, a) => s + a.monto_dolares, 0).toLocaleString("es-MX")} USD
                </p>
              </div>
              <div>
                <p className="text-xs text-amber-800">Vence</p>
                <p className="mt-1 text-sm font-semibold text-amber-900">
                  {(() => {
                    const pendienteConFecha = listaAbonos.find((a) => !a.pagado && a.fecha_limite);
                    if (pendienteConFecha?.fecha_limite) return formatoFecha(pendienteConFecha.fecha_limite);
                    return listaAbonos.some((a) => !a.pagado)
                      ? "se calcula al marcar “En tránsito”"
                      : "nada pendiente";
                  })()}
                </p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-amber-800">
              Registra el saldo a crédito como un abono &ldquo;Pendiente&rdquo; con un tipo de cambio estimado — así el
              costo por pieza ya sale completo desde hoy. Al pagarlo desde Finanzas (cuenta puente), se reemplaza por el
              tipo de cambio real.
            </p>
          </div>
        )}

        {verDinero && contenedor.stock_generado_en && (
          <div className="rounded-xl border border-zinc-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs text-zinc-500">Costo del contenedor</p>
                <p className="mt-1 text-sm font-semibold text-zinc-900">{formatoPesos(costoTotal)}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">Valor que entró a stock</p>
                <p className="mt-1 text-sm font-semibold text-zinc-900">{formatoPesos(valorEntradoStock)}</p>
              </div>
              <div>
                <p className="text-xs text-zinc-500">Diferencia</p>
                <p
                  className={`mt-1 text-sm font-semibold ${
                    diferenciaFinal > 1 ? "text-red-600" : "text-emerald-600"
                  }`}
                >
                  {formatoPesos(Math.abs(diferenciaFinal))}
                  {diferenciaFinal > 1 && <span className="ml-1 text-xs font-normal">en tu contra</span>}
                  {diferenciaFinal < -1 && <span className="ml-1 text-xs font-normal text-zinc-400">a tu favor</span>}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Link
                  href={`/contenedores/${contenedor.id}/recibir`}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900"
                >
                  Editar recepción →
                </Link>
                <BotonRecalcularCosto contenedorId={contenedor.id} />
              </div>
            </div>
            {diferenciaFinal > 1 && (
              <p className="mt-2 text-xs text-red-700">
                ⚠ El stock vale menos de lo que realmente invertiste en este contenedor — hay dinero sin
                reflejarse. Si acabas de llenar el flete/aduana o un abono, dale a &ldquo;Recalcular
                costo&rdquo;. Si sigue así, revisa si falta algún abono, hay mercancía pendiente en China, o
                usa &ldquo;Explicar esta diferencia&rdquo; de abajo.
              </p>
            )}
            {diferenciaFinal < -1 && (
              <p className="mt-2 text-xs text-zinc-400">
                El stock vale más de lo que invertiste registrado — es a tu favor, no es un problema.
              </p>
            )}
            <AjusteDiferencia
              contenedorId={contenedor.id}
              diferenciaBruta={diferenciaBruta}
              ajusteActual={contenedor.ajuste_diferencia_pesos}
              notaActual={contenedor.ajuste_diferencia_nota}
            />
          </div>
        )}

        <Historial historial={listaHistorial} />
        <Documentos contenedorId={contenedor.id} documentosPorTipo={documentosPorTipo} />
        {verDinero ? (
          <>
            <FormularioContenedor contenedor={contenedor} fabricas={fabricas} proveedores={proveedores} pagados={conceptosPagados} />
            <Abonos contenedorId={contenedor.id} abonos={listaAbonos} totalUsdMercancia={listaProductos.reduce((s, p) => s + totalUsdProducto(p), 0)} />
          </>
        ) : (
          <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm">
            <p className="text-xs text-zinc-500">Booking</p>
            <p className="font-medium text-zinc-900">{contenedor.booking || "—"}</p>
            {(contenedor.fabrica_principal || contenedor.proveedor_principal) && (
              <>
                <p className="mt-3 text-xs text-zinc-500">Fábrica / Proveedor</p>
                <p className="font-medium text-zinc-900">
                  {[contenedor.fabrica_principal, contenedor.proveedor_principal].filter(Boolean).join(" · ")}
                </p>
              </>
            )}
          </div>
        )}
        <Productos
          contenedorId={contenedor.id}
          productos={listaProductos}
          costoPorCbm={costoPorCbm}
          tipoCambioMercancia={tipoCambioMercancia}
          costoEstimado={base.estimado}
          fabricaPrincipal={contenedor.fabrica_principal}
          proveedorPrincipal={contenedor.proveedor_principal}
          catalogo={catalogo}
          pendientesChina={pendientesChina ?? []}
          categoriasSugeridas={categorias}
          fabricasSugeridas={fabricas}
          proveedoresSugeridos={proveedores}
          marcas={marcas}
          soloLectura={!verDinero}
          contenedorRecibido={Boolean(contenedor.stock_generado_en)}
          ocupacion={{ pesoKg: ocupacion.pesoKg, limitePesoKg: ocupacion.limitePesoKg, cbm: ocupacion.cbm, capacidadCbm: ocupacion.capacidadCbm }}
          codigosMl={codigosMl}
        />

        <div className="flex flex-wrap justify-end gap-5">
          <Link href={`/stock/etiquetas?contenedor=${contenedor.id}`} className="text-sm font-medium text-zinc-600 hover:text-zinc-900">
            Imprimir etiquetas de los productos →
          </Link>
          <Link
            href={`/contenedores/${contenedor.id}/imprimir`}
            className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
          >
            Ver / imprimir packing list →
          </Link>
        </div>
      </main>
    </div>
  );
}
