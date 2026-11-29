// ADMIN · Equipo / Usuarios. Administración es la autoridad: da de alta usuarios
// (con contraseña), edita nombre/rol, prende/apaga capabilities, suspende, elimina
// y restablece contraseñas. Con backend, las acciones que tocan la cuenta de auth
// pasan por la Edge Function `staff-admin` (service role, solo admin).
import React, { useState } from 'react'
import { pedirTexto } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { MenuAcciones } from '../../app/MenuAcciones'   // CALIDAD VISUAL
import { UserPlus, X, Ban, RotateCcw, Pencil, Trash2, KeyRound, Check } from 'lucide-react'
import { UserAvatar } from '../../app/UserAvatar'
import { ExportButton } from '../../app/ExportButton'
import { useTeam, type TeamUser } from '../../data/hooks/useTeam'
import { suggestCompanyEmail } from '../../data/store/teamStore'
import { getRole, ROLES, CAPABILITIES, type RoleKey } from '../../app/roles'
import { usePushEstado, EtiquetaPush } from '../../data/hooks/usePushEstado'

const STAFF_ROLES = ROLES.filter((r) => r.isStaff)
const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }
const randomPass = () => {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789'
  const buf = new Uint32Array(10)
  ;(globalThis.crypto ?? { getRandomValues: (x: Uint32Array) => x }).getRandomValues(buf)
  return 'Rc' + [...buf].map((n) => a[n % a.length]).join('').slice(0, 8)
}

export function Equipo() {
  const { data: users, addUser, updateUser, removeUser, setPassword, toggleCapability, setActive } = useTeam()
  const push = usePushEstado()   // PUSH SIEMPRE · quién recibe notificaciones
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<TeamUser | null>(null)
  const [pwFor, setPwFor] = useState<TeamUser | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const flash = (m: string) => { setToast(m); window.setTimeout(() => setToast(null), 3200) }

  const onDelete = async (u: TeamUser) => {
    const motivo = (await pedirTexto(`Dar de baja a ${u.name}: pierde el acceso al sistema desde ahora. Su historial (recepciones, cobros, entregas) se conserva. Motivo:`, 'Baja del equipo'))
    if (motivo == null) return
    const r = await removeUser(u.id, motivo.trim() || 'Baja del equipo')
    flash(r.ok ? `Baja registrada: ${u.name}` : `No se pudo dar de baja: ${r.error}`)
  }
  const onToggle = async (u: TeamUser) => {
    if (u.active) {
      const motivo = (await pedirTexto(`Suspender a ${u.name}: pierde el acceso al sistema desde ahora (también en sesiones abiertas). Motivo:`, ''))
      if (motivo == null) return
      if (!motivo.trim()) { flash('Escribe el motivo de la suspensión.'); return }
      const r = await setActive(u.id, false, motivo.trim())
      flash(r.ok ? `Acceso suspendido: ${u.name}` : `No se pudo suspender: ${r.error}`)
      return
    }
    const r = await setActive(u.id, true)
    flash(r.ok ? `Acceso reactivado: ${u.name}` : `No se pudo reactivar: ${r.error}`)
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div className="eyebrow crumb" style={{ margin: 0 }}>Administración · Equipo</div>
        <ExportButton name="equipo" rows={users} style={{ marginLeft: 'auto' }} columns={[
          { key: 'name', label: 'Nombre' },
          { key: 'email', label: 'Correo' },
          { key: 'role', label: 'Rol', format: (v) => getRole(v as RoleKey).label },
          { key: 'active', label: 'Estado', format: (v, row) => (v ? 'Activo' : row.baja ? 'Baja' : 'Suspendido') },
          { key: 'capabilities', label: 'Permisos', format: (v) => (Array.isArray(v) ? v.join(', ') : '') },
        ]} />
        <button className="btn sm" type="button" onClick={() => setOpen(true)}><UserPlus size={14} /> Nuevo usuario</button>
      </div>

      {/* PERSONAS (28 nov 2026, dueño: «visualmente y funcionalmente dejan mucho que desear»): UNA lista con un renglón por
          persona (antes, una tarjeta alta por cada una). Las responsabilidades se ven como etiquetas y se cambian al abrir. */}
      <div className="eq-resumen">{users.filter((u) => u.active).length} activas · {users.length} personas</div>
      <div className="card eq-lista">
        {users.map((u) => {
          const caps = CAPABILITIES.filter((c) => u.capabilities.includes(c.key))
          return (
            <details key={u.id} className={'eq-fila' + (u.active ? '' : ' is-inactiva')} data-testid="eq-persona">
              <summary>
                <UserAvatar name={u.name} url={u.avatarUrl} />
                <span className="eq-quien"><b>{u.name}</b><span>{u.email}</span></span>
                <span className="eq-rol"><span className="pill p-neu">{getRole(u.role).label}</span>{!u.active && <span className="pill p-dang">{u.baja ? 'Baja' : 'Suspendido'}</span>}</span>
                <span className="eq-caps">{caps.length === 0 ? <span className="eq-caps-no">Sin responsabilidades extra</span> : caps.slice(0, 3).map((c) => <span key={c.key} className="eq-cap">{c.label}</span>)}{caps.length > 3 && <span className="eq-cap eq-cap--mas">+{caps.length - 3}</span>}</span>
                <span className="eq-push">{u.active && <EtiquetaPush estado={push} id={u.id} />}</span>
                <span onClick={(e) => e.preventDefault()} className="eq-menu">
                  <MenuAcciones etiqueta={`Opciones de ${u.name}`} acciones={[
                    { etiqueta: 'Editar', icono: <Pencil size={15} />, onElegir: () => setEditing(u) },
                    { etiqueta: 'Cambiar contraseña', icono: <KeyRound size={15} />, onElegir: () => setPwFor(u) },
                    u.active ? { etiqueta: 'Suspender', icono: <Ban size={15} />, onElegir: () => void onToggle(u) } : { etiqueta: 'Reactivar', icono: <RotateCcw size={15} />, onElegir: () => void onToggle(u), activa: true },
                    ...(u.active ? [{ etiqueta: 'Dar de baja', icono: <Trash2 size={15} />, onElegir: () => onDelete(u), peligro: true }] : []),
                  ]} />
                </span>
              </summary>
              <div className="eq-detalle">
                <div className="eq-detalle-t">Responsabilidades de {u.name.split(' ')[0]}</div>
                <div className="resp-lista">
                  {CAPABILITIES.map((c) => {
                    const on = u.capabilities.includes(c.key)
                    return (
                      <label key={c.key} className="resp-item">
                        <span>{c.label}</span>
                        <input type="checkbox" role="switch" className="interruptor" checked={on} onChange={() => toggleCapability(u.id, c.key)} aria-label={`${c.label} para ${u.name}`} />
                      </label>
                    )
                  })}
                </div>
              </div>
            </details>
          )
        })}
      </div>

      {open && <NewUser onClose={() => setOpen(false)} onSave={addUser} onDone={(m) => flash(m)} />}
      {editing && <EditUser user={editing} onClose={() => setEditing(null)} onSave={updateUser} onDone={(m) => flash(m)} />}
      {pwFor && <PasswordModal user={pwFor} onClose={() => setPwFor(null)} onSave={setPassword} onDone={(m) => flash(m)} />}
      {toast && <div className="toast show"><Check size={16} /> {toast}</div>}
    </div>
  )
}

function NewUser({ onClose, onSave, onDone }: {
  onClose: () => void
  onSave: (i: { name: string; role: RoleKey; email: string; password: string }) => Promise<{ ok: boolean; error?: string }>
  onDone: (m: string) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<RoleKey>('warehouse')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const valid = name.trim() !== '' && emailOk && password.length >= 6

  const save = async () => {
    if (!valid || busy) return
    setBusy(true); setErr(null)
    const res = await onSave({ name: name.trim(), role, email: email.trim(), password })
    setBusy(false)
    if (res.ok) { onDone(`Usuario creado: ${name.trim()} · contraseña: ${password}`); onClose() }
    else setErr(res.error ?? 'No se pudo crear el usuario.')
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Nuevo usuario</h3><div className="ms">Define correo, rol y una contraseña inicial (comunícasela al trabajador).</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Nombre</label>
          <input style={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre y apellido" />

          <label style={label}>Correo de acceso</label>
          <input style={input} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(null) }} placeholder="correo@empresa.com o el suyo" />
          <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} disabled={!name.trim()} onClick={() => { setEmail(suggestCompanyEmail(name)); setErr(null) }}>
            Sugerir correo de empresa (@renovacell.mx)
          </button>

          <label style={label}>Contraseña inicial</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input style={{ ...input, marginTop: 0 }} value={password} onChange={(e) => { setPassword(e.target.value); setErr(null) }} placeholder="mínimo 6 caracteres" />
            <button type="button" className="btn ghost sm" style={{ whiteSpace: 'nowrap' }} onClick={() => setPassword(randomPass())}>Generar</button>
          </div>

          <label style={label}>Rol base</label>
          <select style={input} value={role} onChange={(e) => setRole(e.target.value as RoleKey)}>
            {STAFF_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>

          <div className="sysnote" style={{ marginTop: 14 }}>
            <span>Tras crearlo, asígnale responsabilidades (Diseño, Comercial…) desde su tarjeta. La contraseña se la das tú al trabajador; él puede cambiarla después.</span>
          </div>
          {err && <div className="sysnote" style={{ marginTop: 10, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }}><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!valid || busy} style={!valid || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={save}>
              <UserPlus size={15} /> {busy ? 'Creando…' : 'Crear usuario'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function EditUser({ user, onClose, onSave, onDone }: {
  user: TeamUser
  onClose: () => void
  onSave: (id: string, patch: { name?: string; role?: RoleKey }) => Promise<{ ok: boolean; error?: string }>
  onDone: (m: string) => void
}) {
  const [name, setName] = useState(user.name)
  const [role, setRole] = useState<RoleKey>(user.role)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (!name.trim() || busy) return
    setBusy(true); setErr(null)
    const res = await onSave(user.id, { name: name.trim(), role })
    setBusy(false)
    if (res.ok) { onDone(`Usuario actualizado: ${name.trim()}`); onClose() }
    else setErr(res.error ?? 'No se pudo actualizar.')
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Editar usuario</h3><div className="ms">{user.email}</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Nombre</label>
          <input style={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre y apellido" autoFocus />
          <label style={label}>Rol base</label>
          <select style={input} value={role} onChange={(e) => setRole(e.target.value as RoleKey)}>
            {STAFF_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
          {err && <div className="sysnote" style={{ marginTop: 10, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }}><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!name.trim() || busy} style={!name.trim() || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={save}>
              {busy ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function PasswordModal({ user, onClose, onSave, onDone }: {
  user: TeamUser
  onClose: () => void
  onSave: (id: string, password: string) => Promise<{ ok: boolean; error?: string }>
  onDone: (m: string) => void
}) {
  const [password, setPass] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    if (password.length < 6 || busy) return
    setBusy(true); setErr(null)
    const res = await onSave(user.id, password)
    setBusy(false)
    if (res.ok) { onDone(`Contraseña de ${user.name} actualizada: ${password}`); onClose() }
    else setErr(res.error ?? 'No se pudo cambiar la contraseña.')
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Restablecer contraseña</h3><div className="ms">{user.name} · {user.email}</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Nueva contraseña</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input style={{ ...input, marginTop: 0 }} value={password} onChange={(e) => { setPass(e.target.value); setErr(null) }} placeholder="mínimo 6 caracteres" autoFocus />
            <button type="button" className="btn ghost sm" style={{ whiteSpace: 'nowrap' }} onClick={() => setPass(randomPass())}>Generar</button>
          </div>
          <div className="sysnote" style={{ marginTop: 14 }}><span>Comunícale la nueva contraseña al trabajador. Él la puede cambiar después desde “¿Olvidaste tu contraseña?”.</span></div>
          {err && <div className="sysnote" style={{ marginTop: 10, background: 'var(--danger-bg)', borderColor: 'var(--danger-line)', color: 'var(--danger)' }}><span>{err}</span></div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={password.length < 6 || busy} style={password.length < 6 || busy ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={save}>
              <KeyRound size={15} /> {busy ? 'Guardando…' : 'Guardar contraseña'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
