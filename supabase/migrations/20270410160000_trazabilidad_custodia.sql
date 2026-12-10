-- ============================================================================
-- TRAZABILIDAD fix: las pérdidas de custodia ya guardan su motivo en su propia tabla; no se les exige el 3er segmento.
-- hizo un movimiento y no sepan»). Antes bastaba «Mal» para regresar un pedido a preparar y un ajuste de inventario
-- quedaba como «Conteo físico · <lote>» sin decir qué pasó.
-- · ajustar_lote (ajuste y merma): el motivo lleva «tipo · lote · explicación» y la explicación tiene al menos 10 letras.
-- · regresar_a_preparar: el motivo tiene al menos 10 letras.
-- Parches en sitio (abortan si el ancla no está exactamente una vez).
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

select pg_temp._parchar('public.ajustar_lote(uuid,uuid,integer,text,text,uuid)'::regprocedure,
  '  if p_kind in (''ajuste'', ''merma'') and length(btrim(split_part(p_reason, '' · '', 3))) < 10 then',
  '  if p_kind in (''ajuste'', ''merma'') and p_reason not like ''custodia %'' and length(btrim(split_part(p_reason, '' · '', 3))) < 10 then');
