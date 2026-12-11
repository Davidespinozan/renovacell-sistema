-- ============================================================================
-- REPARTIDOR DEL EQUIPO: firma y mapa (11 dic 2026, Alberto: «ando entregando yo y no salgo en ruta»; al entregar
-- «No se pudo guardar la firma» aunque tenía señal). La capacidad repartidor (20270408980000) no alcanzó a:
--  · el bucket privado «proofs» (la firma de entrega): solo dejaba subir al rol driver → el repartidor del equipo
--    entregaba sin firma;
--  · «Choferes en ruta» (choferes_en_mapa): solo listaba al rol driver;
--  · chofer_gps_reportar: solo guardaba el estado del GPS del rol driver.
-- Ahora cuentan los repartidores (_es_repartidor). En el mapa sale el repartidor del equipo solo si hoy trae entregas
-- o ubicación (para no llenar la lista con todo el equipo).
-- ============================================================================
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public.choferes_en_mapa()'::regprocedure,
  '      where p.role_id = ''driver'' and p.active and not coalesce(p.interna, false)) s), ''[]''::jsonb);',
  '      where p.active and not coalesce(p.interna, false)
        and (p.role_id = ''driver''
             or (public._es_repartidor(p.id)
                 and (exists (select 1 from public.shipments s2 where s2.driver_id = p.id
                                and (s2.status in (''despachado'',''out_for_delivery'',''incident'',''in_transit'') or (s2.status = ''delivered'' and s2.delivered_at >= v_hoy)))
                      or exists (select 1 from public.chofer_ubicaciones u2 where u2.driver_id = p.id and u2.at >= v_hoy))))) s), ''[]''::jsonb);');

select pg_temp._parchar('public.chofer_gps_reportar(text)'::regprocedure,
  '  if public.auth_role() <> ''driver'' then return ''no_aplica''; end if;',
  '  if not public._es_repartidor(auth.uid()) then return ''no_aplica''; end if;   -- chofer o repartidor del equipo');

drop policy if exists proofs_insert on storage.objects;
create policy proofs_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'proofs' and (storage.foldername(name))[1] = 'proofs' and array_length(storage.foldername(name), 1) = 1
  and (public.auth_role() = 'admin'
       or (public._es_repartidor(auth.uid()) and exists (select 1 from public.shipments s
             where s.driver_id = auth.uid() and s.status = any (array['por_despachar','despachado','out_for_delivery','incident','in_transit'])))));

drop policy if exists proofs_read on storage.objects;
create policy proofs_read on storage.objects for select to authenticated using (
  bucket_id = 'proofs' and (
    public.auth_role() = any (array['admin','billing','comm'])
    or ((storage.foldername(name))[1] = 'proofs' and (
          (public.auth_role() = any (array['warehouse','packing','driver']) and exists (select 1 from public.shipments s where s.proof_image_url = objects.name))
       or (public._es_repartidor(auth.uid()) and (owner = auth.uid() or owner_id = auth.uid()::text))))));

drop policy if exists proofs_owner_write on storage.objects;
create policy proofs_owner_write on storage.objects for update to authenticated using (
  bucket_id = 'proofs' and (public.auth_role() = 'admin'
    or (public._es_repartidor(auth.uid()) and (owner = auth.uid() or owner_id = auth.uid()::text)
        and (storage.foldername(name))[1] = 'proofs' and not exists (select 1 from public.shipments s where s.proof_image_url = objects.name))));

drop policy if exists proofs_owner_delete on storage.objects;
create policy proofs_owner_delete on storage.objects for delete to authenticated using (
  bucket_id = 'proofs' and (public.auth_role() = 'admin'
    or (public._es_repartidor(auth.uid()) and (owner = auth.uid() or owner_id = auth.uid()::text)
        and (storage.foldername(name))[1] = 'proofs' and not exists (select 1 from public.shipments s where s.proof_image_url = objects.name))));
