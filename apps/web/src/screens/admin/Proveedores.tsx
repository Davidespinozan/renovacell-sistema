// PROVEEDORES (28 nov 2026, dueño: «la factura trae proveedor pero el sistema no guarda proveedores»). El catálogo: cada
// proveedor con su RFC, contacto, cuenta para pagarle y días de crédito; cuánto se le ha comprado, pagado y lo que se le
// debe; y lo que surte con su último costo. Se dan de alta solos al subir la factura (por RFC) o al comprar sin factura.
import React, { useCallback, useEffect, useState } from 'react'
import { Hoja } from '../../app/Hoja'
import { money, money2, fmtDate } from '../../lib/format'
import { hasSupabase, supabase } from '../../lib/supabase'
import { useRoleOpcional } from '../../auth/RoleContext'

interface Proveedor {
  id: string; rfc: string | null; nombre: string; contacto: string | null; telefono: string | null; correo: string | null; banco: string | null
  clabe: string | null; dias_credito: number | null; notas: string | null; activo: boolean
  compras: number; comprado: number; pagado: number; ultima: string | null; productos: Array<{ producto: string; costo: number; fecha: string }> | null
}
type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
const rpc: Rpc = (fn, args) => supabase.rpc(fn as never, args as never) as unknown as PromiseLike<{ data: unknown; error: { message?: string } | null }>
const limpio = (m?: string) => (m ?? '').replace(/^[A-Z_]+:\s*/, '').trim() || 'No se pudo guardar.'
const VACIO = { rfc: '', nombre: '', contacto: '', telefono: '', correo: '', banco: '', clabe: '', dias_credito: '', notas: '' }

function Editar({ p, onCerrar, onListo }: { p: Proveedor | null; onCerrar: () => void; onListo: (t: string) => void }) {
  const [f, setF] = useState(() => p ? { rfc: p.rfc ?? '', nombre: p.nombre, contacto: p.contacto ?? '', telefono: p.telefono ?? '', correo: p.correo ?? '', banco: p.banco ?? '', clabe: p.clabe ?? '', dias_credito: p.dias_credito != null ? String(p.dias_credito) : '', notas: p.notas ?? '' } : VACIO)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  // 15 dic 2026 (David: «mejora el UX de este cuadro»): campos con caja visible, agrupados por para qué sirven
  // (quién es · cómo contactarlo · cómo pagarle), con el teclado correcto en el celular y una pista bajo cada uno.
  const campo = (k: keyof typeof VACIO, t: string, o: { ph?: string; pista?: string; tipo?: string; modo?: 'numeric' | 'tel' | 'email'; max?: number } = {}) => (
    <label className="pv-campo"><span className="pv-et">{t}</span>
      {k === 'notas'
        ? <textarea rows={2} value={f[k]} placeholder={o.ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`pv-${k}`} />
        : <input value={f[k]} placeholder={o.ph} type={o.tipo ?? 'text'} inputMode={o.modo} maxLength={o.max} onChange={(e) => setF({ ...f, [k]: k === 'rfc' ? e.target.value.toUpperCase() : k === 'clabe' || k === 'dias_credito' ? e.target.value.replace(/\D/g, '') : e.target.value })} data-testid={`pv-${k}`} />}
      {o.pista && <span className="pv-pista">{o.pista}</span>}
    </label>
  )
  const guardar = async (activo?: boolean) => {
    setOcupado(true); setError(null)
    const { error: e } = await rpc('proveedor_guardar', { p_id: p?.id ?? null, p_datos: { ...f, ...(activo != null ? { activo } : {}) } })
    setOcupado(false)
    if (e) { setError(limpio(e.message)); return }
    onListo(activo === false ? `${f.nombre} quedó desactivado.` : `${f.nombre} guardado.`)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={p ? `Proveedor · ${p.nombre}` : 'Nuevo proveedor'} ancha testid="pv-editar"
      pie={<>{p && p.activo && <button type="button" className="btn ghost pv-desactivar" disabled={ocupado} onClick={() => void guardar(false)} title="Deja de aparecer al comprar; su historial se conserva">Desactivar proveedor</button>}
        <button type="button" className="btn ghost" disabled={ocupado} onClick={onCerrar}>Cancelar</button>
        <button type="button" className="btn" disabled={ocupado || f.nombre.trim().length < 2} onClick={() => void guardar()} data-testid="pv-guardar">{ocupado ? 'Guardando…' : p ? 'Guardar cambios' : 'Dar de alta'}</button></>}>
      <div className="pv-form">
        <fieldset className="pv-grupo"><legend>Quién es</legend>
          <div className="pv-2 pv-2--ancho">{campo('nombre', 'Nombre o razón social', { ph: 'Como aparece en su factura' })}{campo('rfc', 'RFC', { ph: 'Opcional', max: 13, pista: 'Con el RFC se reconoce solo al subir su factura.' })}</div>
        </fieldset>
        <fieldset className="pv-grupo"><legend>Cómo contactarlo</legend>
          <div className="pv-3">{campo('contacto', 'Persona de contacto', { ph: 'Nombre' })}{campo('telefono', 'Teléfono', { tipo: 'tel', modo: 'tel', ph: '10 dígitos' })}{campo('correo', 'Correo', { tipo: 'email', modo: 'email', ph: 'ventas@proveedor.com' })}</div>
        </fieldset>
        <fieldset className="pv-grupo"><legend>Cómo pagarle</legend>
          <div className="pv-3">{campo('banco', 'Banco', { ph: 'p. ej. BBVA' })}{campo('clabe', 'CLABE', { modo: 'numeric', max: 18, ph: '18 dígitos', pista: f.clabe && f.clabe.length !== 18 ? `Lleva ${f.clabe.length} de 18 dígitos.` : undefined })}{campo('dias_credito', 'Días de crédito', { modo: 'numeric', max: 3, ph: 'p. ej. 30', pista: 'Vacío = se paga al contado.' })}</div>
        </fieldset>
        {campo('notas', 'Notas', { ph: 'Lo que convenga recordar: horarios, condiciones, a quién pedirle…' })}
        {error && <div className="pc-msg" role="alert">{error}</div>}
      </div>
    </Hoja>
  )
}

export function Proveedores() {
  const rol = useRoleOpcional()?.role
  const puedeEditar = rol === 'admin' || rol === 'warehouse'
  const [lista, setLista] = useState<Proveedor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<Proveedor | 'nuevo' | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [verInactivos, setVerInactivos] = useState(false)
  const cargar = useCallback(async () => {
    if (!hasSupabase) { setLista([]); return }
    const { data, error: e } = await rpc('proveedores_lista')
    if (e) { setError(limpio(e.message)); return }
    setLista(((data ?? []) as Proveedor[]).map((p) => ({ ...p, comprado: Number(p.comprado), pagado: Number(p.pagado) })))
  }, [])
  useEffect(() => { void cargar() }, [cargar])
  const visibles = (lista ?? []).filter((p) => verInactivos || p.activo)
    .sort((a, b) => Number(b.activo) - Number(a.activo) || (a.nombre ?? '').localeCompare(b.nombre ?? '', 'es'))   // ORDEN CLARO (18 dic 2026): activos primero, por nombre
  const porPagar = visibles.reduce((t, p) => t + Math.max(0, p.comprado - p.pagado), 0)
  return (
    <div className="grid" style={{ gap: 14 }} data-testid="proveedores">
      <div className="ct-head">
        <div><b className="ct-tit">Proveedores</b><span className="ct-sub">Se dan de alta solos al subir la factura (por su RFC) o al registrar una compra sin factura. Aquí completas su contacto, su cuenta y sus días de crédito.</span></div>
        {puedeEditar && <button type="button" className="btn sm" onClick={() => setEditando('nuevo')} data-testid="pv-nuevo">＋ Nuevo proveedor</button>}
      </div>
      {aviso && <div className="pc-msg ok" role="status">{aviso}</div>}
      {error && <div className="pc-msg" role="alert">{error}</div>}
      {lista && <div className="pd-kpis ce-kpis" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="pd-kpi"><span className="pd-kpi-t">Proveedores</span><b className="pd-kpi-v">{visibles.length}</b><span className="pd-kpi-p">activos</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Comprado</span><b className="pd-kpi-v">{money(visibles.reduce((t, p) => t + p.comprado, 0))}</b><span className="pd-kpi-p">en total</span></div>
        <div className={'pd-kpi' + (porPagar > 0 ? ' pd-kpi--warn' : '')}><span className="pd-kpi-t">Por pagar</span><b className="pd-kpi-v">{money(porPagar)}</b><span className="pd-kpi-p">lo que se les debe</span></div>
      </div>}
      <div className="card ct-lista">
        {visibles.map((p) => {
          const saldo = Math.max(0, p.comprado - p.pagado)
          return (
            <details key={p.id} className="eq-fila" data-testid="pv-fila">
              <summary className="pv-sum">
                <span className="eq-quien"><b>{p.nombre}</b><span>{p.rfc ?? 'Sin RFC'}{p.contacto ? ` · ${p.contacto}` : ''}{p.telefono ? ` · ${p.telefono}` : ''}</span></span>
                <span className="pv-num"><b>{money(p.comprado)}</b><span>{p.compras} compra{p.compras === 1 ? '' : 's'}</span></span>
                <span className="pv-num"><b style={saldo > 0 ? { color: 'var(--warn)' } : undefined}>{money(saldo)}</b><span>{saldo > 0 ? 'por pagar' : 'al corriente'}</span></span>
                <span className="pv-num"><span>{p.ultima ? `última ${fmtDate(p.ultima)}` : ''}</span>{p.dias_credito != null && <span>{p.dias_credito} días de crédito</span>}</span>
                {!p.activo && <span className="pill p-neu">Inactivo</span>}
              </summary>
              <div className="eq-detalle" style={{ paddingLeft: 18 }}>
                <div className="pv-det">
                  <div><div className="eq-detalle-t">Para pagarle</div><div style={{ fontSize: 13 }}>{p.banco || p.clabe ? `${p.banco ?? ''} ${p.clabe ? `· CLABE ${p.clabe}` : ''}` : 'Sin cuenta registrada'}{p.correo ? <div style={{ color: 'var(--ink-3)' }}>{p.correo}</div> : null}</div></div>
                  <div><div className="eq-detalle-t">Lo que surte · último costo</div>
                    {(p.productos ?? []).slice(0, 8).map((x) => <div key={x.producto} style={{ fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 10 }}><span>{x.producto}</span><span className="mono">{money2(Number(x.costo))}</span></div>)}
                    {!(p.productos ?? []).length && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Sin compras todavía.</div>}
                  </div>
                </div>
                {puedeEditar && <div><button type="button" className="btn ghost sm" onClick={() => setEditando(p)} data-testid="pv-editar-abrir">Editar datos</button></div>}
              </div>
            </details>
          )
        })}
        {lista && visibles.length === 0 && <div className="ct-fila" style={{ color: 'var(--ink-3)', display: 'block' }}>Todavía no hay proveedores. Se agregan solos al registrar una compra.</div>}
        {!lista && !error && <div className="ct-fila" style={{ color: 'var(--ink-3)' }}>Cargando proveedores…</div>}
      </div>
      {(lista ?? []).some((p) => !p.activo) && <label style={{ fontSize: 12.5, color: 'var(--ink-3)', display: 'flex', gap: 6 }}><input type="checkbox" checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> Ver también los inactivos</label>}
      {editando && <Editar p={editando === 'nuevo' ? null : editando} onCerrar={() => setEditando(null)} onListo={(t) => { setEditando(null); setAviso(t); void cargar() }} />}
    </div>
  )
}
