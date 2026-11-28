// Puente de autenticación con Supabase Auth + perfil (profiles).
// Traduce el perfil de la base a la forma que espera la app (rol/verificado/caps).
// La seguridad real la impone el RLS; aquí solo mapeamos.
import { bajaAvisosDeEsteDispositivo } from '../data/ops/push'
import { supabase } from '../lib/supabase'
import { anotarSalida, marcarSalidaPedida } from './diagnosticoSesion'
import type { RoleKey } from '../app/roles'
import { atenderSuspension, CUENTA_SUSPENDIDA_MSG } from './suspension'

// La base tiene 8 roles; la app usa 5. Mapeo seguro (packing→almacén, billing/comm→admin).
export const ROLE_MAP: Record<string, RoleKey> = {
  admin: 'admin', doctor: 'doctor', warehouse: 'warehouse', packing: 'packing',   // AUXILIAR DE ALMACÉN: su propio menú (empaque, despacho e inventario físico)
  pos: 'pos', billing: 'admin', comm: 'admin', driver: 'driver',
}

export interface Session {
  role: RoleKey
  verified: boolean
  name: string
  email: string
  capabilities: string[]
  avatarUrl?: string
}

function toSessionRow(row: { role_id: string | null; verified: boolean | null; full_name: string | null; meta: unknown }, email: string): Session {
  const meta = (row.meta ?? {}) as { capabilities?: string[]; name?: string; avatar_url?: string }
  return {
    role: ROLE_MAP[row.role_id ?? 'doctor'] ?? 'doctor',
    verified: Boolean(row.verified),
    name: meta.name ?? row.full_name ?? email,
    email,
    capabilities: meta.capabilities ?? [],
    avatarUrl: meta.avatar_url ?? undefined,
  }
}

// Resultado de leer el perfil: la sesión, `null` si no hay perfil, o 'suspendida' si el
// servidor negó la lectura con CUENTA_SUSPENDIDA o el perfil trae active = false.
// SESIÓN ESTABLE (15 nov 2026, equipo: "nos está sacando de la sesión constantemente"). Un fallo de red al leer el perfil
// ya no se trata como "sin perfil": se distingue ('red') para reintentar y, si sigue sin red, usar el perfil guardado de
// ESA misma cuenta. Solo "sin perfil" (no existe) y "suspendida" sacan a la persona.
const CLAVE_PERFIL = 'rc_perfil_sesion'
function guardarPerfil(userId: string, s: Session) { try { localStorage.setItem(CLAVE_PERFIL, JSON.stringify({ uid: userId, s })) } catch { /* sin almacenamiento */ } }
function perfilGuardado(userId: string): Session | null {
  try { const v = JSON.parse(localStorage.getItem(CLAVE_PERFIL) ?? 'null') as { uid?: string; s?: Session } | null; return v?.uid === userId && v.s ? v.s : null } catch { return null }
}
export function olvidarPerfilGuardado() { try { localStorage.removeItem(CLAVE_PERFIL) } catch { /* sin almacenamiento */ } }

async function fetchProfile(userId: string, email: string): Promise<Session | null | 'suspendida' | 'red'> {
  const { data, error } = await supabase
    .from('profiles')
    .select('role_id, verified, full_name, meta, active')
    .eq('id', userId)
    .single()
  if (error) {
    if (atenderSuspension(error.message)) return 'suspendida'
    // PGRST116 = la consulta no trajo el perfil: de verdad no existe. Lo demás (red, tiempo, servidor) es pasajero.
    return (error as { code?: string }).code === 'PGRST116' ? null : 'red'
  }
  if (!data) return null
  if (data.active === false) return 'suspendida'
  const ses = toSessionRow(data, email)
  // EVENTOS CON EQUIPO (2 nov 2026) · quien está en el equipo de un evento abierto ve Eventos y Caja aunque no tenga la
  // capacidad (se lee al entrar o recargar). Almacén (Alberto) los administra siempre.
  if (ses.role !== 'doctor' && !ses.capabilities.includes('eventos')) {
    if (ses.role === 'warehouse') ses.capabilities = [...ses.capabilities, 'eventos']
    else {
      const { data: m } = await supabase.from('custody_members' as never).select('custody_id, custodies!inner(status)').eq('profile_id', userId).eq('custodies.status', 'abierta').limit(1)
      if (Array.isArray(m) && m.length) ses.capabilities = [...ses.capabilities, 'eventos']
    }
  }
  guardarPerfil(userId, ses)
  return ses
}
/** Lee el perfil reintentando los fallos pasajeros (1 s, 2 s, 4 s). */
async function perfilConReintento(userId: string, email: string): Promise<Session | null | 'suspendida' | 'red'> {
  for (let i = 0; i < 4; i++) {
    const r = await fetchProfile(userId, email)
    if (r !== 'red') return r
    if (i < 3) await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i))
  }
  return 'red'
}

export async function signInSupabase(email: string, password: string): Promise<{ session?: Session; error?: string }> {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
  if (error) {
    const m = /invalid login/i.test(error.message) ? 'Correo o contraseña incorrectos.' : error.message
    return { error: m }
  }
  const session = await perfilConReintento(data.user.id, data.user.email ?? email)
  if (session === 'red') return { error: 'No hay conexión con el servidor. Revisa tu señal e intenta de nuevo.' }
  if (session === 'suspendida') {
    // W6-A1: la cuenta existe pero Dirección la suspendió. Sin sesión colgada.
    marcarSalidaPedida(); await supabase.auth.signOut()
    return { error: CUENTA_SUSPENDIDA_MSG }
  }
  if (!session) {
    // #9: no dejar una sesión autenticada colgada si el perfil no existe.
    marcarSalidaPedida(); await supabase.auth.signOut()
    return { error: 'No se encontró tu perfil. Contacta a Administración.' }
  }
  return { session }
}

// Sesión activa al recargar (si hay una guardada). Devuelve null si no hay.
export async function currentSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession()
  const u = data.session?.user
  if (!u) {
    // Había alguien dentro en este dispositivo (perfil guardado) y la sesión ya no está: no la cerró la persona.
    try { if (localStorage.getItem(CLAVE_PERFIL)) { anotarSalida('sesion_perdida', 'sin sesión guardada al abrir'); olvidarPerfilGuardado() } } catch { /* nada */ }
    return null
  }
  const s = await perfilConReintento(u.id, u.email ?? '')
  // Sin red: la sesión SIGUE (no se manda a la entrada); se usa el último perfil de esta misma cuenta.
  if (s === 'red') {
    const g = perfilGuardado(u.id)
    anotarSalida(g ? 'perfil_sin_red_cache' : 'perfil_sin_red_fuera', g ? 'siguió con el perfil guardado' : 'sin perfil guardado: pantalla de entrada')
    return g
  }
  if (s === null) anotarSalida('perfil_no_encontrado')
  if (s === 'suspendida') {
    // Sesión guardada de una cuenta que ya fue suspendida: se cierra y se avisa.
    marcarSalidaPedida(); await supabase.auth.signOut()
    return null
  }
  return s
}

export async function signOutSupabase(): Promise<void> {
  await bajaAvisosDeEsteDispositivo()   // los avisos de esta cuenta dejan de llegar a este dispositivo
  olvidarPerfilGuardado()
  marcarSalidaPedida()
  // 15 nov 2026 · solo ESTE dispositivo (antes 'global': salir en el celular sacaba también la computadora).
  await supabase.auth.signOut({ scope: 'local' })
}

// Recuperación de contraseña (envía el correo real de restablecimiento).
export async function resetPasswordSupabase(email: string): Promise<void> {
  await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/sistema`,
  })
}
