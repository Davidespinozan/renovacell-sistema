-- ============================================================================
-- AVISOS AUTOMÁTICOS EN LA CONVERSACIÓN (2 dic 2026, dueño: «¿por qué no puedo leer toda la conversación? solo veo a
-- partir del gracias»). Caso: Juliana Pucciarelli contestó «Gracias» a los avisos «Pedido recibido» y «Pago confirmado»
-- que el sistema le mandó por WhatsApp; esos avisos no están en cc_messages y el hilo parecía empezar de la nada.
--   · cc_avisos_conversacion(p_conv): los avisos de WhatsApp enviados a esa persona (por su número de WhatsApp o por su
--     ficha de cliente; el número se compara por sus últimos 10 dígitos: el aviso guarda 5531521922 y WhatsApp 521…), para que el personal los vea en el hilo en su lugar por fecha. Solo lectura; misma regla de
--     acceso que la conversación (_cc_puede_ver_conv).
-- Solo función. Rollback: drop function cc_avisos_conversacion(uuid).
-- ============================================================================
create or replace function public.cc_avisos_conversacion(p_conv uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare c record; v_wa text[];
begin
  if auth.uid() is null or not public._cc_puede_ver_conv(p_conv) then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  select id, visitor_id, customer_id into c from public.cc_conversations where id = p_conv;
  if not found then return '[]'::jsonb; end if;
  select coalesce(array_agg(right(regexp_replace(w.wa_id, '\D', '', 'g'), 10)), '{}') into v_wa from public.cc_wa_contactos w where c.visitor_id is not null and w.visitor_id = c.visitor_id;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'titulo', a.titulo, 'plantilla', a.plantilla, 'created_at', coalesce(a.enviado_at, a.created_at)) order by coalesce(a.enviado_at, a.created_at))
      from (select * from public.cc_wa_avisos a
             where a.estado = 'enviado'
               and coalesce(a.enviado_at, a.created_at) > now() - interval '120 days'
               and ((cardinality(v_wa) > 0 and right(regexp_replace(coalesce(a.destino, ''), '\D', '', 'g'), 10) = any (v_wa))
                    or (c.customer_id is not null and a.customer_id = c.customer_id))
             order by coalesce(a.enviado_at, a.created_at) desc limit 60) a
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.cc_avisos_conversacion(uuid) from public, anon;
grant execute on function public.cc_avisos_conversacion(uuid) to authenticated;
