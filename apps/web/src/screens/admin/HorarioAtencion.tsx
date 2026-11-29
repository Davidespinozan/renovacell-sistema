// CC-7 · DIRECCIÓN · Horario de atención comercial (Configuración). El servidor es la autoridad: con
// este horario decide qué se le dice al cliente cuando activa un carrito o pide un asesor. Sin
// configurar, el sistema NO promete atención inmediata. Cada cambio queda auditado en el servidor.
// CHV2-B · `HorarioYAlertas` = este horario (CC-7, el ÚNICO modelo de horario) + los umbrales de aviso y
// escalamiento en minutos hábiles (CHV2-A, cc_atencion_config). Mismo componente en Atención comercial
// y en Configuración.
import React, { useCallback, useEffect, useState } from 'react'
import { atencion as clientePorDefecto, DIAS, textoEstadoHorario, validarSemana, type ClienteAtencion, type ConfigAtencion, type DiaHorario, type Horario } from '../../data/ops/atencion'

const campo: React.CSSProperties = { padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 12, fontFamily: 'inherit', fontSize: 13 }
const ZONAS = ['America/Mazatlan', 'America/Mexico_City', 'America/Tijuana', 'America/Hermosillo', 'America/Monterrey', 'America/Cancun']

export function HorarioAtencion({ cliente = clientePorDefecto, onCambio }: { cliente?: ClienteAtencion; onCambio?: () => void }) {
  const [h, setH] = useState<Horario | null>(null)
  const [semana, setSemana] = useState<DiaHorario[]>([])
  const [zona, setZona] = useState('America/Mazatlan')
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [exc, setExc] = useState<{ fecha: string; tipo: 'cerrado' | 'horario'; abre: string; cierra: string; motivo: string }>({ fecha: '', tipo: 'cerrado', abre: '09:00', cierra: '14:00', motivo: '' })
  const [ocupado, setOcupado] = useState(false)

  const aplicar = (x: Horario) => { setH(x); setZona(x.zona); setSemana(x.semana.map((d) => ({ ...d, abre: d.abre ?? '09:00', cierra: d.cierra ?? '18:00' }))) }
  const cargar = useCallback(async () => { const r = await cliente.horario(); if (r.ok) aplicar(r.data); else setMsg({ ok: false, texto: r.error }) }, [cliente])
  useEffect(() => { void cargar() }, [cargar])

  const guardar = async () => {
    const err = validarSemana(semana); if (err) { setMsg({ ok: false, texto: err }); return }
    setOcupado(true); setMsg(null)
    const r = await cliente.guardarHorario(zona, semana.map((d) => ({ dia: d.dia, abierto: d.abierto, abre: d.abierto ? d.abre : null, cierra: d.abierto ? d.cierra : null })))
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    aplicar(r.data); setMsg({ ok: true, texto: 'Horario guardado.' }); onCambio?.()
  }
  const guardarExc = async () => {
    if (!exc.fecha) return
    setOcupado(true); setMsg(null)
    const r = await cliente.guardarExcepcion({ fecha: exc.fecha, tipo: exc.tipo, abre: exc.tipo === 'horario' ? exc.abre : null, cierra: exc.tipo === 'horario' ? exc.cierra : null, motivo: exc.motivo || null })
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    aplicar(r.data); setExc((e) => ({ ...e, fecha: '', motivo: '' })); onCambio?.()
  }
  const borrarExc = async (fecha: string) => { const r = await cliente.borrarExcepcion(fecha); if (r.ok) { aplicar(r.data); onCambio?.() } else setMsg({ ok: false, texto: r.error }) }
  const set = (i: number, k: keyof DiaHorario, v: unknown) => setSemana((s) => s.map((d, j) => (j === i ? { ...d, [k]: v } : d)))

  return (
    <div className="card" data-testid="horario-atencion">
      <h4 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700 }}>Horario de atención comercial</h4>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 8 }} data-testid="horario-estado">
        {textoEstadoHorario(h?.estado)} Dentro del horario, al activar un carrito se avisa "te conectaremos con un asesor personal"; fuera, se avisa que el equipo no está disponible y la conversación queda lista.
      </div>
      <label style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>Zona horaria
        <select value={zona} onChange={(e) => setZona(e.target.value)} style={campo}>{[...new Set([zona, ...ZONAS])].map((z) => <option key={z} value={z}>{z}</option>)}</select>
      </label>
      <div style={{ display: 'grid', gap: 6 }}>
        {semana.map((d, i) => (
          <div key={d.dia} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="horario-dia">
            <label style={{ width: 120, display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={d.abierto} onChange={(e) => set(i, 'abierto', e.target.checked)} aria-label={`${DIAS[d.dia - 1]} abierto`} />{DIAS[d.dia - 1]}
            </label>
            {d.abierto ? (
              <>
                <input type="time" value={d.abre ?? ''} onChange={(e) => set(i, 'abre', e.target.value)} style={campo} aria-label={`${DIAS[d.dia - 1]} abre`} />
                <span>a</span>
                <input type="time" value={d.cierra ?? ''} onChange={(e) => set(i, 'cierra', e.target.value)} style={campo} aria-label={`${DIAS[d.dia - 1]} cierra`} />
              </>
            ) : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Cerrado</span>}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10 }}>
        <button type="button" className="btn" onClick={guardar} disabled={ocupado} data-testid="horario-guardar">Guardar horario</button>
        {msg && <span role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 12.5, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }}>{msg.texto}</span>}
      </div>

      <h4 style={{ margin: '16px 0 6px', fontSize: 13, fontWeight: 700 }}>Cierres y aperturas excepcionales</h4>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="date" value={exc.fecha} onChange={(e) => setExc({ ...exc, fecha: e.target.value })} style={campo} aria-label="Fecha" />
        <select value={exc.tipo} onChange={(e) => setExc({ ...exc, tipo: e.target.value as 'cerrado' | 'horario' })} style={campo} aria-label="Tipo">
          <option value="cerrado">Cerrado todo el día</option><option value="horario">Horario especial</option>
        </select>
        {exc.tipo === 'horario' && <><input type="time" value={exc.abre} onChange={(e) => setExc({ ...exc, abre: e.target.value })} style={campo} aria-label="Abre" /><input type="time" value={exc.cierra} onChange={(e) => setExc({ ...exc, cierra: e.target.value })} style={campo} aria-label="Cierra" /></>}
        <input placeholder="Motivo (opcional)" value={exc.motivo} onChange={(e) => setExc({ ...exc, motivo: e.target.value })} maxLength={200} style={{ ...campo, flex: 1, minWidth: 160 }} />
        <button type="button" className="btn" onClick={guardarExc} disabled={!exc.fecha || ocupado} data-testid="excepcion-guardar">Agregar</button>
      </div>
      <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'grid', gap: 4 }}>
        {(h?.excepciones ?? []).map((e) => (
          <li key={e.fecha} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }} data-testid="excepcion">
            <span className="mono">{e.fecha}</span><span>{e.tipo === 'cerrado' ? 'Cerrado' : `${e.abre}–${e.cierra}`}</span>{e.motivo && <span style={{ color: 'var(--ink-3)' }}>· {e.motivo}</span>}
            <button type="button" className="btn ghost sm" onClick={() => borrarExc(e.fecha)}>Quitar</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** CHV2-A · Umbrales del SLA comercial (minutos HÁBILES): aviso al vendedor y escalamiento a Dirección. */
export function ConfigAtencionComercial({ cliente = clientePorDefecto, onCambio, version = 0 }: { cliente?: ClienteAtencion; onCambio?: () => void; version?: number }) {
  const [cfg, setCfg] = useState<ConfigAtencion | null>(null)
  const [aviso, setAviso] = useState('3')
  const [esc, setEsc] = useState('7')
  const [pausar, setPausar] = useState(true)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const aplicar = (c: ConfigAtencion) => { setCfg(c); setAviso(String(c.aviso_min)); setEsc(String(c.escalamiento_min)); setPausar(c.pausar_fuera_horario) }
  // HORARIO-P1 · `version` cambia cuando el horario se guarda con éxito: se relee (el aviso "pendiente" y la pausa dependen de él).
  useEffect(() => { let vivo = true; void cliente.configAtencion().then((r) => { if (!vivo) return; if (r.ok) aplicar(r.data); else setMsg({ ok: false, texto: r.error }) }); return () => { vivo = false } }, [cliente, version])
  const a = Number(aviso), e = Number(esc)
  const invalido = !Number.isInteger(a) || !Number.isInteger(e) || a < 0 || e < 1 || a > 1440 || e > 1440 || e <= a
  const guardar = async () => {
    if (invalido) { setMsg({ ok: false, texto: 'El escalamiento debe ser mayor que el aviso (minutos enteros de 0 a 1440).' }); return }
    setOcupado(true); setMsg(null)
    const r = await cliente.guardarConfigAtencion(a, e, pausar)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    aplicar(r.data); setMsg({ ok: true, texto: 'Alertas guardadas.' }); onCambio?.()
  }
  const sinHorario = cfg ? !cfg.horario.configurado : false
  return (
    <div className="card" data-testid="config-atencion">
      <h4 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700 }}>Alertas por tiempo de espera</h4>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 10 }}>
        Se mide la espera del asesor que tiene la solicitud, en minutos hábiles. Con el aviso, el vendedor recibe un recordatorio; con el escalamiento, Dirección recibe la alerta. Las solicitudes de clientes CON vendedor no se reasignan solas; las repartidas se rigen por el reparto de abajo.
      </div>
      {sinHorario && pausar && (
        <div className="rh-note rh-note--warn" style={{ marginBottom: 10 }} data-testid="config-sin-horario">
          <span><b>Horario comercial pendiente de configurar.</b> Mientras no haya horario, los avisos y escalamientos por espera están en pausa (no se pueden medir minutos hábiles).</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>Aviso al vendedor (min hábiles)
          <input type="number" min={0} max={1440} step={1} inputMode="numeric" value={aviso} onChange={(ev) => setAviso(ev.target.value)} style={{ ...campo, width: 120, minHeight: 40 }} data-testid="cfg-aviso" />
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>Escalar a Dirección (min hábiles)
          <input type="number" min={1} max={1440} step={1} inputMode="numeric" value={esc} onChange={(ev) => setEsc(ev.target.value)} style={{ ...campo, width: 120, minHeight: 40 }} data-testid="cfg-escalamiento" />
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, minHeight: 40 }}>
          <input type="checkbox" checked={pausar} onChange={(ev) => setPausar(ev.target.checked)} data-testid="cfg-pausar" /> Pausar la espera fuera de horario
        </label>
        <button type="button" className="btn" style={{ minHeight: 40 }} onClick={guardar} disabled={ocupado || !cfg} data-testid="cfg-guardar">Guardar alertas</button>
      </div>
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ marginTop: 8, fontSize: 12.5, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }}>{msg.texto}</div>}
    </div>
  )
}

/** REPARTO (181) · sin vendedor de cartera: la solicitud se reparte al azar entre los vendedores que reciben clientes nuevos;
 *  si nadie la inicia en N minutos hábiles pasa a otro; agotados, a Dirección. Quien la toma puede quedarse con la cartera. */
export function ConfigReparto({ cliente = clientePorDefecto, onCambio, version = 0 }: { cliente?: ClienteAtencion; onCambio?: () => void; version?: number }) {
  const [cfg, setCfg] = useState<ConfigAtencion | null>(null)
  const [activo, setActivo] = useState(false)
  const [min, setMin] = useState('5')
  const [fija, setFija] = useState(true)
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const aplicar = (c: ConfigAtencion) => { setCfg(c); if (c.reparto) { setActivo(c.reparto.activo); setMin(String(c.reparto.min)); setFija(c.reparto.fija_cartera) } }
  useEffect(() => { let vivo = true; void cliente.configAtencion().then((r) => { if (!vivo) return; if (r.ok) aplicar(r.data); else setMsg({ ok: false, texto: r.error }) }); return () => { vivo = false } }, [cliente, version])
  const m = Number(min)
  const invalido = !Number.isInteger(m) || m < 1 || m > 1440
  const guardar = async () => {
    if (invalido) { setMsg({ ok: false, texto: 'Los minutos deben ser enteros de 1 a 1440.' }); return }
    setOcupado(true); setMsg(null)
    const r = await cliente.guardarReparto(activo, m, fija)
    setOcupado(false)
    if (!r.ok) { setMsg({ ok: false, texto: r.error }); return }
    aplicar(r.data); setMsg({ ok: true, texto: activo ? 'Reparto activo.' : 'Reparto apagado: las solicitudes sin vendedor llegan a Dirección.' }); onCambio?.()
  }
  if (cfg && !cfg.reparto) return null   // servidor sin la 181: no se inventa la tarjeta
  const elegibles = cfg?.reparto?.vendedores_elegibles ?? 0
  return (
    <div className="card" data-testid="config-reparto">
      <h4 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700 }}>Reparto de solicitudes sin vendedor</h4>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 10 }}>
        Cuando un doctor o visitante sin vendedor pide asesor, la solicitud se reparte al azar entre los vendedores que reciben clientes nuevos. Si nadie la inicia en el plazo, pasa a otro; agotados, llega a Dirección.
      </div>
      {cfg && activo && elegibles === 0 && (
        <div className="rh-note rh-note--warn" style={{ marginBottom: 10 }} data-testid="reparto-sin-vendedores">
          <span><b>Ningún vendedor recibe clientes nuevos.</b> Activa "Recibir clientes nuevos" en Equipo; mientras tanto, las solicitudes llegan a Dirección.</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, minHeight: 40 }}>
          <input type="checkbox" checked={activo} onChange={(ev) => setActivo(ev.target.checked)} data-testid="rep-activo" /> Repartir al azar
        </label>
        <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>Pasa a otro vendedor a los (min hábiles)
          <input type="number" min={1} max={1440} step={1} inputMode="numeric" value={min} onChange={(ev) => setMin(ev.target.value)} style={{ ...campo, width: 120, minHeight: 40 }} data-testid="rep-min" />
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, minHeight: 40 }}>
          <input type="checkbox" checked={fija} onChange={(ev) => setFija(ev.target.checked)} data-testid="rep-fija" /> Quien la toma se queda con el cliente en su cartera
        </label>
        <button type="button" className="btn" style={{ minHeight: 40 }} onClick={guardar} disabled={ocupado || !cfg} data-testid="rep-guardar">Guardar reparto</button>
      </div>
      {cfg?.reparto && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }} data-testid="rep-elegibles">{elegibles} vendedor{elegibles === 1 ? '' : 'es'} recibe{elegibles === 1 ? '' : 'n'} clientes nuevos.</div>}
      {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ marginTop: 8, fontSize: 12.5, color: msg.ok ? 'var(--green-deep)' : 'var(--danger)' }}>{msg.texto}</div>}
    </div>
  )
}

/** Horario (CC-7) + umbrales (CHV2-A) + reparto (181) en un solo lugar. */
/** Conversaciones → Horario y reparto (28 nov 2026): horario de atención, alertas por espera y reparto, en UN lugar. */
export function HorarioAtencionPantalla() {
  return (
    <div className="grid" style={{ gap: 14, maxWidth: 1040 }} data-testid="horario-reparto">
      <div style={{ display: 'grid', gap: 2 }}><b style={{ fontSize: 17 }}>Horario y reparto</b><span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Cuándo se atiende, cuándo se avisa por espera y cómo se reparten las conversaciones sin vendedor. Quién recibe conversaciones se ve en Equipo → Carteras.</span></div>
      <HorarioYAlertas />
    </div>
  )
}

export function HorarioYAlertas({ cliente = clientePorDefecto, onCambio }: { cliente?: ClienteAtencion; onCambio?: () => void }) {
  const [version, setVersion] = useState(0)   // HORARIO-P1 · cada guardado exitoso del horario refresca la tarjeta de alertas
  return (
    <div className="grid" style={{ gap: 14 }} data-testid="horario-y-alertas">
      <HorarioAtencion cliente={cliente} onCambio={() => { setVersion((v) => v + 1); onCambio?.() }} />
      <ConfigAtencionComercial cliente={cliente} onCambio={onCambio} version={version} />
      <ConfigReparto cliente={cliente} onCambio={onCambio} version={version} />
    </div>
  )
}
