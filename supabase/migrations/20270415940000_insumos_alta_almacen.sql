-- ALTA DE INSUMOS TAMBIÉN DE ALMACÉN (28 dic 2026, David: «y si quiero que Alberto pueda darlos de alta también»).
-- El catálogo de insumos de empaque se abrió hace horas solo para Dirección; Alberto es quien ve llegar una caja nueva,
-- así que ahora también da de alta y edita (igual que ya administra el catálogo de empaques con medidas desde octubre).
-- Lo que NO se abre: el gasto del mes de cinta, emplaye y burbuja sigue siendo de Dirección, porque los gastos los
-- captura Dirección (decisión del mismo día, migración 20270415880000).
do $$
declare v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'insumo_guardar';
  if v_src is null then raise exception 'FALTA insumo_guardar'; end if;
  if position('warehouse' in v_src) > 0 then return; end if;   -- ya aplicada
  v_new := replace(v_src,
    'if auth.uid() is null or public.auth_role() <> ''admin'' then
    raise exception ''NO_AUTORIZADO: los insumos los administra Dirección'' using errcode = ''insufficient_privilege'';',
    'if auth.uid() is null or public.auth_role() not in (''admin'', ''warehouse'') then
    raise exception ''NO_AUTORIZADO: el catálogo de insumos lo administran Dirección y Almacén'' using errcode = ''insufficient_privilege'';');
  if v_new = v_src then raise exception 'insumo_guardar cambió: no se pudo abrir a Almacén'; end if;
  -- la bitácora deja de decir siempre "Dirección"
  v_new := replace(v_new,
    'perform public.log_audit(''Insumo de empaque guardado'', r.nombre, left(p::text, 500), ''Dirección'');',
    'perform public.log_audit(''Insumo de empaque guardado'', r.nombre, left(p::text, 500), case when public.auth_role() = ''admin'' then ''Dirección'' else ''Almacén'' end);');
  execute v_new;
end $$;

do $post$ begin
  if position('warehouse' in (select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                               where n.nspname = 'public' and p.proname = 'insumo_guardar')) = 0 then
    raise exception 'INSUMOS: Almacén no quedó autorizado';
  end if;
end $post$;
