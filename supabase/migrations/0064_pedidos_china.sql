-- Pedidos a China (fase 1): el PI (proforma invoice) de un contenedor se sube
-- al CRM, se guarda el archivo y de ahí se alimentan los productos del
-- contenedor (Isaac, 4 dic: "hay que subirlo al CRM, que esté ahí el archivo
-- y desde ahí se alimente").
--
-- `pedidos_china` = un PI. Hoy solo tipo CONTENEDOR (un PI por contenedor,
-- ligado con contenedor_id). El tipo MAESTRO (el PI grande del que TOPKO va
-- sacando los PI de cada contenedor) queda preparado para la fase 3:
-- `pedido_padre_id` liga un PI de contenedor con su maestro.
create table if not exists pedidos_china (
  id uuid primary key default gen_random_uuid(),
  tipo text not null default 'CONTENEDOR' check (tipo in ('CONTENEDOR', 'MAESTRO')),
  -- Número del PI tal como lo manda el proveedor (ej. TOP260921594).
  numero text,
  fecha date,
  proveedor text,
  contacto text,
  total_usd numeric not null default 0,
  -- "30% deposit, balance paid 60 days after shipment".
  anticipo_pct numeric,
  anticipo_usd numeric,
  credito_dias integer,
  condiciones text,
  cbm_total numeric,
  peso_total_kg numeric,
  -- El archivo original, en el bucket privado `documentos` (link firmado).
  archivo_ruta text,
  archivo_nombre text,
  contenedor_id uuid references contenedores(id) on delete set null,
  pedido_padre_id uuid references pedidos_china(id) on delete set null,
  -- Renglones sueltos del pie del PI (mold fees, "pallet", sobrantes…)
  -- para que nada se pierda: [{texto, monto_usd, cbm, peso_kg}].
  extras jsonb not null default '[]'::jsonb,
  notas text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- Una línea por renglón del PI, tal cual lo leyó el sistema (los productos
-- del contenedor que salieron de esa línea la apuntan con pedido_linea_id).
create table if not exists pedidos_china_lineas (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedidos_china(id) on delete cascade,
  orden integer not null default 0,
  codigo_proveedor text,
  ubicacion text,
  -- Texto suelto junto a la línea (ej. "ship to north").
  nota text,
  descripcion text not null,
  spec text,
  piezas_por_caja numeric,
  cantidad numeric not null default 0,
  -- pcs | pair | set | kg (como lo escribe el proveedor).
  unidad text,
  precio_usd numeric not null default 0,
  importe_usd numeric not null default 0,
  cartones numeric,
  peso_carton_kg numeric,
  largo_cm numeric,
  ancho_cm numeric,
  alto_cm numeric,
  cbm numeric,
  peso_kg numeric,
  -- Desglose por color leído del PI: [{nombre, cantidad}] (null si no trae).
  colores jsonb,
  -- Foto sacada del PDF (bucket público `productos`, carpeta `pi/`), si traía.
  imagen_url text,
  creado_en timestamptz not null default now()
);
alter table pedidos_china_lineas add column if not exists imagen_url text;

create index if not exists pedidos_china_contenedor_idx on pedidos_china(contenedor_id);
create index if not exists pedidos_china_padre_idx on pedidos_china(pedido_padre_id);
create index if not exists pedidos_china_lineas_pedido_idx on pedidos_china_lineas(pedido_id);

alter table productos add column if not exists pedido_linea_id uuid references pedidos_china_lineas(id) on delete set null;
create index if not exists productos_pedido_linea_idx on productos(pedido_linea_id);

alter table pedidos_china enable row level security;
alter table pedidos_china_lineas enable row level security;
drop policy if exists "requiere sesion pedidos china" on pedidos_china;
create policy "requiere sesion pedidos china" on pedidos_china
  for all using (auth.uid() is not null) with check (auth.uid() is not null);
drop policy if exists "requiere sesion pedidos china lineas" on pedidos_china_lineas;
create policy "requiere sesion pedidos china lineas" on pedidos_china_lineas
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

notify pgrst, 'reload schema';
