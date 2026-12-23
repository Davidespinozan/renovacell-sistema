-- BIBLIOTECA CON VIDEOS (22 dic 2026, Alberto: «subí un video y no se ve»). El bucket `media` solo aceptaba imágenes y
-- PDF de hasta 10 MB: el video se rechazaba y la pantalla lo guardaba como data-URI (13 MB) dentro de `assets`. Ahora
-- acepta videos (mp4, mov, webm, 3gp) y archivos de hasta 50 MB.
update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = array['application/pdf', 'image/heif', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/jpeg',
                                  'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp']
 where id = 'media';
