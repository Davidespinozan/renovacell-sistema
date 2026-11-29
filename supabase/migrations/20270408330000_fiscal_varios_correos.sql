-- CORREO DE FACTURACIÓN: acepta hasta 3 correos separados por coma (28 nov 2026). Solo redefine _fiscal_error.
CREATE OR REPLACE FUNCTION public._fiscal_error(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  rfc   text := upper(btrim(coalesce(p->>'rfc','')));
  razon text := btrim(coalesce(p->>'razon_social',''));
  reg   text := btrim(coalesce(p->>'regimen',''));
  cp    text := btrim(coalesce(p->>'cp',''));
  uso   text := btrim(coalesce(p->>'uso_cfdi',''));
  email text := lower(btrim(coalesce(p->>'email_facturacion','')));
begin
  if rfc = '' then return 'RFC requerido'; end if;
  if length(rfc) not in (12,13) then return 'RFC debe tener 12 (moral) o 13 (física) caracteres'; end if;
  if rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' then return 'Formato de RFC no válido'; end if;
  if razon = '' then return 'Razón social requerida'; end if;
  if reg   = '' then return 'Régimen fiscal requerido'; end if;
  if cp    = '' then return 'CP fiscal requerido'; end if;
  if cp !~ '^[0-9]{5}$' then return 'El CP debe tener 5 dígitos'; end if;
  if uso   = '' then return 'Uso de CFDI requerido'; end if;
  if email = '' then return 'Correo de facturación requerido'; end if;
  -- VARIOS CORREOS (28 nov 2026): hasta 3, separados por coma o punto y coma; cada uno debe ser válido.
  if (select count(*) from regexp_split_to_table(email, '[,;[:space:]]+') x where x <> '') > 3 then return 'Máximo 3 correos de facturación'; end if;
  if exists (select 1 from regexp_split_to_table(email, '[,;[:space:]]+') x where x <> '' and x !~ '^[^[:space:]@,;]+@[^[:space:]@,;]+\.[^[:space:]@,;]+$') then return 'Correo de facturación no válido'; end if;
  return null;
end $function$;
