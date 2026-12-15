// PONERLE CLIENTE A UNA VENTA DE MOSTRADOR (15 dic 2026, David). Si en mostrador no se puso el nombre, ya no se
// recaptura la venta (eso duplicaba dinero e inventario: POS-9LR53CO9 / S716389): se le pone su cliente aquí, una vez.
// No cambia dinero, inventario ni vendedor. El servidor (pedido_ponerle_cliente) decide quién puede y lo deja en bitácora.
import { useRef, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { hasSupabase, supabase } from '../lib/supabase'
import { useRole } from '../auth/RoleContext'
import { confirmar, avisar } from './dialogos'
import { SelectorClienteVentas } from '../screens/pos/SelectorCliente'
import { BuscadorClientes } from '../data/ops/buscarClientes'
import { reloadOrders } from '../data/store/ordersStore'

interface PedidoSinCliente { id: string; external_ref?: string | null; status: string | null; customer_id?: string | null; doctor_id?: string | null; shipping_meta?: unknown }

/** Venta sin cliente: ni cuenta, ni comprador, ni datos del cliente guardados. */
export function sinCliente(o: PedidoSinCliente): boolean {
  const meta = (o.shipping_meta ?? {}) as { customer?: unknown }
  return !o.customer_id && !o.doctor_id && !meta.customer && o.status !== 'cancelled'
}

export async function ponerleCliente(orderId: string, customerId: string): Promise<{ ok: true; cliente: string } | { ok: false; error: string }> {
  if (!hasSupabase) return { ok: false, error: 'Sin conexión con el servidor.' }
  const { data, error } = await (supabase.rpc as unknown as (fn: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(
    'pedido_ponerle_cliente', { p_order: orderId, p_customer: customerId })
  if (error) {
    const m = error.message
    const limpio = m.includes(':') && /^[A-Z_]+:/.test(m) ? m.slice(m.indexOf(':') + 1).trim() : m
    return { ok: false, error: limpio }
  }
  return { ok: true, cliente: String((data as { cliente?: string } | null)?.cliente ?? '') }
}

export function BotonPonerleCliente({ order }: { order: PedidoSinCliente }) {
  const { role } = useRole()
  const [abierto, setAbierto] = useState(false)
  const [busy, setBusy] = useState(false)
  const buscador = useRef<BuscadorClientes | null>(null)
  if (!sinCliente(order) || (role !== 'admin' && role !== 'pos')) return null
  if (!buscador.current) buscador.current = new BuscadorClientes()
  const folio = order.external_ref ?? 'esta venta'

  const elegir = async (c: { id: string; name: string } | null) => {
    setAbierto(false)
    if (!c) return
    if (!(await confirmar(`¿Poner a ${c.name} como cliente de ${folio}? No cambia el cobro, el inventario ni quién vendió. Solo se puede hacer una vez.`, { aceptar: 'Poner cliente' }))) return
    setBusy(true)
    const r = await ponerleCliente(order.id, c.id)
    setBusy(false)
    if (!r.ok) { await avisar(r.error); return }
    void reloadOrders()
    await avisar(`Listo: ${folio} ya es de ${r.cliente || c.name}.`)
  }

  return (
    <>
      <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => setAbierto(true)} data-testid="poner-cliente"
        title="La venta se hizo sin nombre: ponle su cliente aquí en lugar de volver a capturarla">
        <UserPlus size={14} /> {busy ? 'Guardando…' : 'Ponerle cliente'}
      </button>
      {abierto && buscador.current && (
        <SelectorClienteVentas paraPedido buscador={buscador.current} onPick={(c) => void elegir(c)} onClose={() => setAbierto(false)} />
      )}
    </>
  )
}
