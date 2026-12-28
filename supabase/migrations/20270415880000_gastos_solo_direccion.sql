-- ============================================================================
-- LOS GASTOS LOS CAPTURA DIRECCIÓN (28 dic 2026, David: «quitar los gastos dentro de repartidores y que todos los
-- gastos los capture Dirección»).
--
-- Hasta hoy registraban gastos de ruta admin, warehouse, packing y driver; el chofer tenía «Registrar gasolina» en
-- «Mis entregas» y solo podía ponerlos a su nombre. En producción los capturaron únicamente Dirección (Claudia, 3) y
-- un chofer (Manuel Octavio, 3, el último el 26 de diciembre): Almacén y Empaque nunca registraron ninguno, así que
-- cerrarlo a Dirección no le quita nada a nadie más que al chofer, que es justo lo pedido.
--
-- Qué NO cambia: todos siguen VIENDO los gastos (`gastos_envio_lista`) y lo ya registrado se queda como está. Lo que
-- se cierra es capturar y cancelar. El rechazo dice a quién pedirlo, para que nadie se quede adivinando.
-- ============================================================================
do $$
declare v_src text; v_new text;
begin
  -- 1) Registrar: solo Dirección.
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'gasto_envio_registrar';
  if v_src is null then raise exception 'FALTA gasto_envio_registrar'; end if;
  if position('GASTOS_SOLO_DIRECCION' in v_src) = 0 then
    v_new := replace(v_src,
      'if auth.uid() is null or v_rol not in (''admin'', ''warehouse'', ''packing'', ''driver'') then raise exception ''NO_AUTORIZADO'' using errcode = ''insufficient_privilege''; end if;',
      'if auth.uid() is null or v_rol <> ''admin'' then' || E'\n' ||
      '    raise exception ''GASTOS_SOLO_DIRECCION: los gastos los captura Dirección; pásale el ticket o la nota'' using errcode = ''insufficient_privilege'';' || E'\n' ||
      '  end if;');
    if v_new = v_src then raise exception 'gasto_envio_registrar cambió: no se pudo cerrar a Dirección'; end if;
    -- La rama del chofer ya no puede ocurrir, pero se deja: si mañana se vuelve a abrir, sigue siendo cierta.
    execute v_new;
  end if;

  -- 2) Cancelar un gasto: también solo Dirección (si solo ella captura, solo ella corrige).
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'gasto_envio_cancelar';
  if v_src is null then raise exception 'FALTA gasto_envio_cancelar'; end if;
  if position('GASTOS_SOLO_DIRECCION' in v_src) = 0 then
    v_new := replace(v_src,
      'if auth.uid() is null or public.auth_role() not in (''admin'', ''warehouse'', ''packing'') then raise exception ''NO_AUTORIZADO'' using errcode = ''insufficient_privilege''; end if;',
      'if auth.uid() is null or public.auth_role() <> ''admin'' then' || E'\n' ||
      '    raise exception ''GASTOS_SOLO_DIRECCION: los gastos los maneja Dirección'' using errcode = ''insufficient_privilege'';' || E'\n' ||
      '  end if;');
    if v_new = v_src then raise exception 'gasto_envio_cancelar cambió: no se pudo cerrar a Dirección'; end if;
    execute v_new;
  end if;
end $$;
