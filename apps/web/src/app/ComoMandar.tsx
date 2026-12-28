// ¿CÓMO LO MANDAMOS? (28 dic 2026, David: «que se pueda dividir el envío de un producto y que ellos decidan si envían
// lo que tienen disponible y luego mandan lo que no y luego llega»).
//
// Partir un envío ya se podía (16 dic), pero solo se decidía AL LEVANTAR el pedido y solo si el sistema veía el
// faltante en ese momento: en producción, 12 de los 14 pedidos que esperaban mercancía no tenían decisión de nadie y
// varios llevaban pagados una semana. Esto la deja tomar —y cambiar— mientras el pedido siga vivo, desde la misma
// ventana del pedido que ven Ventas y Dirección. Almacén la respeta al preparar y, si se pide mandar lo que hay, le
// llega el aviso. No toca existencias ni dinero: solo dice qué hacer cuando no alcanza.
import React, { useState } from 'react'
import { Icon } from './icons'
import { comoMandarPedido, type SiFalta } from '../data/ops/comoMandar'
import { useEnCamino, textoLlegada } from '../data/ops/enCamino'
import { useProducts } from '../data/hooks/useProducts'
import type { OrderWithItems } from '../data/store/ordersStore'

const VIVO = new Set(['pending_payment', 'paid', 'picking', 'packed'])

/** ¿Este pedido espera mercancía y todavía se puede decidir cómo mandarlo? */
export function esperaMercancia(order: { status?: string | null; shipping_meta?: unknown }): boolean {
  const m = (order.shipping_meta ?? {}) as { sobre_pedido?: unknown[]; parcial?: unknown }
  if (!VIVO.has(order.status ?? '')) return false
  if (m.parcial) return false   // ya se partió: lo que falta vive en su complemento
  return Array.isArray(m.sobre_pedido) && m.sobre_pedido.length > 0
}

export const siFaltaDePedido = (order: { shipping_meta?: unknown }): SiFalta | null => {
  const v = ((order.shipping_meta ?? {}) as { si_falta?: unknown }).si_falta
  return v === 'parcial' || v === 'completo' ? v : null
}

export function ComoMandar({ order, onCambio }: { order: OrderWithItems; onCambio?: () => void }) {
  const actual = siFaltaDePedido(order)
  const [valor, setValor] = useState<SiFalta | null>(actual)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // CUÁNDO LLEGA (28 dic 2026, David): la fecha que se capturó en la compra al proveedor, aquí, en la venta que la
  // espera. Antes solo se veía al momento de vender; después, el que ya la vendió no tenía dónde consultarla.
  const enCamino = useEnCamino()
  const { data: products } = useProducts()
  if (!esperaMercancia(order)) return null
  const pendientes = (((order.shipping_meta ?? {}) as { sobre_pedido?: Array<{ product_id: string; faltan?: number }> }).sobre_pedido ?? [])
  const faltan = pendientes.length
  const elegir = async (v: SiFalta) => {
    if (ocupado || v === valor) return
    setOcupado(true); setError(null)
    const r = await comoMandarPedido(order.id, v, motivo)
    setOcupado(false)
    if (!r.ok) { setError(r.mensaje); return }
    setValor(v); setMotivo(''); onCambio?.()
  }
  const sinDecidir = valor === null
  return (
    <div className="sysnote" role="group" aria-label="Cómo se manda este pedido" data-testid="como-mandar"
      style={{ display: 'block', marginTop: 10, background: sinDecidir ? 'var(--warn-bg, #fff7ed)' : 'var(--surface-2, #fafafa)', borderColor: sinDecidir ? 'var(--warn, #b45309)' : 'var(--line)', color: 'var(--ink)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {sinDecidir && <Icon name="alert" />}
        <b>¿Cómo lo mandamos?</b>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 2 }} data-testid="como-mandar-estado">
        {faltan === 1 ? 'Un producto de este pedido' : `${faltan} productos de este pedido`} está{faltan === 1 ? '' : 'n'} esperando mercancía.{' '}
        {sinDecidir ? 'Nadie ha decidido qué hacer si no alcanza: Almacén lo resuelve cuando lo prepare.'
          : valor === 'parcial' ? 'Se manda lo que haya y lo demás sale después, sin costo, por la misma entrega.'
          : 'Se espera a tener todo y sale junto.'}
      </div>
      <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 2 }} data-testid="como-mandar-llegada">
        {pendientes.map((x) => {
          const e = enCamino[x.product_id]
          const nombre = products.find((p) => p.id === x.product_id)?.name ?? 'Producto'
          return (
            <li key={x.product_id} style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              {nombre}{x.faltan ? ` · faltan ${x.faltan}` : ''}
              {e && e.en_camino > 0 ? textoLlegada(e) : ' · no hay compra a proveedor en camino'}
            </li>
          )
        })}
      </ul>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className={valor === 'parcial' ? 'btn sm' : 'btn ghost sm'} disabled={ocupado}
          onClick={() => void elegir('parcial')} data-testid="como-mandar-parcial">Mandar lo que hay ya</button>
        <button type="button" className={valor === 'completo' ? 'btn sm' : 'btn ghost sm'} disabled={ocupado}
          onClick={() => void elegir('completo')} data-testid="como-mandar-completo">Esperar y mandar todo junto</button>
      </div>
      <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} placeholder="Por qué (opcional, lo ve Almacén)" aria-label="Por qué se manda así"
        style={{ width: '100%', marginTop: 8, padding: '7px 10px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13, outline: 'none', backgroundColor: 'var(--cp-surface)' }} data-testid="como-mandar-motivo" />
      {error && <div role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 6 }}>{error}</div>}
    </div>
  )
}
