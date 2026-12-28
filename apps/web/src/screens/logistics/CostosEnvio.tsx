// COSTOS DE ENVÍO (28 nov 2026, dueño: «cuánto se tiene ingresado por envíos y cuánto se está gastando de verdad;
// Almacén captura el precio exacto de la paquetería y con qué se pagó; todo trazable a bancos»). Los gastos de ruta
// los captura DIRECCIÓN y nadie más (28 dic 2026). Arriba el resultado del mes; abajo las guías
// (con su costo) y los gastos de ruta. Con qué se pagó queda anotado para que la tesorería lo concilie después.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { PageHead } from '../../app/PageHead'
import { Hoja } from '../../app/Hoja'
import { Icon } from '../../app/icons'
import { money, money2, fmtDate } from '../../lib/format'
import { useRoleOpcional } from '../../auth/RoleContext'
import { esteMes, mesPasado, hoyNegocio } from '../../data/periodo'
import { DeQuienEs, usePersonasDeGasto } from '../../app/DeQuienEs'
import { InsumosEmpaque } from './InsumosEmpaque'
import { costosEnvio, REPETIDO, TIPOS_GASTO, PAGOS, nombreTipo, nombrePago, type ResumenEnvios, type GastoEnvio, type GuiaCosto, type TipoGasto } from '../../data/ops/costosEnvio'

// GASTOS SOLO DIRECCIÓN (28 dic 2026, David): se fue el modo chofer; ya no hay quien capture lo suyo desde la ruta.
export function RegistrarGasto({ abierto, onCerrar, onListo }: { abierto: boolean; onCerrar: () => void; onListo: (t: string) => void }) {
  const [tipo, setTipo] = useState<TipoGasto>('gasolina')
  const [monto, setMonto] = useState('')
  const [litros, setLitros] = useState('')
  const [km, setKm] = useState('')
  const [fecha, setFecha] = useState(hoyNegocio())
  const [chofer, setChofer] = useState('')
  const [pago, setPago] = useState('tarjeta')
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [repetido, setRepetido] = useState<string | null>(null)
  const personas = usePersonasDeGasto(abierto)   // 18 dic 2026 · Claudia: de cualquiera del equipo (Roberto no es chofer)
  if (!abierto) return null
  const m = Number(monto)
  const falta = !(m > 0) ? 'Escribe el monto' : tipo === 'gasolina' && !chofer ? 'Elige de quién es la gasolina' : null
  const guardar = async (aun_asi = false) => {
    setOcupado(true); setError(null); setRepetido(null)
    const e = await costosEnvio.registrarGasto({ tipo, monto: m, fecha, aun_asi, litros: litros ? Number(litros) : null, km: km ? Number(km) : null, chofer: chofer || null, pagado_con: pago || null, nota })
    setOcupado(false)
    if (e?.startsWith(REPETIDO)) { setRepetido(e.slice(REPETIDO.length)); return }
    if (e) { setError(e); return }
    setMonto(''); setLitros(''); setKm(''); setNota('')
    onListo(`${nombreTipo(tipo)} por ${money2(m)} registrado.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrar gasto de ruta" testid="gasto-envio"
      pie={<button type="button" className="btn btn-primary" style={{ width: '100%' }} disabled={ocupado || !!falta} onClick={() => void guardar()} data-testid="gasto-envio-guardar">{ocupado ? 'Guardando…' : falta ?? `Guardar ${nombreTipo(tipo).toLowerCase()} · ${money2(m)}`}</button>}>
      <div className="ce-form">
        <div className="fchips ce-tipos" role="group" aria-label="Tipo de gasto">{TIPOS_GASTO.map((x) => <button key={x.k} type="button" className={'fchip' + (tipo === x.k ? ' on' : '')} aria-pressed={tipo === x.k} onClick={() => setTipo(x.k)}>{x.t}</button>)}</div>
        <label className="ce-monto">Monto pagado<span className="ce-monto-in"><span aria-hidden>$</span><input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ''))} placeholder="0.00" autoFocus data-testid="gasto-envio-monto" /></span></label>
        {tipo === 'gasolina' && <div className="ce-2"><label>Litros <small>opcional</small><input inputMode="decimal" value={litros} onChange={(e) => setLitros(e.target.value.replace(/[^\d.]/g, ''))} placeholder="p. ej. 40" /></label>
          <label>Kilometraje <small>opcional</small><input inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, ''))} placeholder="lo que marca el tablero" /></label></div>}
        {tipo === 'gasolina' && m > 0 && Number(litros) > 0 && <small className="ce-ayuda" data-testid="gasto-precio-litro">{money2(m / Number(litros))} por litro</small>}
        <div className="ce-2">
          <label>Fecha<input type="date" value={fecha} max={hoyNegocio()} onChange={(e) => setFecha(e.target.value)} /></label>
          <label>¿Con qué se pagó?<select value={pago} onChange={(e) => setPago(e.target.value)}>{PAGOS.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}<option value="reembolso">Lo pagó de su bolsa (reembolso)</option></select></label>
        </div>
        <label>¿De quién es?<select value={chofer} onChange={(e) => setChofer(e.target.value)} data-testid="gasto-envio-chofer"><option value="">Elige a la persona</option>{personas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
        <label>Nota <small>opcional</small><input value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="p. ej. ruta norte, ticket 4521" /></label>
        <small className="ce-ayuda">Queda registrado quién lo capturó y cuándo. Si algo quedó mal, se cancela con motivo.</small>
        {repetido && <div className="pc-msg" role="alert" data-testid="gasto-repetido">{repetido.charAt(0).toUpperCase() + repetido.slice(1)}. <button type="button" className="btn ghost sm" disabled={ocupado} onClick={() => void guardar(true)}>Es otro, guardar</button></div>}
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

function CostoGuia({ g, onListo }: { g: GuiaCosto; onListo: () => void }) {
  const [abierto, setAbierto] = useState(false)
  const [costo, setCosto] = useState(g.costo != null ? String(g.costo) : '')
  const [pago, setPago] = useState(g.pagado_con ?? 'tarjeta')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  if (!abierto) return <button type="button" className={g.costo == null ? 'btn sm' : 'btn ghost sm'} onClick={() => setAbierto(true)} data-testid="ce-costo-abrir">{g.costo == null ? 'Registrar costo' : 'Corregir'}</button>
  const guardar = async () => {
    setOcupado(true); setError(null)
    const e = await costosEnvio.guardarCosto(g.id, Number(costo), pago || null)
    setOcupado(false)
    if (e) { setError(e); return }
    setAbierto(false); onListo()
  }
  return (
    <span className="ce-costo-edit">
      <input inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$ costo" autoFocus data-testid="ce-costo-input" />
      <select value={pago} onChange={(e) => setPago(e.target.value)}>{PAGOS.map((p) => <option key={p.k} value={p.k}>{p.t}</option>)}<option value="credito_paqueteria">Crédito con la paquetería</option></select>
      <button type="button" className="btn sm" disabled={ocupado || costo === ''} onClick={() => void guardar()} data-testid="ce-costo-guardar">Guardar</button>
      <button type="button" className="btn ghost sm" onClick={() => setAbierto(false)}>Cancelar</button>
      {error && <small style={{ color: 'var(--danger)' }}>{error}</small>}
    </span>
  )
}

export function CostosEnvio() {
  const rol = useRoleOpcional()?.role
  const [cual, setCual] = useState<'este' | 'pasado'>('este')
  const per = useMemo(() => (cual === 'este' ? esteMes() : mesPasado()), [cual])
  const [res, setRes] = useState<ResumenEnvios | null>(null)
  const [gastos, setGastos] = useState<GastoEnvio[]>([])
  const [guias, setGuias] = useState<GuiaCosto[]>([])
  const [registrando, setRegistrando] = useState(false)
  const esDireccion = rol === 'admin'   // GASTOS SOLO DIRECCIÓN (28 dic 2026, David)
  const [aviso, setAviso] = useState<string | null>(null)
  const [soloSinCosto, setSoloSinCosto] = useState(true)
  const cargar = useCallback(async () => {
    const d = per.desde!, h = per.hasta!
    const [r, g, gu] = await Promise.all([costosEnvio.resumen(d, h), costosEnvio.gastos(d, h), costosEnvio.guias(d, h)])
    setRes(r); setGastos(g); setGuias(gu)
  }, [per])
  useEffect(() => { void cargar() }, [cargar])
  const cancelar = async (g: GastoEnvio) => {
    const motivo = window.prompt?.('¿Por qué se cancela este gasto?') ?? ''
    if (motivo.trim().length < 3) return
    const e = await costosEnvio.cancelarGasto(g.id, motivo); setAviso(e ?? 'Gasto cancelado.'); void cargar()
  }
  const personas = usePersonasDeGasto(rol === 'admin' && gastos.some((g) => !g.chofer && !g.cancelado))
  const gastado = (res?.pagado_paqueterias ?? 0) + (res?.gastos_ruta ?? 0)
  const resultado = (res?.cobrado_envio ?? 0) - gastado
  const visibles = soloSinCosto ? guias.filter((g) => g.costo == null) : guias
  return (
    <div className="grid" style={{ gap: 16 }} data-testid="costos-envio">
      <PageHead title="Costos de envío">Lo que se le cobra al cliente por envío contra lo que de verdad cuesta: guías de paquetería y gastos de ruta (gasolina, casetas…). Con qué se pagó queda anotado para cuadrarlo con el banco. Cada gasto de ruta también sale en <b>Finanzas</b> como gasto de Logística.</PageHead>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="seg">{(['este', 'pasado'] as const).map((k) => <button key={k} type="button" className={cual === k ? 'active' : ''} onClick={() => setCual(k)}>{k === 'este' ? 'Este mes' : 'Mes pasado'}</button>)}</div>
        {esDireccion
          ? <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={() => setRegistrando(true)} data-testid="ce-registrar-gasto"><Icon name="plus" /> Registrar gasto de ruta</button>
          : <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-3)' }} data-testid="ce-solo-direccion">Los gastos los captura Dirección.</span>}
      </div>
      {aviso && <div className="pc-msg ok" role="status">{aviso}</div>}
      <div className="pd-kpis ce-kpis">
        <div className="pd-kpi"><span className="pd-kpi-t">Cobrado por envío</span><b className="pd-kpi-v">{money(res?.cobrado_envio ?? 0)}</b><span className="pd-kpi-p">{res?.pedidos_con_envio ?? 0} pedidos con envío</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Pagado a paqueterías</span><b className="pd-kpi-v">{money(res?.pagado_paqueterias ?? 0)}</b><span className="pd-kpi-p">{res ? `${res.guias} guías${res.guias_sin_costo ? ` · ${res.guias_sin_costo} sin costo` : ''}` : '—'}</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Gastos de ruta</span><b className="pd-kpi-v">{money(res?.gastos_ruta ?? 0)}</b><span className="pd-kpi-p">gasolina {money(res?.gasolina ?? 0)}{res?.entregas_locales ? ` · ${money(Math.round((res.gasolina || 0) / res.entregas_locales))} por entrega` : ''}</span></div>
        <div className={'pd-kpi' + (resultado < 0 ? ' pd-kpi--dang' : ' pd-kpi--ok')}><span className="pd-kpi-t">Resultado de envíos</span><b className="pd-kpi-v">{money(resultado)}</b><span className="pd-kpi-p">{resultado < 0 ? 'se pierde en envíos' : 'cobrado menos gastado'}{res?.guias_sin_costo ? ' · faltan costos' : ''}</span></div>
      </div>
      {res?.guias_sin_costo ? <div className="sysnote" data-testid="ce-faltan"><Icon name="alert" /><span>Hay <b>{res.guias_sin_costo} guías sin costo</b>. Mientras falten, el resultado se ve mejor de lo que es: registra lo que costó cada una.</span></div> : null}

      <div className="card" style={{ padding: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', flexWrap: 'wrap' }}>
          <b>Guías del periodo</b>
          <label style={{ marginLeft: 'auto', fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={soloSinCosto} onChange={(e) => setSoloSinCosto(e.target.checked)} /> Solo las que no tienen costo</label>
        </div>
        <table className="tbl-cards">
          <thead><tr><th>Guía</th><th>Paquetería</th><th>Pedido</th><th>Cobrado al cliente</th><th>Costo real</th><th>Pagado con</th><th></th></tr></thead>
          <tbody>
            {visibles.map((g) => (
              <tr key={g.id} data-testid="ce-guia">
                <td data-label="Guía" className="mono">{g.tracking}<div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{fmtDate(g.fecha)}</div></td>
                <td data-label="Paquetería">{g.paqueteria}</td>
                <td data-label="Pedido" className="mono">{g.folio ?? '—'}</td>
                <td data-label="Cobrado al cliente" className="mono">{g.cobrado ? money(g.cobrado) : 'Gratis'}</td>
                <td data-label="Costo real" className="mono">{g.costo != null ? money2(g.costo) : <span className="pill p-warn">Sin costo</span>}</td>
                <td data-label="Pagado con">{nombrePago(g.pagado_con)}</td>
                <td data-label="">{rol !== 'driver' && <CostoGuia g={g} onListo={() => void cargar()} />}</td>
              </tr>
            ))}
            {visibles.length === 0 && <tr><td colSpan={7} style={{ color: 'var(--ink-3)' }}>{soloSinCosto ? 'Todas las guías del periodo tienen su costo.' : 'No hay guías en este periodo.'}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: '14px 16px' }}><b>Gastos de ruta</b></div>
        <table className="tbl-cards">
          <thead><tr><th>Fecha</th><th>Tipo</th><th>Monto</th><th>De quién</th><th>Pagado con</th><th>Capturó</th><th></th></tr></thead>
          <tbody>
            {gastos.map((g) => (
              <tr key={g.id} style={g.cancelado ? { opacity: 0.5 } : undefined} data-testid="ce-gasto">
                <td data-label="Fecha">{fmtDate(g.fecha)}</td>
                <td data-label="Tipo">{nombreTipo(g.tipo)}{g.litros ? ` · ${g.litros} L` : ''}{g.km ? ` · ${g.km.toLocaleString('es-MX')} km` : ''}{g.nota ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{g.nota}</div> : null}</td>
                <td data-label="Monto" className="mono">{g.cancelado ? <s>{money2(g.monto)}</s> : money2(g.monto)}</td>
                <td data-label="De quién">{g.chofer ?? (g.cancelado || !esDireccion ? '—' : <DeQuienEs gastoEnvioId={g.id} personas={personas} onListo={() => void cargar()} />)}</td>
                <td data-label="Pagado con">{nombrePago(g.pagado_con)}</td>
                <td data-label="Capturó" style={{ fontSize: 12.5 }}>{g.registrado_por}<div style={{ color: 'var(--ink-3)' }}>{g.cancelado ? `Cancelado: ${g.cancelado_motivo ?? ''}` : ''}</div></td>
                <td data-label="">{!g.cancelado && esDireccion && <button type="button" className="btn ghost sm" onClick={() => void cancelar(g)}>Cancelar</button>}</td>
              </tr>
            ))}
            {gastos.length === 0 && <tr><td colSpan={7} style={{ color: 'var(--ink-3)' }}>Sin gastos de ruta registrados en este periodo.</td></tr>}
          </tbody>
        </table>
      </div>
      {/* INSUMOS DE EMPAQUE (28 dic 2026): el otro costo de mandar un pedido, el que no viene en la guía. */}
      <InsumosEmpaque desde={per.desde!} hasta={per.hasta!} />
      {esDireccion && <RegistrarGasto abierto={registrando} onCerrar={() => setRegistrando(false)} onListo={(t) => { setRegistrando(false); setAviso(t); void cargar() }} />}
    </div>
  )
}
