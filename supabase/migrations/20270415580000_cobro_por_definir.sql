-- POR DEFINIR (19 dic 2026, Roberto vía David): al levantar un pedido que se paga al recibir, el cliente dice una forma
-- («voy a pagar con efectivo, transferencia, tarjeta…») y en la puerta paga con otra, o parte y parte (p. ej. $3,500 en
-- efectivo y $100 por transferencia). «Paga al recibir» exigía anotar con qué (efectivo, terminal o transferencia) y el
-- repartidor veía «cobrar en efectivo» y no sabía si podía registrar otra cosa. Ahora también se acepta «por_definir».
-- El cobro en la puerta (registrar_cobro_entrega) ya aceptaba cualquier forma y cualquier parte del saldo: no cambia.
-- Solo cambia la lista de valores que _venta_aplicar_cobro guarda en shipping_meta.cobro_al_recibir.
-- Rollback: la misma llamada con las listas al revés.
create or replace function pg_temp._parchar(p_fn regprocedure, p_ancla text, p_nuevo text) returns void
language plpgsql as $$
declare d text; n int;
begin
  d := pg_get_functiondef(p_fn);
  n := (length(d) - length(replace(d, p_ancla, ''))) / length(p_ancla);
  if n <> 1 then raise exception '%: ancla encontrada % veces', p_fn, n; end if;
  execute replace(d, p_ancla, p_nuevo);
end $$;

select pg_temp._parchar('public._venta_aplicar_cobro(uuid,jsonb,uuid)'::regprocedure,
  'coalesce(p_cobro ->> ''con'', '''') in (''efectivo'', ''tarjeta'', ''transferencia'')',
  'coalesce(p_cobro ->> ''con'', '''') in (''efectivo'', ''tarjeta'', ''transferencia'', ''por_definir'')');

drop function pg_temp._parchar(regprocedure, text, text);
