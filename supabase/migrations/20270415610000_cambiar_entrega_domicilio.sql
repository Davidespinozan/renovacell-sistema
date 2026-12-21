-- DOMICILIO AL CAMBIAR LA ENTREGA (21 dic 2026, Alejandra, S303405: se levantó «Entrega en mostrador» y guardado porque no
-- había datos; ahora va por Estafeta a Mexicali, pero «Cambiar entrega u horario» solo usaba el domicilio del PEDIDO —que
-- no tenía— y salía ENTREGA_SIN_DIRECCION; el domicilio que ella guardó en la ficha de la clienta no se tomaba).
-- Ahora pedido_cambiar_entrega acepta p_entrega.address: se valida igual que al pasar una venta de mostrador a envío
-- (_cc_chk_direccion_snapshot + C.P. de 5 dígitos), se usa para calcular la entrega y queda como domicilio del pedido.
-- Sin la llave, todo igual que antes (el domicilio del pedido). Rollback: las tres llamadas al revés.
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
  'v_ant jsonb; v_ent jsonb;', 'v_ant jsonb; v_dir jsonb; v_ent jsonb;');

select pg_temp._parchar('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure,
  $a$  v_cp := nullif(btrim(coalesce(o.shipping_meta -> 'address' ->> 'cp', '')), '');$a$,
  $n$  v_cp := nullif(btrim(coalesce(o.shipping_meta -> 'address' ->> 'cp', '')), '');
  -- DOMICILIO NUEVO (21 dic 2026, Alejandra): el que elige la vendedora (de la ficha del cliente u otro) pasa a ser el del pedido.
  if jsonb_typeof(p_entrega -> 'address') = 'object' then
    v_dir := public._cc_chk_direccion_snapshot(p_entrega -> 'address');
    if v_dir is null or coalesce(v_dir -> 'address' ->> 'cp', '') !~ '^[0-9]{5}$' then
      raise exception 'ENTREGA_SIN_DIRECCION: el domicilio necesita calle y código postal de 5 dígitos' using errcode = 'check_violation';
    end if;
    v_dir := (v_dir -> 'address') || case when nullif(btrim(coalesce(p_entrega -> 'address' ->> 'contact', '')), '') is not null
                                         then jsonb_build_object('contact', left(btrim(p_entrega -> 'address' ->> 'contact'), 120)) else '{}'::jsonb end;
    o.shipping_meta := coalesce(o.shipping_meta, '{}'::jsonb) || jsonb_build_object('address', v_dir);
    v_cp := v_dir ->> 'cp';
  end if;$n$);

select pg_temp._parchar('public.pedido_cambiar_entrega(uuid,jsonb,text)'::regprocedure,
  $a$case when coalesce(o.shipping_meta -> 'address' ->> 'tipo', '') = 'terminal' then$a$,
  $n$case when coalesce(o.shipping_meta -> 'address' ->> 'tipo', '') = 'terminal' or v_dir is not null then$n$);

drop function pg_temp._parchar(regprocedure, text, text);
