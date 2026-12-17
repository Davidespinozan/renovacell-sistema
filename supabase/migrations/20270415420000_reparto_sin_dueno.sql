-- CARTERAS · EL REPARTO PAREJO ES SOLO ENTRE VENDEDORES DE VENTAS (16 dic 2026, David: «a Antonio no le deben caer
-- clientes al azar, eso pasa con Alejandra y Roberto nada más»).
--   «Asignar clientes sin vendedor → repartirlos parejo» tomaba a todo el que cumpliera _cc_vendedor_elegible(…, true),
--   y eso incluye al dueño (rol admin con capacidad 'dueno'), que necesita «Recibir clientes nuevos» encendido para
--   poder asignarse a mano sus propios clientes. Así le tocaron 61 clientes en el reparto del 28 nov.
--   Ahora el reparto parejo usa la misma regla que el reparto de conversaciones (_cc_vendedor_turno): solo rol 'pos',
--   no cuentas internas, elegibles para clientes nuevos. Asignarle clientes a mano al dueño sigue igual.
-- Solo la función (misma firma, retorno, seguridad y permisos).
-- Rollback: recrearla como en 20270408300000_cartera_asignar_sin_vendedor.sql.
create or replace function public.cartera_asignar_sin_vendedor(p_a uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare r record; n int := 0; v_elegibles uuid[]; v_dest uuid; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  perform public._cc7_direccion();
  if length(v_motivo) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se asignan' using errcode = 'check_violation'; end if;
  if p_a is null then   -- parejo entre los vendedores de Ventas que reciben clientes nuevos (al dueño no le toca reparto)
    select array_agg(p.id order by p.id) into v_elegibles from public.profiles p
     where p.role_id = 'pos' and not coalesce(p.interna, false) and public._cc_vendedor_elegible(p.id, true);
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
