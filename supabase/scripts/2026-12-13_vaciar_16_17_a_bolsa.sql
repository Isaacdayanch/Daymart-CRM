-- Una sola vez · 13 dic 2026 · Isaac: "todo lo del 16 y 17 a la bolsa del
-- Planeador; borra el 17 pero que no se pierda ningún producto ni por nada".
-- Corre DESPUÉS del SQL 0065 (o pégalos juntos: primero el 0065, luego esto).
-- Todo va en UNA sola transacción: si algo no cuadra, se detiene con un
-- mensaje y NO cambia nada.
do $$
declare
  c16 uuid;
  c17 uuid;
  n16 integer := 0;
  n17 integer := 0;
  movidos integer := 0;
  quedan integer := 0;
  abonos17 integer := 0;
  gastos17 integer := 0;
  docs17 integer := 0;
  stock17 integer := 0;
  deuda17 integer := 0;
begin
  select id into c16 from contenedores where numero = 16 and eliminado_en is null;
  select id into c17 from contenedores where numero = 17 and eliminado_en is null;
  if c16 is null then
    raise exception 'No encontré el contenedor 16 (fuera de la papelera). No se cambió nada.';
  end if;

  select count(*) into n16 from productos where contenedor_id = c16;
  if c17 is not null then
    select count(*) into n17 from productos where contenedor_id = c17;
  end if;

  -- Candado: el 17 solo se borra si NO tiene dinero, documentos ni stock
  -- ligados (eso se borraría en cascada con él).
  if c17 is not null then
    select count(*) into abonos17 from pagos_mercancia where contenedor_id = c17;
    if to_regclass('public.pagos_gastos_contenedor') is not null then
      execute 'select count(*) from pagos_gastos_contenedor where contenedor_id = $1' into gastos17 using c17;
    end if;
    if to_regclass('public.documentos_contenedor') is not null then
      execute 'select count(*) from documentos_contenedor where contenedor_id = $1' into docs17 using c17;
    end if;
    if to_regclass('public.movimientos_stock') is not null then
      execute 'select count(*) from movimientos_stock where contenedor_id = $1' into stock17 using c17;
    end if;
    if to_regclass('public.movimientos_deuda_proveedor') is not null then
      execute 'select count(*) from movimientos_deuda_proveedor where contenedor_id = $1' into deuda17 using c17;
    end if;
    if abonos17 + gastos17 + docs17 + stock17 + deuda17 > 0 then
      raise exception 'El contenedor 17 tiene % abono(s) de mercancía, % pago(s) de gastos, % documento(s), % movimiento(s) de stock y % movimiento(s) de deuda ligados: NO lo borro. Revísalo en el CRM. No se cambió nada.',
        abonos17, gastos17, docs17, stock17, deuda17;
    end if;
  end if;

  -- Historial de traslados (se ve en "Últimos traslados" del Planeador).
  if to_regclass('public.traslados_producto') is not null then
    insert into traslados_producto (producto_id, sku, nombre, cantidad, parcial, origen_contenedor_id, destino_contenedor_id, origen_numero, destino_numero)
    select p.id, p.sku, p.nombre, p.cantidad, false, p.contenedor_id, null, c.numero, null
    from productos p
    join contenedores c on c.id = p.contenedor_id
    where p.contenedor_id = c16 or (c17 is not null and p.contenedor_id = c17);
  end if;

  -- A la bolsa: solo cambia a qué lugar pertenecen. No se borra ninguno.
  with cambiados as (
    update productos
    set contenedor_id = null
    where contenedor_id = c16 or (c17 is not null and contenedor_id = c17)
    returning 1
  )
  select count(*) into movidos from cambiados;
  if movidos <> n16 + n17 then
    raise exception 'Esperaba pasar % productos a la bolsa y se movieron %: se cancela todo, no se cambió nada.', n16 + n17, movidos;
  end if;

  select count(*) into quedan from productos where contenedor_id = c16 or (c17 is not null and contenedor_id = c17);
  if quedan <> 0 then
    raise exception 'Todavía quedan % productos en el 16/17: se cancela todo, no se cambió nada.', quedan;
  end if;

  if c17 is not null then
    delete from contenedores where id = c17;
  end if;

  raise notice 'Listo: % productos del 16 y % del 17 pasaron a la bolsa. El 16 quedó vacío%.',
    n16, n17, case when c17 is null then ' (no había contenedor 17 activo)' else ' y el 17 se borró' end;
end $$;

-- Resultado visible: cuántos productos quedaron en la bolsa, en el 16 y si queda algún 17.
select
  (select count(*) from productos where contenedor_id is null) as productos_en_la_bolsa,
  (select count(*) from productos p join contenedores c on c.id = p.contenedor_id where c.numero = 16) as productos_en_el_16,
  (select count(*) from contenedores where numero = 17) as contenedores_17_que_quedan;
