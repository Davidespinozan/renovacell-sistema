-- NOTAS DEL PEDIDO · NOMBRES (7 dic 2026). Almacén no puede leer el perfil de los vendedores (RLS de profiles), así que
-- la nota guarda el nombre de quien la escribió y de quien la resolvió. Los llena la base; el cliente no los manda.
-- Rollback: drop trigger trg_nota_pedido_nombres on public.order_notas; drop function public._nota_pedido_nombres();
--           alter table public.order_notas drop column autor_nombre, drop column resuelta_por_nombre;
alter table public.order_notas add column if not exists autor_nombre text;
alter table public.order_notas add column if not exists resuelta_por_nombre text;

create or replace function public._nota_pedido_nombres() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if tg_op = 'INSERT' then
    select coalesce(nullif(btrim(p.full_name), ''), p.email) into v from public.profiles p where p.id = new.autor_id;
    new.autor_nombre := v;
  elsif new.resuelta_por is distinct from old.resuelta_por then
    select coalesce(nullif(btrim(p.full_name), ''), p.email) into v from public.profiles p where p.id = new.resuelta_por;
    new.resuelta_por_nombre := v;
  end if;
  if tg_op = 'UPDATE' then new.autor_nombre := old.autor_nombre; end if;
  return new;
end;
$$;
revoke all on function public._nota_pedido_nombres() from public, anon, authenticated;
drop trigger if exists trg_nota_pedido_nombres on public.order_notas;
create trigger trg_nota_pedido_nombres before insert or update on public.order_notas
  for each row execute function public._nota_pedido_nombres();
