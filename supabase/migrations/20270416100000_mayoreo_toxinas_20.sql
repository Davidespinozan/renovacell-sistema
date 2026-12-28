-- MAYOREO DE TOXINAS DESDE 20 (28 dic 2026, Roberto vía David, C-1201): según la hoja «Precios mayoreo diciembre 2026»,
-- Botox 100 UI ($3,500) y Dysport 300 UI ($3,950) son mayoreo desde 20 piezas; el sistema los tenía desde 10. Con 10
-- Botox el pedido entero brincaba a mayoreo (regla 1) y el Dysport 500 de la cotización salía en $5,300 en vez de su medio
-- $5,605. Solo cambia el umbral; precios y medio mayoreo (5 piezas) se quedan. Dysport 500 ya estaba en 20 @ $5,300.
do $$
declare n int;
begin
  update public.product_volume_prices v set min_quantity = 20, updated_at = now()
    from public.products p
   where p.id = v.product_id and v.nivel = 'mayoreo' and v.min_quantity = 10
     and p.sku in ('TOX-001', 'NEW-001');
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'MAYOREO_TOXINAS: se esperaban 2 escalones, se tocaron %', n; end if;
end $$;
