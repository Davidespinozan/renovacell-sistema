-- ============================================================================
-- 7 dic 2026 · Claudia (Facturación / Compras)
-- 1) Ficha del cliente: cada factura trae order_id y doc_id para poder abrirla / bajar su PDF.
--    Se parcha cliente_360 en sitio (misma definición de prod + 2 llaves); aborta si el ancla no está una sola vez.
-- 2) Tarjetas de crédito de la empresa (Invex, Banorte) para pagar compras a proveedores.
--    company_bank_accounts.tipo: 'cuenta' (a la que transfiere el cliente) | 'tarjeta_credito' (solo para pagar).
--    El doctor NUNCA ve tarjetas (RLS) y la app las separa de las cuentas de cobro.
-- Rollback: alter table company_bank_accounts drop column tipo (tras borrar las tarjetas); política anterior abajo;
--           cliente_360 se restaura quitando 'order_id', o.id, 'doc_id', f.id,.
-- ============================================================================

do $$
declare d text; ancla text := 'jsonb_build_object(''pedido'', o.external_ref, ''tipo'', f.kind'; n int;
begin
  d := pg_get_functiondef('public.cliente_360(uuid)'::regprocedure);
  n := (length(d) - length(replace(d, ancla, ''))) / length(ancla);
  if n <> 1 then raise exception 'cliente_360: ancla de facturas encontrada % veces (se esperaba 1)', n; end if;
  d := replace(d, ancla, 'jsonb_build_object(''pedido'', o.external_ref, ''order_id'', o.id, ''doc_id'', f.id, ''tipo'', f.kind');
  execute d;
end $$;

alter table public.company_bank_accounts add column if not exists tipo text not null default 'cuenta';
alter table public.company_bank_accounts drop constraint if exists ck_company_bank_tipo;
alter table public.company_bank_accounts add constraint ck_company_bank_tipo check (tipo in ('cuenta', 'tarjeta_credito'));
comment on column public.company_bank_accounts.tipo is
  'cuenta = se le muestra al cliente para transferir; tarjeta_credito = solo para pagar compras/gastos (nunca al doctor).';

-- Antes: using (active OR auth_role() = 'admin')
drop policy if exists company_bank_read on public.company_bank_accounts;
create policy company_bank_read on public.company_bank_accounts for select to authenticated
  using ((active and (tipo = 'cuenta' or coalesce(public.auth_role(), '') <> 'doctor')) or public.auth_role() = 'admin');

insert into public.company_bank_accounts (bank_name, beneficiary_name, tipo, active, is_default, display_order)
select v.n, 'RENOVACELL', 'tarjeta_credito', true, false, 100 + v.o
from (values ('Tarjeta de crédito Invex', 1), ('Tarjeta de crédito Banorte', 2)) v(n, o)
where not exists (select 1 from public.company_bank_accounts b where b.bank_name = v.n);
