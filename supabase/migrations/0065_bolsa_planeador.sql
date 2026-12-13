-- 0065 · Bolsa "Por asignar" del Planeador (13 dic 2026).
-- Isaac: "todo lo que está en el contenedor 16 y 17 pásalo al planeador…
-- el próximo contenedor es el 16". Un producto SIN contenedor
-- (contenedor_id vacío) vive en la bolsa del Planeador: lo quiere traer pero
-- todavía no sabe en qué contenedor va. Nada más cambia: las pantallas de
-- contenedores siguen filtrando por su contenedor.

alter table productos alter column contenedor_id drop not null;

-- Para que la columna de la bolsa cargue rápido aunque haya miles de productos.
create index if not exists productos_bolsa_idx on productos (orden) where contenedor_id is null;

notify pgrst, 'reload schema';
