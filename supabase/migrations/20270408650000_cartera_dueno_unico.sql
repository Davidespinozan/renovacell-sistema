-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- CARTERA · UN SOLO DUEÑO DEL CLIENTE (3 dic 2026, Ventas: «el cliente Elfego está asignado a mí, pero le aparece a
-- Roberto; hoy compró»).
--   Causa: había DOS respuestas a «¿de quién es este cliente?».
--   · La venta (_cx0c_atribucion, 20270203120000 + 20270407820000) busca en orden: cartera del portal (cc_cartera, por
--     customers.profile_id) → cartera del cliente (cc_cartera_clientes) → vendedor Odoo por equivalencia confirmada.
--   · _cc_vendedor_de_cliente (20270206120000), con la que se decide si un cliente está «sin vendedor» y quien lo
--     vincula / atiende / el reparto masivo se lo queda, con cuenta SOLO miraba cc_cartera (ignoraba cc_cartera_clientes)
--     y nunca miraba el vendedor Odoo. Un cliente de la vendedora A (por su ficha o por Odoo) parecía libre: Roberto lo
--     tomaba al vincularlo / atenderlo (o «Asignar sin vendedor» lo repartía), y desde ahí la cartera del portal —que gana
--     en la atribución— mandaba la venta a Roberto.
--   Ahora _cc_vendedor_de_cliente sigue EXACTAMENTE el mismo orden que la atribución de la venta:
--     1) cc_cartera (si la ficha tiene cuenta) → 2) cc_cartera_clientes → 3) vendedor Odoo con equivalencia confirmada.
--   Vendedor activo: en 1) y 2) hay una fila real de cartera y se respeta aunque el vendedor esté inactivo (como antes: el
--   cliente sigue «con vendedor» y Dirección lo pasa con «Transferir cartera»; la venta queda sin vendedor, igual que
--   en _cx0c_atribucion, que tampoco salta a la siguiente fuente). En 3) no hay fila que transferir, así que solo cuenta
--   si el vendedor Odoo está activo y es vendedor (_es_vendedor_rol): misma condición con la que la venta se le acredita.
--   Invariante (se prueba abajo): si _cx0c_atribucion(cliente, null) acredita a X, _cc_vendedor_de_cliente(cliente) = X.
--   _cc_vendedor_conv: una conversación CON cuenta y sin ficha ligada ahora también encuentra la ficha por
--   customers.profile_id (antes solo veía cc_cartera y la tomaba quien la atendiera aunque la ficha tuviera vendedor).
--   No se corrige ningún dato: los clientes que YA quedaron con dos dueños (cc_cartera ≠ cc_cartera_clientes) se listan
--   con un NOTICE para que Dirección decida (consulta de diagnóstico aparte).
-- Solo funciones (misma firma, mismo tipo de retorno y misma seguridad: _cc_vendedor_de_cliente invocador,
-- _cc_vendedor_conv security definer).
-- Rollback: recrear _cc_vendedor_de_cliente como en 20270206120000_vincular_cliente.sql (líneas 50-54) y
-- _cc_vendedor_conv como en 20270407140000_reparto_contacto_24h.sql (líneas 31-38).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $pre$ begin
  if to_regprocedure('public._cc_vendedor_de_cliente(uuid)') is null or to_regprocedure('public._cc_vendedor_conv(uuid)') is null
     or to_regprocedure('public._cx0c_atribucion(uuid,uuid)') is null or to_regprocedure('public._es_vendedor_rol(text,jsonb)') is null then
    raise exception 'CARTERA-DUENO-UNICO: faltan funciones de cartera / atribución'; end if;
  if position('_es_vendedor_rol' in pg_get_functiondef('public._cx0c_atribucion(uuid,uuid)'::regprocedure)) = 0
     or position('cc_cartera_historica_equivalencias' in pg_get_functiondef('public._cx0c_atribucion(uuid,uuid)'::regprocedure)) = 0 then
    raise exception 'CARTERA-DUENO-UNICO: _cx0c_atribucion cambió desde la auditoría; revisar antes de aplicar'; end if;
end $pre$;

-- Mismo orden que _cx0c_atribucion. Invocador (como antes): sus llamadores son funciones del servidor.
create or replace function public._cc_vendedor_de_cliente(p_customer uuid) returns uuid
  language sql stable set search_path = public as
$$ select coalesce(
           -- 1) cartera del portal (persona con cuenta)
           (select k.seller_profile_id from public.cc_cartera k where cu.profile_id is not null and k.profile_id = cu.profile_id),
           -- 2) cartera del cliente (con o sin cuenta)
           (select k.seller_profile_id from public.cc_cartera_clientes k where k.customer_id = cu.id),
           -- 3) vendedor Odoo de la ficha, solo por equivalencia confirmada y si hoy se le acreditaría la venta
           (select e.seller_profile_id
              from public.cc_cartera_historica_equivalencias e
              join public.profiles p on p.id = e.seller_profile_id
             where nullif(btrim(cu.seller_name), '') is not null
               and lower(btrim(e.seller_name_odoo)) = lower(btrim(cu.seller_name))
               and coalesce(p.active, false) and public._es_vendedor_rol(p.role_id, p.meta)
             limit 1))
     from public.customers cu where cu.id = p_customer $$;

-- Conversación con cuenta sin ficha ligada: también cuenta el dueño de su ficha (cc_cartera_clientes / Odoo).
create or replace function public._cc_vendedor_conv(p_conv uuid) returns uuid language sql stable security definer set search_path to 'public' as
$function$
  select coalesce((select k.seller_profile_id from public.cc_cartera k where c.profile_id is not null and k.profile_id = c.profile_id),
                  case when c.customer_id is not null then public._cc_vendedor_de_cliente(c.customer_id) end,
                  case when c.profile_id is not null and c.customer_id is null
                       then public._cc_vendedor_de_cliente((select x.id from public.customers x where x.profile_id = c.profile_id limit 1)) end,
                  case when c.profile_id is null and c.customer_id is null then public._cc_vendedor_de_prospecto(c.visitor_id) end,
                  (select r.seller_profile_id from public.cc_reparto_contacto r where r.conversation_id = c.id))
    from public.cc_conversations c where c.id = p_conv
$function$;

-- ── Autoprueba ────────────────────────────────────────────────────────────────────────────────────────
do $t$
declare n int; v_cu uuid; v_seller uuid; r record;
begin
  -- a) Invariante con los datos reales: a quien la venta acredita es el dueño del cliente.
  select count(*) into n from public.customers cu
   cross join lateral (select public._cx0c_atribucion(cu.id, null) a) x
   where x.a ->> 'estado' = 'cartera'
     and public._cc_vendedor_de_cliente(cu.id) is distinct from (x.a ->> 'seller_profile_id')::uuid;
  if n > 0 then raise exception 'CARTERA-DUENO-UNICO: % clientes con dueño distinto al de la venta', n; end if;

  -- b) Ningún cliente con cartera de cliente queda «sin vendedor» (el caso Elfego: con cuenta + cc_cartera_clientes).
  select count(*) into n from public.customers cu
   where exists (select 1 from public.cc_cartera_clientes k where k.customer_id = cu.id)
     and public._cc_vendedor_de_cliente(cu.id) is null;
  if n > 0 then raise exception 'CARTERA-DUENO-UNICO: % clientes con cc_cartera_clientes aparecen sin vendedor', n; end if;

  -- c) Sintética (se deshace): ficha CON cuenta, sin cc_cartera, con cc_cartera_clientes → ese vendedor, igual que la venta.
  select cu.id into v_cu from public.customers cu
   where cu.profile_id is not null and nullif(btrim(cu.seller_name), '') is null
     and not exists (select 1 from public.cc_cartera k where k.profile_id = cu.profile_id)
     and not exists (select 1 from public.cc_cartera_clientes k where k.customer_id = cu.id)
   limit 1;
  select p.id into v_seller from public.profiles p
   where p.active and public._es_vendedor_rol(p.role_id, p.meta) and not coalesce(p.interna, false) limit 1;
  if v_cu is not null and v_seller is not null then
    begin
      if public._cc_vendedor_de_cliente(v_cu) is not null then raise exception 'CARTERA-DUENO-UNICO: la ficha de prueba ya tenía vendedor'; end if;
      insert into public.cc_cartera_clientes (customer_id, seller_profile_id, asignado_at, asignado_por, motivo)
      values (v_cu, v_seller, now(), null, 'autoprueba');
      if public._cc_vendedor_de_cliente(v_cu) is distinct from v_seller then
        raise exception 'CARTERA-DUENO-UNICO: con cuenta no se ve la cartera del cliente'; end if;
      if (public._cx0c_atribucion(v_cu, null) ->> 'seller_profile_id')::uuid is distinct from v_seller then
        raise exception 'CARTERA-DUENO-UNICO: la venta no se acredita al mismo vendedor'; end if;
      raise exception using errcode = 'P0001', message = 'CARTERA_DUENO_UNICO_DESHACER';
    exception when raise_exception then
      if sqlerrm <> 'CARTERA_DUENO_UNICO_DESHACER' then raise; end if;
    end;
  end if;

  -- d) Clientes que YA tienen dos dueños (portal ≠ ficha): la venta se va al del portal. No se toca nada; se avisa.
  for r in select cu.id, cu.full_name, k1.seller_profile_id portal, k2.seller_profile_id ficha
             from public.customers cu
             join public.cc_cartera k1 on k1.profile_id = cu.profile_id
             join public.cc_cartera_clientes k2 on k2.customer_id = cu.id
            where k1.seller_profile_id <> k2.seller_profile_id loop
    raise notice 'CARTERA-DUENO-UNICO: cliente % (%) con dos dueños: portal % / ficha % (la venta va al del portal)', r.full_name, r.id, r.portal, r.ficha;
  end loop;
end $t$;
