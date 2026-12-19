-- FACTURACIÓN (18 dic 2026, lista de Claudia):
--  · CANCELAR CON MOTIVO 01: se hace primero la factura que sustituye (relación 04 con la anterior) y luego se cancela la
--    anterior diciendo cuál la reemplaza.
--  · NOTA DE CRÉDITO (CFDI de egreso, relación 01): corrige hacia abajo lo facturado sin cancelar la factura.
--  · La numeración no se salta: un intento que Facturama rechazó devuelve su número y lo usa la siguiente factura.
-- Las dos primeras viven en su propia tabla (como la factura global): así ninguna pantalla que lee LA factura del pedido
-- la confunde con una nota ni con una que todavía no reemplaza a la vigente.
set lock_timeout = '4s';

create table if not exists public.fiscal_folios_libres (
  provider text not null, provider_env text not null, issuer_rfc text not null, folio bigint not null,
  liberado_at timestamptz not null default now(),
  primary key (provider, provider_env, issuer_rfc, folio));
alter table public.fiscal_folios_libres enable row level security;
revoke all on public.fiscal_folios_libres from anon, authenticated;

create or replace function public._fiscal_folio_liberar(p_provider text, p_env text, p_rfc text, p_folio text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_folio is null or p_folio !~ '^[0-9]{1,15}$' then return; end if;
  insert into public.fiscal_folios_libres (provider, provider_env, issuer_rfc, folio)
  values (p_provider, p_env, upper(btrim(p_rfc)), p_folio::bigint) on conflict do nothing;
end $$;
revoke all on function public._fiscal_folio_liberar(text, text, text, text) from public, anon, authenticated;

alter table public.fiscal_globales alter column folio drop not null;

create table if not exists public.fiscal_relacionados (
  id uuid primary key,
  order_id uuid not null references public.orders(id) on delete restrict,
  doc_id uuid not null references public.fiscal_documents(id) on delete restrict,
  tipo text not null check (tipo in ('nota_credito', 'sustitucion')),
  uuid_origen text not null,
  receiver jsonb not null check (public._fiscal_error(receiver) is null),
  concepto text,
  subtotal numeric not null check (subtotal >= 0), iva numeric not null check (iva >= 0), total numeric not null check (total > 0),
  forma_pago text not null,
  status text not null check (status in ('en_proceso', 'timbrado', 'fallido', 'incierto', 'cancelado')),
  serie text, folio text, provider_date_sent text not null, issuer_rfc text not null,
  provider_env text not null check (provider_env in ('sandbox', 'produccion')),
  claim_id uuid not null, claimed_at timestamptz not null default now(), claimed_by uuid,
  uuid text, provider_ref text, stamped_at timestamptz,
  aplicada_at timestamptz,                      -- sustitución: cuándo quedó como la factura del pedido
  cancel_status text, cancel_motivo text,
  error_code text, error_message text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint ck_frel_uuid check ((uuid is not null) = (status in ('timbrado', 'cancelado'))),
  constraint ck_frel_folio check (status = 'fallido' or (serie is not null and folio is not null)));
create index if not exists idx_frel_pedido on public.fiscal_relacionados (order_id);
create unique index if not exists uq_frel_uuid on public.fiscal_relacionados (uuid) where uuid is not null;
create unique index if not exists uq_frel_folio on public.fiscal_relacionados (provider_env, issuer_rfc, serie, folio) where folio is not null;
-- Una factura tiene a lo más UNA sustitución viva, y una sola nota a medio timbrar.
create unique index if not exists uq_frel_sustitucion on public.fiscal_relacionados (doc_id) where tipo = 'sustitucion' and status in ('en_proceso', 'timbrado', 'incierto');
create unique index if not exists uq_frel_nota_abierta on public.fiscal_relacionados (doc_id) where tipo = 'nota_credito' and status in ('en_proceso', 'incierto');
alter table public.fiscal_relacionados enable row level security;
revoke all on public.fiscal_relacionados from anon, authenticated;
grant select on public.fiscal_relacionados to authenticated;
drop policy if exists frel_leer on public.fiscal_relacionados;
create policy frel_leer on public.fiscal_relacionados for select to authenticated using (public.auth_role() = any (array['admin', 'billing']));

-- RECLAMAR: fija serie, folio y fecha ANTES de salir a Facturama (mismo camino seguro que las demás).
create or replace function public.fiscal_rel_reclamar(p_tipo text, p_doc uuid, p_provider_env text, p_receiver jsonb,
  p_subtotal numeric, p_iva numeric, p_total numeric, p_forma_pago text, p_concepto text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare d public.fiscal_documents; o record; v_id uuid := gen_random_uuid(); v_claim uuid := gen_random_uuid(); v_role text := public.auth_role();
  v_serie text; v_folio text; v_date text; v_rfc text; v_recv jsonb; v_err text; v_notas numeric; v_tope numeric; v_con text := nullif(btrim(left(coalesce(p_concepto, ''), 300)), ''); v_cancel text;
begin
  if p_tipo not in ('nota_credito', 'sustitucion') then raise exception 'TIPO_INVALIDO'; end if;
  if not (coalesce(v_role, '') in ('admin', 'billing') or (p_tipo = 'sustitucion' and public._cfdi_vendedor_doc(p_doc))) then
    raise exception 'NO_AUTORIZADO: %', case p_tipo when 'nota_credito' then 'las notas de crédito las hacen Dirección o Facturación' else 'solo Dirección, Facturación o el vendedor del pedido sustituye esta factura' end; end if;
  select * into d from public.fiscal_documents where id = p_doc for update;
  if not found then raise exception 'FACTURA_INEXISTENTE: esa factura no existe'; end if;
  if d.kind <> 'ingreso' or d.status <> 'timbrado' or d.uuid is null then raise exception 'FACTURA_NO_VIGENTE: solo se puede sobre una factura timbrada y vigente'; end if;
  if p_provider_env is distinct from d.provider_env then raise exception 'ENTORNO_DISTINTO: la factura original es de otro ambiente de timbrado'; end if;
  select x.id, x.external_ref, x.invoice_meta into o from public.orders x where x.id = d.order_id for update;
  v_cancel := case when d.parte is null then o.invoice_meta -> 'cancel' ->> 'status' else o.invoice_meta -> 'cancel_partes' -> ('p' || (d.parte ->> 'n')) ->> 'status' end;
  if coalesce(v_cancel, '') in ('solicitada', 'pendiente', 'cancelada') then raise exception 'EN_CANCELACION: esa factura ya tiene una cancelación en curso'; end if;
  if exists (select 1 from public.fiscal_relacionados r where r.doc_id = p_doc and r.status in ('en_proceso', 'incierto')) then
    raise exception 'EN_PROCESO: hay un comprobante de esta factura sin confirmar; primero usa «Conciliar»'; end if;
  if exists (select 1 from public.fiscal_relacionados r where r.doc_id = p_doc and r.tipo = 'sustitucion' and r.status = 'timbrado') then
    raise exception 'YA_SUSTITUIDA: ya se hizo la factura que la sustituye; falta cancelar esta'; end if;
  v_recv := public._fiscal_clean(coalesce(p_receiver, d.receiver)); v_err := public._fiscal_error(v_recv);
  if v_err is not null then raise exception 'DATOS_FISCALES_INVALIDOS: %', v_err; end if;
  if coalesce(p_forma_pago, '') not in ('01', '02', '03', '04', '28') then raise exception 'FORMA_PAGO_REQUERIDA: elige la forma de pago'; end if;
  if coalesce(p_total, 0) <= 0 or p_total <> round(p_total, 2) then raise exception 'IMPORTE_INVALIDO: escribe el importe en pesos y centavos'; end if;
  select coalesce(sum(r.total), 0) into v_notas from public.fiscal_relacionados r where r.doc_id = p_doc and r.tipo = 'nota_credito' and r.status = 'timbrado';
  if p_tipo = 'nota_credito' then
    if v_con is null then raise exception 'CONCEPTO_REQUERIDO: escribe por qué se hace la nota de crédito'; end if;
    v_tope := coalesce((d.parte ->> 'total')::numeric, d.total);
    if v_notas + p_total > v_tope then raise exception 'NOTA_EXCEDE: la factura es de % y ya tiene % en notas de crédito', to_char(v_tope, 'FM$999,999,990.00'), to_char(v_notas, 'FM$999,999,990.00'); end if;
  else
    if d.parte is not null then raise exception 'EN_PARTES: una factura dividida en partes se cancela con motivo 02 y se vuelve a facturar esa parte'; end if;
    if v_notas > 0 then raise exception 'TIENE_NOTAS: esta factura tiene una nota de crédito vigente; cancélala primero'; end if;
  end if;

  select upper(btrim(coalesce(rfc, ''))) into v_rfc from public.company_settings where id = 'default';
  if coalesce(v_rfc, '') = '' then raise exception 'EMISOR_SIN_RFC'; end if;
  select serie into v_serie from public.fiscal_series where activa and provider = 'facturama' order by serie limit 1;
  if v_serie is null then raise exception 'SERIE_FISCAL_INEXISTENTE'; end if;
  v_folio := public._w3_asignar_folio('facturama', p_provider_env, v_rfc);
  v_date := to_char(now() at time zone 'America/Mazatlan', 'YYYY-MM-DD"T"HH24:MI:SS');
  insert into public.fiscal_relacionados (id, order_id, doc_id, tipo, uuid_origen, receiver, concepto, subtotal, iva, total, forma_pago, status, serie, folio, provider_date_sent, issuer_rfc, provider_env, claim_id, claimed_by)
  values (v_id, d.order_id, d.id, p_tipo, d.uuid, v_recv, v_con, p_subtotal, p_iva, p_total, p_forma_pago, 'en_proceso', v_serie, v_folio, v_date, v_rfc, p_provider_env, v_claim, auth.uid());
  return jsonb_build_object('id', v_id, 'serie', v_serie, 'folio', v_folio, 'provider_date_sent', v_date, 'order_number', v_id, 'claim_id', v_claim, 'uuid_origen', d.uuid);
end $$;

create or replace function public.fiscal_rel_registrar(p_id uuid, p_claim uuid, p_resultado text, p_uuid text default null, p_provider_ref text default null, p_error_code text default null, p_error_message text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r public.fiscal_relacionados;
begin
  select * into r from public.fiscal_relacionados where id = p_id for update;
  if not found then raise exception 'COMPROBANTE_INEXISTENTE'; end if;
  if not (coalesce(public.auth_role(), '') in ('admin', 'billing') or (r.tipo = 'sustitucion' and public._cfdi_vendedor_doc(r.doc_id))) then raise exception 'NO_AUTORIZADO'; end if;
  if r.claim_id <> p_claim then raise exception 'RECLAMO_AJENO'; end if;
  if r.status not in ('en_proceso', 'incierto') then raise exception 'ESTADO_INVALIDO: el comprobante está en %', r.status; end if;
  if p_resultado = 'timbrado' then
    if p_uuid is null or p_uuid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'UUID_INVALIDO'; end if;
    update public.fiscal_relacionados set status = 'timbrado', uuid = p_uuid, provider_ref = p_provider_ref, stamped_at = now(), error_code = null, error_message = null, updated_at = now() where id = p_id;
    perform public.log_audit(case r.tipo when 'nota_credito' then 'Nota de crédito timbrada' else 'Factura que sustituye timbrada' end, 'order:' || r.order_id,
      jsonb_build_object('folio', concat_ws('-', r.serie, r.folio), 'uuid', p_uuid, 'relacionada_con', r.uuid_origen, 'total', r.total, 'concepto', r.concepto)::text, null);
  elsif p_resultado = 'fallido' then
    update public.fiscal_relacionados set status = 'fallido', serie = null, folio = null, error_code = left(p_error_code, 80), error_message = left(p_error_message, 400), updated_at = now() where id = p_id;
    perform public._fiscal_folio_liberar('facturama', r.provider_env, r.issuer_rfc, r.folio);
  elsif p_resultado = 'incierto' then
    update public.fiscal_relacionados set status = 'incierto', error_code = left(p_error_code, 80), error_message = left(p_error_message, 400), updated_at = now() where id = p_id;
  else raise exception 'RESULTADO_INVALIDO'; end if;
  return jsonb_build_object('id', p_id, 'status', p_resultado);
end $$;

-- Cancelación de una NOTA de crédito (la confirma Facturama; aquí solo se anota). La factura original no cambia.
create or replace function public.fiscal_rel_cancelada(p_id uuid, p_motivo text, p_estado text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.fiscal_relacionados;
begin
  if coalesce(public.auth_role(), '') not in ('admin', 'billing') then raise exception 'NO_AUTORIZADO'; end if;
  select * into r from public.fiscal_relacionados where id = p_id for update;
  if not found or r.tipo <> 'nota_credito' or r.status <> 'timbrado' then raise exception 'ESTADO_INVALIDO: esa nota no se puede cancelar'; end if;
  if p_estado not in ('cancelada', 'pendiente', 'rechazada') then raise exception 'RESULTADO_INVALIDO'; end if;
  update public.fiscal_relacionados set status = case when p_estado = 'cancelada' then 'cancelado' else status end, cancel_status = p_estado, cancel_motivo = p_motivo, updated_at = now() where id = p_id;
  perform public.log_audit('Nota de crédito: cancelación ' || p_estado, 'order:' || r.order_id, jsonb_build_object('folio', concat_ws('-', r.serie, r.folio), 'motivo', p_motivo)::text, null);
end $$;

-- La anterior ya se canceló: la que la sustituye entra como la factura timbrada del pedido.
create or replace function public._fiscal_sustitucion_aplicar(p_doc uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.fiscal_relacionados; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  select * into r from public.fiscal_relacionados where doc_id = p_doc and tipo = 'sustitucion' and status = 'timbrado' and aplicada_at is null for update;
  if not found then return; end if;
  perform set_config('app.trusted', 'on', true);
  insert into public.fiscal_documents (id, order_id, kind, status, request_fingerprint, receiver, subtotal, iva, total, currency, forma_pago, metodo_pago, provider_env, provider_ref, uuid,
      serie, folio, provider_stamped_at, claim_id, claimed_at, claimed_by, attempts, actor, actor_role, provider_date_sent, issuer_rfc)
  values (r.id, r.order_id, 'ingreso', 'timbrado', public._w3_fingerprint(r.order_id, r.receiver), r.receiver, r.subtotal, r.iva, r.total, 'MXN', r.forma_pago, 'PUE', r.provider_env, r.provider_ref, r.uuid,
      r.serie, r.folio, r.stamped_at, r.claim_id, r.claimed_at, r.claimed_by, 1, r.claimed_by, 'sustitucion', r.provider_date_sent, r.issuer_rfc);
  insert into public.fiscal_document_events (fiscal_document_id, from_status, to_status, event, reason, evidence, actor, actor_role)
  values (r.id, null, 'timbrado', 'timbre', 'Sustituye a la factura ' || r.uuid_origen, jsonb_build_object('sustituye', r.uuid_origen), r.claimed_by, 'sustitucion');
  perform set_config('app.trusted', v_trusted, true);
  update public.fiscal_relacionados set aplicada_at = now(), updated_at = now() where id = r.id;
  perform public._w3_proyectar(r.order_id);
end $$;

-- TODO lo fiscal de un pedido, para enseñarlo junto: facturas vigentes y canceladas, la que sustituye y las notas.
create or replace function public.fiscal_historial_pedido(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_role text := coalesce(public.auth_role(), ''); v_meta jsonb;
begin
  if not (v_role in ('admin', 'billing') or (v_role = 'pos' and public._sec_c1_pos_ve_pedido(p_order))) then
    raise exception 'NO_AUTORIZADO: no puedes consultar las facturas de este pedido' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(x order by x.fecha) from (
    select f.id, 'factura' as tipo, f.status, f.serie, f.folio, f.uuid, coalesce((f.parte ->> 'total')::numeric, f.total) as total, (f.parte ->> 'n')::int as parte, f.receiver ->> 'razon_social' as razon_social,
           coalesce(f.provider_stamped_at, f.created_at) as fecha, f.provider_ref is not null as descargable, null::text as concepto,
           (select e.evidence ->> 'motive' from public.fiscal_document_events e where e.fiscal_document_id = f.id and e.to_status = 'cancelado' order by e.created_at desc limit 1) as motivo,
           (select e.evidence ->> 'sustituye' from public.fiscal_document_events e where e.fiscal_document_id = f.id and e.evidence ? 'sustituye' limit 1) as relacionada, null::text as cancel_status, null::text as error, f.receiver ->> 'email_facturacion' as correo
      from public.fiscal_documents f where f.order_id = p_order and f.kind = 'ingreso' and f.status in ('timbrado', 'cancelado')
    union all
    select r.id, r.tipo, r.status, r.serie, r.folio, r.uuid, r.total, null, r.receiver ->> 'razon_social', coalesce(r.stamped_at, r.created_at), r.provider_ref is not null, r.concepto, r.cancel_motivo, r.uuid_origen, r.cancel_status, r.error_message, r.receiver ->> 'email_facturacion'
      from public.fiscal_relacionados r where r.order_id = p_order and r.aplicada_at is null and r.status <> 'fallido') x), '[]'::jsonb);
end $$;
revoke all on function public.fiscal_rel_reclamar(text, uuid, text, jsonb, numeric, numeric, numeric, text, text), public.fiscal_rel_registrar(uuid, uuid, text, text, text, text, text),
  public.fiscal_rel_cancelada(uuid, text, text), public._fiscal_sustitucion_aplicar(uuid), public.fiscal_historial_pedido(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_rel_reclamar(text, uuid, text, jsonb, numeric, numeric, numeric, text, text), public.fiscal_rel_registrar(uuid, uuid, text, text, text, text, text),
  public.fiscal_rel_cancelada(uuid, text, text), public.fiscal_historial_pedido(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public._w3_asignar_folio(p_provider text, p_env text, p_rfc text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_trusted text := coalesce(current_setting('app.trusted', true), '');
  v_folio bigint;
begin
  if nullif(btrim(coalesce(p_rfc, '')), '') is null then
    raise exception 'EMISOR_SIN_RFC: falta el RFC fiscal de la empresa en Configuración; sin él no se puede numerar un comprobante';
  end if;
  if p_env not in ('sandbox','produccion') then
    raise exception 'ENTORNO_FISCAL_INVALIDO: el entorno debe declararse explícitamente (sandbox o produccion)';
  end if;

  -- NUMERACIÓN SIN HUECOS (18 dic 2026, Claudia): si un intento rechazado devolvió su número, ese se usa primero.
  delete from public.fiscal_folios_libres l
   where (l.provider, l.provider_env, l.issuer_rfc, l.folio) in (
     select x.provider, x.provider_env, x.issuer_rfc, x.folio from public.fiscal_folios_libres x
      where x.provider = p_provider and x.provider_env = p_env and x.issuer_rfc = upper(btrim(p_rfc))
      order by x.folio limit 1 for update skip locked)
  returning l.folio into v_folio;
  if v_folio is not null then return v_folio::text; end if;

  perform set_config('app.trusted', 'on', true);
  -- Un solo enunciado atómico: crea el dominio o incrementa el contador. El
  -- ON CONFLICT toma el bloqueo de fila, así que dos sesiones se serializan y
  -- jamás reciben el mismo número.
  insert into public.fiscal_folio_domains (provider, provider_env, issuer_rfc, next_folio)
  values (p_provider, p_env, upper(btrim(p_rfc)), 2)
  on conflict (provider, provider_env, issuer_rfc)
  do update set next_folio = public.fiscal_folio_domains.next_folio + 1, updated_at = now()
  returning next_folio - 1 into v_folio;
  perform set_config('app.trusted', v_trusted, true);

  return v_folio::text;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fiscal_documents_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_setting('renovacell.purge', true) = 'on' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    raise exception 'FISCAL_NO_SE_BORRA: un documento fiscal no se elimina; es evidencia. Se cancela o se concilia.'
      using errcode = 'check_violation';
  end if;

  if coalesce(current_setting('app.trusted', true), '') <> 'on' then
    raise exception 'FISCAL_SOLO_POR_COMANDO: la evidencia fiscal se registra con los comandos del servidor, no editando la tabla.'
      using errcode = 'check_violation';
  end if;

  if new.id <> old.id or new.order_id <> old.order_id or new.kind <> old.kind
     or new.created_at <> old.created_at then
    raise exception 'FISCAL_IDENTIDAD_INMUTABLE: no se cambia el pedido ni el tipo de un documento fiscal.'
      using errcode = 'check_violation';
  end if;

  if new.status is distinct from old.status
     and coalesce(current_setting('renovacell.w3_transicion', true), '') <> 'on' then
    raise exception 'FISCAL_TRANSICION_SOLO_POR_COMANDO: el estado fiscal cambia con la transición registrada, no con un UPDATE directo.'
      using errcode = 'check_violation';
  end if;
  if new.status is distinct from old.status
     and not public._w3_transicion_valida(old.status, new.status) then
    raise exception 'FISCAL_TRANSICION_INVALIDA: % → % no es una transición permitida.', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if old.uuid is not null and new.uuid is distinct from old.uuid then
    raise exception 'FISCAL_UUID_INMUTABLE: el UUID del SAT ya registrado no se reescribe (%).', old.uuid
      using errcode = 'check_violation';
  end if;
  if old.uuid is not null and new.provider_env is distinct from old.provider_env then
    raise exception 'FISCAL_ENTORNO_INMUTABLE: el entorno de un comprobante ya timbrado no cambia.'
      using errcode = 'check_violation';
  end if;

  if old.status <> 'pendiente'
     and (new.receiver is distinct from old.receiver
          or new.request_fingerprint is distinct from old.request_fingerprint) then
    raise exception 'FISCAL_SOLICITUD_CONGELADA: el contenido de la solicitud ya no se modifica en estado %.', old.status
      using errcode = 'check_violation';
  end if;

  -- W3-B · J-1/J-5: la IDENTIDAD ante el proveedor es irrepetible e irrevocable.
  -- Un reintento debe reenviarla byte-idéntica, así que nadie la reescribe.
  -- NUMERACIÓN SIN HUECOS (18 dic 2026): un intento que Facturama RECHAZÓ (fallido, sin efecto) suelta su serie y folio;
  -- solo los suelta, nunca los cambia por otros, y solo desde registrar_resultado_cfdi.
  if old.status = 'fallido' and new.status = 'fallido' and new.folio is null and new.serie is null
     and coalesce(current_setting('renovacell.folio_liberar', true), '') = 'on' then
    new.updated_at := now();
    return new;
  end if;
  if old.status <> 'pendiente'
     and (new.serie is distinct from old.serie
          or new.folio is distinct from old.folio
          or new.provider_date_sent is distinct from old.provider_date_sent
          or new.issuer_rfc is distinct from old.issuer_rfc
          or (old.provider_env is not null and new.provider_env is distinct from old.provider_env)) then
    raise exception 'FISCAL_IDENTIDAD_PROVEEDOR_CONGELADA: serie, folio, Date, RFC del emisor y entorno no se reasignan (estado %).', old.status
      using errcode = 'check_violation';
  end if;

  new.updated_at := now();
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.registrar_resultado_cfdi(p_op_id uuid, p_doc_id uuid, p_claim_id uuid, p_resultado text, p_uuid text DEFAULT NULL::text, p_provider_ref text DEFAULT NULL::text, p_stamped_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_error_code text DEFAULT NULL::text, p_error_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_req jsonb; v_prev jsonb; d public.fiscal_documents; v_t jsonb; v_kind text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if not (public.auth_role() = any (array['admin','billing']) or public._cfdi_vendedor_doc(p_doc_id)
          or coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role','') = 'service_role') then
    raise exception 'NO_AUTORIZADO';
  end if;
  if p_resultado not in ('timbrado','fallido','incierto') then
    raise exception 'RESULTADO_INVALIDO: usa timbrado, fallido o incierto';
  end if;
  v_kind := case p_resultado when 'timbrado' then 'cfdi_timbrado'
                             when 'fallido'  then 'cfdi_fallido'
                             else 'cfdi_incierto' end;
  v_req := jsonb_build_object('doc', p_doc_id, 'claim', p_claim_id, 'resultado', p_resultado,
             'uuid', p_uuid, 'ref', p_provider_ref, 'code', p_error_code);
  v_prev := public._w3_op_begin(p_op_id, v_kind, v_req);
  if v_prev is not null then return v_prev; end if;

  select * into d from public.fiscal_documents where id = p_doc_id for update;
  if not found then raise exception 'FISCAL_DOCUMENTO_INEXISTENTE'; end if;
  if d.status <> 'en_proceso' then
    raise exception 'FISCAL_SIN_RECLAMO_ACTIVO: el resultado solo se registra sobre una intención en proceso (estado actual: %)', d.status;
  end if;
  if d.claim_id is distinct from p_claim_id then
    raise exception 'FISCAL_RECLAMO_AJENO: este intento no es el dueño del reclamo vigente';
  end if;
  if p_resultado = 'timbrado' and nullif(btrim(coalesce(p_uuid, '')), '') is null then
    raise exception 'FISCAL_TIMBRE_SIN_UUID: no se marca timbrado sin folio fiscal del SAT';
  end if;
  if p_resultado <> 'timbrado' and nullif(btrim(coalesce(p_error_code, '')), '') is null then
    raise exception 'FISCAL_MOTIVO_REQUERIDO: un fallo o una ambigüedad llevan su clasificación';
  end if;

  v_t := public._w3_transicion(p_doc => p_doc_id, p_to => p_resultado,
           p_event => case p_resultado when 'timbrado' then 'timbre'
                                       when 'fallido' then 'fallo' else 'incierto' end,
           p_from_expected => 'en_proceso',
           p_reason => case p_resultado when 'timbrado' then 'comprobante timbrado por el PAC'
                                        when 'fallido'  then 'el PAC rechazó el comprobante sin producir efecto'
                                        else 'resultado desconocido: pudo haber efecto en el PAC' end,
           p_uuid => p_uuid, p_provider_ref => p_provider_ref,
           p_stamped_at => p_stamped_at,
           p_error_code => p_error_code, p_error_message => p_error_message, p_op => p_op_id,
           p_evidence => case when p_resultado = 'fallido' then jsonb_build_object('folio_devuelto', concat_ws('-', d.serie, d.folio)) end);
  if v_t is null then raise exception 'FISCAL_SIN_RECLAMO_ACTIVO: la intención cambió de estado'; end if;
  -- NUMERACIÓN SIN HUECOS: rechazado = no existe ante el SAT; su número queda libre para la siguiente factura.
  if p_resultado = 'fallido' and d.folio is not null then
    perform set_config('app.trusted', 'on', true);
    perform set_config('renovacell.folio_liberar', 'on', true);
    update public.fiscal_documents set serie = null, folio = null where id = p_doc_id;
    perform set_config('renovacell.folio_liberar', 'off', true);
    perform set_config('app.trusted', v_trusted, true);
    perform public._fiscal_folio_liberar(d.provider, d.provider_env, d.issuer_rfc, d.folio);
  end if;

  return public._w3_op_finish(p_op_id, v_kind, v_req,
    jsonb_build_object('status', 'applied', 'doc_id', p_doc_id, 'fiscal_status', p_resultado, 'uuid', p_uuid));
end;
$function$;

CREATE OR REPLACE FUNCTION public.factura_global_registrar(p_id uuid, p_claim uuid, p_resultado text, p_uuid text DEFAULT NULL::text, p_provider_ref text DEFAULT NULL::text, p_error_code text DEFAULT NULL::text, p_error_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.fiscal_globales;
begin
  perform public._pf_autorizar();
  select * into g from public.fiscal_globales where id = p_id for update;
  if not found then raise exception 'GLOBAL_INEXISTENTE'; end if;
  if g.claim_id <> p_claim then raise exception 'GLOBAL_RECLAMO_AJENO'; end if;
  if g.status not in ('en_proceso', 'incierto') then raise exception 'GLOBAL_ESTADO: la global está en %', g.status; end if;
  if p_resultado = 'timbrado' then
    if p_uuid is null or p_uuid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'UUID_INVALIDO'; end if;
    update public.fiscal_globales set status = 'timbrado', uuid = p_uuid, provider_ref = p_provider_ref, stamped_at = now(), error_code = null, error_message = null, updated_at = now() where id = p_id;
  elsif p_resultado = 'fallido' then
    delete from public.fiscal_global_pedidos where global_id = p_id;
    perform public._fiscal_folio_liberar('facturama', g.provider_env, g.issuer_rfc, g.folio);
    update public.fiscal_globales set status = 'fallido', folio = null, error_code = left(p_error_code, 80), error_message = left(p_error_message, 400), updated_at = now() where id = p_id;
  elsif p_resultado = 'incierto' then
    update public.fiscal_globales set status = 'incierto', error_code = left(p_error_code, 80), error_message = left(p_error_message, 400), updated_at = now() where id = p_id;
  else raise exception 'RESULTADO_INVALIDO'; end if;
  return jsonb_build_object('id', p_id, 'status', p_resultado);
end;
$function$;

CREATE OR REPLACE FUNCTION public._cfdi_cancelado_tr()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d record; k text;
begin
  if coalesce(new.invoice_meta -> 'cancel' ->> 'status', '') = 'cancelada'
     and coalesce(old.invoice_meta -> 'cancel' ->> 'status', '') is distinct from 'cancelada' then
    for d in select id from public.fiscal_documents f where f.order_id = new.id and f.kind = 'ingreso' and f.status = 'timbrado' and f.parte is null
               and (new.invoice_meta ->> 'uuid' is null or f.uuid = new.invoice_meta ->> 'uuid') loop
      perform public._w3_transicion(d.id, 'cancelado', 'cancelacion', 'timbrado',
        'Cancelación confirmada ante el SAT (motivo ' || coalesce(new.invoice_meta -> 'cancel' ->> 'motive', '?') || ')', new.invoice_meta -> 'cancel');
      perform public._fiscal_sustitucion_aplicar(d.id);   -- la que la sustituye pasa a ser LA factura del pedido
    end loop;
  end if;
  for k in select key from jsonb_each(coalesce(new.invoice_meta -> 'cancel_partes', '{}'::jsonb))
            where value ->> 'status' = 'cancelada'
              and coalesce(old.invoice_meta -> 'cancel_partes' -> key ->> 'status', '') <> 'cancelada' loop
    for d in select id from public.fiscal_documents f where f.order_id = new.id and f.kind = 'ingreso' and f.status = 'timbrado'
               and 'p' || (f.parte ->> 'n') = k loop
      perform public._w3_transicion(d.id, 'cancelado', 'cancelacion', 'timbrado',
        'Cancelación confirmada ante el SAT (parte ' || substr(k, 2) || ', motivo ' || coalesce(new.invoice_meta -> 'cancel_partes' -> k ->> 'motive', '?') || ')',
        new.invoice_meta -> 'cancel_partes' -> k);
    end loop;
  end loop;
  return new;
exception when others then
  raise warning 'CFDI-CANCELADO: no se liberó el documento (%)', sqlerrm;
  return new;
end;
$function$;
reset lock_timeout;
notify pgrst, 'reload schema';
