-- FECHA ESTIMADA DE LLEGADA (22 dic 2026, Roberto + David: «sí deben poder vender, pero les debe aparecer cuando no hay
-- algo antes de que lo ofrezcan: si ya hay compra a proveedor, si ya viene en camino, fecha estimada de llegada»).
-- Cada renglón de compra (replenishments) lleva su fecha estimada de llegada; se captura al registrar la compra y se
-- corrige después. en_camino_productos la devuelve (la más próxima) con el proveedor.
alter table public.replenishments add column if not exists llega_estimada date;

create or replace function public.compra_fecha_llegada(p_replenishment uuid, p_fecha date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_n int;
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing', 'warehouse') then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o Almacén ponen la fecha de llegada' using errcode = 'insufficient_privilege';
  end if;
  select id, compra_id, product_name, llega_estimada into r from public.replenishments where id = p_replenishment;
  if not found then raise exception 'COMPRA_INEXISTENTE: no se encontró la compra' using errcode = 'check_violation'; end if;
  if p_fecha is not null and p_fecha < (now() at time zone 'America/Mazatlan')::date - 1 then
    raise exception 'FECHA_PASADA: la fecha estimada de llegada no puede ser pasada' using errcode = 'check_violation';
  end if;
  -- una factura llega junta: se aplica a todos sus renglones aún abiertos
  update public.replenishments set llega_estimada = p_fecha
   where (id = p_replenishment or (r.compra_id is not null and compra_id = r.compra_id)) and status in ('pendiente', 'parcial');
  get diagnostics v_n = row_count;
  insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
  values (auth.uid(), 'Fecha estimada de llegada', 'replenishment', p_replenishment::text,
          jsonb_build_object('producto', r.product_name, 'antes', r.llega_estimada, 'ahora', p_fecha, 'renglones', v_n));
  return jsonb_build_object('ok', true, 'renglones', v_n, 'llega_estimada', p_fecha);
end $$;
revoke all on function public.compra_fecha_llegada(uuid, date) from public, anon;
grant execute on function public.compra_fecha_llegada(uuid, date) to authenticated;

create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;
select pg_temp._parchar('public.crear_compra(uuid,jsonb,jsonb)'::regprocedure,
  $a$  return public._w1_op_finish(p_op_id, 'alta_compra_factura'$a$,
  $n$  -- FECHA ESTIMADA DE LLEGADA (22 dic 2026)
  update public.replenishments set llega_estimada = nullif(p_compra ->> 'llega_estimada', '')::date where compra_id = v_id;
  return public._w1_op_finish(p_op_id, 'alta_compra_factura'$n$);
drop function pg_temp._parchar(regprocedure, text, text);

create or replace function public.en_camino_productos()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing', 'pos', 'warehouse', 'packing') then
    raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    with abiertas as (
      select r.product_id, greatest(r.qty - coalesce(r.received_qty, 0), 0)::int as falta, r.created_at, r.llega_estimada, r.supplier
        from public.replenishments r
       where r.status in ('pendiente', 'parcial') and r.product_id is not null
    ), camino as (
      select product_id, sum(falta)::int as en_camino, min(created_at)::date as desde,
             min(llega_estimada) as llega,
             (array_agg(supplier order by llega_estimada nulls last, created_at))[1] as proveedor
        from abiertas group by product_id having sum(falta) > 0
    ), ap as (
      select i.product_id, sum(i.qty)::int as apartado
        from public.order_items i join public.orders o on o.id = i.order_id
       where i.product_id is not null and o.status in ('pending_payment', 'paid', 'picking')
       group by i.product_id
    ), vendidas as (
      select ap.product_id, greatest(ap.apartado - public._existencia_producto(ap.product_id), 0)::int as vendidas from ap
    )
    select jsonb_agg(jsonb_build_object('product_id', coalesce(c.product_id, v.product_id),
             'en_camino', coalesce(c.en_camino, 0), 'vendidas', coalesce(v.vendidas, 0),
             'libres', greatest(coalesce(c.en_camino, 0) - coalesce(v.vendidas, 0), 0), 'desde', c.desde,
             'llega', c.llega, 'proveedor', c.proveedor))
      from camino c full join (select * from vendidas where vendidas > 0) v on v.product_id = c.product_id
  ), '[]'::jsonb);
end;
$function$;
