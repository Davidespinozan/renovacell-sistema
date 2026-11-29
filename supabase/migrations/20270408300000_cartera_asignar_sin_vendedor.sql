-- CARTERAS · asignar de una vez a los clientes SIN vendedor (28 nov 2026): a un vendedor o repartidos al azar entre los
-- que reciben clientes nuevos. Mismo comando por cliente (cliente_vendedor_asignar). Solo una función.
-- Rollback: drop function public.cartera_asignar_sin_vendedor(uuid, text);
create or replace function public.cartera_asignar_sin_vendedor(p_a uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare r record; n int := 0; v_elegibles uuid[]; v_dest uuid; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  perform public._cc7_direccion();
  if length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se asignan' using errcode = 'check_violation'; end if;
  if p_a is null then   -- al azar entre quienes reciben clientes nuevos
    select array_agg(p.id) into v_elegibles from public.profiles p where public._cc_vendedor_elegible(p.id, true);
    if coalesce(array_length(v_elegibles, 1), 0) = 0 then raise exception 'SIN_VENDEDORES: nadie recibe clientes nuevos' using errcode = 'check_violation'; end if;
  elsif not public._cc_vendedor_elegible(p_a, true) then
    raise exception 'VENDEDOR_NO_ELEGIBLE: debe estar activo, ser de Ventas y recibir clientes nuevos' using errcode = 'check_violation';
  end if;
  for r in select cu.id from public.customers cu where coalesce(cu.active, true) and public._cc_vendedor_de_cliente(cu.id) is null order by cu.created_at loop
    v_dest := coalesce(p_a, v_elegibles[1 + (n % array_length(v_elegibles, 1))]);
    perform public.cliente_vendedor_asignar(r.id, v_dest, v_motivo); n := n + 1;
  end loop;
  perform public.log_audit('Clientes sin vendedor asignados', coalesce((select coalesce(meta ->> 'name', full_name) from public.profiles where id = p_a), 'repartidos'), jsonb_build_object('clientes', n, 'motivo', v_motivo)::text, null);
  return jsonb_build_object('clientes', n);
end;
$function$;
revoke all on function public.cartera_asignar_sin_vendedor(uuid, text) from public, anon;
grant execute on function public.cartera_asignar_sin_vendedor(uuid, text) to authenticated;
