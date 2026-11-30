-- ============================================================================
-- DIRECCIÓN COMO ASESOR (30 nov 2026, Toño: «los que son mis clientes no les puedo contestar yo»). Si alguien de Dirección
-- entra a una conversación de WhatsApp como ASESOR asignado (seller_profile_id = él, sin «tomar»), la exclusividad lo
-- rechazaba con ATENDIDA_POR_OTRO porque para Dirección solo valía tomada_por. Ahora también contesta si es el asesor
-- asignado y nadie la tomó. Solo redefine la función del trigger.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._cc_exclusividad_canal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_canal text; v_modo_canal text; c record;
begin
  if new.actor_type not in ('admin', 'seller') then return new; end if;
  v_canal := public._cc_canal_de(new.conversation_id);
  if v_canal is null then return new; end if;   -- portal: sin cambios
  -- candado compartido: un cambio a espejo en curso se ordena con esta escritura (o ya se ve, o espera a que termine)
  if v_canal = 'whatsapp' then select modo into v_modo_canal from public.cc_wa_config where id for share;
  else select modo into v_modo_canal from public.cc_meta_config where canal = v_canal for share; end if;
  if v_canal = 'whatsapp' and v_modo_canal = 'prueba' then   -- R4-C5 · modo efectivo por contacto: fuera de la lista sigue en espejo
    v_modo_canal := public._cc_wa_modo_efectivo((public._cc_wa_contacto_de(new.conversation_id)).wa_id, true);
  end if;
  if v_modo_canal is distinct from 'activo' then
    raise exception 'CANAL_EN_ESPEJO: el canal % no está activo; no se envían respuestas', v_canal using errcode = 'check_violation';
  end if;
  select modo, seller_profile_id, tomada_por into c from public.cc_conversations where id = new.conversation_id;
  if new.actor_type = 'admin' then
    if c.modo <> 'human_active' then raise exception 'TOMA_REQUERIDA: toma la conversación antes de responder' using errcode = 'insufficient_privilege'; end if;
    -- 30 nov 2026 (Toño): Dirección que entró como ASESOR (asignada, sin «tomar») también contesta.
    if c.tomada_por is distinct from new.actor_profile_id and not (c.tomada_por is null and c.seller_profile_id = new.actor_profile_id) then raise exception 'ATENDIDA_POR_OTRO: otra persona atiende esta conversación' using errcode = 'insufficient_privilege'; end if;
  else
    if c.modo <> 'human_active' then raise exception 'ASESORIA_NO_INICIADA: modo %', c.modo using errcode = 'insufficient_privilege'; end if;
    if c.tomada_por is not null or c.seller_profile_id is distinct from new.actor_profile_id then
      raise exception 'ATENDIDA_POR_OTRO: otra persona atiende esta conversación' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$function$;
