-- OTROS DOMICILIOS AL CAMBIAR LA ENTREGA (21 dic 2026, Alejandra, S850175: «cuando lo ingresé no sabía direcciones, pero
-- son 2 y ahora que ya lo quiero enviar no me da opción de colocar 2 direcciones»). Los envíos extra (otro domicilio del
-- mismo pedido, foráneo) solo se podían poner al levantar el pedido; «Cambiar entrega u horario» los conservaba tal cual.
-- Ahora pedido_cambiar_entrega acepta p_entrega.extras: si viene, se validan con las MISMAS reglas que al levantar
-- (_entrega_extras: hasta 5, foráneos, con calle y C.P., piezas ≤ pedido, el principal no vacío, $ de Configuración o $0
-- con guía del cliente) y reemplazan a los anteriores; [] los quita. Si no viene, se conservan como antes.
-- Sigue bloqueado si ya hay guía o salida registrada (ENTREGA_CON_GUIA) y si cambia el total con link abierto o factura.
-- Rollback: la misma llamada con ancla y reemplazo al revés.
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure,
  $a$  if v_ant ? 'extras' then v_ent := v_ent || jsonb_build_object('extras', v_ant -> 'extras', 'extras_flete', v_ant -> 'extras_flete'); end if;$a$,
  $n$  -- OTROS DOMICILIOS (21 dic 2026, Alejandra): si la vendedora los manda, se validan como al levantar y reemplazan a los anteriores.
  if p_entrega ? 'extras' then
    if v_tipo <> 'foraneo' and jsonb_typeof(p_entrega -> 'extras') = 'array' and jsonb_array_length(p_entrega -> 'extras') > 0 then
      raise exception 'ENVIO_EXTRA_SOLO_FORANEO: los envíos a otro domicilio son solo por paquetería' using errcode = 'check_violation';
    end if;
    v_ent := v_ent || public._entrega_extras('staff',
      (select coalesce(jsonb_agg(jsonb_build_object('product_id', i.product_id, 'qty', i.qty)), '[]'::jsonb) from public.order_items i where i.order_id = p_order),
      p_entrega -> 'extras');
  elsif v_ant ? 'extras' then v_ent := v_ent || jsonb_build_object('extras', v_ant -> 'extras', 'extras_flete', v_ant -> 'extras_flete'); end if;$n$);

drop function pg_temp._parchar(regprocedure, text, text);
