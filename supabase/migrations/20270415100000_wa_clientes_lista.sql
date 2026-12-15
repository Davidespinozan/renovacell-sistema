-- CLIENTES CON WHATSAPP (15 dic 2026, David: «hace falta la lista de todos los clientes con WhatsApp para prospectar o abrir
-- conversación en frío»). Solo lectura: los clientes activos de la cartera de quien pregunta (Dirección y jefe de ventas: todos)
-- que tienen un celular de 10 dígitos, con su última compra, cuándo se le escribió con mensaje aprobado y cuándo escribió él.
-- Escribirles sigue siendo cc_wa_escribir_cliente (mismo permiso, misma plantilla aprobada).
create or replace function public.cc_wa_clientes_lista() returns jsonb
  language plpgsql stable security definer set search_path = public as
$$
declare a record;
begin
  select * into a from public._dif_alcance();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'nombre', x.nombre, 'telefono', x.tel, 'vendedor', x.vendedor, 'tiene_cuenta', x.tiene_cuenta,
      'pedidos', x.pedidos, 'ultima_compra', x.ultima_compra, 'ultimo_escrito', x.ultimo_escrito,
      'ultimo_entrante', x.ultimo_entrante, 'baja_promos', x.baja) order by x.ultima_compra desc nulls last, x.nombre)
    from (
      select c.id, initcap(lower(btrim(c.full_name))) nombre, t.tel, c.profile_id is not null tiene_cuenta,
             (select p.full_name from public.profiles p where p.id = public._cc_vendedor_de_cliente(c.id)) vendedor,
             o.n pedidos, o.ultima ultima_compra,
             (select max(e.created_at) from public.cc_wa_plantilla_envios e where right(e.wa_id, 10) = t.tel) ultimo_escrito,
             (select max(k.ultimo_entrante_at) from public.cc_wa_contactos k where right(k.wa_id, 10) = t.tel) ultimo_entrante,
             exists (select 1 from public.cc_wa_bajas_promo b where right(b.wa_id, 10) = t.tel) baja
        from public.customers c
        cross join lateral (select public._difwa_tel(c.id) tel) t
        left join lateral (select count(*) n, max(od.created_at) ultima from public.orders od
                            where od.customer_id = c.id and od.status not in ('cancelled', 'draft')) o on true
       where c.active and t.tel is not null
         and (a.todos or public._cc_vendedor_de_cliente(c.id) = a.uid)
    ) x), '[]'::jsonb);
end;
$$;
revoke all on function public.cc_wa_clientes_lista() from public, anon;
grant execute on function public.cc_wa_clientes_lista() to authenticated;
