-- 22 dic 2026 (Claudia): «son precios que se registraron más IVA pero debe ser sin IVA». Las 6 compras MANUALES a
-- Farmacon del 11 dic (Mounjaro y Saxenda, tasa cero) se registraron con «+ IVA 16 %» y se pagaron con ese monto.
-- Total y pago quedan igual al subtotal. El costo unitario del renglón (sin IVA) ya era correcto.
do $$
declare v_ids uuid[] := array['91277697-59f1-4468-80ec-cd9e17281970','408666d8-d06a-48ca-84f7-b8c73d8f4c53',
  'e6a79e62-8820-463e-92be-047fd8a08643','613b1dc2-466e-4d57-9f95-d425384b7ad5','e5aec903-7896-4fe1-88f9-249c77ef1ac0',
  '533d4040-6565-403f-a56f-e8d17fb5c4b6']::uuid[]; c record;
begin
  for c in select id, total, subtotal from public.compras where id = any(v_ids) and total > subtotal and origen = 'manual' loop
    update public.pagos_proveedor p set monto = c.subtotal,
           notas = coalesce(p.notas, '') || ' · corregido sin IVA 22 dic (antes ' || p.monto || ')'
      from public.replenishments r where r.id = p.replenishment_id and r.compra_id = c.id and p.monto = c.total;
    update public.compras set total = subtotal where id = c.id;
    insert into public.audit_logs (actor, action, resource_type, resource_id, payload)
    values (null, 'Compra corregida sin IVA', 'compra', c.id::text,
            jsonb_build_object('antes', c.total, 'ahora', c.subtotal, 'motivo', 'Claudia 22 dic: precios sin IVA (tasa cero)'));
  end loop;
end $$;
