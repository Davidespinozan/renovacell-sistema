// Gastos / egresos operativos (Finanzas, solo Dirección/Facturación). Con backend
// lee/escribe la tabla `expenses` (RLS admin/billing). Alimenta el Estado de
// Resultados (utilidad = ventas − costo − gastos − mermas).
import { logAudit } from './auditStore'
import { hasSupabase, supabase, currentUserId } from '../../lib/supabase'
import { makeLive } from './live'
import { confirmar, type Escritura } from './escritura'
import { leerTodo } from './lectura'

export type GastoCategoria = 'Renta' | 'Nómina' | 'Comisiones' | 'Logística' | 'Viáticos' | 'Marketing' | 'Insumos' | 'Servicios' | 'Impuestos' | 'Otros'
export const GASTO_CATEGORIAS: GastoCategoria[] = ['Renta', 'Nómina', 'Comisiones', 'Logística', 'Viáticos', 'Marketing', 'Insumos', 'Servicios', 'Impuestos', 'Otros']

export interface Gasto {
  id: string
  fecha: string
  categoria: GastoCategoria
  concepto: string
  monto: number
  created_at: string
  // GASTOS COMPLETOS (28 nov 2026): con qué y de qué cuenta se pagó, IVA, proveedor, factura; cancelado (no se borra).
  iva?: number | null
  pagado_con?: 'efectivo' | 'tarjeta' | 'transferencia' | null
  cuenta_id?: string | null
  proveedor_id?: string | null
  factura?: string | null
  cancelado?: boolean
  cancelado_motivo?: string | null
  // GASTOS POR SEPARADO (18 dic 2026, Claudia): a quién se le pagó, sus archivos, si aún se debe y de quién es la gasolina.
  pagado_a?: string | null
  archivos?: Array<{ path: string; nombre: string }>
  por_pagar?: boolean
  pagado_el?: string | null
  persona_id?: string | null
  persona?: string | null
  gasto_envio_id?: string | null
  tipo_envio?: string | null
  // INSUMOS DE EMPAQUE (28 dic 2026): gasto mensual de un insumo que no se mide por pieza (cinta, emplaye, burbuja).
  insumo_id?: string | null
  // GASTOS FIJOS DEL MES (28 dic 2026): qué gasto fijo cubrió este gasto.
  gasto_fijo_id?: string | null
}

// Seed de muestra SOLO para modo mock (sin backend). Con backend arranca vacío
// (los gastos reales los captura Dirección).
const SEED: Gasto[] = [
  { id: 'g-1', fecha: '2026-06-02', categoria: 'Renta', concepto: 'Renta bodega Culiacán', monto: 12000, created_at: '2026-06-02T10:00:00Z' },
  { id: 'g-2', fecha: '2026-06-05', categoria: 'Nómina', concepto: 'Nómina quincena 1', monto: 7000, created_at: '2026-06-05T10:00:00Z' },
  { id: 'g-3', fecha: '2026-06-10', categoria: 'Logística', concepto: 'Paquetería y combustible', monto: 2800, created_at: '2026-06-10T10:00:00Z' },
  { id: 'g-4', fecha: '2026-06-14', categoria: 'Marketing', concepto: 'Campaña captación médicos', monto: 2200, created_at: '2026-06-14T10:00:00Z' },
  { id: 'g-5', fecha: '2026-06-20', categoria: 'Nómina', concepto: 'Nómina quincena 2', monto: 7000, created_at: '2026-06-20T10:00:00Z' },
  { id: 'g-6', fecha: '2026-06-22', categoria: 'Servicios', concepto: 'Luz, agua, internet', monto: 1400, created_at: '2026-06-22T10:00:00Z' },
]

const live = makeLive<Gasto>(async () => {
  const { data, error } = await leerTodo('los gastos', (a, b) => supabase.from('expenses')
    .select('id, fecha, categoria, concepto, monto, created_at, iva, pagado_con, cuenta_id, proveedor_id, factura, cancelado_at, cancelado_motivo, pagado_a, archivos, por_pagar, pagado_el, persona_id, gasto_envio_id, persona:profiles!expenses_persona_id_fkey(full_name, meta), envio:gastos_envio(tipo)')
    .order('fecha', { ascending: false }).order('id').range(a, b))
  if (error) throw error
  return ((data ?? []) as unknown as Array<Omit<Gasto, 'persona'> & { cancelado_at?: string | null; persona?: { full_name: string | null; meta: { name?: string } | null } | null; envio?: { tipo: string } | null }>).map(({ persona, envio, ...g }) => ({ ...g, persona: persona?.meta?.name || persona?.full_name || null, tipo_envio: envio?.tipo ?? null, archivos: Array.isArray(g.archivos) ? g.archivos : [], monto: Number(g.monto), iva: g.iva == null ? null : Number(g.iva), cancelado: !!g.cancelado_at }))
}, [...SEED].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)))

export const subscribe = live.subscribe
export const getSnapshot = live.getSnapshot
/** Vuelve a leer los gastos (después de un alta o un pago que guarda el servidor). */
export const recargarGastos = () => live.reload()

let seq = 100
// W4: un gasto mueve el estado de resultados. Solo cuenta si el servidor lo guardó.
export type GastoRegistrado = { ok: true; gasto: Gasto } | { ok: false; error: string; ambiguous: boolean }

export async function addGasto(input: { fecha: string; categoria: GastoCategoria; concepto: string; monto: number; iva?: number | null; pagado_con?: Gasto['pagado_con']; cuenta_id?: string | null; proveedor_id?: string | null; factura?: string | null; insumo_id?: string | null; gasto_fijo_id?: string | null }): Promise<GastoRegistrado> {
  seq += 1
  const g: Gasto = { id: hasSupabase ? (globalThis.crypto?.randomUUID?.() ?? `g-${seq}`) : `g-${seq}`, ...input, created_at: new Date().toISOString() }
  if (hasSupabase) {
    const r = await confirmar(`registrar el gasto "${input.concepto}"`,
      supabase.from('expenses').insert({ id: g.id, fecha: input.fecha, categoria: input.categoria, concepto: input.concepto, monto: input.monto, created_by: currentUserId(),
        iva: input.iva ?? null, pagado_con: input.pagado_con ?? null, cuenta_id: input.cuenta_id ?? null, proveedor_id: input.proveedor_id ?? null, factura: input.factura?.trim() || null, insumo_id: input.insumo_id ?? null, gasto_fijo_id: input.gasto_fijo_id ?? null } as never))
    if (!r.ok) return r
  }
  live.setLocal([g, ...live.current()].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)))
  logAudit({ actor: 'Dirección', action: 'Gasto registrado', resource: input.concepto, detail: `${input.categoria} · $${input.monto}` })
  return { ok: true, gasto: g }
}

/** Un gasto no se borra: se CANCELA con motivo (deja de contar en la utilidad y queda quién y por qué). */
export async function removeGasto(id: string, motivo = 'Cancelado por Dirección'): Promise<Escritura> {
  const g = live.current().find((x) => x.id === id)
  if (hasSupabase) {
    const r = await confirmar(`cancelar el gasto "${g?.concepto ?? ''}"`, supabase.rpc('gasto_cancelar' as never, { p_id: id, p_motivo: motivo } as never))
    if (!r.ok) { void live.reload(); return r }
  }
  live.setLocal(live.current().map((x) => (x.id === id ? { ...x, cancelado: true, cancelado_motivo: motivo } : x)))
  if (g) logAudit({ actor: 'Dirección', action: 'Gasto cancelado', resource: g.concepto, detail: motivo })
  return { ok: true }
}
