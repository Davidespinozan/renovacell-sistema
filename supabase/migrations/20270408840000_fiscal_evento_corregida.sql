-- ============================================================================
-- CORREGIR FACTURA · TIPOS DE EVENTO (4 dic 2026, Claudia: al «Guardar corrección» sale «new row for relation
-- fiscal_document_events violates check constraint ck_fiscal_event_tipo»). corregir_solicitud_cfdi (20270408820000 y
-- 20270408830000) anota en el historial fiscal los eventos 'solicitud_corregida' (corrección antes de timbrar) y
-- 'corregida' (la solicitud fallida que se volvió a pedir), que la lista de ck_fiscal_event_tipo (20261016120100) no
-- incluía. Se amplía la lista; ningún evento existente cambia. Rollback: la lista de 20261016120100 (solo si no hay filas
-- con los dos tipos nuevos).
-- ============================================================================
alter table public.fiscal_document_events drop constraint ck_fiscal_event_tipo;
alter table public.fiscal_document_events
  add constraint ck_fiscal_event_tipo check (event in
    ('solicitud','solicitud_actualizada','descarte','claim','timbre','fallo',
     'incierto','conciliacion','cancelacion',
     'solicitud_corregida','corregida'));   -- CORREGIR Y VOLVER A TIMBRAR

do $t$ begin
  if position('corregida' in pg_get_constraintdef((select oid from pg_constraint where conname = 'ck_fiscal_event_tipo'
                                                     and conrelid = 'public.fiscal_document_events'::regclass))) = 0 then
    raise exception 'FISCAL-EVENTO-CORREGIDA: no quedó aplicada'; end if;
end $t$;
