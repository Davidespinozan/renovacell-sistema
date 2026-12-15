// DIRECCIÓN · Configuración de la empresa (emisor). Aquí se capturan los datos fiscales que
// necesita el CFDI (razón social, RFC, régimen SAT, lugar de expedición) y la identidad que
// aparece en recibos/manifiestos. Antes no existía dónde capturar al EMISOR del CFDI.
import { Importar } from './Importar'
import React, { useMemo, useState, useEffect } from 'react'
import { Building2, Save, Plus, Star, Trash2, Copy } from 'lucide-react'
import { useCompany } from '../../data/hooks/useCompany'
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import { clabeValida, type BankAccount } from '../../data/store/companyBankStore'
import { REGIMENES_OPTIONS, esRegimenValido } from '../../data/sat/regimenesFiscales'
import { HorarioYAlertas } from './HorarioAtencion'   // CC-7 + CHV2-B (umbrales de alerta)
import { EmpaquesEditor } from './EmpaquesEditor'   // EMP-1 · catálogo de hieleras y cajas
import { PagosEnLineaEditor } from './PagosEnLineaEditor'   // PAGOS EN LÍNEA · interruptor de Dirección
import { EntregaConfigEditor } from './EntregaConfigEditor'   // ENT-CFG · regla de entrega editable por Dirección
import { AvisoIAEditor } from './AvisoIAEditor'   // AVISO-IA · aviso vigente que lee el asistente
import { DiagnosticoT1Temporal } from './DiagnosticoT1Temporal'   // TEMPORAL · retirar tras la comprobación de T1 sandbox
import { hasSupabase } from '../../lib/supabase'

const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', background: 'var(--card, #fff)', color: 'inherit', marginTop: 6 }
const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 16 }

/** Misma regla que el trigger `_origen_envios_sync` (183): con calle y número exterior la línea es "Calle Número[ Interior]", máximo 45. */
export function lineaOrigen(f: { shipping_street: string; shipping_ext_number: string; shipping_int_number: string }): { linea: string | null; error: string | null } {
  const calle = f.shipping_street.trim(), ext = f.shipping_ext_number.trim(), int_ = f.shipping_int_number.trim()
  if (!calle && !ext) return { linea: null, error: null }
  if (calle && !ext) return { linea: null, error: 'Captura el número exterior (o S/N) junto con la calle.' }
  if (!calle && ext) return { linea: null, error: 'Captura la calle junto con el número exterior.' }
  const linea = [calle, ext, int_].filter(Boolean).join(' ')
  if (linea.length > 45) return { linea: null, error: `"${linea}" tiene ${linea.length} caracteres; la paquetería acepta 45 en la línea de dirección. Abrevia la calle.` }
  return { linea, error: null }
}

// 15 dic 2026 (David): «Toda la configuración» abre UNA sección; sin `seccion` se ve todo (como antes).
export type SeccionConfig = 'empresa' | 'origen' | 'pagos_linea' | 'cuentas' | 'aviso' | 'entrega' | 'empaques' | 'importar'
export function Configuracion({ seccion }: { seccion?: SeccionConfig } = {}) {
  const ver = (x: SeccionConfig) => !seccion || seccion === x
  const { company, saveCompany } = useCompany()
  const [mostrarImportar, setMostrarImportar] = useState(seccion === 'importar')
  const [form, setForm] = useState(company)
  const [saved, setSaved] = useState(false)

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value })); setSaved(false)
  }
  const dirty = useMemo(() => (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== company[k]), [form, company])
  const rfcOk = !form.rfc || /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i.test(form.rfc.trim())
  // ORIGEN ESTRUCTURADO (183): con calle + número exterior, la línea de dirección se arma (misma regla que el servidor).
  const origen = lineaOrigen(form)
  const puedeGuardar = dirty && rfcOk && (form.regimen_fiscal === '' || esRegimenValido(form.regimen_fiscal)) && !origen.error

  const [guardando, setGuardando] = useState(false)
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null)
  const guardar = async () => {
    if (!puedeGuardar || guardando) return
    setGuardando(true); setErrorGuardar(null)
    // Son los datos del emisor de cada factura: "Guardado ✓" solo con el servidor confirmado.
    const r = await saveCompany({ ...form, rfc: (form.rfc ?? '').trim().toUpperCase(), ...(origen.linea ? { shipping_address: origen.linea } : {}) })
    setGuardando(false)
    if (!r.ok) { setErrorGuardar(r.error); return }
    setSaved(true)
  }

  return (
    <div className="grid" style={{ gap: 16, maxWidth: seccion === 'importar' ? undefined : 760 }}>
      {!seccion && <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Building2 size={18} />
        <div className="eyebrow crumb" style={{ margin: 0 }}>Dirección · Configuración de la empresa</div>
      </div>}
      {/* Herramienta de migración: ya se usó para traer Odoo; se queda aquí (fuera del menú) por si llega otro Excel. */}
      {ver('importar') && !mostrarImportar && (
        <div className="card" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }} data-testid="migracion-card">
          <div style={{ flex: 1, minWidth: 240 }}>
            <h4 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700 }}>Importar / Migración</h4>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Carga por Excel/CSV de catálogo, clientes, inventario por lote y costos. Ya se usó para traer Odoo; sirve si llega otro archivo. No duplica si se repite.</div>
          </div>
          <button type="button" className="btn ghost" style={{ minHeight: 40 }} onClick={() => setMostrarImportar(true)} data-testid="importar-abrir">Abrir herramienta</button>
        </div>
      )}
      {mostrarImportar ? (
        <div className="grid" style={{ gap: 10 }}>
          {!seccion && <div><button type="button" className="btn ghost sm" onClick={() => setMostrarImportar(false)} data-testid="importar-cerrar">← Volver a Configuración</button></div>}
          <Importar />
        </div>
      ) : null}

      {(ver('empresa') || ver('origen')) && <div className="card">
        {ver('empresa') && <>
        <h4 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 700 }}>Datos fiscales / empresa</h4>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 8 }}>
          Identidad de la empresa para recibos y manifiestos. La <b>configuración fiscal efectiva para el timbrado del CFDI</b>
          (certificados y emisor) la administra <b>Facturama</b>; estos datos <b>no</b> determinan automáticamente el origen de
          paquetería (ese está en <b>Origen de envíos</b>).
        </div>

        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <label style={label}>Razón social</label>
            <input style={input} value={form.razon_social} onChange={set('razon_social')} placeholder="Nombre legal de la empresa" />
          </div>
          <div>
            <label style={label}>RFC</label>
            <input style={{ ...input, borderColor: rfcOk ? 'var(--line)' : 'var(--danger, #be4a3f)' }} value={form.rfc} onChange={set('rfc')} placeholder="XAXX010101000" maxLength={13} />
            {!rfcOk && <div style={{ fontSize: 11, color: 'var(--danger, #be4a3f)', marginTop: 4 }}>RFC con formato inválido.</div>}
          </div>
        </div>

        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <label style={label}>Régimen fiscal (SAT)</label>
            <select style={input} value={form.regimen_fiscal} onChange={set('regimen_fiscal')}>
              <option value="">Selecciona…</option>
              {REGIMENES_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label style={label}>Código postal (lugar de expedición)</label>
            <input style={input} value={form.cp} onChange={set('cp')} placeholder="00000" maxLength={5} inputMode="numeric" />
          </div>
        </div>

        <label style={label}>Domicilio fiscal</label>
        <input style={input} value={form.direccion} onChange={set('direccion')} placeholder="Calle, número, colonia, ciudad" />

        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 14, marginTop: 14 }}>
          <div>
            <label style={label}>Teléfono</label>
            <input style={input} value={form.telefono} onChange={set('telefono')} placeholder="55 0000 0000" />
          </div>
          <div>
            <label style={label}>Correo</label>
            <input style={input} value={form.email} onChange={set('email')} placeholder="contacto@empresa.mx" type="email" />
          </div>
        </div>

        <label style={label}>Logo (URL)</label>
        <input style={input} value={form.logo_url} onChange={set('logo_url')} placeholder="https://…/logo.png (opcional)" />

        </>}
        {/* ORIGEN DE ENVÍOS: remitente de paquetería (neutral DHL/T1), independiente del fiscal. */}
        {ver('origen') && <>
        <h4 style={{ margin: seccion ? '0' : '26px 0 0', fontSize: 14, fontWeight: 700 }}>Origen de envíos (remitente de paquetería)</h4>
        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 4 }}>
          Dirección desde donde Renovacell entrega los paquetes a la paquetería. <b>DHL y otros proveedores de envío usarán estos
          datos como remitente.</b> Es independiente del domicilio fiscal (puede diferir, p. ej. por remodelación). Si queda
          incompleto, Empaque <b>bloquea</b> la cotización/guía indicando qué falta.
        </p>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <label style={label}>Nombre / remitente</label>
            <input style={input} value={form.shipping_name} onChange={set('shipping_name')} placeholder="Renovacell · Bodega" />
          </div>
          <div>
            <label style={label}>Teléfono</label>
            <input style={input} value={form.shipping_phone} onChange={set('shipping_phone')} placeholder="667 000 0000" />
          </div>
        </div>
        <div className="grid" style={{ gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
          <div>
            <label style={label}>Calle</label>
            <input style={input} value={form.shipping_street} onChange={set('shipping_street')} placeholder="Nuevo Mundo" aria-label="Calle del origen" />
          </div>
          <div>
            <label style={label}>No. exterior</label>
            <input style={input} value={form.shipping_ext_number} onChange={set('shipping_ext_number')} placeholder="1045" aria-label="Número exterior del origen" />
          </div>
          <div>
            <label style={label}>Interior / local (opcional)</label>
            <input style={input} value={form.shipping_int_number} onChange={set('shipping_int_number')} placeholder="17" aria-label="Número interior del origen" />
          </div>
        </div>
        <div className="grid" style={{ gridTemplateColumns: '1fr 2fr', gap: 12 }}>
          <div>
            <label style={label}>Colonia</label>
            <input style={input} value={form.shipping_colonia} onChange={set('shipping_colonia')} placeholder="Las Quintas" aria-label="Colonia del origen" />
          </div>
          <div>
            <label style={label}>Referencias de ubicación</label>
            <input style={input} value={form.shipping_references} onChange={set('shipping_references')} placeholder="Local 17, frente al parque" aria-label="Referencias del origen" />
          </div>
        </div>
        <label style={label}>Línea de dirección para la paquetería{origen.linea ? ' (se arma con calle y número)' : ''}</label>
        <input style={{ ...input, ...(origen.linea ? { background: 'var(--surface-2, #f6f8f6)' } : {}) }} value={origen.linea ?? form.shipping_address} onChange={set('shipping_address')} readOnly={!!origen.linea} placeholder="Captura calle y número arriba" aria-label="Línea de dirección del origen" data-testid="origen-linea" />
        {origen.error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 4 }} data-testid="origen-error">{origen.error}</div>}
        {!origen.linea && !origen.error && form.shipping_address && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }} data-testid="origen-legado">Hoy la paquetería recibe este texto tal cual. Para T1 captura calle, número exterior, colonia y referencias; la línea se armará sola.</div>}
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
          <div>
            <label style={label}>CP</label>
            <input style={input} value={form.shipping_cp} onChange={set('shipping_cp')} placeholder="00000" maxLength={5} inputMode="numeric" />
          </div>
          <div>
            <label style={label}>Ciudad</label>
            <input style={input} value={form.shipping_city} onChange={set('shipping_city')} placeholder="Culiacán" />
          </div>
          <div>
            <label style={label}>Estado</label>
            <input style={input} value={form.shipping_state} onChange={set('shipping_state')} placeholder="Sinaloa" />
          </div>
          <div>
            <label style={label}>País</label>
            <input style={input} value={form.shipping_country} onChange={set('shipping_country')} placeholder="MX" maxLength={2} />
          </div>
        </div>
        <label style={label}>Correo</label>
        <input style={input} value={form.shipping_email} onChange={set('shipping_email')} placeholder="envios@renovacell.mx" type="email" />

        </>}
        {/* CALIDAD VISUAL · con cambios sin guardar, la barra se queda fija abajo (antes quedaba al fondo de un formulario largo) */}
        <div className={'barra-guardar' + (dirty ? ' activa' : '')} style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 22 }}>
          {dirty && <span className="barra-guardar-tx">Tienes cambios sin guardar</span>}
          <button className="btn" type="button" onClick={guardar} disabled={!puedeGuardar}>
            <Save size={15} /> Guardar cambios
          </button>
          {saved && !dirty && <span style={{ fontSize: 13, color: 'var(--green-deep, #1e7a4b)' }}>Guardado ✓</span>}
          {errorGuardar && <span role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>No se guardó. {errorGuardar}</span>}
        </div>
      </div>}

      {ver('pagos_linea') && hasSupabase && <PagosEnLineaEditor />}   {/* PAGOS EN LÍNEA · tarjeta en el portal: apagada hasta tener BanBajío */}
      {ver('cuentas') && <BankAccountsEditor />}
      {ver('cuentas') && <TarjetasEditor />}
      {ver('origen') && hasSupabase && <DiagnosticoT1Temporal />}   {/* TEMPORAL · diagnóstico T1 sandbox; se retira después */}
      {ver('aviso') && hasSupabase && <AvisoIAEditor />}   {/* AVISO-IA · p. ej. «sucursal en remodelación»: manda sobre dirección y horario */}
      {ver('entrega') && hasSupabase && <EntregaConfigEditor />}   {/* ENT-CFG · corte, fletes, C.P. locales, días, tránsito y sucursal (autoridad del servidor) */}
      {ver('empaques') && <EmpaquesEditor />}
      {!seccion && hasSupabase && <HorarioYAlertas />}   {/* CC-7 · horario de atención comercial + CHV2-A umbrales (autoridad del servidor) */}
    </div>
  )
}

// TARJETAS DE CRÉDITO DE LA EMPRESA (7 dic 2026, Claudia: «agregar tarjeta de crédito Invex y Banorte» en compras).
// Solo sirven para registrar con qué se pagó una compra a proveedor; nunca se le muestran al cliente.
function TarjetasEditor() {
  const { tarjetas, addBankAccount, updateBankAccount, setBankActive } = useBankAccounts()
  const nueva = () => addBankAccount({ bank_name: 'Tarjeta de crédito', beneficiary_name: 'RENOVACELL', tipo: 'tarjeta_credito', is_default: false })
  return (
    <div className="card" data-testid="cfg-tarjetas">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Tarjetas de crédito de la empresa</h4>
        <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={nueva}><Plus size={14} /> Agregar tarjeta</button>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 4 }}>
        Se eligen al registrar el <b>pago de una compra a proveedor</b> con «Tarjeta». <b>No</b> se le muestran al cliente.
      </p>
      {tarjetas.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '10px 0' }}>Sin tarjetas.</div> : (
        <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
          {tarjetas.map((t) => <TarjetaRow key={t.id} t={t} onUpdate={updateBankAccount} onActive={setBankActive} />)}
        </div>
      )}
    </div>
  )
}
function TarjetaRow({ t, onUpdate, onActive }: { t: BankAccount; onUpdate: (id: string, patch: { bank_name?: string; account_number?: string | null }) => Promise<{ ok: boolean }>; onActive: (id: string, active: boolean) => Promise<{ ok: boolean }> }) {
  const [nombre, setNombre] = useState(t.bank_name)
  const [ult, setUlt] = useState(t.account_number ?? '')
  useEffect(() => { setNombre(t.bank_name); setUlt(t.account_number ?? '') }, [t.id, t.bank_name, t.account_number])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr) auto', gap: 10, alignItems: 'end', opacity: t.active ? 1 : 0.6 }}>
      <div><label style={label}>Nombre</label><input style={input} value={nombre} onChange={(e) => setNombre(e.target.value)} onBlur={() => { if (nombre.trim() && nombre.trim() !== t.bank_name) void onUpdate(t.id, { bank_name: nombre.trim() }) }} aria-label="Nombre de la tarjeta" /></div>
      <div><label style={label}>Últimos 4 dígitos (opcional)</label><input style={input} value={ult} maxLength={4} inputMode="numeric" onChange={(e) => setUlt(e.target.value.replace(/\D/g, ''))} onBlur={() => { if (ult !== (t.account_number ?? '')) void onUpdate(t.id, { account_number: ult || null }) }} aria-label="Últimos 4 dígitos" /></div>
      <button className="btn ghost sm" type="button" onClick={() => onActive(t.id, !t.active)}>{t.active ? <><Trash2 size={13} /> Desactivar</> : 'Reactivar'}</button>
    </div>
  )
}

// Editor de MÚLTIPLES cuentas bancarias (transferencia). Ver todas, agregar,
// editar, activar/desactivar, marcar principal. Persiste por cuenta (no con el
// "Guardar" del formulario fiscal).
function BankAccountsEditor() {
  const { data: accounts, addBankAccount, updateBankAccount, setDefaultBankAccount, setBankActive } = useBankAccounts()
  const ordered = accounts.slice().sort((a, b) => a.display_order - b.display_order || a.bank_name.localeCompare(b.bank_name))

  const nuevo = () => addBankAccount({ bank_name: 'Nuevo banco', beneficiary_name: 'Renovacell', clabe: '', account_number: '' })

  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Datos bancarios · Cuentas para transferencia</h4>
        <button className="btn sm" type="button" style={{ marginLeft: 'auto' }} onClick={nuevo}><Plus size={14} /> Agregar cuenta</button>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 4 }}>
        Renovacell puede tener <b>varias cuentas</b>. Las <b>activas</b> se le muestran al doctor al pagar por transferencia; la
        <b> principal</b> aparece destacada. Las inactivas no se muestran (se conservan para historial).
      </p>

      {ordered.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '14px 0' }}>Sin cuentas capturadas. Agrega la primera con “Agregar cuenta”.</div>
      ) : (
        <div style={{ display: 'grid', gap: 12, marginTop: 8 }}>
          {ordered.map((a) => (
            <BankAccountRow key={a.id} a={a} onUpdate={updateBankAccount} onDefault={setDefaultBankAccount} onActive={setBankActive} />
          ))}
        </div>
      )}
    </div>
  )
}

function BankAccountRow({ a, onUpdate, onDefault, onActive }: {
  a: BankAccount
  onUpdate: (id: string, patch: Partial<{ bank_name: string; beneficiary_name: string; clabe: string | null; account_number: string | null }>) => Promise<{ ok: boolean }>
  onDefault: (id: string) => Promise<{ ok: boolean }>
  onActive: (id: string, active: boolean) => Promise<{ ok: boolean }>
}) {
  // Draft local: se edita sin guardar en cada tecla; se PERSISTE al salir del campo
  // (onBlur) y solo si cambió. La CLABE inválida no se guarda (se avisa).
  const [draft, setDraft] = useState({ bank_name: a.bank_name, beneficiary_name: a.beneficiary_name, clabe: a.clabe ?? '', account_number: a.account_number ?? '' })
  const [saved, setSaved] = useState(false)
  // Resincroniza si la fila cambió desde el store (p. ej. tras recargar).
  useEffect(() => { setDraft({ bank_name: a.bank_name, beneficiary_name: a.beneficiary_name, clabe: a.clabe ?? '', account_number: a.account_number ?? '' }) }, [a.id, a.bank_name, a.beneficiary_name, a.clabe, a.account_number])

  const clabeOk = clabeValida(draft.clabe)
  const flashSaved = () => { setSaved(true); setTimeout(() => setSaved(false), 1500) }
  // "Guardado ✓" solo si el servidor guardó: a esta cuenta transfiere el cliente.
  const commit = async (field: 'bank_name' | 'beneficiary_name' | 'account_number') => {
    const cur = (a[field] ?? '') as string
    if (draft[field].trim() !== cur.trim()) { const r = await onUpdate(a.id, { [field]: draft[field] }); if (r.ok) flashSaved() }
  }
  const commitClabe = async () => {
    if (!clabeOk) return // no persistir CLABE inválida
    if ((draft.clabe.trim() || null) !== (a.clabe ?? null)) { const r = await onUpdate(a.id, { clabe: draft.clabe }); if (r.ok) flashSaved() }
  }

  return (
    <div style={{ border: '1px solid ' + (a.is_default ? 'var(--green, #2f9e69)' : 'var(--line)'), borderRadius: 12, padding: 12, background: a.active ? (a.is_default ? 'var(--ok-bg, #f0faf4)' : 'var(--card,#fff)') : 'var(--muted-bg, #f6f6f6)', opacity: a.active ? 1 : 0.7 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {a.is_default && <span className="pill p-ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Star size={12} /> Principal</span>}
        {!a.active && <span className="pill p-neu">Inactiva</span>}
        {saved && <span style={{ fontSize: 12, color: 'var(--green-deep, #1e7a4b)', fontWeight: 600 }}>Guardado ✓</span>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {a.active && !a.is_default && <button className="btn ghost sm" type="button" onClick={() => onDefault(a.id)}><Star size={13} /> Marcar principal</button>}
          <button className="btn ghost sm" type="button" onClick={() => onActive(a.id, !a.active)}>{a.active ? <><Trash2 size={13} /> Desactivar</> : 'Reactivar'}</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div>
          <label style={label}>Banco</label>
          <input style={input} value={draft.bank_name} onChange={(e) => setDraft({ ...draft, bank_name: e.target.value })} onBlur={() => commit('bank_name')} placeholder="BBVA, Banorte, …" />
        </div>
        <div>
          <label style={label}>Beneficiario / titular</label>
          <input style={input} value={draft.beneficiary_name} onChange={(e) => setDraft({ ...draft, beneficiary_name: e.target.value })} onBlur={() => commit('beneficiary_name')} placeholder="Razón social del titular" />
        </div>
        <div>
          <label style={label}>CLABE (18 dígitos)</label>
          <input style={{ ...input, borderColor: clabeOk ? 'var(--line)' : 'var(--danger, #be4a3f)' }} value={draft.clabe} onChange={(e) => setDraft({ ...draft, clabe: e.target.value })} onBlur={commitClabe} placeholder="000000000000000000" maxLength={18} inputMode="numeric" />
          {!clabeOk && <div style={{ fontSize: 11, color: 'var(--danger, #be4a3f)', marginTop: 4 }}>La CLABE debe tener 18 dígitos (no se guarda hasta corregirla).</div>}
        </div>
        <div>
          <label style={label}>Cuenta (opcional)</label>
          <input style={input} value={draft.account_number} onChange={(e) => setDraft({ ...draft, account_number: e.target.value })} onBlur={() => commit('account_number')} placeholder="Número de cuenta" />
        </div>
      </div>
    </div>
  )
}
