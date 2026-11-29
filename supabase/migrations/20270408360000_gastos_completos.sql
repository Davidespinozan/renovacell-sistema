-- ============================================================================
-- GASTOS COMPLETOS (28 nov 2026). Cada gasto ahora guarda con qué se pagó y A QUÉ CUENTA (o caja), su IVA, su proveedor
-- y su factura. Un gasto ya NO se borra: se CANCELA con motivo (queda quién y cuándo) y deja de contar en el estado de
-- resultados. Fuera de horario (19:20 Culiacán): columnas nuevas nulas + políticas.
-- Rollback: alter table expenses drop column …; restaurar política expenses_all_finanzas; kpi_resultado anterior.
-- ============================================================================
alter table public.expenses
  add column iva numeric(12,2) check (iva is null or iva >= 0),
  add column pagado_con text check (pagado_con is null or pagado_con in ('efectivo', 'tarjeta', 'transferencia')),
  add column cuenta_id uuid references public.company_bank_accounts(id),
  add column proveedor_id uuid references public.proveedores(id),
  add column factura text check (factura is null or length(factura) <= 80),
  add column cancelado_at timestamptz,
  add column cancelado_por uuid references public.profiles(id),
  add column cancelado_motivo text;

drop policy if exists expenses_all_finanzas on public.expenses;
create policy expenses_leer on public.expenses for select to authenticated using (public.auth_role() in ('admin', 'billing'));
create policy expenses_alta on public.expenses for insert to authenticated with check (public.auth_role() in ('admin', 'billing'));
-- Sin UPDATE/DELETE directos: cancelar es un comando con motivo.
revoke update, delete on public.expenses from authenticated;

create or replace function public.gasto_cancelar(p_id uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare g public.expenses;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe por qué se cancela' using errcode = 'check_violation'; end if;
  update public.expenses set cancelado_at = now(), cancelado_por = auth.uid(), cancelado_motivo = btrim(p_motivo) where id = p_id and cancelado_at is null returning * into g;
  if g.id is null then raise exception 'GASTO_INEXISTENTE' using errcode = 'check_violation'; end if;
  perform public.log_audit('Gasto cancelado', g.concepto, jsonb_build_object('monto', g.monto, 'motivo', btrim(p_motivo))::text, null);
  return jsonb_build_object('id', p_id);
end;
$function$;
revoke all on function public.gasto_cancelar(uuid, text) from public, anon;
grant execute on function public.gasto_cancelar(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.kpi_resultado(p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ventas numeric; v_dev numeric; v_netas numeric;
  v_vendidas numeric; v_salidas numeric; v_sin_costo numeric; v_sin_surtir numeric;
  v_costo numeric; v_gastos numeric; v_mermas numeric; v_merma_sin numeric;
  v_ok boolean; v_ok_neta boolean; v_bruta numeric; v_neta numeric; v_pct int;
begin
  if public.auth_role() <> 'admin' then
    raise exception 'NO_AUTORIZADO: costo y utilidad son de Dirección';
  end if;
  if p_desde is not null and p_hasta is not null and p_hasta < p_desde then
    raise exception 'PERIODO_INVALIDO: el periodo termina antes de empezar';
  end if;

  select coalesce(sum(v.total), 0) into v_ventas from public._kpi_ventas(p_desde, p_hasta) v;

  select coalesce(sum(r.monto), 0) into v_dev
    from public.refunds r
   where r.order_id in (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v);
  v_netas := v_ventas - v_dev;

  -- Por pedido: lo vendido contra lo que realmente salió del almacén.
  with ventas as (select v.order_id from public._kpi_ventas(p_desde, p_hasta) v),
  vendidas as (
    select oi.order_id, sum(oi.qty)::numeric as qty
      from public.order_items oi join ventas v on v.order_id = oi.order_id
     where oi.product_id is not null
     group by oi.order_id
  ),
  mov as (
    select m.order_id,
           coalesce(sum(-m.change) filter (where m.reason in ('surtido', 'venta') and m.change < 0), 0)::numeric as salidas,
           coalesce(sum(abs(m.change)) filter (where m.unit_cost is null), 0)::numeric as sin_costo,
           coalesce(sum(-m.change * m.unit_cost), 0) as costo   -- salida suma, regreso resta; NULL no aporta
      from public.inventory_movements m join ventas v on v.order_id = m.order_id
     where (m.reason in ('surtido', 'venta') and m.change < 0)
        or (m.reason in ('cancelacion', 'devolucion') and m.change > 0)
     group by m.order_id
  )
  select coalesce(sum(coalesce(vd.qty, 0)), 0),
         coalesce(sum(coalesce(mv.salidas, 0)), 0),
         coalesce(sum(coalesce(mv.sin_costo, 0)), 0),
         coalesce(sum(greatest(coalesce(vd.qty, 0) - coalesce(mv.salidas, 0), 0)), 0),
         coalesce(sum(coalesce(mv.costo, 0)), 0)
    into v_vendidas, v_salidas, v_sin_costo, v_sin_surtir, v_costo
    from ventas v
    left join vendidas vd on vd.order_id = v.order_id
    left join mov mv on mv.order_id = v.order_id;

  select coalesce(sum(g.monto), 0) into v_gastos
    from public.expenses g
   where g.cancelado_at is null and (p_desde is null or g.fecha >= p_desde) and (p_hasta is null or g.fecha <= p_hasta);   -- cancelados no cuentan

  select coalesce(sum(-m.change * m.unit_cost), 0),
         coalesce(sum(-m.change) filter (where m.unit_cost is null), 0)
    into v_mermas, v_merma_sin
    from public.inventory_movements m
   where m.reason = 'merma' and m.change < 0
     and (p_desde is null or m.created_at >= public._kpi_inicio(p_desde))
     and (p_hasta is null or m.created_at <  public._kpi_inicio(p_hasta + 1));

  v_ok      := v_sin_costo = 0 and v_sin_surtir = 0;
  v_ok_neta := v_ok and v_merma_sin = 0;
  v_bruta   := case when v_ok then v_netas - v_costo end;
  v_neta    := case when v_ok_neta then v_netas - v_costo - v_gastos - v_mermas end;
  -- Cobertura: unidades vendidas cuyo costo se conoce. Nunca dice 100 si no es confiable.
  v_pct := case when v_vendidas <= 0 then 100
                else floor(100 * greatest(v_vendidas - v_sin_surtir - v_sin_costo, 0) / v_vendidas)::int end;
  if not v_ok then v_pct := least(v_pct, 99); end if;

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'ventas', v_ventas,
    'devoluciones', v_dev,
    'ventas_netas', v_netas,
    'unidades_vendidas', v_vendidas,
    'unidades_sin_costo', v_sin_costo,
    'unidades_sin_surtir', v_sin_surtir,
    'cobertura_pct', v_pct,
    'costo_confiable', v_ok,
    'costo_ventas_conocido', v_costo,
    'costo_ventas', case when v_ok then v_costo end,
    'utilidad_bruta', v_bruta,
    'margen_bruto_pct', case when v_ok and v_netas > 0 then round(100 * v_bruta / v_netas, 1) end,
    'gastos', v_gastos,
    'mermas_conocidas', v_mermas,
    'merma_unidades_sin_costo', v_merma_sin,
    'utilidad_neta_confiable', v_ok_neta,
    'utilidad_neta', v_neta,
    'margen_neto_pct', case when v_ok_neta and v_netas > 0 then round(100 * v_neta / v_netas, 1) end);
end;
$function$;
