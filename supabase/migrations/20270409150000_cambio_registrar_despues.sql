-- ============================================================================
-- CAMBIO DE PRODUCTO · REGISTRAR DESPUÉS (10 dic 2026, David: «¿hay maneras manuales de que el equipo vaya
-- registrando todo?»). Si el cambio ya ocurrió y el reenvío YA viajó en la caja de otro pedido (como Rocío), el
-- equipo lo registra a mano igual: «va junto con» acepta un pedido del mismo cliente que ya salió o ya se entregó, y en
-- cuanto Almacén prepara el reenvío, toma la salida, guía y entrega de ese pedido.
-- Rollback: recrear cambio_crear de 20270409140000 y drop trigger trg_cambio_sigue_anfitrion.
-- ============================================================================
do $f$
declare d text;
begin
  d := pg_get_functiondef('public.cambio_crear(uuid,uuid,jsonb,text,text,numeric,boolean,uuid,text)'::regprocedure);
  if position('v_h_status in (''cancelled'', ''shipped'', ''delivered'', ''fulfilled'')' in d) = 0 then raise exception 'cambio_crear no es la versión esperada'; end if;
  d := replace(d, 'v_h_status in (''cancelled'', ''shipped'', ''delivered'', ''fulfilled'')', 'v_h_status in (''cancelled'', ''draft'')');
  d := replace(d, 'debe ser un pedido del mismo cliente que todavía no sale', 'debe ser un pedido vigente del mismo cliente');
  execute d;
end $f$;

-- El reenvío recién preparado cuyo pedido anfitrión YA salió o se entregó: le sigue de inmediato.
create or replace function public._cambio_sigue_anfitrion()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare h record;
begin
  select id, status, external_ref, shipping_meta into h from public.orders where id = (new.shipping_meta ->> 'junto_con')::uuid;
  if not found or h.status not in ('shipped', 'delivered', 'fulfilled') then return new; end if;
  perform public._w1_trusted(true);
  update public.orders
     set status = case when h.status = 'fulfilled' then 'delivered' else h.status end,
         shipping_meta = shipping_meta || jsonb_strip_nulls(jsonb_build_object('carrier', h.shipping_meta -> 'carrier', 'tracking', h.shipping_meta -> 'tracking',
                                                                               'salio_con', h.external_ref, 'salio_con_at', now()))
   where id = new.id;
  perform public._w1_trusted(false);
  return new;
exception when others then
  raise warning 'CAMBIO: el reenvío % no siguió a su pedido: %', new.external_ref, sqlerrm;
  return new;
end;
$function$;
drop trigger if exists trg_cambio_sigue_anfitrion on public.orders;
create trigger trg_cambio_sigue_anfitrion after update of status on public.orders
  for each row when (new.status = 'packed' and old.status is distinct from 'packed' and new.shipping_meta ? 'junto_con')
  execute function public._cambio_sigue_anfitrion();
