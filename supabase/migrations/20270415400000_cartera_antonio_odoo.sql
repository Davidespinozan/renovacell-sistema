-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- CARTERA · LOS CLIENTES DE ANTONIO EN ODOO SON DE ANTONIO (16 dic 2026, David: «los clientes que son de Antonio le
-- salen a otros, incluso se les está sumando a sus comisiones»).
--   Causa: el vendedor Odoo «Antonio Gallardo» nunca tuvo equivalencia confirmada (solo Roberto y Alejandra, 15 oct).
--   Para el sistema sus 152 clientes de Odoo estaban «sin vendedor», y el reparto del 28 nov («Inicio del sistema»,
--   cartera_asignar_sin_vendedor al azar) los repartió entre los tres vendedores: 38 quedaron con Roberto y 29 con
--   Alejandra. Cuando Antonio les vende, la venta se acredita al dueño de cartera (CX-0c) y cuenta para su comisión.
--   Auditoría contra «BASE DE CLIENTES DE RENOVACELL.xlsx» (16 dic): los 67 coinciden por la base y por la ficha
--   (customers.seller_name); ninguno tiene pedido, cotización, conversación, seguimiento, oportunidad, nota ni llamada
--   con el vendedor al que le tocó: lo único que existe es la fila del reparto.
--   1) Equivalencia «Antonio Gallardo» → Antonio: sus clientes de Odoo ya no vuelven a contar como «sin vendedor».
--   2) Los 67 pasan a la cartera de Antonio con el mismo rastro que deja cliente_vendedor_asignar (historial + evento
--      del cliente). Solo se mueve la fila que sigue tal como la dejó el reparto (mismo vendedor y motivo «Inicio del
--      sistema»); lo que alguien haya reasignado a mano después no se toca. El plazo de cartera no se reinicia.
--   No toca pedidos: el vendedor de los pedidos ya capturados es inmutable (CX-0c) y se corrige aparte.
-- Rollback: cc_cartera_clientes_historial guarda el vendedor anterior de cada uno (motivo de abajo); borrar la fila
--   'Antonio Gallardo' de cc_cartera_historica_equivalencias.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_toño   constant uuid := '130e5fe4-15d0-41a5-bdea-744dad5d8b49';
  v_motivo constant text := 'Cliente de Antonio en Odoo; corrige el reparto del 28 nov (16 dic 2026)';
  v_n int; v_quedan int;
begin
  if not exists (select 1 from public.profiles p where p.id = v_toño and p.email = 'antonio@goldenplacenta.com'
                    and coalesce(p.active, false) and public._es_vendedor_rol(p.role_id, p.meta)) then
    raise exception 'CARTERA-ANTONIO: Antonio no está activo como vendedor; no se asigna nada';
  end if;

  insert into public.cc_cartera_historica_equivalencias (seller_name_odoo, seller_profile_id, autorizado_por, motivo)
  values ('Antonio Gallardo', v_toño, null, 'Confirmada por el dueño (16 dic 2026)')
  on conflict (seller_name_odoo) do nothing;

  create temp table _mov on commit drop as
    select k.customer_id, k.seller_profile_id as anterior
      from public.cc_cartera_clientes k
      join public.customers cu on cu.id = k.customer_id
      join public.profiles v on v.id = k.seller_profile_id
     where cu.id in (
    '003d30ba-e4c0-43db-b1f4-2dc35799b035', '02bee9e1-886a-4280-a759-44b3674f27dd', '0561275e-6f43-4d3c-b04a-5c5299a01ae2',
    '094c7a39-628f-414d-8015-77075e6610ca', '0a75a5f3-6fc0-4709-a2b7-64f1e9678b20', '0c5102f2-34c2-472a-99d7-619dc4635e6a',
    '0fbfe536-3401-4694-89a3-481361dde42a', '116b9c61-95b8-4159-94b6-3e71aaac2eca', '16d460b2-9f4d-49da-9b63-76f427339dcb',
    '1b5d873e-cdbe-4bc1-9020-80102a1ce3b5', '1f8a89c5-1086-499e-8257-d913f3a34258', '28b0fe22-e870-480f-af35-dde699de85ca',
    '2a136206-4149-4a8d-809d-637443c752a9', '2ad4e37f-f078-47bc-8c3d-7ed32062668d', '31f2b64b-dd3a-4d71-af90-7d918cbdc34b',
    '33a31819-ff22-4941-a983-119685d99825', '3c768b87-9cd8-45da-a29b-dc64b33f6d6e', '3e710fcb-5f09-4c07-9d07-faa8f24666ba',
    '419547a1-965b-4835-af34-54f0e5eeb6bb', '462ce1a4-b898-421a-9079-fb6a19e1fe4e', '49bbab20-93b8-4ff0-966d-89b5180c56be',
    '52ce9514-eb2b-41d9-a10b-28f344ca39ff', '5594a989-1ed1-4d93-9860-bf5eea203ecc', '563f7471-2817-4b3a-8ca5-7ddc01819f48',
    '5ba73311-ffc7-40cc-916d-70ddcbbf019f', '6862a1fa-0d9d-49cd-bfdb-0e75c0efcc2a', '6b2107d8-90de-471f-a5ce-5f9aece32192',
    '71dbf79d-30a9-498c-845f-03630854dd47', '75b33d48-2ca7-4e12-9f13-79869d960bb9', '7a534469-215e-4a15-98ef-98e6c938b2ac',
    '7d2ab5fe-40e0-44ac-b8cd-1b444046aae3', '7d72d853-02d6-4b67-8ea2-e3934551ad64', '85ae0689-f09e-4c0b-8bb7-4b32b8a84498',
    '85f1316a-d386-41f7-9495-a2db3f01d4d5', '8754c22e-66ca-493f-9b0d-b434f6c324a3', '95f33133-dc54-420f-84f7-849a28db7f67',
    '9771a24d-9605-4677-b1a8-1df7f1b06a29', '97e6742d-14d8-4573-a41b-d969375fecc0', '9835e61d-0d8f-442d-93ae-647a69539eec',
    '9cf69ac4-085f-42fc-927f-582edca1d114', '9f9ae69d-391e-4c67-96ff-d970fe96a74b', 'a01e77a6-fb85-40bd-b5ce-018014440ceb',
    'a1b3db37-d522-4253-99ad-ecf6b931801c', 'a5e16572-6926-4d9e-a72d-aee73ebde89a', 'a621f697-74d3-4d05-8e88-9f3ab63126c4',
    'aeb43ccd-0e65-4e38-9913-d6e9d0e52a4e', 'b7b158d9-8eec-4947-89d5-8c40cad99173', 'bce566cd-6a48-462f-9a80-0d30abb3c03d',
    'cff6c80e-a218-4334-8cad-e0efefe727f5', 'd2893048-83d8-41b6-ab62-579292e54918', 'd3420d70-1d24-45b1-b7ec-f32737fa3a95',
    'e0079eac-a28d-421b-9011-3df63812fbb0', 'e1930c68-d56e-402e-b97c-d6593a8e514a', 'e20ecf44-c8ff-46b2-a870-e87baf18589f',
    'e6cdc823-e3bb-422c-b560-e24892dbcf7c', 'edd24454-0664-4de3-b6f5-04f3af7d706b', 'ef31ab96-daa7-4839-bc91-86ec87215d6c',
    'eface9cd-3507-405c-8fb1-24b4761b6c8b', 'f3b5a7a8-5806-4aa4-9297-8855baa61684', 'f3e1191f-acdb-4b3f-8cdf-c3093ed8d16a',
    'f7c3579d-b539-4e25-86ba-9b632b7eb931', 'f8d39d91-57ce-4249-ae6f-851af91d5903', 'fb118fd3-217c-4041-97ac-2b2df2b4d1a4',
    'fdc3d077-3c01-4360-bd6d-71e624648a76', 'feadb2c2-dd81-47a9-a7e3-f6a089a95e1d', 'ff5b4789-fa3d-481c-9472-e29731ee2241',
    'ff7bb6dd-ddac-442e-b5b1-17bb03171a31')
       and lower(btrim(cu.seller_name)) = 'antonio gallardo' and cu.active and cu.profile_id is null
       and v.email in ('roberto@goldenplacenta.com', 'alejandra@goldenplacenta.com')
       and k.motivo = 'Inicio del sistema';
  select count(*) into v_n from _mov;
  if v_n < 60 or v_n > 67 then
    raise exception 'CARTERA-ANTONIO: se esperaban 67 clientes (mínimo 60) y hay %; revisar antes de aplicar', v_n;
  end if;

  update public.cc_cartera_clientes k
     set seller_profile_id = v_toño, asignado_at = now(), asignado_por = null, motivo = v_motivo
    from _mov m where k.customer_id = m.customer_id;
  insert into public.cc_cartera_clientes_historial (customer_id, seller_anterior, seller_nuevo, actor_profile_id, motivo)
    select customer_id, anterior, v_toño, null, v_motivo from _mov;
  insert into public.customer_events (customer_id, tipo, detalle, actor_profile_id, actor_rol)
    select customer_id, 'vendedor_asignado', jsonb_build_object('vendedor', v_toño, 'anterior', anterior, 'por', 'cliente'), null, 'direccion' from _mov;

  -- Después: ningún cliente activo de Antonio en Odoo sigue con la fila del reparto a nombre de otro.
  select count(*) into v_quedan
    from public.customers cu join public.cc_cartera_clientes k on k.customer_id = cu.id
   where lower(btrim(cu.seller_name)) = 'antonio gallardo' and cu.active
     and k.seller_profile_id <> v_toño and k.motivo = 'Inicio del sistema';
  if v_quedan > 0 then
    raise exception 'CARTERA-ANTONIO: quedan % clientes de Antonio con la fila del reparto a nombre de otro vendedor', v_quedan;
  end if;
  raise notice 'CARTERA-ANTONIO: % clientes pasaron a la cartera de Antonio', v_n;
end $$;
