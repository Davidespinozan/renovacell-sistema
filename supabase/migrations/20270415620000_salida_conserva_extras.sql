-- «CONFIRMAR ENVÍO» BORRABA LOS OTROS DOMICILIOS (21 dic 2026, Alejandra, S850175: «metí el pedido en 2 direcciones, pero
-- me aparece así» / Alberto «solo le aparece 1 paquete»). entrega_salida_programar (Confirmar envío, reprogramar la salida)
-- rehace la entrega desde la opción y solo conservaba flete, servicio y motivo: se perdían los envíos extra (el $600 sí
-- quedaba cobrado en shipping_cost) y «Lo llevo yo» (lleva_asesor). Ahora se conservan.
-- Además se devuelve a S850175 su envío extra tal como lo guardó Alejandra a las 22:04:52 UTC (bitácora): 25 piezas a
-- Ocurre Estafeta Delicias, $600; solo si sigue sin extras y sin guía. Rollback: quitar la línea añadida.
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.entrega_salida_programar(uuid,date,jsonb,text)'::regprocedure,
  $a$'bajo_minimo', e -> 'bajo_minimo'));$a$,
  $n$'bajo_minimo', e -> 'bajo_minimo'));
  -- OTROS DOMICILIOS Y «LO LLEVO YO» (21 dic 2026): se conservan al confirmar o reprogramar la salida.
  v_new := v_new || jsonb_strip_nulls(jsonb_build_object('extras', e -> 'extras', 'extras_flete', e -> 'extras_flete', 'lleva_asesor', e -> 'lleva_asesor'));$n$);

drop function pg_temp._parchar(regprocedure, text, text);

-- S850175: el envío extra que borró «Confirmar envío».
do $$
declare v_id uuid; v_extras jsonb;
begin
  select o.id into v_id from public.orders o
   where o.external_ref = 'S850175' and not (coalesce(o.shipping_meta -> 'entrega', '{}'::jsonb) ? 'extras')
     and o.status in ('pending_payment', 'paid', 'picking', 'packed')
     and not exists (select 1 from public.shipments s where s.order_id = o.id and coalesce(s.paquete, 0) > 0);
  if v_id is null then raise notice 'S850175: nada que devolver'; return; end if;
  select a.payload -> 'shipping_meta' -> 'entrega' -> 'extras' into v_extras from public.audit_logs a
   where a.payload ->> 'id' = v_id::text and a.created_at = '2026-12-21 22:04:52.979807+00' and a.action = 'UPDATE orders' limit 1;
  if v_extras is null or jsonb_array_length(v_extras) <> 1 then raise exception 'S850175: no se encontró el envío extra en la bitácora'; end if;
  perform set_config('app.trusted', 'on', true);
  update public.orders set shipping_meta = jsonb_set(jsonb_set(shipping_meta, '{entrega,extras}', v_extras), '{entrega,extras_flete}', '600'::jsonb)
   where id = v_id;
  perform set_config('app.trusted', '', true);
  perform public.log_audit('Envío extra devuelto', 'S850175', 'Confirmar envío lo había borrado; se devuelve el que guardó la vendedora (25 piezas, Ocurre Estafeta Delicias)', 'Ventas');
end $$;
