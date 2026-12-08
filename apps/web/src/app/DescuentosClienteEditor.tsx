// DESCUENTOS (8 dic 2026, Toño) · en «Datos del cliente»: marcar empleado (10 % en sus compras, solo Dirección) y dar una
// cortesía para su siguiente compra (al cliente que le fallamos). Si la pide Ventas, Dirección la aprueba en Inicio.
import { useEffect, useState } from 'react'
import { descuentosCliente, marcarEmpleado, otorgarCortesia, resolverCortesia, type DescuentosCliente } from '../data/ops/descuentos'
import { toast } from './Toast'
import { avisar } from './dialogos'

export function DescuentosClienteEditor({ customerId, dir }: { customerId: string; dir: boolean }) {
  const [info, setInfo] = useState<DescuentosCliente | null>(null)
  const [abierto, setAbierto] = useState(false)
  const [pct, setPct] = useState(10)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const cargar = () => void descuentosCliente(customerId).then(setInfo)
  useEffect(cargar, [customerId]) // eslint-disable-line react-hooks/exhaustive-deps

  const empleado = async (v: boolean) => {
    setOcupado(true); const r = await marcarEmpleado(customerId, v); setOcupado(false)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo.'); return }
    toast(v ? 'Marcado como empleado: 10 % en sus compras' : 'Ya no es empleado'); cargar()
  }
  const dar = async () => {
    if (motivo.trim().length < 5) { void avisar('Escribe por qué se le da la cortesía.'); return }
    setOcupado(true); const r = await otorgarCortesia(customerId, pct, motivo.trim()); setOcupado(false)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo.'); return }
    toast(r.estado === 'vigente' ? `Cortesía de ${pct} % lista para su siguiente compra` : 'Cortesía pedida: Dirección la aprueba en su Inicio')
    setAbierto(false); setMotivo(''); cargar()
  }
  const cancelar = async (id: string) => {
    setOcupado(true); const r = await resolverCortesia(id, false); setOcupado(false)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo.'); return }
    toast('Cortesía quitada'); cargar()
  }

  return (
    <div className="grid" style={{ gap: 10 }} data-testid="c360-descuentos">
      <div className="ms" style={{ color: 'var(--ink-3)' }}>Los descuentos se eligen al final de la venta, en «Forma de pago». Aquí se marca a los empleados y se deja una cortesía para la siguiente compra.</div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13.5, cursor: dir ? 'pointer' : 'default' }}>
        <input type="checkbox" checked={!!info?.empleado} disabled={!dir || ocupado || !info} onChange={(e) => void empleado(e.target.checked)} data-testid="c360-empleado" />
        Es empleado de Renovacell ({info?.empleado_pct ?? 10} % en sus compras){!dir && <span style={{ color: 'var(--ink-3)' }}> · lo marca Dirección</span>}
      </label>
      {(info?.cortesias ?? []).map((c) => (
        <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13.5 }} data-testid="c360-cortesia">
          <span className={`pill ${c.estado === 'vigente' ? 'p-ok' : 'p-warn'}`}>{c.estado === 'vigente' ? 'Cortesía lista' : 'Cortesía por aprobar'}</span>
          {Number(c.pct)} % en su siguiente compra · <span style={{ color: 'var(--ink-3)' }}>{c.motivo}</span>
          {dir && <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} disabled={ocupado} onClick={() => void cancelar(c.id)}>Quitar</button>}
        </div>
      ))}
      {!abierto ? (
        <div><button type="button" className="btn ghost sm" onClick={() => setAbierto(true)} data-testid="c360-dar-cortesia">Dar cortesía para su siguiente compra</button></div>
      ) : (
        <div className="grid" style={{ gap: 8, padding: 10, border: '1px solid var(--line)', borderRadius: 10 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {[5, 10, 15].map((p) => <button key={p} type="button" className={`btn sm ${pct === p ? '' : 'ghost'}`} onClick={() => setPct(p)}>{p} %</button>)}
            <input className="input" type="number" min={1} max={50} style={{ width: 80 }} value={pct} onChange={(e) => setPct(Math.min(50, Math.max(1, Number(e.target.value) || 1)))} /> %
          </div>
          <input className="input" placeholder="¿Por qué? (ej. le llegó tarde el pedido S123456)" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} data-testid="c360-cortesia-motivo" />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn ghost sm" onClick={() => setAbierto(false)}>Cancelar</button>
            <button type="button" className="btn sm" disabled={ocupado} onClick={() => void dar()} data-testid="c360-cortesia-guardar">{dir ? 'Dar cortesía' : 'Pedirla a Dirección'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
