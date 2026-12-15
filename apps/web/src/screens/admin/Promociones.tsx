// PROMO-2 · Promociones (Dirección / Facturación): crear una promoción con nombre, vigencia y varios productos (precio o
// escalones por cantidad), pausarla o editarla. Se puede PEGAR el texto del proveedor y el sistema propone la promoción;
// la persona revisa, empareja productos y guarda. El precio lo aplica el servidor (precio_de/3) solo mientras dura.
import React, { useEffect, useMemo, useState } from 'react'
import { confirmar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Cargando } from '../../app/EmptyState'
import { ClipboardPaste, Image as ImageIcon, Plus } from 'lucide-react'
import { money } from '../../lib/format'
import { aInterno, aVista, cantidadVista, esMediaCaja, factor, precioVista } from '../../lib/cajas'
import { useProducts, isActiveProduct } from '../../data/hooks/useProducts'
import { usePricing } from '../../data/hooks/usePricing'
import { recargarPromos } from '../../data/store/promosStore'
import { hoyNegocio } from '../../data/periodo'
import { TarjetaPromo } from '../../app/TarjetaPromo'
import { Flyers } from './Flyers'   // PROMO-9 · flyers del portal
import { leerFlyerPromo, type FlyerLeido } from '../../data/ops/promociones'   // PROMOCIÓN DESDE UN FLYER (2 nov 2026)
import { guardarFlyer, subirImagenFlyer } from '../../data/ops/flyers'
import { useRoleOpcional } from '../../auth/RoleContext'
import { currentUserId } from '../../lib/supabase'
import { renderizar } from '../../../../../supabase/functions/_shared/plantillas'   // PROMO-6 · el MISMO generador del correo que usa el servidor
import { ETIQUETA_ESTADO, PILL_ESTADO, avisarPromoPush, difundirPromocion, eliminarPromocion, estadoPromocion, pruebaCorreoPromocion, guardarPromocion, leerPromoTexto, listarPromociones, previaDifusion, vigenciaTexto, type CanalDifusion, type PreviaDifusion, type Promocion, type PromoDatos, type ResultadoDifusion } from '../../data/ops/promociones'

const input: React.CSSProperties = { padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 10, fontFamily: 'inherit', fontSize: 13, outline: 'none', background: 'var(--card, #fff)', color: 'inherit', width: '100%' }
interface Renglon { product_id: string; min_qty: number; precio: number | '' ; texto?: string }
interface Form { id?: string; nombre: string; descripcion: string; desde: string; hasta: string; listas: string[] | null; lineas: Renglon[] }
const hoyIso = () => hoyNegocio()
const VACIO = (): Form => ({ nombre: '', descripcion: '', desde: hoyIso(), hasta: hoyIso(), listas: null, lineas: [] })

/** Empareja un texto ("Botox", "Skinvive") con un producto del catálogo por nombre (contiene / empieza / palabras). */
export function emparejarProducto(texto: string, productos: Array<{ id: string; name: string }>): string | null {
  const t = texto.toLowerCase().replace(/[^a-z0-9áéíóúñ ]/gi, ' ').trim()
  if (!t) return null
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9áéíóúñ ]/gi, ' ').trim()
  const exacto = productos.find((p) => norm(p.name) === t); if (exacto) return exacto.id
  const empieza = productos.find((p) => norm(p.name).startsWith(t)); if (empieza) return empieza.id
  const contiene = productos.find((p) => norm(p.name).includes(t) || t.includes(norm(p.name))); if (contiene) return contiene.id
  const palabra = t.split(/\s+/)[0]
  const porPalabra = productos.filter((p) => norm(p.name).split(/\s+/).includes(palabra))
  return porPalabra.length === 1 ? porPalabra[0].id : null
}

export function Promociones({ listar = listarPromociones, guardar = guardarPromocion, cambiarEstado = estadoPromocion, previa = previaDifusion, difundir = difundirPromocion, eliminar = eliminarPromocion, prueba = pruebaCorreoPromocion, avisar = avisarPromoPush, flyers = true, leerFlyer = leerFlyerPromo, publicarFlyer = async (f: File, titulo: string, promocion: string) => { const u = await subirImagenFlyer(f); return u.ok ? guardarFlyer({ titulo, imagen_url: u.data, promocion_id: promocion }) : u } }: { listar?: typeof listarPromociones; guardar?: typeof guardarPromocion; cambiarEstado?: typeof estadoPromocion; previa?: typeof previaDifusion; difundir?: typeof difundirPromocion; eliminar?: typeof eliminarPromocion; prueba?: typeof pruebaCorreoPromocion; avisar?: typeof avisarPromoPush; flyers?: boolean; leerFlyer?: typeof leerFlyerPromo; publicarFlyer?: (f: File, titulo: string, promocion: string) => Promise<{ ok: boolean; error?: string }> }) {
  const { data: productos } = useProducts()
  const { lists: listas } = usePricing()
  const vendibles = useMemo(() => productos.filter((p) => isActiveProduct(p)).sort((a, b) => a.name.localeCompare(b.name)), [productos])
  const [lista, setLista] = useState<Promocion[] | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [texto, setTexto] = useState('')
  const [pegar, setPegar] = useState(false)
  // REPARTO-TURNO · Almacén y Ventas también administran; enviar: Dirección a todos, un vendedor solo a su cartera, Almacén no envía
  const rolActual = useRoleOpcional()?.role
  const soloMiCartera = rolActual === 'pos' ? currentUserId() : null
  const puedeEnviar = !rolActual || rolActual === 'admin' || rolActual === 'pos'
  // PROMOCIÓN DESDE UN FLYER · la imagen leída; al guardar, opcionalmente también queda como flyer del portal ligado a la promo
  const [flyerImg, setFlyerImg] = useState<{ archivo: File; publicar: boolean } | null>(null)
  const [leyendo, setLeyendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  // PROMO-4 · difusión: vista previa (texto + audiencia) → canales → enviar → resultado.
  const [envio, setEnvio] = useState<{ promo: Promocion; previa: PreviaDifusion | null; canales: CanalDifusion[]; resultado: ResultadoDifusion | null; error: string | null } | null>(null)
  const [vista, setVista] = useState<'correo' | 'chat'>('correo')   // PROMO-6 · qué se previsualiza
  // PROMO-7 · correo de prueba a una dirección (la mía) antes de mandarlo a los doctores
  const [pruebaEmail, setPruebaEmail] = useState('')
  const [pruebaMsg, setPruebaMsg] = useState<string | null>(null)
  const mandarPrueba = async () => {
    if (!envio || ocupado) return
    setOcupado(true); setPruebaMsg(null)
    const r = await prueba(envio.promo.id, pruebaEmail)
    setOcupado(false)
    setPruebaMsg(r.ok ? `Prueba en camino a ${r.data.para} (asunto: ${r.data.asunto}). Llega en un par de minutos; revisa también "no deseados".` : r.error)
  }
  const abrirEnvio = async (p: Promocion) => {
    setEnvio({ promo: p, previa: null, canales: ['correo', 'chat'], resultado: null, error: null })
    const r = await previa(p.id, soloMiCartera)
    setEnvio((e) => e && e.promo.id === p.id ? { ...e, previa: r.ok ? r.data : null, error: r.ok ? null : r.error } : e)
  }
  const [avisos, setAvisos] = useState<Record<string, string>>({})   // PROMO-8 · resultado del aviso push por promoción
  const avisarChat = async (id: string) => {
    const a = await avisar(id)
    setAvisos((m) => ({ ...m, [id]: a.ok ? (!a.data.configurado ? 'Los avisos push aún no están configurados en el servidor.' : a.data.pendientes === 0 ? 'Nadie pendiente de aviso.' : `Aviso push: ${a.data.enviados} enviado${a.data.enviados === 1 ? '' : 's'} de ${a.data.pendientes} doctores (solo llega a quien activó avisos en su dispositivo).`) : a.error }))
    await cargar()
  }
  const enviar = async () => {
    if (!envio || ocupado || envio.canales.length === 0) return
    setOcupado(true)
    const r = await difundir(envio.promo.id, envio.canales, soloMiCartera)
    setOcupado(false)
    setEnvio((e) => e && ({ ...e, resultado: r.ok ? r.data : null, error: r.ok ? null : r.error }))
    if (r.ok) { await cargar(); if (envio.canales.includes('chat') && r.data.chat > 0) void avisarChat(envio.promo.id) }
  }
  const borrar = async (p: Promocion) => {
    if (!(await confirmar(`¿Eliminar "${p.nombre}"? Solo se puede si nunca se envió ni vendió.`))) return
    setError(null)
    const r = await eliminar(p.id)
    if (!r.ok) { setError(r.error); return }
    setAviso(`"${p.nombre}" eliminada.`); await cargar(); void recargarPromos()
  }
  const cargar = async () => { const r = await listar(true); if (r.ok) setLista(r.data); else setError(r.error) }
  useEffect(() => { void cargar() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const nombreDe = (id: string) => vendibles.find((p) => p.id === id)?.name ?? 'Producto'
  const precioNormal = (id: string) => vendibles.find((p) => p.id === id)?.price ?? null
  // CAJAS-MEDIOS: el renglón guarda cantidad y precio INTERNOS (media caja); los campos muestran y reciben CAJAS.
  const prodDe = (id: string) => productos.find((p) => p.id === id)
  const valido = (f: Form) => f.nombre.trim().length >= 2 && !!f.desde && !!f.hasta && f.desde <= f.hasta && f.lineas.length > 0 && f.lineas.every((l) => l.product_id && l.min_qty >= 1 && typeof l.precio === 'number' && l.precio > 0)

  const guardarForm = async () => {
    if (!form || !valido(form) || ocupado) return
    setOcupado(true); setError(null)
    const d: PromoDatos = { id: form.id, nombre: form.nombre.trim(), descripcion: form.descripcion.trim() || null, desde: form.desde, hasta: form.hasta, listas: form.listas, lineas: form.lineas.map((l) => ({ product_id: l.product_id, min_qty: l.min_qty, precio: Number(l.precio) })) }
    const r = await guardar(d)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    let extra = ''
    if (flyerImg?.publicar && !form.id) {
      const f = await publicarFlyer(flyerImg.archivo, r.data.nombre, r.data.id)
      extra = f.ok ? ' El flyer ya aparece en el Inicio del portal mientras dure.' : ` No se pudo publicar el flyer: ${f.error ?? 'intenta desde Flyers'}.`
    }
    setFlyerImg(null)
    setForm(null); setAviso(`"${r.data.nombre}" guardada · ${ETIQUETA_ESTADO[r.data.estado].toLowerCase()} ${vigenciaTexto(r.data)}.${extra}`)
    await cargar(); void recargarPromos()
  }
  const pausar = async (p: Promocion) => {
    setError(null)
    const r = await cambiarEstado(p.id, !p.activa)
    if (!r.ok) { setError(r.error); return }
    await cargar(); void recargarPromos()
  }
  const proponer = () => {
    const l = leerPromoTexto(texto)
    const lineas: Renglon[] = l.lineas.map((x) => ({ product_id: emparejarProducto(x.texto, vendibles) ?? '', min_qty: x.min_qty, precio: x.precio, texto: x.texto }))
    setForm({ nombre: l.nombre ?? 'Promoción', descripcion: '', desde: l.desde ?? hoyIso(), hasta: l.hasta ?? l.desde ?? hoyIso(), listas: null, lineas })
    setPegar(false)
    const sinProducto = lineas.filter((x) => !x.product_id).length
    setAviso(`Leí ${lineas.length} ${lineas.length === 1 ? 'renglón' : 'renglones'}${sinProducto ? `; ${sinProducto} sin producto emparejado: elígelo en la lista` : ''}${l.sinLeer.length ? `; no entendí: ${l.sinLeer.join(' / ')}` : ''}. Revisa y guarda.`)
  }
  const hayPromos = lista === null || lista.length > 0   // vacío: solo las 3 tarjetas de abajo
  const nueva = () => { setForm({ ...VACIO(), lineas: [{ product_id: '', min_qty: 1, precio: '' }] }); setPegar(false); setFlyerImg(null) }
  const leerImagen = async (f: File | undefined) => {
    if (!f || leyendo) return
    setLeyendo(true); setError(null); setAviso(null); setPegar(false); setForm(null)
    const r = await leerFlyer(f)
    setLeyendo(false)
    if (!r.ok) { setError(r.error); return }
    const l: FlyerLeido = r.data
    const lineas: Renglon[] = l.lineas.map((x) => ({ product_id: (x.producto_id && vendibles.some((p) => p.id === x.producto_id) ? x.producto_id : emparejarProducto(x.texto, vendibles)) ?? '', min_qty: x.min_qty, precio: x.precio, texto: x.texto }))
    setForm({ nombre: l.nombre, descripcion: l.condiciones ?? '', desde: l.desde ?? hoyIso(), hasta: l.hasta ?? l.desde ?? hoyIso(), listas: null, lineas })
    setFlyerImg({ archivo: f, publicar: true })
    const sinProducto = lineas.filter((x) => !x.product_id).length
    setAviso(`Leí el flyer: ${lineas.length} ${lineas.length === 1 ? 'renglón' : 'renglones'}${sinProducto ? `; ${sinProducto} sin producto emparejado: elígelo en la lista` : ''}${!l.desde || !l.hasta ? '; el flyer no dice la vigencia completa: revísala' : ''}${l.sin_leer.length ? `; no entendí: ${l.sin_leer.join(' / ')}` : ''}. Revisa y guarda.`)
  }
  const editar = (p: Promocion) => setForm({ id: p.id, nombre: p.nombre, descripcion: p.descripcion ?? '', desde: p.desde.slice(0, 10), hasta: p.hasta.slice(0, 10), listas: p.listas, lineas: p.lineas.map((l) => ({ product_id: l.product_id, min_qty: l.min_qty, precio: l.precio })) })
  const setLinea = (i: number, patch: Partial<Renglon>) => setForm((f) => f && ({ ...f, lineas: f.lineas.map((l, j) => (j === i ? { ...l, ...patch } : l)) }))

  return (
    <div className="grid" style={{ gap: 14 }} data-testid="promociones">
      <div className="card">
        <div className="promo-cab">
          <div>
            <h4 className="promo-titulo">Promociones</h4>
            <div className="promo-sub">Precios especiales por unos días. Se aplican solos en el portal, la caja y el chat; nunca cobran más que el precio normal del cliente.</div>
          </div>
          {hayPromos && <div className="promo-acciones">
            <label className="btn ghost sm" style={{ cursor: leyendo ? 'wait' : 'pointer' }} data-testid="promo-flyer">
              {leyendo ? 'Leyendo flyer…' : 'Leer de un flyer'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={leyendo} onChange={(e) => { void leerImagen(e.target.files?.[0]); e.target.value = '' }} data-testid="promo-flyer-input" />
            </label>
            <button className="btn ghost sm" type="button" onClick={() => { setPegar((v) => !v); setForm(null); setFlyerImg(null) }} data-testid="promo-pegar">Pegar texto</button>
            <button className="btn btn-primary sm" type="button" onClick={nueva} data-testid="promo-nueva"><Plus size={14} /> Nueva promoción</button>
          </div>}
        </div>
        {aviso && <div role="status" className="ms" style={{ color: 'var(--green-deep)', marginTop: 8 }} data-testid="promo-aviso">{aviso}</div>}
        {error && <div role="alert" className="ms" style={{ color: 'var(--danger)', marginTop: 8 }}>{error}</div>}
        {pegar && (
          <div style={{ marginTop: 10, display: 'grid', gap: 8 }} data-testid="promo-pegar-caja">
            <textarea style={{ ...input, minHeight: 120, fontFamily: 'inherit' }} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={'Pega aquí el texto, por ejemplo:\nPrecios de promo Allergan\nBotox\n1 pieza $4,000\n5 a 9 piezas $3,800\n10 piezas $3,600\nSkinvive $3,600\ndel 16 al 25 de octubre'} aria-label="Texto de la promoción" />
            <div><button className="btn sm" type="button" disabled={!texto.trim()} onClick={proponer} data-testid="promo-proponer">Leer y proponer</button></div>
          </div>
        )}
        {form && (
          <div className="promo-form" data-testid="promo-form">
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8 }}>
              <label style={{ fontSize: 12 }}>Nombre<input style={input} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} aria-label="Nombre de la promoción" /></label>
              <label style={{ fontSize: 12 }}>Desde<input style={input} type="date" value={form.desde} onChange={(e) => setForm({ ...form, desde: e.target.value })} aria-label="Desde" /></label>
              <label style={{ fontSize: 12 }}>Hasta<input style={input} type="date" value={form.hasta} onChange={(e) => setForm({ ...form, hasta: e.target.value })} aria-label="Hasta" /></label>
            </div>
            {flyerImg && !form.id && (
              <label style={{ fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'center' }} data-testid="promo-flyer-publicar">
                <input type="checkbox" checked={flyerImg.publicar} onChange={(e) => setFlyerImg({ ...flyerImg, publicar: e.target.checked })} />
                Publicar también esta imagen como flyer del portal (vive y termina con la promoción)
              </label>
            )}
            <label style={{ fontSize: 12 }}>Nota (opcional)<input style={input} value={form.descripcion} maxLength={500} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} aria-label="Nota" /></label>
            {listas.length > 1 && (
              <div style={{ fontSize: 12.5, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }} data-testid="promo-listas">
                <span style={{ color: 'var(--ink-3)' }}>Aplica a:</span>
                <label><input type="radio" checked={form.listas === null} onChange={() => setForm({ ...form, listas: null })} /> Todas las listas</label>
                {listas.map((l) => (
                  <label key={l.id}><input type="checkbox" checked={!!form.listas?.includes(l.id)} onChange={(e) => { const set = new Set(form.listas ?? []); if (e.target.checked) set.add(l.id); else set.delete(l.id); setForm({ ...form, listas: set.size ? [...set] : null }) }} /> {l.name}</label>
                ))}
              </div>
            )}
            <div>
              {form.lineas.length === 0 && <div className="promo-sin-lineas">Agrega los productos de la promoción con su precio especial.</div>}
              {form.lineas.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: '2.2fr 0.8fr 1fr 1fr auto', gap: 8, fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 4 }}>
                <span>Producto</span><span>Desde (pzas)</span><span>Precio promo</span><span>Precio normal</span><span />
              </div>}
              <div style={{ display: 'grid', gap: 6 }}>
                {form.lineas.map((l, i) => {
                  const normal = l.product_id ? precioNormal(l.product_id) : null
                  const pr = prodDe(l.product_id), cajas = esMediaCaja(pr)
                  return (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '2.2fr 0.8fr 1fr 1fr auto', gap: 8, alignItems: 'center' }} data-testid={`promo-linea-${i}`}>
                      <div>
                        <select style={input} value={l.product_id} onChange={(e) => setLinea(i, { product_id: e.target.value })} aria-label={`Producto ${i + 1}`}>
                          <option value="">{l.texto ? `Elige el producto para "${l.texto}"` : 'Elige un producto…'}</option>
                          {vendibles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                        {l.texto && !l.product_id && <div style={{ fontSize: 11, color: 'var(--warn)' }}>Del texto: "{l.texto}"</div>}
                      </div>
                      <input style={input} type="number" min={cajas ? 0.5 : 1} step={cajas ? 0.5 : 1} value={aVista(pr, l.min_qty)} onChange={(e) => setLinea(i, { min_qty: cajas ? Math.max(1, aInterno(pr, Number(e.target.value) || 0)) : Math.max(1, Math.floor(Number(e.target.value) || 1)) })} aria-label={`Cantidad mínima ${i + 1}`} />
                      <input style={input} type="number" min={0} step="0.01" value={l.precio === '' ? '' : precioVista(pr, l.precio)} onChange={(e) => setLinea(i, { precio: e.target.value === '' ? '' : Number(e.target.value) / factor(pr) })} aria-label={`Precio promo ${i + 1}`} />
                      <span className="mono" style={{ fontSize: 13, color: normal != null && typeof l.precio === 'number' && l.precio > normal ? 'var(--warn)' : 'var(--ink-3)' }}>{normal != null ? money(precioVista(pr, normal)) : '—'}{cajas ? ' por caja · se vende por media caja; aquí en cajas' : ''}{normal != null && typeof l.precio === 'number' && l.precio > normal ? ' · la promo es más cara: no se aplicará' : ''}</span>
                      <button className="btn ghost sm" type="button" onClick={() => setForm({ ...form, lineas: form.lineas.filter((_, j) => j !== i) })} aria-label={`Quitar renglón ${i + 1}`}>×</button>
                    </div>
                  )
                })}
              </div>
              <button className="btn ghost sm" type="button" style={{ marginTop: 8 }} onClick={() => setForm({ ...form, lineas: [...form.lineas, { product_id: '', min_qty: 1, precio: '' }] })} data-testid="promo-agregar-renglon"><Plus size={14} /> Agregar producto o escalón</button>
              <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 6 }}>Escalones: el mismo producto varias veces con distinta cantidad mínima ("desde 1" $4,000 · "desde 5" $3,800 · "desde 10" $3,600).</div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn ghost sm" type="button" onClick={() => setForm(null)}>Cancelar</button>
              <button className="btn sm" type="button" disabled={!valido(form) || ocupado} onClick={guardarForm} data-testid="promo-guardar">{ocupado ? 'Guardando…' : form.id ? 'Guardar cambios' : 'Crear promoción'}</button>
            </div>
          </div>
        )}
      </div>

      {lista === null ? <Cargando /> : lista.length === 0 ? (form || pegar ? null : 
        <div className="card promo-vacio" data-testid="promo-vacio">
          <b>Todavía no hay promociones</b>
          <span className="promo-sub">Tres formas de crear una; el sistema propone y tú revisas antes de guardar.</span>
          <div className="promo-vias">
            <label className="promo-via" style={{ cursor: leyendo ? 'wait' : 'pointer' }}>
              <ImageIcon size={18} /><b>Leer de un flyer</b><span>Sube la imagen del proveedor y se leen productos, precios y fechas.</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={leyendo} onChange={(e) => { void leerImagen(e.target.files?.[0]); e.target.value = '' }} data-testid="promo-flyer-input" />
            </label>
            <button type="button" className="promo-via" onClick={() => { setPegar(true); setForm(null); setFlyerImg(null) }} data-testid="promo-pegar">
              <ClipboardPaste size={18} /><b>Pegar texto</b><span>Copia el mensaje del proveedor tal cual y se convierte en promoción.</span>
            </button>
            <button type="button" className="promo-via" onClick={nueva} data-testid="promo-nueva">
              <Plus size={18} /><b>Capturar a mano</b><span>Elige productos, precio especial y desde cuántas piezas aplica.</span>
            </button>
          </div>
        </div>
      ) : lista.map((p) => (
        <div key={p.id} className="card" data-testid={`promo-${p.id}`} style={{ opacity: p.estado === 'vencida' || p.estado === 'inactiva' ? 0.75 : 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 14 }}>{p.nombre}</b>
            <span className={'pill ' + PILL_ESTADO[p.estado]}>{ETIQUETA_ESTADO[p.estado]}</span>
            <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{vigenciaTexto(p)}{p.listas ? ` · solo ${p.listas.map((id) => listas.find((l) => l.id === id)?.name ?? 'lista').join(', ')}` : ' · todas las listas'}</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              {puedeEnviar && p.activa && p.estado !== 'vencida' && <button className="btn sm" type="button" onClick={() => abrirEnvio(p)} data-testid={`promo-enviar-${p.id}`}>{soloMiCartera ? 'Enviar a mis clientes' : 'Enviar a doctores'}</button>}
              <button className="btn ghost sm" type="button" onClick={() => editar(p)}>Editar</button>
              {p.estado !== 'vencida' && <button className="btn ghost sm" type="button" onClick={() => pausar(p)} data-testid={`promo-pausar-${p.id}`}>{p.activa ? 'Pausar' : 'Activar'}</button>}
              {!(p.difusion && (p.difusion.correo > 0 || p.difusion.chat > 0)) && !(p.ventas && p.ventas.pedidos > 0) && (
                <button className="btn ghost sm" type="button" style={{ color: 'var(--danger)' }} onClick={() => borrar(p)} data-testid={`promo-eliminar-${p.id}`}>Eliminar</button>
              )}
            </div>
          </div>
          {p.descripcion && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 4 }}>{p.descripcion}</div>}
          {p.difusion && (p.difusion.correo > 0 || p.difusion.chat > 0) && (
            <div style={{ fontSize: 12.5, marginTop: 6, color: 'var(--ink-3)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }} data-testid={`promo-difusion-${p.id}`}>
              <span>Enviada a {p.difusion.correo} por correo y {p.difusion.chat} por chat{p.difusion.sin_correo ? ` · ${p.difusion.sin_correo} sin correo registrado` : ''}{p.difusion.avisados ? ` · ${p.difusion.avisados} avisados` : ''}.</span>
              {(p.difusion.sin_avisar ?? 0) > 0 && p.activa && p.estado === 'vigente' && <button className="btn ghost sm" type="button" onClick={() => avisarChat(p.id)} data-testid={`promo-avisar-${p.id}`}>Avisar por push a {p.difusion.sin_avisar}</button>}
              {avisos[p.id] && <span role="status" data-testid={`promo-avisos-msg-${p.id}`}>{avisos[p.id]}</span>}
            </div>
          )}
          {envio && envio.promo.id === p.id && (
            <div style={{ marginTop: 10, border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'grid', gap: 8 }} data-testid="promo-envio">
              {envio.resultado ? (
                <div role="status" data-testid="promo-envio-resultado" style={{ fontSize: 13 }}>
                  <b>Listo.</b> Audiencia: {envio.resultado.audiencia} doctores · correo: {envio.resultado.correo} en cola · chat: {envio.resultado.chat} entregados{envio.resultado.sin_correo ? ` · ${envio.resultado.sin_correo} sin correo` : ''}{envio.resultado.ya_enviados ? ` · ${envio.resultado.ya_enviados} ya lo tenían` : ''}.
                  <div><button className="btn ghost sm" type="button" style={{ marginTop: 8 }} onClick={() => setEnvio(null)}>Cerrar</button></div>
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                    Se manda a los doctores verificados con cuenta{envio.previa ? <> (<b>{envio.previa.audiencia}</b>{envio.previa.sin_correo ? `, ${envio.previa.sin_correo} sin correo registrado` : ''}). {envio.previa.enviados.correo || envio.previa.enviados.chat ? `Ya se envió a ${envio.previa.enviados.correo} por correo y ${envio.previa.enviados.chat} por chat; a ellos no se repite.` : ''}</> : '…'}
                  </div>
                  {/* PROMO-6 · vista previa real: el correo como llega (mismo generador que el servidor) y la tarjeta del chat */}
                  <div className="seg" style={{ alignSelf: 'flex-start' }}>
                    <button type="button" className={vista === 'correo' ? 'active' : undefined} onClick={() => setVista('correo')} data-testid="promo-vista-correo">Correo</button>
                    <button type="button" className={vista === 'chat' ? 'active' : undefined} onClick={() => setVista('chat')} data-testid="promo-vista-chat">Chat del sistema</button>
                  </div>
                  {!envio.previa?.datos ? (
                    <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2, #fafafa)', padding: 10, borderRadius: 10, margin: 0 }} data-testid="promo-envio-texto">{envio.previa?.texto ?? 'Cargando vista previa…'}</pre>
                  ) : vista === 'correo' ? (() => {
                    const r = renderizar('promocion', envio.previa.datos as unknown as Record<string, unknown>, 'Dra. Ejemplo')
                    return (
                      <div data-testid="promo-previa-correo">
                        <div style={{ fontSize: 12.5, marginBottom: 6 }}><b>Asunto:</b> {r.asunto}</div>
                        <iframe title="Vista previa del correo" srcDoc={r.html} sandbox="" style={{ width: '100%', height: 560, border: '1px solid var(--line)', borderRadius: 12, background: '#f2f4f2' }} data-testid="promo-previa-correo-iframe" />
                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>Así llega al correo de cada doctor (con su nombre en el saludo).</div>
                      </div>
                    )
                  })() : (
                    <div data-testid="promo-previa-chat" style={{ background: 'var(--surface-2, #f6f8f6)', padding: 12, borderRadius: 12 }}>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginBottom: 8 }}>Así se ve en "Habla con Renovacell" de cada doctor:</div>
                      <TarjetaPromo datos={envio.previa.datos} onCatalogo={() => {}} compacta />
                    </div>
                  )}
                  {vista === 'correo' && envio.previa?.datos && (
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 }} data-testid="promo-prueba">
                      <span style={{ color: 'var(--ink-3)' }}>Mándate una prueba:</span>
                      <input type="email" value={pruebaEmail} onChange={(e) => setPruebaEmail(e.target.value)} placeholder="tu@correo.com" aria-label="Correo de prueba" style={{ ...input, width: 240 }} />
                      <button className="btn ghost sm" type="button" disabled={ocupado || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pruebaEmail)} onClick={mandarPrueba} data-testid="promo-prueba-enviar">Enviarme una prueba</button>
                      {pruebaMsg && <span role="status" data-testid="promo-prueba-msg" style={{ color: pruebaMsg.startsWith('Prueba en camino') ? 'var(--green-deep)' : 'var(--danger)' }}>{pruebaMsg}</span>}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 14, fontSize: 13, flexWrap: 'wrap' }}>
                    {(['correo', 'chat'] as CanalDifusion[]).map((c) => (
                      <label key={c}><input type="checkbox" checked={envio.canales.includes(c)} onChange={(e) => setEnvio({ ...envio, canales: e.target.checked ? [...envio.canales, c] : envio.canales.filter((x) => x !== c) })} data-testid={`promo-canal-${c}`} /> {c === 'correo' ? 'Correo' : 'Chat del sistema (Habla con Renovacell)'}</label>
                    ))}
                  </div>
                  {envio.error && <div role="alert" style={{ fontSize: 12.5, color: 'var(--danger)' }}>{envio.error}</div>}
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button className="btn ghost sm" type="button" onClick={() => setEnvio(null)}>Cancelar</button>
                    <button className="btn sm" type="button" disabled={ocupado || envio.canales.length === 0 || !envio.previa} onClick={enviar} data-testid="promo-envio-confirmar">{ocupado ? 'Enviando…' : 'Enviar ahora'}</button>
                  </div>
                </>
              )}
            </div>
          )}
          {p.ventas && (p.estado === 'vigente' || p.estado === 'vencida' || p.ventas.pedidos > 0) && (
            <div style={{ fontSize: 12.5, marginTop: 6 }} data-testid={`promo-ventas-${p.id}`}>
              <b>Vendido con esta promo:</b> {p.ventas.pedidos} pedido{p.ventas.pedidos === 1 ? '' : 's'} · {p.ventas.piezas} pza{p.ventas.piezas === 1 ? '' : 's'} · {money(Number(p.ventas.importe))}
            </div>
          )}
          <div style={{ display: 'grid', gap: 3, marginTop: 8 }}>
            {p.lineas.map((l) => (
              <div key={l.id ?? `${l.product_id}-${l.min_qty}`} style={{ display: 'flex', gap: 8, fontSize: 13, alignItems: 'baseline' }}>
                <span style={{ flex: 1 }}>{l.producto ?? nombreDe(l.product_id)}{l.min_qty > 1 ? <span style={{ color: 'var(--ink-3)' }}> · desde {esMediaCaja(prodDe(l.product_id)) ? cantidadVista(prodDe(l.product_id), l.min_qty) : `${l.min_qty} pzas`}</span> : null}{esMediaCaja(prodDe(l.product_id)) ? <span style={{ color: 'var(--ink-3)' }}> · por caja</span> : null}</span>
                {/* CAJAS-MEDIOS: precios por caja para la media caja */}
                <span className="mono" style={{ color: 'var(--ink-3)', textDecoration: 'line-through' }}>{l.precio_normal != null ? money(precioVista(prodDe(l.product_id), l.precio_normal)) : ''}</span>
                <b className="mono">{money(precioVista(prodDe(l.product_id), l.precio))}</b>
              </div>
            ))}
          </div>
        </div>
      ))}
      {/* PROMO-9 · las piezas visuales que el doctor ve en su Inicio (ligadas a una promo o sueltas) */}
      {flyers && <Flyers promociones={lista ?? []} />}
    </div>
  )
}
