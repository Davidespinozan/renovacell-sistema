// DESCUENTOS (8 dic 2026, Toño) · al final de la venta: descuento especial (5 %, 10 % u otro) con motivo obligatorio;
// si lo pide Ventas, Dirección lo aprueba antes de cobrar. Si el cliente es empleado o tiene una cortesía vigente, se ofrece.
// REGALO (18 dic 2026): «Regalo» marca uno o más productos del pedido que van sin costo (100 %); los demás quedan a su precio.
import { useEffect, useState } from 'react'
import { money } from '../lib/format'
import { descuentosCliente, MOTIVOS_DESCUENTO, type DescuentosCliente, type PeticionDescuento } from '../data/ops/descuentos'

export function DescuentoVenta({ customerId, rol, subtotal, totalConDesc, value, onChange, productos = [] }: {
  customerId: string | null
  rol: string | null | undefined
  subtotal: number
  totalConDesc: number
  value: PeticionDescuento | null
  onChange: (d: PeticionDescuento | null) => void
  productos?: Array<{ id: string; nombre: string }>
}) {
  const [info, setInfo] = useState<DescuentosCliente | null>(null)
  const [otro, setOtro] = useState(false)
  useEffect(() => {
    let vivo = true
    setInfo(null)
    if (customerId) void descuentosCliente(customerId).then((d) => { if (vivo) setInfo(d) })
    return () => { vivo = false }
  }, [customerId])
  // Al cambiar de cliente, lo que no le corresponde se quita.
  useEffect(() => {
    if (!value || value.tipo === 'especial') return
    if (value.tipo === 'empleado' && !info?.empleado) onChange(null)
    if (value.tipo === 'cortesia' && !info?.cortesias.some((c) => c.id === value.cortesia_id && c.estado === 'vigente')) onChange(null)
  }, [info]) // eslint-disable-line react-hooks/exhaustive-deps

  const vigentes = (info?.cortesias ?? []).filter((c) => c.estado === 'vigente')
  const esp = value?.tipo === 'especial' ? value : null
  const regalo = !!esp && Array.isArray(esp.productos)
  // Si se quita del pedido un producto marcado de regalo, deja de estar marcado.
  useEffect(() => {
    if (!regalo || !esp) return
    const vivos = esp.productos!.filter((id) => productos.some((p) => p.id === id))
    if (vivos.length !== esp.productos!.length) onChange({ ...esp, productos: vivos })
  }, [productos.map((p) => p.id).join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  const marcarRegalo = (id: string, si: boolean) => {
    if (!esp) return
    const actuales = esp.productos ?? []
    onChange({ ...esp, productos: si ? [...actuales.filter((x) => x !== id), id] : actuales.filter((x) => x !== id) })
  }
  const pidePermiso = !!esp && rol !== 'admin'
  const ahorro = Math.max(0, subtotal - totalConDesc)
  const especial = (pct: number) => onChange({ tipo: 'especial', pct, motivo: esp?.motivo ?? '' })
  const elegirRegalo = () => { setOtro(false); onChange({ tipo: 'especial', pct: 100, motivo: esp?.motivo ?? '', productos: productos.length === 1 ? [productos[0].id] : [] }) }

  return (
    <div style={{ marginTop: 14, padding: 12, border: '1px solid var(--line)', borderRadius: 12 }} data-testid="np-descuento">
      <div className="eyebrow" style={{ margin: 0 }}>Descuento</div>
      {info?.empleado && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 8, fontSize: 13.5, cursor: 'pointer' }}>
          <input type="checkbox" data-testid="np-desc-empleado" checked={value?.tipo === 'empleado'} onChange={(e) => onChange(e.target.checked ? { tipo: 'empleado', pct: info.empleado_pct } : null)} />
          Es empleado: {info.empleado_pct} % de descuento
        </label>
      )}
      {vigentes.map((c) => (
        <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 8, fontSize: 13.5, cursor: 'pointer' }}>
          <input type="checkbox" data-testid="np-desc-cortesia" checked={value?.tipo === 'cortesia' && value.cortesia_id === c.id} onChange={(e) => onChange(e.target.checked ? { tipo: 'cortesia', pct: Number(c.pct), cortesia_id: c.id } : null)} />
          Tiene una cortesía de {Number(c.pct)} % para esta compra <span style={{ color: 'var(--ink-3)' }}>({c.motivo})</span>
        </label>
      ))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        <button type="button" className={`btn sm ${!value ? '' : 'ghost'}`} onClick={() => { setOtro(false); onChange(null) }} data-testid="np-desc-ninguno">Sin descuento</button>
        {[5, 10].map((p) => (
          <button key={p} type="button" className={`btn sm ${esp && esp.pct === p && !otro && !regalo ? '' : 'ghost'}`} onClick={() => { setOtro(false); especial(p) }} data-testid={`np-desc-${p}`}>{p} %</button>
        ))}
        <button type="button" className={`btn sm ${esp && otro ? '' : 'ghost'}`} onClick={() => { setOtro(true); especial(regalo ? 0 : esp?.pct ?? 0) }} data-testid="np-desc-otro">Otro</button>
        {productos.length > 0 && <button type="button" className={`btn sm ${regalo ? '' : 'ghost'}`} onClick={elegirRegalo} data-testid="np-desc-regalo">Regalo</button>}
      </div>
      {esp && (
        <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          {regalo && (
            <div style={{ display: 'grid', gap: 6 }} data-testid="np-desc-regalo-lista">
              <div className="ms" style={{ fontSize: 13 }}>Marca qué producto va sin costo. Los demás se cobran a su precio.</div>
              {productos.map((p) => (
                <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13.5, cursor: 'pointer' }}>
                  <input type="checkbox" data-testid="np-desc-regalo-prod" checked={esp.productos!.includes(p.id)} onChange={(e) => marcarRegalo(p.id, e.target.checked)} />
                  {p.nombre}
                </label>
              ))}
            </div>
          )}
          {otro && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
              Porcentaje
              <input className="input" type="number" min={1} max={50} step={1} style={{ width: 90 }} value={esp.pct || ''} data-testid="np-desc-pct"
                onChange={(e) => onChange({ ...esp, pct: Math.min(50, Math.max(0, Number(e.target.value) || 0)) })} /> %
            </label>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {MOTIVOS_DESCUENTO.map((m) => (
              <button key={m} type="button" className={`btn sm ${esp.motivo === m ? '' : 'ghost'}`} onClick={() => onChange({ ...esp, motivo: m })}>{m}</button>
            ))}
          </div>
          <input className="input" placeholder="¿Por qué se le hace el descuento? (obligatorio)" value={esp.motivo ?? ''} maxLength={300} data-testid="np-desc-motivo"
            onChange={(e) => onChange({ ...esp, motivo: e.target.value })} />
        </div>
      )}
      {value && value.pct > 0 && (
        <div className="ms" style={{ marginTop: 10, fontSize: 13 }} data-testid="np-desc-resumen">
          {regalo
            ? <>{money(subtotal)} − regalo {money(ahorro)} = <b>{money(totalConDesc)}</b> <span style={{ color: 'var(--ink-3)' }}>(el producto de regalo no va en la factura)</span></>
            : <>{money(subtotal)} − {value.pct} % = <b>{money(totalConDesc)}</b> <span style={{ color: 'var(--ink-3)' }}>(ahorra {money(ahorro)}; el envío no lleva descuento)</span></>}
          {pidePermiso && <div style={{ marginTop: 6, color: 'var(--warn)' }} data-testid="np-desc-permiso">Se le pide a Dirección que lo apruebe. El pedido se crea y el cobro se registra cuando lo aprueben (te llega aviso).</div>}
        </div>
      )}
    </div>
  )
}
