-- LIMPIEZA · 4 avisos «Por caducar: PRUEBAS (PRUEBAS)» del lote de prueba del 15 dic (el producto se llamaba PRUEBAS antes
-- de renombrarse a PRUEBAPRUEBA, por eso no cayeron en limpia_prueba_15dic.sql). Mismo respaldo: purga_20261216.filas.
begin;
set local lock_timeout = '5s';
do $$
declare v_n int;
begin
  create temp table _av on commit drop as
    select n.id from public.notifications n
     where n.id in ('962f0da7-a7e2-4c8f-9c87-f661241a64ac', 'a60d0744-c0c4-4c5a-bd03-1ea55ae812ae', 'c56e4bbe-244b-4853-bdaa-2351b54fa06e', '24f201c3-2dd9-494e-8aaf-30537a992c7e')
       and n.body like 'Por caducar: PRUEBAS (PRUEBAS)%';
  select count(*) into v_n from _av;
  if v_n <> 4 then raise exception 'LIMPIA3_ABORT: se esperaban 4 avisos y hay %', v_n; end if;
  insert into purga_20261216.filas (tabla, fila) select 'notification_reads', to_jsonb(t) from public.notification_reads t where t.notification_id in (select id from _av);
  insert into purga_20261216.filas (tabla, fila) select 'notifications', to_jsonb(t) from public.notifications t where t.id in (select id from _av);
  delete from public.notification_reads where notification_id in (select id from _av);
  delete from public.notifications where id in (select id from _av);
  if exists (select 1 from public.notifications where body like 'Por caducar: PRUEBAS (PRUEBAS)%' or body ilike '%PRUEBAPRUEBA%') then raise exception 'LIMPIA3_ABORT: quedan avisos del lote de prueba'; end if;
end $$;
commit;
