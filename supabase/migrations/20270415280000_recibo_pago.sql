-- RECIBO DE PAGO (16 dic 2026, David · auditoría del portal del doctor): el correo «Recibimos tu pago» ahora es un recibo:
-- autorización del banco y referencia (pagos con tarjeta en línea) y lo que falta por pagar del pedido.
-- Solo el correo (Toño, 4 dic: «Confirmamos el pago» ya NO sale por WhatsApp; no se toca).
create or replace function public._comm_tr_payment_entries()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_aut text; v_saldo numeric;
begin
  -- Una reversa corrige el libro; no es un hecho que se le anuncie al cliente.
  if new.reversal_of is not null or new.order_id is null then return new; end if;
  if new.direction = 'in' then
    -- Venta de mostrador (W1 venta_pos): el cliente ya se llevó el producto; su comprobante es el recibo de caja.
    if exists (select 1 from public.inventory_operations w where w.op_id = new.order_id and w.kind = 'venta_pos') then return new; end if;
    if new.method = 'tarjeta' and new.external_ref is not null then
      select cs_approval_code into v_aut from public.card_payment_attempts where cs_payment_id = new.external_ref limit 1;
    end if;
    begin select saldo into v_saldo from public.v_order_money where order_id = new.order_id; exception when others then v_saldo := null; end;
    perform public._comm_encolar('pago_recibido:' || new.id, 'pago_recibido', new.order_id,
      jsonb_strip_nulls(jsonb_build_object('monto', new.amount, 'metodo', new.method, 'fecha', new.created_at,
        'autorizacion', v_aut, 'referencia', case when v_aut is not null then new.external_ref end,
        'saldo', v_saldo)));
  elsif new.direction = 'out' then
    perform public._comm_encolar('reembolso_realizado:' || new.id, 'reembolso_realizado', new.order_id,
      jsonb_build_object('monto', new.amount, 'metodo', new.method));
  end if;
  return new;
end;
$$;

-- TRANSFERENCIA RECHAZADA → correo al doctor con el motivo (antes el aviso desaparecía en silencio).
alter table public.comm_outbox drop constraint if exists ck_comm_plantilla;
alter table public.comm_outbox add constraint ck_comm_plantilla check (plantilla = any (array[
  'pedido_recibido','pago_recibido','pedido_enviado','pedido_entregado','pedido_cancelado','reembolso_realizado',
  'registro_recibido','cuenta_verificada','verificacion_rechazada','promocion','cotizacion','difusion','link_pago',
  'pago_rechazado']));

create or replace function public._comm_tr_payment_claims()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'rechazado' and old.status is distinct from 'rechazado' then
    perform public._comm_encolar('pago_rechazado:' || new.id, 'pago_rechazado', new.order_id,
      jsonb_strip_nulls(jsonb_build_object('monto', new.amount_declared, 'motivo', nullif(btrim(coalesce(new.reject_reason, '')), ''))));
  end if;
  return new;
end $$;
drop trigger if exists trg_comm_payment_claims on public.payment_claims;
create trigger trg_comm_payment_claims after update of status on public.payment_claims
  for each row execute function public._comm_tr_payment_claims();
