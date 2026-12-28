// INSUMOS DE EMPAQUE (28 dic 2026, David: «cinta, emplaye rollos, cartones 23x17x15, 24.5x22x22, hieleras, geles
// refrigerantes 100/200/400 gramos, burbuja rollos: estos son costos de los cuales no se lleva control, deberíamos poder
// llevar control; los que no se pueden medir unitariamente los podemos manejar como gastos mensuales»).
// Vive dentro de «Costos de envío» porque es la misma pregunta: cuánto cuesta de verdad mandar un pedido.
//   · Por pieza (cartones, hieleras, geles): se registra lo que llegó con lo que se pagó, lo que se usa y el conteo físico.
//     El costo unitario es el promedio de lo comprado, así el consumo se valora a lo que de verdad costó.
//   · Gasto del mes (cinta, emplaye, burbuja): no se pueden medir por pieza; se captura el gasto y entra a Finanzas.
// Dirección administra el catálogo y captura los gastos; Almacén registra entradas y conteos (tiene las cajas en la mano).
import React, { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Hoja } from '../../app/Hoja'
import { fmtDate, money, money2 } from '../../lib/format'
import { hoyNegocio } from '../../data/periodo'
import { useRoleOpcional } from '../../auth/RoleContext'
import { addGasto } from '../../data/store/gastosStore'
import {
  listarInsumos, guardarInsumo, movimientoInsumo, resumenInsumos, conteoContexto,
  CATEGORIAS_INSUMO, UNIDADES_INSUMO, ETIQUETA_CATEGORIA,
  type Insumo, type InsumoDatos, type ResumenInsumos, type ContextoConteo,
} from '../../data/ops/insumos'

const input: React.CSSProperties = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 10, fontFamily: 'inherit', fontSize: 13, outline: 'none', background: 'var(--card, #fff)', color: 'inherit', width: '100%' }
const num = (v: string) => v.replace(/[^\d.]/g, '')
const lista = (xs: string[]) => (xs.length <= 1 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`)

export function InsumosEmpaque({ desde, hasta }: { desde: string; hasta: string }) {
  const rol = useRoleOpcional()?.role
  const esDireccion = rol === 'admin'
  const puedeMover = rol === 'admin' || rol === 'warehouse'
  // ALTA TAMBIÉN DE ALMACÉN (28 dic 2026, David): Alberto es quien ve llegar una caja nueva. El gasto del mes no: ese
  // es un gasto, y los gastos los captura Dirección.
  const puedeCatalogo = rol === 'admin' || rol === 'warehouse'
  const [insumos, setInsumos] = useState<Insumo[] | null>(null)
  const [res, setRes] = useState<ResumenInsumos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [edit, setEdit] = useState<InsumoDatos | null>(null)
  const [mover, setMover] = useState<{ i: Insumo; tipo: 'entrada' | 'salida' | 'conteo' } | null>(null)
  const [gasto, setGasto] = useState<Insumo | null>(null)

  const cargar = useCallback(async () => {
    const [l, r] = await Promise.all([listarInsumos(true), resumenInsumos(desde, hasta)])
    if (l.ok) setInsumos(l.data.filter((i) => i.activo)); else setError(l.error)
    if (r.ok) setRes(r.data)
  }, [desde, hasta])
  useEffect(() => { void cargar() }, [cargar])

  const piezas = (insumos ?? []).filter((i) => i.control === 'pieza')
  const mensuales = (insumos ?? []).filter((i) => i.control === 'mensual')
  const sinCaptura = res?.mensual_sin_captura ?? []

  return (
    <section className="card fin2-sec" style={{ padding: 0 }} data-testid="insumos-empaque">
      <div className="fin2-sec-head">
        <h3 className="fin2-tit" style={{ margin: 0 }}>Insumos de empaque</h3>
        {puedeCatalogo && <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={() => setEdit({ control: 'pieza', categoria: 'caja', unidad: 'pieza' })} data-testid="insumo-nuevo"><Plus size={14} /> Agregar insumo</button>}
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 20px 10px' }}>
        Lo que cuesta mandar un pedido además de la guía. Cada insumo va según <b>se pueda contar o no</b>: los cartones, las
        hieleras y los geles <b>se cuentan</b>, así que se registra lo que llegó con lo que se pagó y el conteo de lo que hay;
        de la cinta, el emplaye y la burbuja <b>no se sabe cuánto se le fue a cada pedido</b>, así que de esos va el gasto del
        mes y entra a Finanzas como Insumos. Lo que se cuenta por pieza <b>se descuenta solo al empacar</b>, con el empaque
        que elige quien empaca y los geles que captura; aquí solo se registra lo que llegó, lo que salió aparte (lo que
        no fue de un pedido) y el conteo, que es el que manda. Lo que se compra entra a Finanzas el día que se pagó.
      </p>
      {aviso && <div className="pc-msg ok" role="status" style={{ margin: '0 20px 10px' }}>{aviso}</div>}
      {error && <div className="pc-msg" role="alert" style={{ margin: '0 20px 10px' }}>{error}</div>}

      <div className="pd-kpis ce-kpis">
        <div className="pd-kpi"><span className="pd-kpi-t">Empaque en el periodo</span><b className="pd-kpi-v">{money(res?.total ?? 0)}</b><span className="pd-kpi-p">{money(res?.consumo ?? 0)} de piezas usadas + {money(res?.mensual ?? 0)} de gasto del mes{res && res.merma > 0 ? ` + ${money(res.merma)} que faltó en los conteos` : ''}</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Por pedido</span><b className="pd-kpi-v">{res?.por_pedido == null ? '—' : money2(res.por_pedido)}</b><span className="pd-kpi-p">{res?.pedidos ?? 0} pedidos en el periodo</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Lo que hay guardado</span><b className="pd-kpi-v">{money(res?.valor_existencia ?? 0)}</b><span className="pd-kpi-p">valor de las piezas en existencia</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Compras del periodo</span><b className="pd-kpi-v">{money(res?.entradas ?? 0)}</b><span className="pd-kpi-p">lo que se pagó por lo que llegó</span></div>
      </div>

      {res && res.sin_costo > 0 && (
        <div className="pc-msg" role="status" style={{ margin: '0 20px 10px' }} data-testid="insumos-sin-costo">
          {res.sin_costo === 1 ? 'Hay 1 insumo sin costo' : `Hay ${res.sin_costo} insumos sin costo`}: mientras no se registre lo que se pagó por ellos, su consumo vale $0 y el costo de empaque sale corto.
        </div>
      )}
      {sinCaptura.length > 0 && (
        <div className="pc-msg" role="status" style={{ margin: '0 20px 10px' }} data-testid="insumos-falta-gasto">
          En el periodo no se ha capturado el gasto de {lista(sinCaptura)}.
        </div>
      )}
      {res && res.bajos.length > 0 && (
        <div className="pc-msg" role="alert" style={{ margin: '0 20px 10px' }} data-testid="insumos-bajos">
          Se está acabando: {res.bajos.map((b) => `${b.nombre} (quedan ${b.existencia}, mínimo ${b.minimo})`).join(' · ')}
        </div>
      )}
      {/* ¿SE ESTÁ CAPTURANDO? (28 dic 2026) · el costo bajo puede significar dos cosas muy distintas: que se gaste poco
          o que se esté empacando sin capturar. Con los pedidos del periodo al lado, se sabe cuál de las dos es. */}
      {res && res.pedidos > 0 && res.pedidos_con_consumo < res.pedidos / 2 && (
        <div className="pc-msg" role="alert" style={{ margin: '0 20px 10px' }} data-testid="insumos-sin-captura">
          De {res.pedidos} pedidos del periodo, {res.pedidos_con_consumo === 0 ? 'ninguno descontó' : `solo ${res.pedidos_con_consumo} descontaron`} empaque.
          El costo de arriba no es lo que de verdad se gastó: es lo poco que se alcanzó a capturar. Se captura al empacar,
          en la misma ventana de la guía.
        </div>
      )}
      {/* LO QUE SE VA SIN REGISTRAR · es el dato que convierte el conteo en control: no solo corrige el número, dice
          cuánto se fue sin que nadie lo anotara. */}
      {res && res.merma_piezas > 0 && (
        <div className="pc-msg" role="alert" style={{ margin: '0 20px 10px' }} data-testid="insumos-merma">
          Los conteos del periodo encontraron {res.merma_piezas} piezas menos de las que decía el sistema{res.merma > 0 ? ` (${money(res.merma)})` : ''}:
          {' '}{res.merma_detalle.map((m) => `${m.nombre} (${m.piezas})`).join(' · ')}. Se están yendo sin registrar.
        </div>
      )}

      <div style={{ padding: '0 14px 8px' }}>
        <table className="tbl-cards">
          <thead><tr><th>Insumo</th><th>Existencia</th><th>Costo</th><th>Valor</th><th></th></tr></thead>
          <tbody>
            {piezas.map((i) => (
              <tr key={i.id} data-testid="insumo-fila">
                <td data-label="Insumo">{i.nombre}<div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{ETIQUETA_CATEGORIA[i.categoria]} · se cuentan{i.nota ? ` · ${i.nota}` : ''}</div></td>
                <td data-label="Existencia">{i.existencia}{i.existencia < 0
                  ? <div style={{ fontSize: 11.5, color: 'var(--danger)' }} data-testid="insumo-negativo">se usaron {-i.existencia} sin haberlos cargado: haz un conteo</div>
                  : i.bajo ? <div style={{ fontSize: 11.5, color: 'var(--danger)' }}>bajo el mínimo ({i.minimo})</div> : null}</td>
                <td data-label="Costo">{i.costo_unitario == null ? <span style={{ color: 'var(--ink-3)' }}>falta</span> : money2(i.costo_unitario)}</td>
                <td data-label="Valor">{money(i.existencia * (i.costo_unitario ?? 0))}</td>
                <td data-label="">
                  {puedeMover && <button className="btn sm" type="button" onClick={() => setMover({ i, tipo: 'entrada' })} data-testid="insumo-llego">Llegó</button>}{' '}
                  {puedeMover && <button className="btn ghost sm" type="button" onClick={() => setMover({ i, tipo: 'salida' })} data-testid="insumo-salida-aparte">Salida aparte</button>}{' '}
                  {puedeMover && <button className="btn ghost sm" type="button" onClick={() => setMover({ i, tipo: 'conteo' })} data-testid="insumo-conteo">Conteo</button>}{' '}
                  {puedeCatalogo && <button className="btn ghost sm" type="button" onClick={() => setEdit(i)}>Editar</button>}
                </td>
              </tr>
            ))}
            {mensuales.map((i) => {
              const ya = res?.mensual_detalle?.[i.id] ?? 0
              return (
                <tr key={i.id} data-testid="insumo-fila">
                  <td data-label="Insumo">{i.nombre}<div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{ETIQUETA_CATEGORIA[i.categoria]} · no se pueden contar, va el gasto del mes{i.nota ? ` · ${i.nota}` : ''}</div></td>
                  <td data-label="Existencia" style={{ color: 'var(--ink-3)' }}>no se cuenta</td>
                  <td data-label="Costo" style={{ color: 'var(--ink-3)' }}>—</td>
                  <td data-label="Valor">{ya > 0 ? money(ya) : <span style={{ color: 'var(--ink-3)' }}>sin capturar</span>}</td>
                  <td data-label="">
                    {esDireccion && <button className={ya > 0 ? 'btn ghost sm' : 'btn sm'} type="button" onClick={() => setGasto(i)} data-testid="insumo-gasto-mes">{ya > 0 ? 'Capturar otro' : 'Capturar gasto'}</button>}{' '}
                    {puedeCatalogo && <button className="btn ghost sm" type="button" onClick={() => setEdit(i)}>Editar</button>}
                  </td>
                </tr>
              )
            })}
            {insumos && insumos.length === 0 && <tr><td colSpan={5} style={{ color: 'var(--ink-3)' }}>Todavía no hay insumos dados de alta.</td></tr>}
          </tbody>
        </table>
      </div>

      {edit && <EditarInsumo d={edit} onCerrar={() => setEdit(null)} onListo={(t) => { setEdit(null); setAviso(t); void cargar() }} />}
      {mover && <Movimiento i={mover.i} tipo={mover.tipo} onCerrar={() => setMover(null)} onListo={(t) => { setMover(null); setAviso(t); void cargar() }} />}
      {gasto && <GastoDelMes i={gasto} onCerrar={() => setGasto(null)} onListo={(t) => { setGasto(null); setAviso(t); void cargar() }} />}
    </section>
  )
}

function EditarInsumo({ d, onCerrar, onListo }: { d: InsumoDatos; onCerrar: () => void; onListo: (t: string) => void }) {
  const esDireccion = useRoleOpcional()?.role === 'admin'
  const [v, setV] = useState<InsumoDatos>(d)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const nuevo = !d.id
  const guardar = async () => {
    if (ocupado) return
    setOcupado(true); setError(null)
    const r = await guardarInsumo({ ...v, nombre: v.nombre?.trim() })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    onListo(nuevo ? `Se agregó ${v.nombre?.trim()}.` : `Se guardó ${v.nombre?.trim()}.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={nuevo ? 'Agregar insumo de empaque' : 'Editar insumo'} testid="insumo-editar"
      pie={<><button className="btn" type="button" disabled={ocupado || !(v.nombre ?? '').trim()} onClick={() => void guardar()} data-testid="insumo-guardar">Guardar</button><button className="btn ghost" type="button" onClick={onCerrar}>Cancelar</button></>}>
      <div className="grid" style={{ gap: 10 }}>
        <label>Nombre<input style={input} value={v.nombre ?? ''} maxLength={120} onChange={(e) => setV({ ...v, nombre: e.target.value })} placeholder="p. ej. Cartón 23×17×15" data-testid="insumo-nombre" /></label>
        {/* NO ES POLÍTICA, ES UN HECHO (28 dic 2026, David: «lo de si va como gasto, eso es elección nuestra, o sea, es
            lógico: ¿se puede medir unitariamente?»). Antes esto era un selector de «¿cómo se controla?», como si fuera una
            decisión; la pregunta de verdad es si el insumo se puede contar. Lo demás es consecuencia de eso. */}
        <div style={{ fontSize: 12, color: 'var(--ink-3)', margin: '2px 0 4px' }}>¿Se puede contar por pieza?</div>
        <div role="radiogroup" aria-label="¿Se puede contar por pieza?" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} data-testid="insumo-control">
          <button type="button" role="radio" aria-checked={(v.control ?? 'pieza') === 'pieza'} className={(v.control ?? 'pieza') === 'pieza' ? 'btn sm' : 'btn ghost sm'}
            onClick={() => setV({ ...v, control: 'pieza' })} data-testid="insumo-control-pieza">Sí, se cuentan</button>
          <button type="button" role="radio" aria-checked={v.control === 'mensual'} className={v.control === 'mensual' ? 'btn sm' : 'btn ghost sm'}
            onClick={() => setV({ ...v, control: 'mensual' })} data-testid="insumo-control-mensual">No se pueden contar</button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }} data-testid="insumo-control-nota">
          {(v.control ?? 'pieza') === 'pieza'
            ? 'Como los cartones, las hieleras y los geles: se lleva cuántos hay y cuánto costó cada uno, y lo que se usa se descuenta.'
            : `Como la cinta, el emplaye y la burbuja: de un rollo no se sabe cuánto se le fue a cada pedido, así que no se lleva existencia, se captura lo que se gastó en el mes.${esDireccion ? '' : ' Ese gasto lo captura Dirección.'}`}
        </div>
        <div className="ce-2">
          <label>Tipo<select style={input} value={v.categoria ?? 'otro'} onChange={(e) => setV({ ...v, categoria: e.target.value as InsumoDatos['categoria'] })}>{CATEGORIAS_INSUMO.map((c) => <option key={c} value={c}>{ETIQUETA_CATEGORIA[c]}</option>)}</select></label>
          <label>Se mide en<select style={input} value={v.unidad ?? 'pieza'} onChange={(e) => setV({ ...v, unidad: e.target.value as InsumoDatos['unidad'] })}>{UNIDADES_INSUMO.map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
        </div>
        {(v.control ?? 'pieza') === 'pieza' && (
          <div className="ce-2">
            <label>Costo por pieza <small>opcional</small><input style={input} inputMode="decimal" value={v.costo_unitario == null ? '' : String(v.costo_unitario)} onChange={(e) => setV({ ...v, costo_unitario: e.target.value === '' ? null : Number(num(e.target.value)) })} placeholder="se actualiza solo al registrar lo que llegó" /></label>
            <label>Avisar cuando queden menos de <small>opcional</small><input style={input} inputMode="numeric" value={v.minimo == null ? '' : String(v.minimo)} onChange={(e) => setV({ ...v, minimo: e.target.value === '' ? null : Number(num(e.target.value)) })} placeholder="p. ej. 50" /></label>
          </div>
        )}
        <label>Nota <small>opcional</small><input style={input} value={v.nota ?? ''} maxLength={200} onChange={(e) => setV({ ...v, nota: e.target.value })} /></label>
        {!nuevo && <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={v.activo !== false} onChange={(e) => setV({ ...v, activo: e.target.checked })} /> Se sigue usando</label>}
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

const TITULO = { entrada: 'Llegó mercancía', salida: 'Salida que no fue de un pedido', conteo: 'Conteo de lo que hay' } as const

function Movimiento({ i, tipo, onCerrar, onListo }: { i: Insumo; tipo: 'entrada' | 'salida' | 'conteo'; onCerrar: () => void; onListo: (t: string) => void }) {
  const [cantidad, setCantidad] = useState('')
  // EL CONTEO CONTRA LO QUE SALIÓ (28 dic 2026) · un conteo que solo corrige el número no es control. Antes de teclear se
  // ve qué pasó desde el último conteo, y al guardar se dice si lo que falta es poco o es mucho comparado con eso.
  const [ctx, setCtx] = useState<ContextoConteo | null>(null)
  useEffect(() => { if (tipo !== 'conteo') return; let vivo = true; void conteoContexto(i.id).then((c) => { if (vivo) setCtx(c) }); return () => { vivo = false } }, [tipo, i.id])
  const [costo, setCosto] = useState('')
  const [fecha, setFecha] = useState(hoyNegocio())
  const [nota, setNota] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const n = Number(cantidad)
  const valido = cantidad !== '' && Number.isFinite(n) && n >= 0 && (tipo !== 'conteo' ? n > 0 : true)
  const guardar = async () => {
    if (ocupado || !valido) return
    setOcupado(true); setError(null)
    const r = await movimientoInsumo({ insumo_id: i.id, tipo, cantidad: n, costo_total: costo === '' ? null : Number(costo), fecha, nota: nota.trim() || undefined })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    const dif = Number(r.data.diferencia ?? 0)
    const salio = ctx?.salio ?? 0
    const pct = salio > 0 ? Math.round((Math.abs(dif) / salio) * 100) : null
    const cuadre = tipo !== 'conteo' || dif === 0 ? ''
      : dif < 0
        ? ` Faltaron ${-dif}${pct != null ? `, el ${pct}% de lo que salió desde el último conteo` : ''}: se fueron sin registrar.`
        : ` Sobraron ${dif}: o entró material sin registrarse, o alguna salida se contó de más.`
    onListo(`${i.nombre}: quedan ${r.data.existencia}${r.data.costo_unitario != null ? ` · costo ${money2(Number(r.data.costo_unitario))} por pieza` : ''}.${cuadre}`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`${TITULO[tipo]} · ${i.nombre}`} testid="insumo-movimiento"
      pie={<><button className="btn" type="button" disabled={ocupado || !valido} onClick={() => void guardar()} data-testid="insumo-mov-guardar">Guardar</button><button className="btn ghost" type="button" onClick={onCerrar}>Cancelar</button></>}>
      <div className="grid" style={{ gap: 10 }}>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
          {tipo === 'entrada' ? 'Cuántas piezas llegaron y cuánto se pagó por todas. El costo por pieza se recalcula solo con lo que ya había.'
            : tipo === 'salida' ? 'Solo para lo que NO salió en un pedido: lo que se dañó, lo que se prestó o lo que se usó para otra cosa. Lo que se usa al empacar ya se descuenta solo con lo que captura quien empaca, así que no lo registres aquí o se contaría doble.'
            : `Cuántas hay de verdad, contadas. Hoy el sistema dice ${i.existencia}; la diferencia queda anotada.`}
        </div>
        {tipo === 'conteo' && ctx && (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }} data-testid="insumo-conteo-contexto">
            {ctx.ultimo_conteo ? `Desde el último conteo (${fmtDate(ctx.ultimo_conteo)}): ` : 'Nunca se ha contado. Desde que existe: '}
            llegaron {ctx.entradas}, salieron {ctx.pedidos} en {ctx.cuantos_pedidos} pedido{ctx.cuantos_pedidos === 1 ? '' : 's'} y {ctx.aparte} aparte.
          </div>
        )}
        <label>{tipo === 'conteo' ? 'Cuántas hay' : 'Cuántas piezas'}<input style={input} inputMode="numeric" autoFocus value={cantidad} onChange={(e) => setCantidad(num(e.target.value))} data-testid="insumo-mov-cantidad" /></label>
        {tipo === 'entrada' && <label>Lo que se pagó por todas <small>opcional, pero sin esto no hay costo</small><input style={input} inputMode="decimal" value={costo} onChange={(e) => setCosto(num(e.target.value))} placeholder="$ total de la compra" data-testid="insumo-mov-costo" /></label>}
        <label>Fecha<input style={input} type="date" value={fecha} max={hoyNegocio()} onChange={(e) => setFecha(e.target.value)} /></label>
        <label>Nota <small>opcional</small><input style={input} value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder={tipo === 'entrada' ? 'p. ej. factura 1024 de Cartonera' : 'p. ej. conteo de fin de mes'} /></label>
        <small style={{ color: 'var(--ink-3)' }}>Queda anotado quién lo registró y cuándo. La bitácora no se puede borrar ni editar.</small>
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

function GastoDelMes({ i, onCerrar, onListo }: { i: Insumo; onCerrar: () => void; onListo: (t: string) => void }) {
  const [monto, setMonto] = useState('')
  const [fecha, setFecha] = useState(hoyNegocio())
  const [nota, setNota] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const m = Number(monto)
  const guardar = async () => {
    if (ocupado || !(m > 0)) return
    setOcupado(true); setError(null)
    const r = await addGasto({ fecha, categoria: 'Insumos', concepto: nota.trim() || `${i.nombre} del mes`, monto: m, insumo_id: i.id })
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    onListo(`Se registró ${money(m)} de ${i.nombre}. También sale en Finanzas como gasto de Insumos.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Gasto del mes · ${i.nombre}`} testid="insumo-gasto"
      pie={<><button className="btn" type="button" disabled={ocupado || !(m > 0)} onClick={() => void guardar()} data-testid="insumo-gasto-guardar">Guardar</button><button className="btn ghost" type="button" onClick={onCerrar}>Cancelar</button></>}>
      <div className="grid" style={{ gap: 10 }}>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>De {i.nombre} no se puede saber cuánto se le fue a cada pedido, por eso no se lleva existencia: se captura lo que se gastó. Entra al costo de empaque y a Finanzas como gasto de Insumos.</div>
        <label>Cuánto se gastó<input style={input} inputMode="decimal" autoFocus value={monto} onChange={(e) => setMonto(num(e.target.value))} placeholder="$" data-testid="insumo-gasto-monto" /></label>
        <label>Fecha<input style={input} type="date" value={fecha} max={hoyNegocio()} onChange={(e) => setFecha(e.target.value)} /></label>
        <label>Concepto <small>opcional</small><input style={input} value={nota} maxLength={120} onChange={(e) => setNota(e.target.value)} placeholder={`${i.nombre} del mes`} /></label>
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}
