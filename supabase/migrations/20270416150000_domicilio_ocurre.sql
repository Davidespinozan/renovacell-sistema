-- OCURRE EN LOS DOMICILIOS DEL CLIENTE (28 dic 2026, Claudia: «indica casa, oficina, almacén; puedes agregar ocurre DHL y
-- ocurre Estafeta»). Dos tipos nuevos de domicilio; al guardarlos, las referencias llevan «OCURRE DHL/ESTAFETA · recoge en
-- sucursal» para que el pedido y la guía lo traten como Ocurre.
alter table public.doctor_locations drop constraint if exists ck_dl_tipo;
alter table public.doctor_locations add constraint ck_dl_tipo check (tipo is null or tipo in ('CONSULTORIO', 'CLINICA_HOSPITAL', 'CASA', 'OFICINA', 'ALMACEN', 'OCURRE_DHL', 'OCURRE_ESTAFETA', 'OTRO'));

CREATE OR REPLACE FUNCTION public._c360_ubic_validar(d jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare t text := upper(btrim(coalesce(d ->> 'tipo', ''))); o jsonb;
  f text; lim int;
begin
  if d is null or jsonb_typeof(d) <> 'object' then raise exception 'DOMICILIO_INVALIDO' using errcode = 'check_violation'; end if;
  if t not in ('CONSULTORIO', 'CLINICA_HOSPITAL', 'CASA', 'OFICINA', 'ALMACEN', 'OCURRE_DHL', 'OCURRE_ESTAFETA', 'OTRO') then raise exception 'DOMICILIO_INVALIDO: tipo' using errcode = 'check_violation'; end if;
  o := jsonb_build_object('tipo', t);
  foreach f in array array['name', 'line1', 'exterior_number', 'interior_number', 'neighborhood', 'postal_code', 'municipio', 'city', 'state', 'country', 'reference_notes', 'contact_name', 'contact_phone'] loop
    lim := case f when 'reference_notes' then 500 when 'line1' then 200 when 'exterior_number' then 80 when 'interior_number' then 80 when 'postal_code' then 5 when 'contact_phone' then 30 when 'state' then 80 else 120 end;
    if length(btrim(coalesce(d ->> f, ''))) > lim then raise exception 'DOMICILIO_INVALIDO: % demasiado largo', f using errcode = 'check_violation'; end if;
    o := o || jsonb_build_object(f, nullif(btrim(coalesce(d ->> f, '')), ''));
  end loop;
  if o ->> 'name' is null then   -- sin nombre no se rechaza: toma el de su tipo
    o := o || jsonb_build_object('name', case t when 'CONSULTORIO' then 'Consultorio' when 'CLINICA_HOSPITAL' then 'Clínica / hospital' when 'CASA' then 'Casa' when 'OFICINA' then 'Oficina' when 'ALMACEN' then 'Almacén' when 'OCURRE_DHL' then 'Ocurre DHL' when 'OCURRE_ESTAFETA' then 'Ocurre Estafeta' else 'Principal' end);
  end if;
  -- OCURRE (28 dic 2026, Claudia): el domicilio es la sucursal de la paquetería; las referencias lo dicen para que el pedido
  -- y la guía lo traten como Ocurre (detectarOcurre lee «OCURRE DHL» / «OCURRE ESTAFETA»), venga de donde venga el pedido.
  if t in ('OCURRE_DHL', 'OCURRE_ESTAFETA') and upper(coalesce(o ->> 'reference_notes', '')) !~ 'OCURRE' then
    o := o || jsonb_build_object('reference_notes', left(case t when 'OCURRE_DHL' then 'OCURRE DHL' else 'OCURRE ESTAFETA' end || ' · recoge en sucursal'
           || coalesce(' · ' || (o ->> 'reference_notes'), ''), 500));
  end if;
  if coalesce(length(o ->> 'line1'), 0) < 3 then raise exception 'DOMICILIO_INVALIDO: calle requerida' using errcode = 'check_violation'; end if;
  if coalesce(o ->> 'postal_code', '') !~ '^[0-9]{5}$' then raise exception 'DOMICILIO_INVALIDO: el CP debe tener 5 dígitos' using errcode = 'check_violation'; end if;
  if o ->> 'city' is null or o ->> 'state' is null then raise exception 'DOMICILIO_INVALIDO: ciudad y estado requeridos' using errcode = 'check_violation'; end if;
  return o;
end;
$function$;
