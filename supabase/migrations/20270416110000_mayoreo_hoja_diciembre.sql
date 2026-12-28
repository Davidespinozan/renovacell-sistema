-- HOJA «PRECIOS MAYOREO DICIEMBRE 2026» (28 dic 2026, David: «si»): los escalones de MAYOREO que no coincidían con la hoja.
-- Solo el mayoreo; el medio mayoreo de cada producto se queda (todos quedan abajo del nuevo umbral). Dysport 500 se queda
-- en $5,300 aunque la hoja diga $5,400 (Roberto: la hoja trae el precio anterior).
do $$
declare n int; t int := 0;
  r record;
begin
  for r in select * from (values
    ('REL-001', 20, null::numeric),   -- HArmonyCa $7,000
    ('REL-002', 20, null),            -- SkinVive $3,600
    ('SER-001', 20, 1700),            -- Golden Serum $2,500@10 → $1,700@20
    ('ANE-001', 20, null),            -- Renocain+ $600
    ('VIT-004', 20, null),            -- Vit B12 $300
    ('VIT-006', 20, null),            -- Selenio $190
    ('NEW-002', 10, null),            -- EMLA $549
    ('XEL-001', 50, null), ('XEL-002', 50, null), ('XEL-004', 50, null)   -- HA Xélaju $450
  ) x(sku, minimo, precio) loop
    update public.product_volume_prices v
       set min_quantity = r.minimo,
           price = coalesce(r.precio, v.price),
           discount_percent = case when r.precio is null then v.discount_percent else round((1 - r.precio / p.price) * 100, 2) end,
           updated_at = now()
      from public.products p
     where p.id = v.product_id and p.sku = r.sku and v.nivel = 'mayoreo' and v.active;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'MAYOREO_DIC: % escalones de mayoreo para %', n, r.sku; end if;
    t := t + n;
  end loop;
  if exists (select 1 from public.product_volume_prices m join public.product_volume_prices d on d.product_id = m.product_id and d.nivel = 'medio' and d.active
              join public.products p on p.id = m.product_id
             where m.nivel = 'mayoreo' and m.active and p.sku in ('REL-001','REL-002','SER-001','ANE-001','VIT-004','VIT-006','NEW-002','XEL-001','XEL-002','XEL-004')
               and d.min_quantity >= m.min_quantity) then
    raise exception 'MAYOREO_DIC: un medio mayoreo quedó en o arriba del mayoreo';
  end if;
end $$;
