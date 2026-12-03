-- DUEÑO (3 dic 2026): «no quiero que les salga visible ningún usuario con @renovacell.mx, esos son míos nomás para uso
-- interno, ni en chats ni nada; el único que sí puede aparecerles es direccion@renovacell.mx porque es el que uso para
-- comunicarme con ellos». profiles ya las ocultaba (RLS por `interna`), pero el directorio del equipo (staff_directory,
-- de donde salen el «Nuevo mensaje», los grupos, los nombres y los selectores de personas) las mostraba. Ahora:
-- se ven las cuentas normales, direccion@ (la de David para hablar con ellos) y, si quien consulta ES una cuenta
-- interna (David probando), todas. Mismas columnas: nada que dependa de la vista cambia.
create or replace view public.staff_directory as
 SELECT p.id,
    COALESCE(NULLIF(p.meta ->> 'name'::text, ''::text), NULLIF(p.full_name, ''::text), 'Usuario'::text) AS name,
    p.meta ->> 'avatar_url'::text AS avatar_url,
    p.role_id
   FROM profiles p
  WHERE p.role_id <> 'doctor'::text AND auth.uid() IS NOT NULL
    AND (auth_role() = ANY (ARRAY['admin'::text, 'billing'::text, 'comm'::text, 'pos'::text, 'warehouse'::text, 'packing'::text, 'driver'::text]))
    AND (NOT COALESCE(p.interna, false)
         OR p.id = 'cdd6b7f8-5f9f-492c-8d72-07a49076d231'::uuid   -- direccion@renovacell.mx
         OR p.id = auth.uid()
         OR public._es_interna());
