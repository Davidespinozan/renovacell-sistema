-- S173001 (7 dic 2026): su promesa se calculó antes del arreglo de días hábiles (20270408936000) y quedó «llega el
-- jueves 10». DHL cotizó día siguiente: sale el lunes 7 → llega el martes 8. Solo corrige ese pedido.
do $fix$ begin
  perform set_config('app.trusted', 'on', true);
  update public.orders
     set shipping_meta = jsonb_set(jsonb_set(jsonb_set(shipping_meta,
           '{entrega,llega_desde}', '"2026-12-08"'), '{entrega,llega_hasta}', '"2026-12-08"'), '{entrega,servicio,llega_fecha}', '"2026-12-08"')
   where external_ref = 'S173001' and shipping_meta -> 'entrega' ->> 'llega_hasta' = '2026-12-10' and status not in ('delivered', 'cancelled');
  perform set_config('app.trusted', '', true);
end $fix$;
