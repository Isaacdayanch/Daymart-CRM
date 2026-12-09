-- WMS Daymart — Fase 1: una etiqueta QR por cada caja master (9 dic).
-- Cada caja de un contenedor tiene un código único (DM-16-0012) que nunca se
-- reutiliza. El QR de la etiqueta abre /w/<código> en el CRM.
-- Se pueden volver a correr sin problema (idempotente).

create table if not exists wms_cajas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  contenedor_id uuid not null references contenedores(id) on delete cascade,
  producto_id uuid references productos(id) on delete set null,
  -- Consecutivo de la caja dentro del contenedor (el número del código).
  numero integer not null,
  -- "Caja 3 de 40" de ese producto.
  caja_de_producto integer not null,
  total_cajas_producto integer not null,
  sku text not null,
  nombre text not null,
  piezas integer not null,
  peso_kg numeric,
  -- La caja ya no existe (bajó la cantidad, se quitó o se movió el producto):
  -- su etiqueta ya no vale. No se borra para que un QR viejo diga por qué.
  anulada_en timestamptz,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (contenedor_id, numero)
);

create index if not exists wms_cajas_contenedor on wms_cajas (contenedor_id);
create index if not exists wms_cajas_producto on wms_cajas (producto_id);

alter table wms_cajas enable row level security;
drop policy if exists "requiere sesion wms cajas" on wms_cajas;
create policy "requiere sesion wms cajas" on wms_cajas
  for all using (auth.uid() is not null) with check (auth.uid() is not null);

notify pgrst, 'reload schema';
