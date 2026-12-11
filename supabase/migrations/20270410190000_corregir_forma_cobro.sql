-- ============================================================================
-- CORREGIR FORMA DE PAGO DE UN COBRO (10 dic 2026, David: «si quieren corregir primero de la venta en el sistema y que
-- por consecuencia se cambien los datos de la factura previo a timbrarla»).
-- El libro de dinero es de solo agregar: no se edita el cobro. Se hace en UNA operación:
--   1) reversa del cobro equivocado (salida con reversal_of, nota «Corrección de forma de pago: …»),
--   2) el mismo monto, misma fecha de pago, con la forma correcta (nota «Corrige el cobro …: motivo»).
-- El saldo del pedido no cambia. La factura pendiente sin timbrar deja de tener forma fija y toma la de los cobros
-- (cfdi_preparar: forma_pago null = se toma de los cobros), así que sale con la forma corregida. Una factura ya timbrada
-- no cambia: hay que cancelarla y volver a facturar.
-- Quién: quien puede cobrar ese pedido (_venta_puede_cobrar: Dirección, Facturación o su vendedora). Motivo obligatorio.
-- ============================================================================

alter table public.money_operations drop constraint if exists money_operations_kind_check;
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.money_operations'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%reporte_pago%' loop
    execute format('alter table public.money_operations drop constraint %I', c);
  end loop;
end $$;
alter table public.money_operations add constraint money_operations_kind_check check (kind = any (array[
  'reporte_pago','revision_pago','cobro','reembolso_autorizado','reembolso_pagado','credito_autorizado','credito_revocado',
  'reversa_asiento','corte_caja','anulacion_corte','venta_pos','correccion_forma_cobro']));

create or replace function public.corregir_forma_cobro(p_op_id uuid, p_entry_id uuid, p_cobro jsonb, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = public
as $function$
declare
  v_req jsonb; v_prev jsonb; e public.payment_entries; v_forma text; v_canal text; v_tipo text; v_cuenta uuid; v_ref text;
  v_evid text; v_rev uuid; v_new uuid; v_estado text; v_motivo text := nullif(btrim(left(coalesce(p_motivo, ''), 300)), '');
  v_antes text; v_despues text; v_canal_ant text; v_tipo_ant text; v_docs int := 0; v_timbrada boolean; v_partes boolean;
  v_trusted text := coalesce(current_setting('app.trusted', true), ''); d record;
  NOMBRE constant jsonb := '{"efectivo":"Efectivo","transferencia":"Transferencia","tarjeta":"Tarjeta","otro":"Otro","stripe":"Tarjeta en línea"}';
begin
  v_req := jsonb_build_object('entry', p_entry_id, 'cobro', p_cobro, 'motivo', v_motivo);
  v_prev := public._w2_op_begin(p_op_id, 'correccion_forma_cobro', v_req);
  if v_prev is not null then return v_prev; end if;

  select * into e from public.payment_entries where id = p_entry_id;
  if not found then raise exception 'COBRO_INEXISTENTE: ese cobro no existe'; end if;
  if not public._venta_puede_cobrar(e.order_id) then
    raise exception 'NO_AUTORIZADO: solo Dirección, Facturación o la vendedora del pedido corrigen un cobro' using errcode = 'insufficient_privilege';
  end if;
  if v_motivo is null or length(v_motivo) < 10 then
    raise exception 'MOTIVO_REQUERIDO: explica qué pasó (al menos 10 letras), por ejemplo «se capturó tarjeta y pagó por transferencia»';
  end if;
  if e.direction <> 'in' or e.reversal_of is not null or e.refund_id is not null then
    raise exception 'COBRO_NO_CORREGIBLE: solo se corrige un cobro (no una devolución ni una reversa)';
  end if;
  if exists (select 1 from public.payment_entries x where x.reversal_of = e.id) then
    raise exception 'COBRO_YA_CORREGIDO: ese cobro ya se corrigió o se reversó; corrige el que lo reemplazó';
  end if;
  if e.method = 'stripe' or exists (select 1 from public.card_payment_attempts a where a.cs_payment_id is not null and a.cs_payment_id = e.external_ref) then
    raise exception 'COBRO_EN_LINEA: ese cobro lo registró el banco (pago en línea); su forma no se cambia';
  end if;

  if p_cobro is null or jsonb_typeof(p_cobro) <> 'object' then raise exception 'FORMA_PAGO_REQUERIDA: elige cómo pagó el cliente'; end if;
  v_forma := p_cobro ->> 'forma';
  if v_forma is null or v_forma not in ('efectivo', 'transferencia', 'tarjeta') then
    raise exception 'FORMA_PAGO_REQUERIDA: elige efectivo, transferencia o tarjeta';
  end if;
  v_cuenta := nullif(p_cobro ->> 'cuenta', '')::uuid;
  if v_cuenta is not null and not exists (select 1 from public.company_bank_accounts where id = v_cuenta and active) then
    raise exception 'CUENTA_INVALIDA: la cuenta bancaria no existe o está inactiva';
  end if;
  v_canal := nullif(btrim(left(coalesce(p_cobro ->> 'canal', ''), 30)), '');
  if v_canal is not null and v_canal not in ('caja', 'clip', 'terminal', 'link', 'link_clip', 'transferencia') then
    raise exception 'CANAL_INVALIDO';
  end if;
  if v_forma = 'efectivo' then v_canal := 'caja'; v_cuenta := null; end if;
  if v_forma = 'transferencia' then v_canal := null; end if;
  v_tipo := case when v_forma = 'tarjeta' and coalesce(p_cobro ->> 'tipo_tarjeta', '') in ('credito', 'debito') then p_cobro ->> 'tipo_tarjeta' end;
  v_evid := concat_ws(';', 'canal=' || v_canal, 'tarjeta=' || v_tipo, 'corrige=' || e.id);

  v_canal_ant := substring(coalesce(e.evidence_ref, '') from 'canal=([a-z_]+)');
  v_tipo_ant := substring(coalesce(e.evidence_ref, '') from 'tarjeta=(credito|debito)');
  if e.method = v_forma and coalesce(v_canal_ant, '') = coalesce(v_canal, '') and coalesce(v_tipo_ant, '') = coalesce(v_tipo, '')
     and coalesce(e.bank_account_id::text, '') = coalesce(v_cuenta::text, '') then
    raise exception 'SIN_CAMBIO: el cobro ya tiene esa forma de pago';
  end if;

  -- Referencia: la nueva si la dan; si no, la original salvo que choque con el índice único de tarjeta.
  v_ref := nullif(btrim(left(coalesce(p_cobro ->> 'referencia', ''), 200)), '');
  if v_ref is null and v_forma <> 'tarjeta' then v_ref := e.external_ref; end if;
  if v_forma = 'tarjeta' and v_ref is not null then perform public._w2_referencia_libre(v_ref); end if;

  perform 1 from public.orders where id = e.order_id for update;
  v_antes := coalesce(NOMBRE ->> e.method, e.method) || coalesce(case v_tipo_ant when 'credito' then ' de crédito' when 'debito' then ' de débito' end, '');
  v_despues := coalesce(NOMBRE ->> v_forma, v_forma) || coalesce(case v_tipo when 'credito' then ' de crédito' when 'debito' then ' de débito' end, '');

  v_rev := public._w2_asiento(p_op_id, e.order_id, 'out', e.method, e.amount, public.hoy_local(), null, null, null,
             e.bank_account_id, null, e.id, left('Corrección de forma de pago (' || v_antes || ' → ' || v_despues || '): ' || v_motivo, 400));
  v_new := public._w2_asiento(gen_random_uuid(), e.order_id, 'in', v_forma, e.amount, e.value_date, null, null, v_ref,
             v_cuenta, v_evid, null, left('Corrige el cobro ' || v_antes || ' del ' || to_char(e.value_date, 'DD/MM/YYYY') || ': ' || v_motivo, 400));
  v_estado := public._w2_recalc_payment_status(e.order_id);

  -- La factura sin timbrar sigue a los cobros: se le quita la forma fija (null = la de los cobros).
  perform set_config('app.trusted', 'on', true);
  for d in select id, status, forma_pago from public.fiscal_documents
            where order_id = e.order_id and kind = 'ingreso' and parte is null and status in ('pendiente', 'fallido') loop
    if d.forma_pago is not null then
      update public.fiscal_documents set forma_pago = null where id = d.id;
    end if;
    insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role, op_id)
    values (d.id, d.status, d.status, 'solicitud_corregida', 'Se corrigió la forma de pago del cobro (' || v_antes || ' → ' || v_despues || '): ' || v_motivo,
            jsonb_build_object('cobro', e.id, 'antes', d.forma_pago, 'despues', 'de los cobros'), auth.uid(), coalesce(public.auth_role(), ''), p_op_id);
    v_docs := v_docs + 1;
  end loop;
  perform set_config('app.trusted', v_trusted, true);
  if v_docs > 0 then perform public._w3_proyectar(e.order_id); end if;
  v_timbrada := exists (select 1 from public.fiscal_documents f where f.order_id = e.order_id and f.kind = 'ingreso' and f.status in ('timbrado', 'en_proceso', 'incierto'));
  v_partes := exists (select 1 from public.fiscal_documents f where f.order_id = e.order_id and f.kind = 'ingreso' and f.parte is not null and f.status in ('pendiente', 'fallido'));

  begin
    perform public.log_audit('Forma de pago del cobro corregida', 'order:' || e.order_id,
      jsonb_build_object('cobro', e.id, 'antes', v_antes, 'despues', v_despues, 'monto', e.amount, 'motivo', v_motivo)::text, 'Dinero');
  exception when others then null;
  end;

  return public._w2_op_finish(p_op_id, 'correccion_forma_cobro', v_req,
    jsonb_build_object('status', 'applied', 'reversa', v_rev, 'entry_id', v_new, 'payment_status', v_estado,
                       'antes', v_antes, 'despues', v_despues, 'facturas_actualizadas', v_docs,
                       'factura_timbrada', v_timbrada, 'factura_en_partes', v_partes));
end;
$function$;

revoke all on function public.corregir_forma_cobro(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.corregir_forma_cobro(uuid, uuid, jsonb, text) to authenticated;
