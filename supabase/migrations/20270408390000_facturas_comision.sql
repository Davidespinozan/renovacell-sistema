-- ============================================================================
-- FACTURAS DE COMISIÓN (30 nov 2026, dueño: «los que facturan son los empleados a Renovacell; le cobran como si fuera
-- un servicio extra»). Cada vendedor sube el CFDI (XML y, si quiere, PDF) de su comisión del mes —o Dirección lo sube por
-- él—; Dirección lo revisa contra la comisión calculada, lo rechaza con motivo o lo paga (fecha, forma y cuenta). Al
-- pagar queda un gasto «Comisiones» (cuenta en el estado de resultados). Retenciones de ISR/IVA se guardan tal cual vienen
-- en el XML (enterarlas al SAT es de Tesorería/impuestos, fuera de esto).
-- Solo objetos NUEVOS (tabla, bucket, políticas, funciones): no toca tablas existentes.
-- Rollback: drop function comision_factura_*; drop table comision_facturas; políticas y bucket 'comisiones'.
-- ============================================================================
create table public.comision_facturas (
  id uuid primary key default gen_random_uuid(),
  vendedor_id uuid not null references public.profiles(id),
  mes date not null check (mes = date_trunc('month', mes)::date),
  comision_calculada numeric(12,2) check (comision_calculada is null or comision_calculada >= 0),
  uuid_cfdi text check (uuid_cfdi is null or uuid_cfdi ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  rfc_emisor text, nombre_emisor text, rfc_receptor text, nombre_receptor text, folio text, fecha_factura date,
  subtotal numeric(12,2) not null check (subtotal >= 0),
  iva numeric(12,2) not null default 0 check (iva >= 0),
  ret_isr numeric(12,2) not null default 0 check (ret_isr >= 0),
  ret_iva numeric(12,2) not null default 0 check (ret_iva >= 0),
  total numeric(12,2) not null check (total >= 0),
  xml_path text, pdf_path text,
  estado text not null default 'recibida' check (estado in ('recibida', 'pagada', 'rechazada')),
  motivo_rechazo text,
  pagada_el date, pagado_con text check (pagado_con is null or pagado_con in ('efectivo', 'tarjeta', 'transferencia')),
  cuenta_id uuid references public.company_bank_accounts(id),
  expense_id uuid references public.expenses(id),
  subida_por uuid references public.profiles(id), revisada_por uuid references public.profiles(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index uq_comision_factura_viva on public.comision_facturas (vendedor_id, mes) where estado <> 'rechazada';
create unique index uq_comision_factura_uuid on public.comision_facturas (upper(uuid_cfdi)) where uuid_cfdi is not null and estado <> 'rechazada';
alter table public.comision_facturas enable row level security;
create policy comision_facturas_leer on public.comision_facturas for select to authenticated
  using (vendedor_id = auth.uid() or public.auth_role() in ('admin', 'billing'));
revoke insert, update, delete on public.comision_facturas from authenticated, anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comisiones', 'comisiones', false, 5242880, array['application/pdf', 'text/xml', 'application/xml'])
on conflict (id) do nothing;
create policy comisiones_archivos_leer on storage.objects for select to authenticated
  using (bucket_id = 'comisiones' and (split_part(name, '/', 1) = auth.uid()::text or public.auth_role() in ('admin', 'billing')));
create policy comisiones_archivos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'comisiones' and split_part(name, '/', 1) = auth.uid()::text);

-- Subir (o reemplazar una rechazada): el vendedor la suya; Dirección/Facturación la de cualquiera.
create or replace function public.comision_factura_subir(p_vendedor uuid, p_mes date, p_datos jsonb, p_comision numeric default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_mes date := date_trunc('month', p_mes)::date; v_id uuid; v_p public.profiles; d jsonb := coalesce(p_datos, '{}'::jsonb);
  v_xml text := nullif(btrim(d ->> 'xml_path'), ''); v_pdf text := nullif(btrim(d ->> 'pdf_path'), ''); v_uuid text := nullif(btrim(d ->> 'uuid'), '');
begin
  if auth.uid() is null then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if not (public.auth_role() in ('admin', 'billing') or p_vendedor = auth.uid()) then
    raise exception 'NO_AUTORIZADO: cada vendedor sube solo su factura' using errcode = 'insufficient_privilege'; end if;
  select * into v_p from public.profiles where id = p_vendedor;
  if v_p.id is null or not public._es_vendedor_rol(v_p.role_id, v_p.meta) then raise exception 'VENDEDOR_INVALIDO' using errcode = 'check_violation'; end if;
  if p_mes is null or v_mes > date_trunc('month', (now() at time zone 'America/Mazatlan'))::date then raise exception 'MES_INVALIDO: solo meses ya empezados' using errcode = 'check_violation'; end if;
  if v_xml is null and v_pdf is null then raise exception 'ARCHIVO_REQUERIDO: sube el XML o el PDF de la factura' using errcode = 'check_violation'; end if;
  if v_xml is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'comisiones' and o.name = v_xml) then raise exception 'ARCHIVO_INVALIDO: el XML no se subió bien'; end if;
  if v_pdf is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'comisiones' and o.name = v_pdf) then raise exception 'ARCHIVO_INVALIDO: el PDF no se subió bien'; end if;
  if coalesce((d ->> 'total')::numeric, -1) < 0 or coalesce((d ->> 'subtotal')::numeric, -1) < 0 then raise exception 'IMPORTES_REQUERIDOS: subtotal y total' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.comision_facturas where vendedor_id = p_vendedor and mes = v_mes and estado = 'pagada') then
    raise exception 'YA_PAGADA: la comisión de ese mes ya se pagó' using errcode = 'check_violation'; end if;
  if v_uuid is not null and exists (select 1 from public.comision_facturas where upper(uuid_cfdi) = upper(v_uuid) and estado <> 'rechazada' and not (vendedor_id = p_vendedor and mes = v_mes)) then
    raise exception 'FACTURA_REPETIDA: esa factura ya se registró' using errcode = 'unique_violation'; end if;
  -- Una nueva sustituye a la que estaba por revisar (corrigió su factura).
  update public.comision_facturas set estado = 'rechazada', motivo_rechazo = coalesce(motivo_rechazo, 'Sustituida por una factura nueva'), updated_at = now()
   where vendedor_id = p_vendedor and mes = v_mes and estado = 'recibida';
  insert into public.comision_facturas (vendedor_id, mes, comision_calculada, uuid_cfdi, rfc_emisor, nombre_emisor, rfc_receptor, nombre_receptor, folio, fecha_factura,
                                        subtotal, iva, ret_isr, ret_iva, total, xml_path, pdf_path, subida_por)
  values (p_vendedor, v_mes, case when p_comision is null then null else round(p_comision, 2) end, v_uuid, upper(nullif(btrim(d ->> 'rfc_emisor'), '')), nullif(btrim(d ->> 'nombre_emisor'), ''),
          upper(nullif(btrim(d ->> 'rfc_receptor'), '')), nullif(btrim(d ->> 'nombre_receptor'), ''), nullif(btrim(d ->> 'folio'), ''), nullif(left(d ->> 'fecha', 10), '')::date,
          round((d ->> 'subtotal')::numeric, 2), round(coalesce((d ->> 'iva')::numeric, 0), 2), round(coalesce((d ->> 'ret_isr')::numeric, 0), 2), round(coalesce((d ->> 'ret_iva')::numeric, 0), 2),
          round((d ->> 'total')::numeric, 2), v_xml, v_pdf, auth.uid())
  returning id into v_id;
  perform public.log_audit('Factura de comisión recibida', coalesce(v_p.full_name, v_p.email), jsonb_build_object('mes', v_mes, 'total', d ->> 'total')::text, null);
  return jsonb_build_object('id', v_id);
end;
$function$;

create or replace function public.comision_factura_rechazar(p_id uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare f public.comision_facturas;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then raise exception 'MOTIVO_REQUERIDO: escribe qué tiene que corregir' using errcode = 'check_violation'; end if;
  update public.comision_facturas set estado = 'rechazada', motivo_rechazo = btrim(p_motivo), revisada_por = auth.uid(), updated_at = now()
   where id = p_id and estado = 'recibida' returning * into f;
  if f.id is null then raise exception 'FACTURA_NO_PENDIENTE: solo se rechaza una factura por revisar' using errcode = 'check_violation'; end if;
  return jsonb_build_object('id', p_id);
end;
$function$;

-- Pagar: queda el gasto «Comisiones» por lo que sale de la cuenta (total de la factura = subtotal + IVA − retenciones).
create or replace function public.comision_factura_pagar(p_id uuid, p_fecha date, p_pagado_con text, p_cuenta uuid default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare f public.comision_facturas; v_exp uuid; v_nombre text;
begin
  if auth.uid() is null or public.auth_role() not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  if p_pagado_con is null or p_pagado_con not in ('efectivo', 'tarjeta', 'transferencia') then raise exception 'FORMA_INVALIDA' using errcode = 'check_violation'; end if;
  if p_pagado_con <> 'efectivo' and p_cuenta is null then raise exception 'CUENTA_REQUERIDA: elige de qué cuenta salió el pago' using errcode = 'check_violation'; end if;
  if p_cuenta is not null and not exists (select 1 from public.company_bank_accounts where id = p_cuenta) then raise exception 'CUENTA_INVALIDA' using errcode = 'check_violation'; end if;
  select * into f from public.comision_facturas where id = p_id for update;
  if f.id is null or f.estado <> 'recibida' then raise exception 'FACTURA_NO_PENDIENTE: solo se paga una factura por revisar' using errcode = 'check_violation'; end if;
  select coalesce(meta ->> 'name', full_name, email) into v_nombre from public.profiles where id = f.vendedor_id;
  insert into public.expenses (fecha, categoria, concepto, monto, created_by, iva, pagado_con, cuenta_id, factura)
  values (coalesce(p_fecha, (now() at time zone 'America/Mazatlan')::date), 'Comisiones',
          left('Comisión ' || to_char(f.mes, 'MM/YYYY') || ' · ' || coalesce(v_nombre, 'vendedor')
               || case when f.ret_isr + f.ret_iva > 0 then ' · retenciones por enterar $' || to_char(f.ret_isr + f.ret_iva, 'FM999,999,990.00') else '' end, 200), f.total, auth.uid(), f.iva, p_pagado_con,
          case when p_pagado_con = 'efectivo' then null else p_cuenta end, left(coalesce(f.uuid_cfdi, f.folio), 80))
  returning id into v_exp;
  update public.comision_facturas set estado = 'pagada', pagada_el = coalesce(p_fecha, (now() at time zone 'America/Mazatlan')::date), pagado_con = p_pagado_con,
         cuenta_id = case when p_pagado_con = 'efectivo' then null else p_cuenta end, expense_id = v_exp, revisada_por = auth.uid(), updated_at = now()
   where id = p_id;
  perform public.log_audit('Comisión pagada', coalesce(v_nombre, ''), jsonb_build_object('mes', f.mes, 'total', f.total)::text, null);
  return jsonb_build_object('id', p_id, 'expense_id', v_exp);
end;
$function$;

revoke all on function public.comision_factura_subir(uuid, date, jsonb, numeric) from public, anon;
revoke all on function public.comision_factura_rechazar(uuid, text) from public, anon;
revoke all on function public.comision_factura_pagar(uuid, date, text, uuid) from public, anon;
grant execute on function public.comision_factura_subir(uuid, date, jsonb, numeric) to authenticated;
grant execute on function public.comision_factura_rechazar(uuid, text) to authenticated;
grant execute on function public.comision_factura_pagar(uuid, date, text, uuid) to authenticated;
