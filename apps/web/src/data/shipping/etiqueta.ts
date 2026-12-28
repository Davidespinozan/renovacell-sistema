// IMPRIMIR UNA GUÍA YA HECHA (28 dic 2026, David: «que una vez subida la guía Blanca la pueda imprimir»).
//
// Hasta hoy, la etiqueta solo se podía volver a imprimir desde «Guías» y SOLO si la había hecho el sistema por API:
// la guía capturada a mano se guardaba con su PDF (label_path) y ese archivo no se leía en ninguna pantalla, así que
// quien empaca no tenía de dónde sacarla. Aquí quedan los dos caminos en uno solo, para cualquier pantalla.
//
// Quién puede: el permiso es del servidor, no de la pantalla. El archivo guardado lo pueden leer Dirección, Almacén y
// Empaque (política `shipping_labels_read`), y la etiqueta del proveedor la pide quien sea de logística (`get_label`),
// que también incluye a Empaque. Blanca entra en los dos.
import { hasSupabase, supabase } from '../../lib/supabase'
import { etiquetaDeGuia } from './provider'

export interface GuiaImprimible { id: string; order_id: string; label_url?: string | null; label_path?: string | null }

/** Enlace para imprimir la etiqueta de una guía. null = esa guía no tiene nada que imprimir (se capturó sin archivo). */
export async function enlaceEtiqueta(g: GuiaImprimible): Promise<string | null> {
  // 1) el PDF que alguien subió al registrar la guía: es el mismo papel que se pega a la caja.
  if (g.label_path && hasSupabase) {
    const { data } = await supabase.storage.from('shipping-labels').createSignedUrl(g.label_path, 3600)
    if (data?.signedUrl) return data.signedUrl
  }
  // 2) la del proveedor (DHL): se pide de nuevo, no se vuelve a comprar la guía.
  try {
    const e = await etiquetaDeGuia(g.order_id)
    if (e?.url) return e.url
  } catch { /* sin proveedor configurado o guía a mano: se cae al enlace guardado */ }
  // 3) lo último: el enlace que quedó guardado al generarla (puede estar vencido, pero es mejor que nada).
  return g.label_url?.trim() ? g.label_url : null
}
