// GASTOS FIJOS DEL MES (28 dic 2026). El problema no era la herramienta de captura —es completa desde el 28 nov— sino
// que nada le recordaba a Dirección que falta la renta: en toda la historia había 6 gastos y los 6 eran gasolina, así
// que el estado de resultados mostraba una utilidad inflada y se veía igual de sano con 4 gastos que con 40.
// Aquí se dan de alta una vez (concepto, cuánto suele ser y qué día) y cada mes aparecen con lo que falta y un botón
// que los registra ya llenos. No asienta nada solo: el gasto se guarda cuando Dirección lo toca.
import React, { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Hoja } from '../../app/Hoja'
import { money } from '../../lib/format'
import { hoyNegocio } from '../../data/periodo'
import { addGasto, GASTO_CATEGORIAS, type GastoCategoria } from '../../data/store/gastosStore'
import { listarGastosFijos, guardarGastoFijo, FIJOS_SUGERIDOS, type GastoFijo, type GastoFijoDatos } from '../../data/ops/gastosFijos'

const input: React.CSSProperties = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 10, fontFamily: 'inherit', fontSize: 13, outline: 'none', background: 'var(--card, #fff)', color: 'inherit', width: '100%' }
const num = (v: string) => v.replace(/[^\d.]/g, '')

export function GastosFijos({ mes, etiqueta, onCambio }: { mes: string; etiqueta: string; onCambio?: () => void }) {
  const [lista, setLista] = useState<GastoFijo[] | null>(null)
  const [edit, setEdit] = useState<GastoFijoDatos | null>(null)
  const [cobrar, setCobrar] = useState<GastoFijo | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const r = await listarGastosFijos(mes)
    if (r.ok) setLista(r.data); else setError(r.error)
  }, [mes])
  useEffect(() => { void cargar() }, [cargar])

  const faltan = (lista ?? []).filter((f) => f.falta).length
  return (
    <section className="card fin2-sec" style={{ padding: 0 }} data-testid="gastos-fijos">
      <div className="fin2-sec-head">
        <h3 className="fin2-tit" style={{ margin: 0 }}>Gastos fijos de {etiqueta}</h3>
        <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => setEdit({ categoria: 'Otros' })} data-testid="fijo-nuevo"><Plus size={14} /> Agregar gasto fijo</button>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 20px 10px' }}>
        Lo que se paga todos los meses. Se dan de alta una vez y cada mes aparecen aquí con lo que falta; el botón los
        registra ya llenos y tú nada más confirmas el monto real. {faltan > 0 && <b>Mientras falte alguno, la utilidad sale más alta de lo que es.</b>}
      </p>
      {aviso && <div className="pc-msg ok" role="status" style={{ margin: '0 20px 10px' }}>{aviso}</div>}
      {error && <div className="pc-msg" role="alert" style={{ margin: '0 20px 10px' }}>{error}</div>}

      {lista && lista.length === 0 && (
        <div style={{ padding: '0 20px 14px' }} data-testid="fijos-vacio">
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 8 }}>Todavía no hay gastos fijos dados de alta. Empieza por los de siempre:</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FIJOS_SUGERIDOS.map((s) => (
              <button key={s.concepto} type="button" className="btn ghost sm" onClick={() => setEdit({ concepto: s.concepto, categoria: s.categoria })} data-testid={`fijo-sugerido-${s.concepto.toLowerCase()}`}>{s.concepto}</button>
            ))}
          </div>
        </div>
      )}

      {lista && lista.length > 0 && (
        <div style={{ padding: '0 14px 8px' }}>
          <table className="tbl-cards">
            <thead><tr><th>Concepto</th><th>Suele ser</th><th>Este mes</th><th></th></tr></thead>
            <tbody>
              {lista.map((f) => (
                <tr key={f.id} data-testid="fijo-fila">
                  <td data-label="Concepto">{f.concepto}<div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{f.categoria}{f.dia ? ` · se paga el ${f.dia}` : ''}{f.nota ? ` · ${f.nota}` : ''}</div></td>
                  <td data-label="Suele ser">{f.monto == null ? <span style={{ color: 'var(--ink-3)' }}>—</span> : money(f.monto)}</td>
                  <td data-label="Este mes">{f.falta
                    ? <span style={{ color: 'var(--danger)' }} data-testid="fijo-falta">falta</span>
                    : <>{money(f.capturado)}{f.veces > 1 ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{f.veces} cargos</div> : null}</>}</td>
                  <td data-label="">
                    {f.falta
                      ? <button className="btn sm" type="button" onClick={() => setCobrar(f)} data-testid="fijo-registrar">Registrarlo</button>
                      : <button className="btn ghost sm" type="button" onClick={() => setCobrar(f)} data-testid="fijo-otro">Registrar otro</button>}{' '}
                    <button className="btn ghost sm" type="button" onClick={() => setEdit(f)}>Editar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {edit && <EditarFijo d={edit} onCerrar={() => setEdit(null)} onListo={(t) => { setEdit(null); setAviso(t); void cargar() }} />}
      {cobrar && <RegistrarFijo f={cobrar} mes={mes} onCerrar={() => setCobrar(null)} onListo={(t) => { setCobrar(null); setAviso(t); void cargar(); onCambio?.() }} />}
    </section>
  )
}

function EditarFijo({ d, onCerrar, onListo }: { d: GastoFijoDatos; onCerrar: () => void; onListo: (t: string) => void }) {
  const [v, setV] = useState<GastoFijoDatos>(d)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const nuevo = !d.id
  const guardar = async () => {
    if (ocupado) return
    setOcupado(true); setError(null)
    const r = await guardarGastoFijo({ ...v, concepto: v.concepto?.trim() })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    onListo(nuevo ? `${v.concepto?.trim()} queda en los gastos fijos del mes.` : `Se guardó ${v.concepto?.trim()}.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={nuevo ? 'Agregar gasto fijo del mes' : 'Editar gasto fijo'} testid="fijo-editar"
      pie={<><button className="btn" type="button" disabled={ocupado || !(v.concepto ?? '').trim()} onClick={() => void guardar()} data-testid="fijo-guardar">Guardar</button><button className="btn ghost" type="button" onClick={onCerrar}>Cancelar</button></>}>
      <div className="grid" style={{ gap: 10 }}>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Esto no cobra nada ni asienta nada solo: cada mes te recuerda que falta y te lo deja prellenado.</div>
        <label>¿Qué se paga?<input style={input} value={v.concepto ?? ''} maxLength={120} onChange={(e) => setV({ ...v, concepto: e.target.value })} placeholder="p. ej. Renta de la bodega" data-testid="fijo-concepto" /></label>
        <div className="ce-2">
          <label>Categoría<select style={input} value={v.categoria ?? 'Otros'} onChange={(e) => setV({ ...v, categoria: e.target.value })}>{GASTO_CATEGORIAS.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label>¿Qué día se paga? <small>opcional</small><input style={input} inputMode="numeric" value={v.dia == null ? '' : String(v.dia)} onChange={(e) => setV({ ...v, dia: e.target.value === '' ? null : Math.min(31, Number(e.target.value.replace(/[^\d]/g, '')) || 1) })} placeholder="1 al 31" /></label>
        </div>
        <label>¿Cuánto suele ser? <small>opcional</small><input style={input} inputMode="decimal" value={v.monto == null ? '' : String(v.monto)} onChange={(e) => setV({ ...v, monto: e.target.value === '' ? null : Number(num(e.target.value)) })} placeholder="se usa para prellenar; el real se captura cada mes" data-testid="fijo-monto" /></label>
        <label>Nota <small>opcional</small><input style={input} value={v.nota ?? ''} maxLength={200} onChange={(e) => setV({ ...v, nota: e.target.value })} /></label>
        {!nuevo && <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={v.activo !== false} onChange={(e) => setV({ ...v, activo: e.target.checked })} /> Se sigue pagando cada mes</label>}
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

function RegistrarFijo({ f, mes, onCerrar, onListo }: { f: GastoFijo; mes: string; onCerrar: () => void; onListo: (t: string) => void }) {
  const hoy = hoyNegocio()
  const delMes = mes.slice(0, 7) === hoy.slice(0, 7)
  const [monto, setMonto] = useState(f.monto == null ? '' : String(f.monto))
  const [fecha, setFecha] = useState(delMes ? hoy : `${mes.slice(0, 7)}-${String(f.dia ?? 1).padStart(2, '0')}`)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const m = Number(monto)
  const guardar = async () => {
    if (ocupado || !(m > 0)) return
    setOcupado(true); setError(null)
    const r = await addGasto({ fecha, categoria: f.categoria as GastoCategoria, concepto: f.concepto, monto: m, gasto_fijo_id: f.id })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    onListo(`${f.concepto}: ${money(m)} registrado.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Registrar ${f.concepto}`} testid="fijo-registrar-hoja"
      pie={<><button className="btn" type="button" disabled={ocupado || !(m > 0)} onClick={() => void guardar()} data-testid="fijo-registrar-guardar">Guardar</button><button className="btn ghost" type="button" onClick={onCerrar}>Cancelar</button></>}>
      <div className="grid" style={{ gap: 10 }}>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{f.monto == null ? 'Captura lo que se pagó.' : `Suele ser ${money(f.monto)}. Si este mes fue otra cantidad, corrígela.`}</div>
        <label>¿Cuánto se pagó?<input style={input} inputMode="decimal" autoFocus value={monto} onChange={(e) => setMonto(num(e.target.value))} data-testid="fijo-registrar-monto" /></label>
        <label>Fecha<input style={input} type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} /></label>
        <small style={{ color: 'var(--ink-3)' }}>Entra como gasto de {f.categoria} y resta a la utilidad del periodo. Si algo queda mal, se cancela con motivo.</small>
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}
