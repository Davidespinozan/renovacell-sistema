-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- HIELERAS POR TIPO (28 dic 2026, David: «también están las hieleras pero esas ya están cargadas en el sistema,
--   búscalas, no me acuerdo cuáles son»).
--
--   En el catálogo de empaques hay 7 renglones de hielera, pero son 5 HIELERAS FÍSICAS: la chica #4 aparece tres veces
--   porque dos de esas son la misma hielera metida en caja grande (una para Estafeta y otra con riff arriba). Si se
--   diera de alta un insumo por renglón, la misma hielera se contaría tres veces.
--
--   Así quedan los 5 insumos, con el nombre que ya tienen en el sistema:
--     · Hielera chica #4      (20×23×22) — la que más se usa; también es la que va dentro de la caja grande
--     · Hielera miniatura     (13×18×14)
--     · Hielera grande #6     (37×21×26) — la más larga
--     · Hielera grande #7     (30×24×22)
--     · Hielera más grande #3 (33×43×32) — donde van 50 piezas
--
--   El insumo genérico «Hielera» que se sembró el mismo día se convierte en «Hielera chica #4» (no tiene movimientos ni
--   existencia, así que no se pierde nada) y se crean los otros 4. Cada renglón del catálogo queda ligado a la hielera
--   que de verdad consume. También se liga «Caja grande» (22×22×25) al «Cartón 24.5×22×22» que dictó David: es la misma
--   caja grande, con las medidas tomadas de memoria. Las otras cajas del catálogo (la recortada, la de las cápsulas, la
--   Renovacell de 30 y la de café) NO se ligan: esas vienen con el producto, no se compran para empacar.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regclass('public.insumos') is null then raise exception 'HIELERAS: falta la de insumos'; end if;
  if exists (select 1 from public.insumo_movimientos m join public.insumos i on i.id = m.insumo_id where i.nombre = 'Hielera') then
    raise exception 'HIELERAS: el insumo genérico ya tiene movimientos; hay que repartirlos a mano';
  end if;
end $pre$;

update public.insumos
   set nombre = 'Hielera chica #4',
       nota   = 'La que más se usa · 20×23×22 · también es la que va dentro de la caja grande',
       orden  = 20,
       updated_at = now()
 where nombre = 'Hielera';

insert into public.insumos (nombre, categoria, unidad, control, orden, nota) values
  ('Hielera miniatura',     'hielera', 'pieza', 'pieza', 21, '13×18×14'),
  ('Hielera grande #6',     'hielera', 'pieza', 'pieza', 22, 'La más larga · 37×21×26'),
  ('Hielera grande #7',     'hielera', 'pieza', 'pieza', 23, '30×24×22'),
  ('Hielera más grande #3', 'hielera', 'pieza', 'pieza', 24, 'Donde van 50 piezas · 33×43×32')
on conflict do nothing;

-- Cada renglón del catálogo, a la hielera que de verdad consume.
update public.empaques e set insumo_id = i.id from public.insumos i
 where i.nombre = 'Hielera chica #4' and e.nombre in ('Hielera chica #4', 'Hielera chica #4 en caja grande (Estafeta)', 'Hielera chica #4 en caja grande, con riff arriba');
update public.empaques e set insumo_id = i.id from public.insumos i where i.nombre = 'Hielera miniatura'     and e.nombre = 'Hielera miniatura';
update public.empaques e set insumo_id = i.id from public.insumos i where i.nombre = 'Hielera grande #6'     and e.nombre = 'Hielera grande #6';
update public.empaques e set insumo_id = i.id from public.insumos i where i.nombre = 'Hielera grande #7'     and e.nombre = 'Hielera grande #7';
update public.empaques e set insumo_id = i.id from public.insumos i where i.nombre = 'Hielera más grande #3' and e.nombre = 'Hielera más grande #3';
update public.empaques e set insumo_id = i.id from public.insumos i where i.nombre = 'Cartón 24.5×22×22'     and e.nombre = 'Caja grande';

do $post$
declare v_sueltas int; v_hieleras int;
begin
  select count(*) into v_hieleras from public.insumos where categoria = 'hielera' and activo;
  if v_hieleras <> 5 then raise exception 'HIELERAS: quedaron % insumos de hielera, deben ser 5', v_hieleras; end if;
  if exists (select 1 from public.insumos where nombre = 'Hielera') then raise exception 'HIELERAS: el genérico sigue ahí'; end if;
  select count(*) into v_sueltas from public.empaques where tipo = 'hielera' and insumo_id is null;
  if v_sueltas > 0 then raise exception 'HIELERAS: quedaron % renglones de hielera sin insumo', v_sueltas; end if;
  if (select count(distinct insumo_id) from public.empaques where tipo = 'hielera') <> 5 then
    raise exception 'HIELERAS: los 7 renglones no quedaron repartidos en las 5 hieleras';
  end if;
end $post$;
