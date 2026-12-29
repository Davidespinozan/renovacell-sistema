// Multi-ubicación de entrega (Fase 1) — helpers PUROS (sin red). Adaptan el catálogo
// `doctor_locations` al snapshot de envío del pedido y convierten el domicilio legacy.
// SOLO entrega: nunca tocan datos fiscales (meta.fiscal).
import type { Database } from '../database.types'
import { isAddressDeliverable, type ShippingAddress } from './shippingAddress'

// C360-F3 · tipo/municipio (migración 121); opcionales hasta regenerar los tipos contra producción.
// tipo/municipio (C360-F3) se declaran aquí igual con o sin tipos regenerados (en la BD son columnas de 121).
export type DoctorLocation = Omit<Database['public']['Tables']['doctor_locations']['Row'], 'tipo' | 'municipio'> & { tipo?: string | null; municipio?: string | null }
export const TIPOS_DOMICILIO: Array<{ key: string; label: string }> = [
  { key: 'CONSULTORIO', label: 'Consultorio' }, { key: 'CLINICA_HOSPITAL', label: 'Clínica / Hospital' }, { key: 'CASA', label: 'Casa' },
  { key: 'OFICINA', label: 'Oficina' }, { key: 'ALMACEN', label: 'Almacén' },
  // OCURRE (28 dic 2026, Claudia): la sucursal de la paquetería; el servidor marca las referencias como Ocurre.
  { key: 'OCURRE_DHL', label: 'Ocurre DHL' }, { key: 'OCURRE_ESTAFETA', label: 'Ocurre Estafeta' }, { key: 'OTRO', label: 'Otro' },
]
export type DoctorLocationInput = Database['public']['Tables']['doctor_locations']['Insert']

// Ubicación → estructura EXACTA de orders.shipping_meta.address (ShippingAddress), para que la
// fase 2 la copie tal cual al pedido y deliveryOf()/la guía la lean sin cambios.
export function locationToShippingAddress(loc: DoctorLocation): ShippingAddress {
  const line1 = [loc.line1, loc.exterior_number, loc.interior_number ? `Int. ${loc.interior_number}` : '']
    .map((s) => (s ?? '').trim()).filter(Boolean).join(' ')
  return {
    line1,
    colonia: loc.neighborhood ?? undefined,
    cp: loc.postal_code || undefined,
    city: loc.city || undefined,
    state: loc.state || undefined,
    refs: loc.reference_notes ?? undefined,
    phone: loc.contact_phone ?? undefined,
    contact: loc.contact_name?.trim() || undefined,   // QUIÉN RECIBE (8 dic 2026): antes se perdía al pasar al pedido
  }
}

// Domicilio legacy (profiles.meta.shipping) → campos de doctor_locations para un futuro backfill.
// NO modifica meta.shipping; solo produce la representación. Devuelve null si no hay calle.
export function legacyShippingToLocation(shipping: ShippingAddress | null | undefined, doctorId: string, name = 'Principal'): DoctorLocationInput | null {
  if (!shipping || !shipping.line1?.trim()) return null
  return {
    doctor_id: doctorId,
    name,
    line1: shipping.line1.trim(),
    neighborhood: shipping.colonia ?? null,
    postal_code: (shipping.cp ?? '').trim(),
    city: (shipping.city ?? '').trim(),
    state: (shipping.state ?? '').trim(),
    reference_notes: shipping.refs ?? null,
    contact_phone: shipping.phone ?? null,
    contact_name: shipping.contact ?? null,
    is_default: true,
    active: true,
  }
}

// Solo las ubicaciones utilizables (activas).
export function activeLocations(locations: DoctorLocation[]): DoctorLocation[] {
  return locations.filter((l) => l.active)
}

// La default UTILIZABLE: activa y marcada default; si no hay marcada, la primera activa; si no
// hay activas, null. (Determinista para el selector de la fase 2.)
export function defaultLocation(locations: DoctorLocation[]): DoctorLocation | null {
  const act = activeLocations(locations)
  return act.find((l) => l.is_default) ?? act[0] ?? null
}

// Resumen legible de una ubicación en una línea (para tarjetas del perfil y selector).
export function summarizeLocation(loc: DoctorLocation): string {
  const num = [loc.exterior_number, loc.interior_number ? `Int. ${loc.interior_number}` : '']
    .map((s) => (s ?? '').trim()).filter(Boolean).join(' ')
  return [[loc.line1, num].filter(Boolean).join(' '), loc.neighborhood, loc.postal_code ? `C.P. ${loc.postal_code}` : '', loc.city, loc.state]
    .map((s) => (s ?? '').trim()).filter(Boolean).join(', ')
}

// PRESELECCIÓN de checkout (Fase 2), determinista y SIN elegir en silencio:
//  - 0 activas          → 'none'            (hay que capturar una dirección)
//  - 1 activa           → 'auto'            (se selecciona sola)
//  - N con default      → 'auto'            (la default)
//  - N sin default      → 'requires-choice' (el doctor DEBE elegir explícitamente)
export type LocationSelectionMode = 'none' | 'auto' | 'requires-choice'
export interface LocationSelection { mode: LocationSelectionMode; selectedId: string | null }

export function initialLocationSelection(locations: DoctorLocation[]): LocationSelection {
  const act = activeLocations(locations)
  if (act.length === 0) return { mode: 'none', selectedId: null }
  if (act.length === 1) return { mode: 'auto', selectedId: act[0].id }
  const def = act.find((l) => l.is_default)
  if (def) return { mode: 'auto', selectedId: def.id }
  return { mode: 'requires-choice', selectedId: null }
}

// ¿Ofrecer la dirección legacy (profiles.meta.shipping) como opción? SOLO si el doctor aún no
// tiene ubicaciones activas y la legacy es usable. Nunca migra sola (evita duplicados por render).
export function shouldOfferLegacy(locations: DoctorLocation[], legacy: ShippingAddress | null | undefined): boolean {
  // Solo se ofrece si está COMPLETO para entregar (C.P. y teléfono incluidos); si no, se pide capturar la dirección.
  return activeLocations(locations).length === 0 && isAddressDeliverable(legacy)
}
