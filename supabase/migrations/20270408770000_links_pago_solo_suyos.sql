-- LIGAS DE PAGO · cada vendedora ve solo las de sus clientes y sus ventas (4 dic 2026: a Alejandra le salía la liga de
-- Elfego, cliente de Antonio, y creía que le tocaba confirmarla). Dirección y Facturación ven todas. Solo función.
CREATE OR REPLACE FUNCTION public.links_pago_lista()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.auth_role() = any (array['pos', 'admin', 'billing'])) then raise exception 'NO_AUTORIZADO' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(public._lp_json(l) || jsonb_build_object('cliente', coalesce(c.full_name, p.full_name), 'vendedor', v.full_name,
                                     'es_mio', public._lp_vendedor(l.order_id) = auth.uid(), 'url_guardada', l.url)
                                   order by (l.estado in ('solicitado', 'enviado')) desc, l.created_at desc)
    from public.pago_links l join public.orders o on o.id = l.order_id left join public.customers c on c.id = o.customer_id
    left join public.profiles p on p.id = o.doctor_id left join public.profiles v on v.id = public._lp_vendedor(l.order_id)
   where (l.estado in ('solicitado', 'enviado') or l.updated_at > now() - interval '30 days')
     -- SOLO LO SUYO (4 dic 2026, David/Claudia): una vendedora ve las ligas de sus clientes (cartera) y de sus ventas;
     -- Dirección y Facturación ven todas.
     and (public.auth_role() <> 'pos' or public._lp_vendedor(l.order_id) = auth.uid()
          or (o.shipping_meta ->> 'seller_profile_id') = auth.uid()::text)), '[]'::jsonb);
end;
$function$;

