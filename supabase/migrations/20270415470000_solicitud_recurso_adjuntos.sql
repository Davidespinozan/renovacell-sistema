-- ADJUNTOS EN SOLICITUDES DE RECURSO (18 dic 2026, Roberto: «habilitar opción de subir imagen, para cuando es necesario
-- anexar formatos o referencias»). Lista de archivos [{url, nombre, tipo}] que manda quien pide; Diseño los ve en su lista.
-- Tabla chica (5 filas) y columna con default constante (solo metadatos); lock_timeout para no esperar a nadie.
set lock_timeout = '3s';
alter table public.resource_requests add column if not exists adjuntos jsonb not null default '[]'::jsonb;
-- El bucket público `media` (biblioteca, catálogo) acepta también PDF para los formatos.
update storage.buckets
   set allowed_mime_types = array(select distinct unnest(allowed_mime_types || array['application/pdf']))
 where id = 'media' and not ('application/pdf' = any(allowed_mime_types));
