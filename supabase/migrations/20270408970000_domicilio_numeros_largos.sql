-- ============================================================================
-- 8 dic 2026 · Alejandra: «Domicilio: interior_number demasiado largo… ¿nos puedes dar chance de escribir más?».
-- Número exterior e interior pasan de 20 a 80 caracteres (p. ej. «Torre B, Depto 1204, Piso 12»). Parche en sitio
-- de _c360_ubic_validar; aborta si el ancla no está una sola vez. Rollback: volver a poner 20.
-- ============================================================================
do $$
declare d text; n int;
  a text := 'when ''exterior_number'' then 20 when ''interior_number'' then 20';
begin
  d := pg_get_functiondef('public._c360_ubic_validar'::regproc);
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception '_c360_ubic_validar: ancla encontrada % veces', n; end if;
  execute replace(d, a, 'when ''exterior_number'' then 80 when ''interior_number'' then 80');
end $$;
