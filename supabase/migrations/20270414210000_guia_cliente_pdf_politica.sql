-- GUÍA DEL CLIENTE EN PDF · corrige las políticas de storage de 20270414200000: _sec_c1_pos_ve_pedido no es ejecutable
-- por authenticated (la subida fallaba). _sec_c1_ve_pedido sí lo es y respeta el RLS de orders (la vendedora solo ve
-- los suyos).
drop policy if exists shipping_labels_cliente_pos_write on storage.objects;
create policy shipping_labels_cliente_pos_write on storage.objects for insert to authenticated
  with check (bucket_id = 'shipping-labels' and (storage.foldername(name))[1] = 'cliente'
    and public.auth_role() = 'pos' and public._sec_c1_ve_pedido(((storage.foldername(name))[2])::uuid));
drop policy if exists shipping_labels_cliente_pos_read on storage.objects;
create policy shipping_labels_cliente_pos_read on storage.objects for select to authenticated
  using (bucket_id = 'shipping-labels' and (storage.foldername(name))[1] = 'cliente'
    and public.auth_role() = 'pos' and public._sec_c1_ve_pedido(((storage.foldername(name))[2])::uuid));
