-- EL CLIENTE SE TIMBRA SU FACTURA (16 dic 2026, David: «no nomás pedir factura, se tiene que poder autofacturar»).
--
-- La Edge `autofactura` ya timbra en el momento cuando el cliente la genera con su compra pagada. Falta el otro caso: la
-- dejó PEDIDA antes de pagar (al comprar en el portal con «Solicitar factura», o desde el QR de su recibo) y el pago se
-- confirma después. Cada 10 minutos este cron dispara la Edge, que timbra esas solicitudes UNA sola vez cada una.
--
-- Solo entran las solicitudes que pidió el CLIENTE (actor_role = 'cliente_qr': las registra la Edge con la llave de su
-- compra). Las que captura el personal siguen como hasta hoy: las timbra el personal con su clic.
-- No cambia ninguna regla fiscal ni ninguna orden: reclamar_cfdi / registrar_resultado_cfdi ya aceptaban al servidor.
--
-- El cron (dueño de la base) solo dispara; la Edge decide. Si no hay nada que timbrar, ni siquiera la llama.
create or replace function public._autofactura_despachar()
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_url text; v_secreto text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secreto from vault.decrypted_secrets where name = 'comm_cron_secret';
  if v_url is null or v_secreto is null then return; end if;
  if not exists (select 1 from public.fiscal_documents d join public.orders o on o.id = d.order_id
                  where d.kind = 'ingreso' and d.status = 'pendiente' and d.parte is null and d.actor_role = 'cliente_qr'
                    and d.created_at > now() - interval '62 days'
                    and o.payment_status = 'paid' and o.status <> 'cancelled') then return; end if;
  perform net.http_post(url := rtrim(v_url, '/') || '/functions/v1/autofactura',
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secreto),
                        body := jsonb_build_object('accion', 'barrido'), timeout_milliseconds := 140000);
end;
$function$;
revoke all on function public._autofactura_despachar() from public, anon, authenticated;

select cron.schedule('renovacell-autofactura', '*/10 * * * *', 'select public._autofactura_despachar()');
