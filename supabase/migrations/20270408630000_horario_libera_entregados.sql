-- ============================================================================
-- UN PEDIDO YA ENTREGADO NO OCUPA SU HORARIO (3 dic 2026, Ventas: «aparecen todos los horarios ocupados pero aún hay
-- disponibles»). La reserva de horario solo se liberaba al cancelar o reprogramar; un pedido que el chofer ya entregó
-- (antes de su hora) o que ya está entregado/cerrado seguía bloqueando el horario el resto del día. Ahora el conteo de
-- ocupados ignora las reservas cuyo pedido está entregado, cerrado o cancelado. La reserva no se borra: la agenda la
-- sigue mostrando. Los pedidos por pagar SÍ siguen apartando su horario (sin cambio).
-- Solo la función. Rollback: versión de 20270111120000_entrega_horarios.sql (sin el join a orders).
-- ============================================================================
create or replace function public._entrega_horario_ocupados(p_fecha date, p_inicio time) returns int
  language sql stable set search_path = public as
$$ select count(*)::int
     from public.entrega_horarios h
     left join public.orders o on o.id = h.order_id
    where h.fecha = p_fecha and h.inicio = p_inicio and h.estado = 'reservado'
      and coalesce(o.status, '') not in ('delivered', 'fulfilled', 'cancelled') $$;

do $t$ begin
  if position('delivered' in pg_get_functiondef('public._entrega_horario_ocupados(date, time)'::regprocedure)) = 0 then
    raise exception 'HORARIO-ENTREGADOS: no quedó aplicada'; end if;
end $t$;
