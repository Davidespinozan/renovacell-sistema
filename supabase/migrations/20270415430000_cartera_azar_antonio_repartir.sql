-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- CARTERA · LO QUE LE CAYÓ AL AZAR A ANTONIO SE REPARTE ENTRE ALEJANDRA Y ROBERTO (16 dic 2026, David: «los 60 que
-- cayeron al azar repártelos entre Ale y Roberto, solo deja a Antonio con los suyos y los que dio de alta él mismo»).
--   En el reparto del 28 nov («Inicio del sistema») a Antonio le tocaron 61 clientes que NO eran suyos en Odoo
--   (60 activos y 1 ficha desactivada). Ninguno tiene pedido, cotización, conversación, seguimiento, nota ni
--   oportunidad. Los 60 activos pasan uno y uno (por orden alfabético) a Alejandra y a Roberto: 30 y 30; la ficha
--   desactivada se queda sin vendedor, como el resto de las desactivadas. Mismo rastro que cliente_vendedor_asignar
--   (historial + evento del cliente). El plazo de cartera no se reinicia (igual que cartera_transferir).
--   Solo se mueve la fila que sigue tal como la dejó el reparto (de Antonio, motivo «Inicio del sistema», cliente que no
--   es suyo en Odoo). Antonio conserva sus clientes de Odoo y los que él dio de alta o se asignó a mano.
--   La regla para adelante ya está en 20270415420000_reparto_sin_dueno.sql.
-- Rollback: cc_cartera_clientes_historial guarda que eran de Antonio (motivo de abajo).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_toño   constant uuid := '130e5fe4-15d0-41a5-bdea-744dad5d8b49';
  v_motivo constant text := 'Le cayó al azar a Antonio el 28 nov; se reparte entre Ventas (16 dic 2026)';
  v_ale uuid; v_rob uuid; v_n int; v_a int; v_r int; v_b int; v_quedan int;
begin
  select id into v_ale from public.profiles where email = 'alejandra@goldenplacenta.com' and role_id = 'pos' and coalesce(active, false);
  select id into v_rob from public.profiles where email = 'roberto@goldenplacenta.com' and role_id = 'pos' and coalesce(active, false);
  if v_ale is null or v_rob is null or not public._cc_vendedor_elegible(v_ale, true) or not public._cc_vendedor_elegible(v_rob, true) then
    raise exception 'CARTERA-AZAR: Alejandra o Roberto no reciben clientes nuevos; no se reparte nada';
  end if;

  create temp table _mov on commit drop as
    select k.customer_id, cu.active,
           case when not cu.active then null
                when row_number() over (partition by cu.active order by cu.full_name, cu.id) % 2 = 1 then v_ale else v_rob end as nuevo
      from public.cc_cartera_clientes k
      join public.customers cu on cu.id = k.customer_id
     where cu.id in (
    '01e26820-2900-428c-ae5e-ae9308346745', '06946982-0d32-40da-88db-167a68385871', '0b4e96bf-9bea-488b-8a35-92ad9c543b98',
    '0fc95608-7555-4c0d-8584-eb82836d7062', '11d50e08-e549-43c6-b385-6468f1418a9a', '1c66d3dc-2fa5-426a-bf08-f3e0b769cb6d',
    '2280ec42-92cf-402c-b465-fee0d341bd14', '2ed3e228-b582-482c-9b71-b1c4df6f389b', '36247083-d6db-43d6-8d28-ad67977c3ff9',
    '3a975d9f-eb38-4b96-bb0d-2a83d106c937', '3d2d22f7-1012-48df-83bf-fa932d8b05da', '3df3cd62-3882-4ba9-8b9f-d5d6774b54e1',
    '4bb32713-c85b-488d-a05d-fec3bb9ab1a5', '4c8e751a-b2cd-4e9c-971a-9eb4b0541ff5', '4dfefa3e-0532-46d7-85ee-bc01718a671d',
    '524d2561-e9a2-4171-8f5e-0c52b4e171d0', '56af1189-b546-4df7-af94-77ccf22df100', '5a419cbb-d972-4126-8bff-b8517f58baa3',
    '5a70c56f-64d1-4ca2-b97b-9e36742e1bc7', '5bdf2cdb-aa83-450a-bf99-65b299032baa', '5fe302b9-3868-4f2a-8bf3-a97cd68fcc71',
    '61f1b82f-72b7-4d90-a572-a7ee5685f85c', '6981fa65-da37-4316-9a1f-a6dc46dab48b', '6ab75b8c-0570-4d48-9948-ce5c56863e9f',
    '6d492626-10b5-4c8d-b421-84432f22395b', '71560764-e4e6-4915-a5fd-e6bdba79ae06', '76acdccd-1545-4658-a0d6-b69051da8321',
    '7b0471df-9557-47f1-9a5b-a210a63119ca', '7e8158a1-1ac7-4339-9c27-fb7073df1c42', '8276dcb4-0c95-4273-b137-0ba70d5d1c27',
    '8beb7fdf-aea7-4e15-b8f3-007bc4adf737', '8cdd413a-0846-434d-9799-ec8be1a5cb14', '91226571-57fc-40e2-be1d-c329fb348f2a',
    '96987447-fe60-4bbb-b756-c397b58ee7e1', '97e14d0f-9771-4823-ad37-4a29b76962ff', '9b4324db-91d9-4b30-9061-a1c87a43c53d',
    'a206174b-a0fe-4cd2-b993-0a559457f6a4', 'ba7cd4e5-20a6-4ff6-8312-65eb6e28b90d', 'bc26b271-d201-4335-b6b0-9c5a9cec2993',
    'bcab93a3-d86b-4c05-82b7-47a0edb3b76c', 'be0b88e4-ecb3-482c-80ea-5f51badca44b', 'be1df094-839a-4ba6-8d7f-2e27f294887b',
    'c3ee7d51-b164-4189-9f82-a0a17a50d8a6', 'c96f8b7d-7914-47bf-a491-1949c64283d9', 'cbd1775f-d5a0-4cb8-b2be-634f4be5a36f',
    'd0896445-9670-45b5-8335-b34842f25bce', 'd1386e83-330b-494b-a26a-0179d5278e43', 'd3d016aa-9d6e-4dc5-8391-c01b8aa61db1',
    'da1249ca-49eb-46ef-ae16-ed2737d525a9', 'e0db8a94-6e5d-48d1-a765-11944e9ad779', 'e3da8480-b8ed-480c-8994-44a22896ff68',
    'e73cecdd-fd3d-4aff-be89-cfb455d7c328', 'edd3dbbf-c9ea-403b-80cc-6837d3cc4c18', 'eedac277-55db-4634-b225-a03a7eeb49b9',
    'f00665c3-50b7-48b9-b246-ebd60f26f998', 'f128ebc8-4608-4bb9-9eda-3ba042bc1c73', 'f3bf12a9-c69e-4530-ad26-aa4fb13ee277',
    'f794255c-4d8e-42c8-80d4-a17cc9804186', 'f88b039c-c03a-489f-b73b-144691c736a2', 'f90cdc84-a13d-4548-8612-75b41737a92f',
    'fcaefccb-0554-4f94-8360-299c968ecfbb')
       and k.seller_profile_id = v_toño and k.motivo = 'Inicio del sistema'
       and lower(btrim(coalesce(cu.seller_name, ''))) <> 'antonio gallardo' and cu.profile_id is null;
  select count(*), count(*) filter (where nuevo = v_ale), count(*) filter (where nuevo = v_rob), count(*) filter (where nuevo is null)
    into v_n, v_a, v_r, v_b from _mov;
  if v_n < 55 or v_n > 61 then
    raise exception 'CARTERA-AZAR: se esperaban 61 clientes (mínimo 55) y hay %; revisar antes de aplicar', v_n;
  end if;

  update public.cc_cartera_clientes k
     set seller_profile_id = m.nuevo, asignado_at = now(), asignado_por = null, motivo = v_motivo
    from _mov m where k.customer_id = m.customer_id and m.nuevo is not null;
  delete from public.cc_cartera_clientes k using _mov m where k.customer_id = m.customer_id and m.nuevo is null;
  insert into public.cc_cartera_clientes_historial (customer_id, seller_anterior, seller_nuevo, actor_profile_id, motivo)
    select customer_id, v_toño, nuevo, null, v_motivo from _mov;
  insert into public.customer_events (customer_id, tipo, detalle, actor_profile_id, actor_rol)
    select customer_id, 'vendedor_asignado', jsonb_build_object('vendedor', nuevo, 'anterior', v_toño, 'por', 'cliente'), null, 'direccion' from _mov;

  -- Después: a Antonio no le queda ninguna fila del reparto que no sea de un cliente suyo en Odoo.
  select count(*) into v_quedan
    from public.cc_cartera_clientes k join public.customers cu on cu.id = k.customer_id
   where k.seller_profile_id = v_toño and k.motivo = 'Inicio del sistema'
     and lower(btrim(coalesce(cu.seller_name, ''))) <> 'antonio gallardo';
  if v_quedan > 0 then
    raise exception 'CARTERA-AZAR: a Antonio le quedan % clientes del reparto que no son suyos en Odoo', v_quedan;
  end if;
  raise notice 'CARTERA-AZAR: % a Alejandra, % a Roberto, % sin vendedor (ficha desactivada)', v_a, v_r, v_b;
end $$;
