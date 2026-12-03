-- DUEÑO (3 dic 2026): «no me gusta que cuando ellos vean mi usuario les salga Dirección; que les aparezca como Sistemas».
-- Su cuenta (direccion@renovacell.mx) sigue siendo de Dirección por dentro (mismos permisos); solo cambia la etiqueta que
-- ve el equipo. El directorio del equipo expone un «puesto» opcional (profiles.meta.puesto) que, si existe, se muestra en
-- lugar del nombre del rol. Columna agregada AL FINAL de la vista: lo que ya la lee no cambia.
create or replace view public.staff_directory as
 SELECT p.id,
    COALESCE(NULLIF(p.meta ->> 'name'::text, ''::text), NULLIF(p.full_name, ''::text), 'Usuario'::text) AS name,
    p.meta ->> 'avatar_url'::text AS avatar_url,
    p.role_id,
    NULLIF(btrim(p.meta ->> 'puesto'::text), ''::text) AS puesto
   FROM profiles p
  WHERE p.role_id <> 'doctor'::text AND auth.uid() IS NOT NULL
    AND (auth_role() = ANY (ARRAY['admin'::text, 'billing'::text, 'comm'::text, 'pos'::text, 'warehouse'::text, 'packing'::text, 'driver'::text]))
    AND (NOT COALESCE(p.interna, false)
         OR p.id = 'cdd6b7f8-5f9f-492c-8d72-07a49076d231'::uuid   -- direccion@renovacell.mx
         OR p.id = auth.uid()
         OR public._es_interna());

update public.profiles set meta = coalesce(meta, '{}'::jsonb) || '{"puesto":"Sistemas"}'::jsonb
 where id = 'cdd6b7f8-5f9f-492c-8d72-07a49076d231';
