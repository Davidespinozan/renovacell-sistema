-- ============================================================================
-- LO LLEVO YO · CON HORA (7 dic 2026, Alejandra: «¿puedo indicar para qué hora necesito el paquete? Para que Almacén
-- sepa a qué hora bajaré por él»). La elección trae lleva_asesor_hora 'HH:MM' (opcional) y la entrega la guarda en
-- lleva_asesor.hora. Parche en sitio de _entrega_normalizar (versión de 20270408940000); aborta si el ancla no está
-- una sola vez. Rollback: volver a aplicar 20270408940000.
-- ============================================================================
do $$
declare v_sig regprocedure; d text;
  ancla text := 'jsonb_build_object(''id'', auth.uid(), ''nombre'', (select p.full_name from public.profiles p where p.id = auth.uid()))';
  n int;
begin
  select p.oid::regprocedure into v_sig from pg_proc p where p.proname = '_entrega_normalizar' and p.pronamespace = 'public'::regnamespace;
  d := pg_get_functiondef(v_sig);
  n := (length(d) - length(replace(d, ancla, ''))) / length(ancla);
  if n <> 1 then raise exception '_entrega_normalizar: ancla encontrada % veces (se esperaba 1)', n; end if;
  d := replace(d, ancla, ancla || ' || case when coalesce(p_eleccion ->> ''lleva_asesor_hora'', '''') ~ ''^([01]\d|2[0-3]):[0-5]\d$'' then jsonb_build_object(''hora'', p_eleccion ->> ''lleva_asesor_hora'') else ''{}''::jsonb end');
  execute d;
end $$;
