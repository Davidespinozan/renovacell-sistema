-- ============================================================================
-- CARTERAS (28 nov 2026, dueño: «no entiendo la razón de ser de esta sección si todos ya tienen vendedor»). La lista
-- doctor por doctor se quita (eso se cambia en la ficha del cliente). Queda lo que sirve: la cartera de cada vendedor,
-- cuántos clientes no tienen vendedor y pasar la cartera COMPLETA de un vendedor a otro (si alguien se va o sale de
-- vacaciones), con el mismo comando y las mismas reglas de siempre por cliente (motivo, historial, re-ruteo).
-- Solo funciones. Rollback: drop function public.cartera_transferir(uuid, uuid, text); drop function public.carteras_resumen();
-- ============================================================================
create or replace function public.carteras_resumen()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  perform public._cc7_direccion();
  return jsonb_build_object(
    'sin_vendedor', (select count(*) from public.customers cu where coalesce(cu.active, true) and public._cc_vendedor_de_cliente(cu.id) is null),
    'clientes', (select count(*) from public.customers cu where coalesce(cu.active, true)));
end;
$function$;

create or replace function public.cartera_transferir(p_de uuid, p_a uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare r record; n int := 0; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  perform public._cc7_direccion();
  if p_de is null or p_a is null or p_de = p_a then raise exception 'TRANSFERENCIA_INVALIDA: elige a quién se le pasa la cartera' using errcode = 'check_violation'; end if;
  if length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se pasa la cartera' using errcode = 'check_violation'; end if;
  if not public._cc_vendedor_elegible(p_a, true) then
    raise exception 'VENDEDOR_NO_ELEGIBLE: quien recibe debe estar activo, ser de Ventas y tener «Atender conversaciones» y «Recibir clientes nuevos»' using errcode = 'check_violation';
  end if;
  for r in select profile_id from public.cc_cartera where seller_profile_id = p_de loop
    perform public.cc_cartera_asignar(r.profile_id, p_a, v_motivo); n := n + 1;
  end loop;
  for r in select customer_id from public.cc_cartera_clientes where seller_profile_id = p_de loop
    perform public.cliente_vendedor_asignar(r.customer_id, p_a, v_motivo); n := n + 1;
  end loop;
  perform public.log_audit('Cartera transferida', (select coalesce(meta ->> 'name', full_name) from public.profiles where id = p_de),
    jsonb_build_object('a', (select coalesce(meta ->> 'name', full_name) from public.profiles where id = p_a), 'clientes', n, 'motivo', v_motivo)::text, null);
  return jsonb_build_object('clientes', n);
end;
$function$;
revoke all on function public.carteras_resumen() from public, anon;
revoke all on function public.cartera_transferir(uuid, uuid, text) from public, anon;
grant execute on function public.carteras_resumen() to authenticated;
grant execute on function public.cartera_transferir(uuid, uuid, text) to authenticated;
