// ADMIN · Contenido. Un solo lugar para editar lo que ve el cliente, sin abrir
// mil interfaces: el CATÁLOGO del Portal del Doctor (hoy, editable de punta a
// punta) y la LANDING pública (siguiente paso, mismo editor). El acceso se da
// con la capability "contenido" desde Equipo.
import { useLineas, nombreLinea, moverALinea, type Linea } from '../../data/ops/lineas'   // 18 dic 2026 (Toño): líneas editables
import { LineasProductoModal } from '../../app/LineasProducto'
import { recargarProductos } from '../../data/store/productsStore'
import { OtrosNombresProducto } from '../../app/OtrosNombresProducto'   // 18 dic 2026 (Toño): Linurase = toxina botulínica tipo A
import React, { useEffect, useMemo, useState } from 'react'
import { toast } from '../../app/Toast'
import { avisar, confirmar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Plus, X, Eye, EyeOff, Pencil, Trash2, RotateCcw, LayoutGrid, List, Search } from 'lucide-react'
import { TarjetaProducto } from './CatalogoCuadricula'
import { money } from '../../lib/format'
import { PageHead } from '../../app/PageHead'
import { ExportButton } from '../../app/ExportButton'
import { ImageField } from '../../app/ImageField'
import { useCatalogAdmin, type ProductInput } from '../../data/hooks/useProducts'
import { useRoleOpcional } from '../../auth/RoleContext'
import { getProductCost, setProductCost } from '../../data/store/productsStore'
import { reloadInventory } from '../../data/store/lotsStore'
import { useLanding, type LandingContent, type HeroSlide } from '../../data/hooks/useLanding'
import type { ProductSafe } from '../../data/types'

// Pantalla "Catálogo" (Comercial): edita los productos del Portal del Doctor.
export function CatalogoAdmin() {
  return (
    <div className="grid" style={{ gap: 16 }}>
      <PageHead title="Catálogo">
        Lo que ven los doctores <b>verificados</b> en su portal para comprar. Crea, edita precios
        y muestra/oculta productos; el Portal lo refleja al instante.
      </PageHead>
      <ProductsEditor />
    </div>
  )
}

// Pantalla "Sitio web" (Comercial): edita la landing pública (captación).
export function SitioWeb() {
  return (
    <div className="grid" style={{ gap: 16 }}>
      <PageHead title="Sitio web">
        La página pública (landing): <b>captación e información</b>, no venta. Edítala completa abajo;
        el embudo es landing → Conversaciones → verificación → Portal.
      </PageHead>
      <LandingTab />
    </div>
  )
}

function ProductsEditor() {
  const { data, createProduct, updateProduct, toggleActive, deleteProduct, cambiarFotoProducto } = useCatalogAdmin()
  const [editing, setEditing] = useState<ProductSafe | 'new' | null>(null)
  // ALMACÉN EDITA EL CATÁLOGO (21 dic 2026, David: «sí, Alberto puede editar el sitio web y el catálogo»). Ve todo lo
  // de Dirección salvo el PRECIO (se cambia en Precios) y el COSTO (Dirección y Facturación); el servidor lo respeta.
  const sesion = useRoleOpcional()
  const sinPrecio = !!sesion && sesion.role !== 'admin'
  // Las presentaciones que el catálogo ya usa: capturar reutilizando evita que
  // "Caja/20 pzas" y "caja 20 piezas" convivan como si fueran cosas distintas.
  const unidadesEnUso = useMemo(
    () => Array.from(new Set(data.map((p) => p.unit).filter((u): u is string => !!u && u.trim() !== ''))).sort(),
    [data],
  )

  const onDelete = async (p: ProductSafe) => {
    if (!(await confirmar(`¿Eliminar "${p.name}" del catálogo? Si ya tuvo pedidos, mejor ocúltalo.`))) return
    const r = await deleteProduct(p.id)
    if (!r.ok) void avisar(r.error ?? 'No se pudo eliminar.')
  }

  // LÍNEAS EDITABLES (18 dic 2026, Toño): una sección por línea, en el orden que él elija; lo que tenga una línea que ya
  // no existe aparece al final para reacomodarlo.
  const lineas = useLineas()
  const [verLineas, setVerLineas] = useState(false)
  // CUADRÍCULA (21 dic 2026, Alberto): por omisión se ven las fotos; «Lista» deja la tabla de antes. Se recuerda.
  const [vista, setVista] = useState<'cuadricula' | 'lista'>(() => (typeof localStorage !== 'undefined' && localStorage.getItem('catalogo.vista') === 'lista' ? 'lista' : 'cuadricula'))
  const cambiarVista = (v: 'cuadricula' | 'lista') => { setVista(v); try { localStorage.setItem('catalogo.vista', v) } catch { /* sin almacenamiento */ } }
  const [filtro, setFiltro] = useState<'todos' | 'sinfoto' | 'ocultos'>('todos')
  const [busca, setBusca] = useState('')
  const sinFoto = useMemo(() => data.filter((p) => !p.image_url).length, [data])
  const ocultos = useMemo(() => data.filter((p) => p.active === false).length, [data])
  const visibles = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return data.filter((p) => (filtro === 'sinfoto' ? !p.image_url : filtro === 'ocultos' ? p.active === false : true)
      && (!q || [p.name, p.sku, p.category].some((x) => (x ?? '').toLowerCase().includes(q))))
  }, [data, filtro, busca])
  const groups = useMemo(() => {
    const conocidas = new Set(lineas.map((l) => l.clave))
    const secciones = lineas.map((l) => ({ clave: l.clave, titulo: l.nombre, items: visibles.filter((p) => (p.line ?? 'cosm') === l.clave) }))
    const sueltos = visibles.filter((p) => !conocidas.has(p.line ?? 'cosm'))
    return sueltos.length ? [...secciones, { clave: '_', titulo: 'Sin línea', items: sueltos }] : secciones
  }, [visibles, lineas])
  const toggle = async (id: string) => { const r = await toggleActive(id); if (!r.ok) void avisar(r.error ?? 'No se pudo cambiar.') }
  const moverUno = async (p: ProductSafe, linea: string) => {
    const r = await moverALinea(linea, { ids: [p.id] })
    if (!r.ok) { void avisar(r.error ?? 'No se pudo mover.'); return }
    await recargarProductos()
    toast(`${p.name} → ${nombreLinea(lineas, linea)}`)
  }

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="cat-cabeza">
        <div className="eyebrow" style={{ margin: 0, whiteSpace: 'nowrap' }}>{data.length} productos</div>
        <div className="seg cat-vista" role="group" aria-label="Cómo ver el catálogo">
          <button type="button" aria-pressed={vista === 'cuadricula'} onClick={() => cambiarVista('cuadricula')} data-testid="cat-vista-cuadricula"><LayoutGrid size={14} aria-hidden /> Cuadrícula</button>
          <button type="button" aria-pressed={vista === 'lista'} onClick={() => cambiarVista('lista')} data-testid="cat-vista-lista"><List size={14} aria-hidden /> Lista</button>
        </div>
        <ExportButton name="catalogo" rows={data} style={{ marginLeft: 'auto' }} columns={[
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Nombre' },
          { key: 'line', label: 'Línea', format: (v) => nombreLinea(lineas, v as string) },
          { key: 'category', label: 'Categoría' },
          { key: 'price', label: 'Precio', format: (v) => money(v as number) },
          { key: 'active', label: 'Estado', format: (v) => (v ? 'Visible' : 'Oculto') },
        ]} />
        <button className="btn ghost sm" type="button" onClick={() => setVerLineas(true)} data-testid="catalogo-lineas">Líneas</button>
        <button className="btn sm" type="button" onClick={() => setEditing('new')}><Plus size={14} /> Nuevo producto</button>
      </div>

      <div className="cat-barra">
        <label className="cat-busca">
          <Search size={15} aria-hidden />
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nombre, SKU o categoría" aria-label="Buscar producto" />
        </label>
        <div className="seg cat-filtros" role="group" aria-label="Filtrar productos">
          <button type="button" aria-pressed={filtro === 'todos'} onClick={() => setFiltro('todos')}>Todos · {data.length}</button>
          <button type="button" aria-pressed={filtro === 'sinfoto'} onClick={() => setFiltro('sinfoto')} data-testid="cat-filtro-sinfoto">Sin foto · {sinFoto}</button>
          <button type="button" aria-pressed={filtro === 'ocultos'} onClick={() => setFiltro('ocultos')}>Ocultos · {ocultos}</button>
        </div>
      </div>

      {visibles.length === 0 && (
        <div className="card" style={{ textAlign: 'center', color: 'var(--ink-3)' }}>
          {filtro === 'sinfoto' && !busca.trim() ? 'Todos los productos ya tienen foto.' : 'Ningún producto coincide.'}
        </div>
      )}
      {vista === 'cuadricula'
        ? groups.filter((g) => g.items.length > 0).map((g) => (
          <section key={g.clave} className="cat-seccion" aria-label={g.titulo}>
            <div className="cat-seccion-head"><h3>{g.titulo}</h3><span>{g.items.length} {g.items.length === 1 ? 'producto' : 'productos'}</span></div>
            <div className="cat-grid">
              {g.items.map((p) => (
                <TarjetaProducto key={p.id} p={p} lineas={lineas} onEdit={setEditing} onToggle={(id) => void toggle(id)} onDelete={(x) => void onDelete(x)}
                  onMover={(x, l) => void moverUno(x, l)} onFoto={(id, url) => cambiarFotoProducto(id, url)} />
              ))}
            </div>
          </section>
        ))
        : groups.map((g) => <Section key={g.clave} title={g.titulo} items={g.items} onEdit={setEditing} onToggle={toggleActive} onDelete={onDelete} lineas={lineas} onMover={(p, l) => void moverUno(p, l)} />)}
      {verLineas && <LineasProductoModal productos={data} onClose={() => setVerLineas(false)} />}

      {editing && (
        <ProductModal
          sinPrecio={sinPrecio}
          unidadesUsadas={unidadesEnUso}
          product={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            // El modal solo se cierra si el producto QUEDÓ guardado: si el servidor lo
            // rechaza, se queda abierto con lo capturado y el motivo a la vista.
            const r = editing === 'new' ? await createProduct(input) : await updateProduct(editing.id, input)
            if (r.ok) setEditing(null)
            return r
          }}
        />
      )}
    </div>
  )
}

function Section({ title, items, onEdit, onToggle, onDelete, lineas, onMover }: {
  lineas: Linea[]
  onMover: (p: ProductSafe, linea: string) => void
  title: string
  items: ProductSafe[]
  onEdit: (p: ProductSafe) => void
  onToggle: (id: string) => void
  onDelete: (p: ProductSafe) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="card" style={{ padding: 0 }}>
      <div style={{ padding: '14px 16px 0' }}><div className="eyebrow" style={{ margin: 0 }}>{title}</div></div>
      <div style={{ padding: '8px 14px 10px' }}>
        <table className="tbl-cards">
          <thead><tr><th>Producto</th><th>Categoría</th><th>Línea</th><th>Precio</th><th>Estado</th><th></th></tr></thead>
          <tbody>
            {items.map((p) => {
              const hidden = p.active === false
              return (
                <tr key={p.id} style={hidden ? { opacity: 0.6 } : undefined}>
                  <td data-label="Producto"><b>{p.name}</b> <span className="mono" style={{ fontSize: 11, color: 'var(--ink-3)' }}>{p.sku}</span></td>
                  <td data-label="Categoría" style={{ color: 'var(--ink-2)' }}>{p.category}</td>
                  <td data-label="Línea">
                    <select className="input" style={{ minHeight: 32, padding: '4px 8px', fontSize: 12.5, maxWidth: 170 }} value={p.line ?? 'cosm'} aria-label={`Línea de ${p.name}`} data-testid="producto-linea-select"
                      onChange={(e) => onMover(p, e.target.value)}>
                      {!lineas.some((l) => l.clave === (p.line ?? 'cosm')) && <option value={p.line ?? 'cosm'}>Sin línea</option>}
                      {lineas.map((l) => <option key={l.clave} value={l.clave}>{l.nombre}</option>)}
                    </select>
                  </td>
                  <td data-label="Precio" data-rol="valor" className="mono">{p.price == null ? '—' : money(p.price)}</td>
                  <td data-label="Estado"><span className={'pill ' + (hidden ? 'p-neu' : 'p-ok')}>{hidden ? 'Oculto' : 'Visible'}</span></td>
                  <td data-label="" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn ghost sm" type="button" onClick={() => onToggle(p.id)} title={hidden ? 'Mostrar en el catálogo' : 'Ocultar del catálogo'}>
                      {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                    <button className="btn ghost sm" type="button" style={{ marginLeft: 6 }} onClick={() => onEdit(p)}><Pencil size={14} /> Editar</button>
                    <button className="btn ghost sm" type="button" style={{ marginLeft: 6, color: 'var(--danger)' }} title="Eliminar producto" onClick={() => onDelete(p)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ProductModal({ product, unidadesUsadas, onClose, onSave, sinPrecio = false }: {
  product: ProductSafe | null
  /** Almacén: el precio se ve pero no se cambia (lo pone Dirección en Precios) y el costo no aparece. */
  sinPrecio?: boolean
  unidadesUsadas: string[]
  onClose: () => void
  onSave: (input: ProductInput) => Promise<{ ok: boolean; error?: string }>
}) {
  const [guardando, setGuardando] = useState(false)
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null)
  const [name, setName] = useState(product?.name ?? '')
  const [sku, setSku] = useState(product?.sku ?? '')
  const lineas = useLineas()
  const [line, setLine] = useState<string>(product?.line ?? lineas[0]?.clave ?? 'cosm')
  const [category, setCategory] = useState(product?.category ?? '')
  const [price, setPrice] = useState(product?.price != null ? String(product.price) : '')
  const [unit, setUnit] = useState(product?.unit ?? '')
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [active, setActive] = useState(product?.active !== false)
  const [showLanding, setShowLanding] = useState(product?.show_landing !== false)
  const [showPortal, setShowPortal] = useState(product?.show_portal !== false)
  const [sobrePedido, setSobrePedido] = useState(product ? product.sobre_pedido === true : true)   // SOBRE PEDIDO (26 nov 2026)
  // El costo no viene con el producto: vive en otra tabla y se pide aparte.
  const [cost, setCost] = useState('')
  const [costLoading, setCostLoading] = useState(Boolean(product))
  useEffect(() => {
    if (!product || sinPrecio) { setCostLoading(false); return }
    let vivo = true
    getProductCost(product.id).then((c) => { if (vivo) { setCost(c == null ? '' : String(c)); setCostLoading(false) } })
    return () => { vivo = false }
  }, [product, sinPrecio])

  const input: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 13.5, outline: 'none', backgroundColor: 'var(--cp-surface)', marginTop: 6 }
  const label: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }
  const priceNum = price.trim() === '' ? null : Number(price)
  const valid = name.trim() !== '' && (priceNum === null || priceNum >= 0)

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>{product ? 'Editar producto' : 'Nuevo producto'}</h3><div className="ms">Lo que cambies aquí lo ve el doctor en su catálogo.</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <label style={{ ...label, marginTop: 0 }}>Nombre</label>
          <input style={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del producto" />

          <div className="form-grid-2" style={{ marginTop: 0 }}>
            <div>
              <label style={label}>Línea</label>
              <select style={input} value={line} onChange={(e) => setLine(e.target.value)} data-testid="producto-linea">
                {!lineas.some((l) => l.clave === line) && <option value={line}>{nombreLinea(lineas, line)}</option>}
                {lineas.map((l) => <option key={l.clave} value={l.clave}>{l.nombre}</option>)}
              </select>
            </div>
            <div>
              <label style={label}>SKU</label>
              <input style={input} value={sku} onChange={(e) => setSku(e.target.value)} placeholder="Ej. MGP-90" />
            </div>
          </div>

          <div className="form-grid-2">
            <div>
              <label style={label}>Categoría</label>
              <input style={input} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Ej. Mascarilla facial" />
            </div>
            <div>
              <label style={label}>Precio (MXN)</label>
              <input style={input} type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={sinPrecio ? 'Lo pone Dirección' : '0'}
                disabled={sinPrecio} data-testid="producto-precio" />
              <div data-testid="producto-nota-precio" style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.4 }}>
                {sinPrecio
                  ? <>El precio lo pone Dirección en <b>Catálogo → Precios</b>.</>
                  : <>Es el precio normal. El medio mayoreo y el mayoreo se ponen en <b>Catálogo → Precios</b>.</>}
              </div>
            </div>
          </div>

          <div className="form-grid-2">
            <div>
              <label style={label}>Presentación / unidad comercial</label>
              <input style={input} value={unit} onChange={(e) => setUnit(e.target.value)}
                list="unidades-comerciales" placeholder="Ej. Unidades, Caja/20 pzas, vial" />
              <datalist id="unidades-comerciales">
                {unidadesUsadas.map((u) => <option key={u} value={u} />)}
              </datalist>
              <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5, lineHeight: 1.45 }}>
                Cómo se vende: pieza, caja, vial. Es dato comercial —{' '}
                <b>no</b> es la clave de unidad del SAT, ésa la define el contador.
              </div>
            </div>
          </div>

          {!sinPrecio && <div className="form-grid-2">
            <div>
              <label style={label}>Costo (MXN)</label>
              <input style={input} type="number" min="0" value={cost} onChange={(e) => setCost(e.target.value)}
                placeholder={costLoading ? 'Cargando…' : 'Sin costo registrado'} disabled={costLoading} />
              <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 5, lineHeight: 1.45 }}>
                Solo lo ven Dirección y Facturación. Alimenta el margen en Finanzas; el doctor nunca lo ve.
              </div>
            </div>
          </div>}

          <div style={{ marginTop: 14 }}>
            <ImageField label="Imagen del producto" value={imageUrl} onChange={setImageUrl} folder="catalog" ratio="4 / 3"
              hint="Se ve en el catálogo del doctor y en la ficha de la página pública." />
          </div>

          <label style={label}>Descripción</label>
          <textarea style={{ ...input, minHeight: 70, resize: 'vertical' }} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Descripción que ve el doctor" />
          {product && <><label style={label}>Otros nombres</label><OtrosNombresProducto productId={product.id} /></>}

          <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
            <div className="eyebrow" style={{ margin: 0 }}>Dónde se muestra</div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 11, fontSize: 13.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span><b>Activo</b> — si lo apagas, no se vende ni se ve en ningún lado.</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 9, fontSize: 13.5, cursor: 'pointer', opacity: active ? 1 : 0.45 }}>
              <input type="checkbox" checked={showLanding} disabled={!active} onChange={(e) => setShowLanding(e.target.checked)} />
              <span>En la <b>página pública</b></span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 9, fontSize: 13.5, cursor: 'pointer', opacity: active ? 1 : 0.45 }}>
              <input type="checkbox" checked={showPortal} disabled={!active} onChange={(e) => setShowPortal(e.target.checked)} />
              <span>En el <b>Portal del Doctor</b></span>
            </label>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 9, lineHeight: 1.5 }}>
              Ocultarlo de la página o del portal <b>no impide venderlo</b>: Ventas lo sigue teniendo
              en el mostrador. Útil mientras un producto no tiene fotografía.
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontSize: 13.5, cursor: 'pointer' }} data-testid="producto-sobre-pedido">
              <input type="checkbox" checked={sobrePedido} onChange={(e) => setSobrePedido(e.target.checked)} />
              <span>Se puede vender <b>sobre pedido</b> (aunque no haya en almacén)</span>
            </label>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.5 }}>
              En Levantar pedido se puede pedir más de lo que hay. Ese pedido queda «esperando mercancía», no se factura
              hasta surtirse y Almacén recibe aviso cuando llega.
            </div>
          </div>

          {!product && (
            <div data-testid="producto-nota-fiscal" style={{ marginTop: 14, padding: '10px 12px', borderRadius: 10, background: 'var(--ds-surface-2)', border: '1px solid var(--ds-border)', fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
              <b>¿Y la clave del SAT?</b> Aquí no va. Después de crear el producto, ve a <b>Facturación → Revisión fiscal</b>,
              búscalo y dale «Revisar» para ponerle la clave del SAT, la unidad y el IVA. Sin eso no se puede facturar.
            </div>
          )}
          {errorGuardar && (
            <div role="alert" style={{ marginTop: 14, padding: '10px 12px', borderRadius: 10, background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 13 }}>
              <b>No se guardó.</b> {errorGuardar}
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!valid || guardando} style={!valid || guardando ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              onClick={async () => {
                const c = cost.trim() === '' ? null : Number(cost)
                const cValid = !sinPrecio && (c == null || Number.isFinite(c))
                setGuardando(true); setErrorGuardar(null)
                // El costo va a `product_costs`, no a `products`: se guarda aparte. Al CREAR,
                // createProduct lo persiste con el id real; al EDITAR, aquí con setProductCost.
                const r = await onSave({ name: name.trim(), sku: sku.trim(), line, category: category.trim(), unit: unit.trim() || null, description: description.trim(), price: sinPrecio ? (product?.price ?? null) : priceNum, image_url: imageUrl.trim() || null, active, show_landing: showLanding, show_portal: showPortal, sobre_pedido: sobrePedido, cost: cValid ? c : undefined })
                setGuardando(false)
                if (!r.ok) { setErrorGuardar(r.error ?? 'No se pudo guardar el producto.'); return }
                if (product && cValid) {
                  void setProductCost(product.id, c, name.trim()).then(reloadInventory)
                }
              }}>
              {guardando ? 'Guardando…' : product ? 'Guardar cambios' : 'Crear producto'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}


// CALIDAD VISUAL (7 nov) · los títulos de la landing guardan HTML (<br>, <span class="green">). El personal de oficina ya no lo
// ve: Enter = salto de línea y *entre asteriscos* = en verde. Si el campo trae otro HTML, se muestra tal cual (no se pierde nada).
export function htmlAAmigable(html: string): string | null {
  const t = (html ?? '').replace(/<br\s*\/?>\s*/gi, '\n').replace(/<b>([^<*]*)<\/b>/gi, '**$1**').replace(/<span class=["']green["']>([^<*]*)<\/span>/gi, '*$1*')
  return /<[a-z/!]/i.test(t) ? null : t
}
export function amigableAHtml(t: string): string {
  return (t ?? '').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+)\*/g, '<span class="green">$1</span>').replace(/\r?\n/g, '<br>')
}

// SITIO WEB v2 (10 dic 2026, David: «puede mejorar muchísimo»). Antes: 13 tarjetas apiladas en una sola
// columna larguísima con la barra de guardar tapando lo que se escribía. Ahora: índice de secciones a la
// izquierda (cada una con su resumen: encendida/apagada, n.º de fotos…) y SOLO la sección elegida a la
// derecha, con sus campos en dos columnas. La barra de guardar va arriba y dice si hay cambios sin guardar.
// «Restaurar» publicaba al instante el texto original sin preguntar: ahora «Deshacer cambios» solo regresa
// a lo publicado, y «Volver al texto original» vive aparte y pide confirmación.

function sinHtml(s: string | undefined, max = 46): string {
  const t = (s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}

// Campo de una línea. Fuera del render a propósito: definido adentro, React lo recreaba en cada tecla.
function T({ label, value, onChange, hint, placeholder, ancho, type }: {
  label: string; value: string; onChange: (v: string) => void; hint?: string; placeholder?: string; ancho?: boolean; type?: string
}) {
  return (
    <label className={'sw-campo' + (ancho ? ' sw-ancho' : '')}>
      <span className="sw-et">{label}</span>
      <input className="sw-in" type={type} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="sw-hint">{hint}</span>}
    </label>
  )
}
// Campo largo. Si el texto trae solo <br>/<b>/verde, se edita en forma amigable (Enter, *verde*, **negritas**).
function A({ label, value, onChange, html, hint, corto }: {
  label: string; value: string; onChange: (v: string) => void; html?: boolean; hint?: string; corto?: boolean
}) {
  const amigable = html ? htmlAAmigable(value) : null
  return (
    <label className={'sw-campo' + (corto ? '' : ' sw-ancho')}>
      <span className="sw-et">{label}</span>
      {amigable !== null
        ? <textarea className="sw-in sw-area" value={amigable} onChange={(e) => onChange(amigableAHtml(e.target.value))} />
        : <textarea className="sw-in sw-area" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />}
      {amigable !== null
        ? <span className="sw-hint">Enter = salto de línea · <b>*un asterisco*</b> = en verde · <b>**dos asteriscos**</b> = negritas.</span>
        : hint && <span className="sw-hint">{hint}</span>}
    </label>
  )
}
function Sub({ titulo, children, accion }: { titulo: string; children: React.ReactNode; accion?: React.ReactNode }) {
  return (
    <div className="sw-sub">
      <div className="sw-sub-head"><span>{titulo}</span>{accion}</div>
      <div className="sw-campos">{children}</div>
    </div>
  )
}

type SeccionSitio = { key: string; titulo: string; donde: string; resumen: string; aviso?: boolean; cuerpo: React.ReactNode }

function LandingTab() {
  const { data, saveLanding, resetLanding } = useLanding()
  const [draft, setDraft] = useState<LandingContent>(data)
  const [cambios, setCambios] = useState(false)
  const [saved, setSaved] = useState(false)
  const [sec, setSec] = useState('banda')

  const upSec = (k: keyof LandingContent, patch: Record<string, unknown>) => {
    setDraft((d) => ({ ...d, [k]: { ...(d[k] as object), ...patch } })); setSaved(false); setCambios(true)
  }
  const upSlide = (i: number, patch: Partial<HeroSlide>) =>
    upSec('hero', { slides: draft.hero.slides.map((sl, j) => (j === i ? { ...sl, ...patch } : sl)) })
  const setPaso = (i: number, patch: Partial<{ titulo: string; texto: string }>) =>
    upSec('acceso', { pasos: draft.acceso.pasos.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const setCert = (i: number, patch: Partial<{ codigo: string; estado: string; nombre: string; texto: string; ref: string }>) =>
    upSec('cumplimiento', { certs: draft.cumplimiento.certs.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const setReg = (i: number, patch: Partial<{ nombre: string; valor: string }>) =>
    upSec('pie', { regs: draft.pie.regs.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const setCat = (i: number, v: string) =>
    upSec('pie', { categorias: draft.pie.categorias.map((x, j) => (j === i ? v : x)) })

  const an = draft.announcement
  const secciones: SeccionSitio[] = [
    {
      key: 'banda', titulo: 'Banda de anuncios', donde: 'La cinta animada arriba de todo, para promociones, festejos o avisos.',
      resumen: an.enabled ? 'Encendida' + (an.endsAt ? ` · hasta ${an.endsAt.split('-').reverse().join('/')}` : '') : 'Apagada', aviso: an.enabled,
      cuerpo: (
        <>
          <label className="sw-switch">
            <input type="checkbox" checked={an.enabled} onChange={(e) => upSec('announcement', { enabled: e.target.checked })} />
            <span><b>Mostrar la banda en la página pública</b><br />
              <small>Sin fechas se ve siempre mientras esté encendida; con fechas se enciende y se apaga sola.</small></span>
          </label>
          <div className="sw-campos">
            <T ancho label="Mensaje" value={an.text} onChange={(v) => upSec('announcement', { text: v })} />
            <T ancho label="Enlace al hacer clic (opcional)" value={an.link} placeholder="https://…" onChange={(v) => upSec('announcement', { link: v })} />
            <T type="date" label="Desde (opcional)" value={an.startsAt} onChange={(v) => upSec('announcement', { startsAt: v })} />
            <T type="date" label="Hasta (opcional)" value={an.endsAt} onChange={(v) => upSec('announcement', { endsAt: v })} />
          </div>
        </>
      ),
    },
    {
      key: 'marca', titulo: 'Marca y menú', donde: 'El nombre, el ícono y los textos del menú de arriba.', resumen: sinHtml(draft.brand.name),
      cuerpo: (
        <>
          <div className="sw-marca">
            <ImageField label="Isotipo (ícono de marca)" value={draft.brand.logoUrl} onChange={(v) => upSec('brand', { logoUrl: v })} folder="landing" ratio="1 / 1"
              hint="Se usa en el menú, el pie, el favicon y al compartir el enlace." />
            <div className="sw-campos sw-campos-1">
              <T label="Nombre" value={draft.brand.name} onChange={(v) => upSec('brand', { name: v })} hint="Las etiquetas <sup>…</sup> hacen que el ® se vea pequeño y arriba; déjalas como están." />
              <T label="Bajada" value={draft.brand.tagline} onChange={(v) => upSec('brand', { tagline: v })} />
            </div>
          </div>
          <Sub titulo="Textos del menú">
            <T label="Ciencia" value={draft.nav.ciencia} onChange={(v) => upSec('nav', { ciencia: v })} />
            <T label="Cumplimiento" value={draft.nav.cumplimiento} onChange={(v) => upSec('nav', { cumplimiento: v })} />
            <T label="Catálogo" value={draft.nav.catalogo} onChange={(v) => upSec('nav', { catalogo: v })} />
            <T label="El acceso" value={draft.nav.acceso} onChange={(v) => upSec('nav', { acceso: v })} />
            <T ancho label="Botón del menú" value={draft.nav.cta} onChange={(v) => upSec('nav', { cta: v })} hint="Lleva al sistema (/sistema). Es para quien ya tiene cuenta." />
          </Sub>
        </>
      ),
    },
    {
      key: 'hero', titulo: 'Portada', donde: 'Lo primero que se ve: título, subtítulo, botón y las fotos que rotan.',
      resumen: `${draft.hero.slides.length} foto${draft.hero.slides.length === 1 ? '' : 's'} · ${sinHtml(draft.hero.title, 30)}`,
      cuerpo: (
        <>
          <div className="sw-campos">
            <T ancho label="Antetítulo" value={draft.hero.eyebrow} onChange={(v) => upSec('hero', { eyebrow: v })} />
            <A html label="Título" value={draft.hero.title} onChange={(v) => upSec('hero', { title: v })} corto />
            <A label="Subtítulo" value={draft.hero.subtitle} onChange={(v) => upSec('hero', { subtitle: v })} corto />
            <T ancho label="Botón" value={draft.hero.ctaPrimary} onChange={(v) => upSec('hero', { ctaPrimary: v })} hint="Lleva al catálogo." />
          </div>
          <div className="sw-sub">
            <div className="sw-sub-head">
              <span>Fotos de la portada</span>
              <button className="btn ghost sm" type="button"
                onClick={() => upSec('hero', { slides: [...draft.hero.slides, { eyebrow: '', title: '', subtitle: '', imageUrl: '', imageMobileUrl: '' }] })}>
                <Plus size={14} /> Agregar foto
              </button>
            </div>
            <p className="sw-nota">Con dos o más, la portada rota sola; con una, se queda fija. Cada foto lleva versión de escritorio (16:9) y de celular (1:1).</p>
            <div className="sw-fotos">
              {draft.hero.slides.map((sl, i) => (
                <div key={i} className="sw-foto">
                  <div className="sw-foto-head">
                    <b>Foto {i + 1}</b>
                    <button className="btn ghost sm" type="button" style={{ color: 'var(--danger)' }} aria-label={`Quitar foto ${i + 1}`}
                      onClick={() => upSec('hero', { slides: draft.hero.slides.filter((_, j) => j !== i) })}>
                      <Trash2 size={13} /> Quitar
                    </button>
                  </div>
                  <div className="sw-foto-par">
                    <ImageField label="Escritorio (16:9)" value={sl.imageUrl} onChange={(v) => upSlide(i, { imageUrl: v })} folder="landing" ratio="16 / 9" />
                    <ImageField label="Celular (1:1)" value={sl.imageMobileUrl} onChange={(v) => upSlide(i, { imageMobileUrl: v })} folder="landing" ratio="1 / 1" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ),
    },
    {
      key: 'ciencia', titulo: 'Ciencia', donde: 'La explicación de la tecnología con sus 3 iconos.', resumen: sinHtml(draft.ciencia.title),
      cuerpo: (
        <>
          <div className="sw-campos">
            <T ancho label="Rótulo pequeño" value={draft.ciencia.small} onChange={(v) => upSec('ciencia', { small: v })} hint="El rótulo chico sobre el título (p. ej. Stem Cell Released Molecules)." />
            <A html label="Título" value={draft.ciencia.title} onChange={(v) => upSec('ciencia', { title: v })} corto />
            <A html label="Texto" value={draft.ciencia.body} onChange={(v) => upSec('ciencia', { body: v })} corto />
          </div>
          <Sub titulo="Etiquetas de los 3 iconos">
            {[0, 1, 2].map((i) => (   // 23 nov 2026 · se quitó «Regeneración tejidual» (dueño): quedan 3
              <T key={i} label={`Icono ${i + 1}`} value={(draft.ciencia.iconos ?? [])[i] ?? ''}
                onChange={(v) => { const arr = [...(draft.ciencia.iconos ?? ['', '', ''])]; arr[i] = v; upSec('ciencia', { iconos: arr }) }} />
            ))}
          </Sub>
        </>
      ),
    },
    {
      key: 'cumplimiento', titulo: 'Cumplimiento', donde: 'Las certificaciones y su estado.',
      resumen: `${draft.cumplimiento.certs.length} certificaci${draft.cumplimiento.certs.length === 1 ? 'ón' : 'ones'}`,
      cuerpo: (
        <>
          <div className="sw-campos">
            <A html label="Título" value={draft.cumplimiento.title} onChange={(v) => upSec('cumplimiento', { title: v })} corto />
            <T label="Nota a la derecha" value={draft.cumplimiento.meta} onChange={(v) => upSec('cumplimiento', { meta: v })} />
          </div>
          <div className="sw-tarjetas">
            {draft.cumplimiento.certs.map((c, i) => (
              <div key={i} className="sw-tarjeta">
                <div className="sw-tarjeta-head">Certificación {i + 1}{c.codigo ? ` · ${c.codigo}` : ''}</div>
                <div className="sw-campos">
                  <T label="Sigla" value={c.codigo} onChange={(v) => setCert(i, { codigo: v })} />
                  <T label="Estado" value={c.estado} onChange={(v) => setCert(i, { estado: v })} placeholder="Vigente, En trámite…" />
                  <T ancho label="Nombre" value={c.nombre} onChange={(v) => setCert(i, { nombre: v })} />
                  <A label="Descripción" value={c.texto} onChange={(v) => setCert(i, { texto: v })} />
                </div>
              </div>
            ))}
          </div>
        </>
      ),
    },
    {
      key: 'catalogo', titulo: 'Catálogo', donde: 'El texto de entrada. Los productos salen de la pestaña Catálogo, no de aquí.', resumen: sinHtml(draft.catalogo.title),
      cuerpo: (
        <div className="sw-campos">
          <A html label="Título" value={draft.catalogo.title} onChange={(v) => upSec('catalogo', { title: v })} corto />
          <A label="Texto de entrada" value={draft.catalogo.body} onChange={(v) => upSec('catalogo', { body: v })} corto />
        </div>
      ),
    },
    {
      key: 'recursos', titulo: 'Recursos clínicos', donde: 'El bloque de recursos para el médico.', resumen: sinHtml(draft.recursos.display || draft.recursos.title),
      cuerpo: (
        <div className="sw-campos">
          <T label="Antetítulo" value={draft.recursos.kicker} onChange={(v) => upSec('recursos', { kicker: v })} />
          <T label="Nota a la derecha" value={draft.recursos.meta} onChange={(v) => upSec('recursos', { meta: v })} />
          <T ancho label="Rótulo grande" value={draft.recursos.display} onChange={(v) => upSec('recursos', { display: v })} />
          <A html label="Título" value={draft.recursos.title} onChange={(v) => upSec('recursos', { title: v })} />
        </div>
      ),
    },
    {
      key: 'acceso', titulo: 'El acceso', donde: 'Los tres pasos para que un médico obtenga acceso.', resumen: `${draft.acceso.pasos.length} pasos`,
      cuerpo: (
        <>
          <div className="sw-campos">
            <A html label="Título" value={draft.acceso.title} onChange={(v) => upSec('acceso', { title: v })} corto />
            <A label="Texto de entrada" value={draft.acceso.body} onChange={(v) => upSec('acceso', { body: v })} corto />
          </div>
          <div className="sw-tarjetas sw-tarjetas-3">
            {draft.acceso.pasos.map((ps, i) => (
              <div key={i} className="sw-tarjeta">
                <div className="sw-tarjeta-head"><span className="sw-num">{i + 1}</span> Paso {i + 1}</div>
                <div className="sw-campos sw-campos-1">
                  <T label="Título" value={ps.titulo} onChange={(v) => setPaso(i, { titulo: v })} />
                  <A label="Texto" value={ps.texto} onChange={(v) => setPaso(i, { texto: v })} />
                </div>
              </div>
            ))}
          </div>
          <div className="sw-campos" style={{ marginTop: 14 }}>
            <T label="Botón" value={draft.acceso.cta} onChange={(v) => upSec('acceso', { cta: v })} />
            <A html label="Frase de cierre" value={draft.acceso.nota} onChange={(v) => upSec('acceso', { nota: v })} corto />
          </div>
        </>
      ),
    },
    {
      key: 'cierre', titulo: 'Cierre', donde: 'La franja verde del final con sus dos botones.', resumen: sinHtml(draft.cierre.title),
      cuerpo: (
        <div className="sw-campos">
          <T ancho label="Rótulo grande" value={draft.cierre.display} onChange={(v) => upSec('cierre', { display: v })} />
          <A html label="Título" value={draft.cierre.title} onChange={(v) => upSec('cierre', { title: v })} corto />
          <A label="Texto" value={draft.cierre.body} onChange={(v) => upSec('cierre', { body: v })} corto />
          <T label="Botón principal" value={draft.cierre.btnPrimary} onChange={(v) => upSec('cierre', { btnPrimary: v })} />
          <T label="Botón secundario" value={draft.cierre.btnSecondary} onChange={(v) => upSec('cierre', { btnSecondary: v })} />
          <T ancho label="Sello bajo los botones" value={draft.cierre.sello} onChange={(v) => upSec('cierre', { sello: v })} />
        </div>
      ),
    },
    {
      key: 'verificacion', titulo: 'Verificación de cédula', donde: 'El formulario donde el médico pide su verificación.', resumen: sinHtml(draft.verificacion.title),
      cuerpo: (
        <div className="sw-campos">
          <T label="Antetítulo" value={draft.verificacion.kicker} onChange={(v) => upSec('verificacion', { kicker: v })} />
          <T label="Botón" value={draft.verificacion.boton} onChange={(v) => upSec('verificacion', { boton: v })} />
          <A html label="Título" value={draft.verificacion.title} onChange={(v) => upSec('verificacion', { title: v })} corto />
          <A label="Texto" value={draft.verificacion.body} onChange={(v) => upSec('verificacion', { body: v })} corto />
          <A label="Nota al pie del formulario" value={draft.verificacion.nota} onChange={(v) => upSec('verificacion', { nota: v })} />
        </div>
      ),
    },
    {
      key: 'contacto', titulo: 'Contacto', donde: 'WhatsApp y correo que aparecen en la página.', resumen: draft.contacto.whatsapp ? `WhatsApp ${draft.contacto.whatsapp}` : 'Sin WhatsApp',
      cuerpo: (
        <div className="sw-campos">
          <T label="WhatsApp" value={draft.contacto.whatsapp} onChange={(v) => upSec('contacto', { whatsapp: v })} hint="Solo dígitos con clave de país, p. ej. 526675310910" />
          <T label="Correo" value={draft.contacto.email} onChange={(v) => upSec('contacto', { email: v })} />
          <T ancho label="Enlace de la barra superior" value={draft.topbar.link} onChange={(v) => upSec('topbar', { link: v })} />
        </div>
      ),
    },
    {
      key: 'pie', titulo: 'Pie de página', donde: 'Descripción, sellos, categorías, sedes y aviso legal.', resumen: `${draft.pie.regs.length} sellos · 2 sedes`,
      cuerpo: (
        <>
          <div className="sw-campos"><A label="Descripción de la marca" value={draft.pie.desc} onChange={(v) => upSec('pie', { desc: v })} /></div>
          <Sub titulo="Sellos">
            {draft.pie.regs.map((x, i) => (
              <React.Fragment key={i}>
                <T label={`Sello ${i + 1}`} value={x.nombre} onChange={(v) => setReg(i, { nombre: v })} />
                <T label="Valor" value={x.valor} onChange={(v) => setReg(i, { valor: v })} />
              </React.Fragment>
            ))}
          </Sub>
          <Sub titulo="Columna 1 · categorías">
            <T ancho label="Título de la columna" value={draft.pie.col1Titulo} onChange={(v) => upSec('pie', { col1Titulo: v })} />
            {draft.pie.categorias.map((c, i) => (
              <T key={i} label={`Categoría ${i + 1}`} value={c} onChange={(v) => setCat(i, v)} />
            ))}
          </Sub>
          <Sub titulo="Columna 2 · sede México">
            <T ancho label="Título de la columna" value={draft.pie.col2Titulo} onChange={(v) => upSec('pie', { col2Titulo: v })} />
            <T label="Nombre" value={draft.pie.mxNombre} onChange={(v) => upSec('pie', { mxNombre: v })} />
            <T label="Dirección" value={draft.pie.mxDir} onChange={(v) => upSec('pie', { mxDir: v })} hint="Admite <br> para cortar línea." />
          </Sub>
          <Sub titulo="Columna 3 · sede Europa">
            <T ancho label="Título de la columna" value={draft.pie.col3Titulo} onChange={(v) => upSec('pie', { col3Titulo: v })} />
            <T label="Nombre" value={draft.pie.euNombre} onChange={(v) => upSec('pie', { euNombre: v })} />
            <T label="Dirección" value={draft.pie.euDir} onChange={(v) => upSec('pie', { euDir: v })} hint="Admite <br>." />
            <T label="Certificación · nombre" value={draft.pie.euCertNombre} onChange={(v) => upSec('pie', { euCertNombre: v })} />
            <T label="Certificación · texto" value={draft.pie.euCert} onChange={(v) => upSec('pie', { euCert: v })} hint="Admite <br>." />
          </Sub>
          <Sub titulo="Al final">
            <T ancho label="Aviso legal" value={draft.footer.text} onChange={(v) => upSec('footer', { text: v })} />
            <T ancho label="Crédito" value={draft.pie.credito} onChange={(v) => upSec('pie', { credito: v })} hint="Admite HTML." />
          </Sub>
        </>
      ),
    },
    {
      key: 'seo', titulo: 'Buscadores (Google)', donde: 'Cómo aparece la página en Google y en la pestaña del navegador.', resumen: sinHtml(draft.seo.title),
      cuerpo: (
        <>
          <div className="sw-google" aria-label="Así se ve en Google">
            <div className="sw-google-url">renovacell.mx</div>
            <div className="sw-google-tit">{draft.seo.title || 'Título de pestaña'}</div>
            <div className="sw-google-desc">{draft.seo.description || 'Descripción'}</div>
          </div>
          <div className="sw-campos">
            <T ancho label="Título de pestaña" value={draft.seo.title} onChange={(v) => upSec('seo', { title: v })} hint={`${(draft.seo.title ?? '').length} caracteres · Google muestra unos 60.`} />
            <A label="Descripción" value={draft.seo.description} onChange={(v) => upSec('seo', { description: v })} hint={`${(draft.seo.description ?? '').length} caracteres · Google muestra unos 155.`} />
          </div>
        </>
      ),
    },
  ]
  const actual = secciones.find((s) => s.key === sec) ?? secciones[0]

  return (
    <div className="sw" data-testid="sitio-web">
      <div className="sw-barra">
        <span className={'sw-estado' + (cambios ? ' sw-estado--pend' : '')} data-testid="sw-estado">
          <span className="sw-punto" aria-hidden />
          {cambios ? 'Cambios sin guardar' : saved ? 'Publicado' : 'Todo publicado'}
        </span>
        <a className="btn ghost sm sw-ver" href="/" target="_blank" rel="noreferrer"><Eye size={14} /> Ver la página</a>
        {cambios && (
          <button className="btn ghost sm" type="button" onClick={() => { setDraft(data); setCambios(false) }}>
            <RotateCcw size={14} /> Deshacer cambios
          </button>
        )}
        <button className="btn sm" type="button" disabled={!cambios} onClick={() => { saveLanding(draft); setSaved(true); setCambios(false) }}>
          Guardar y publicar
        </button>
      </div>

      <div className="sw-cuerpo">
        <nav className="sw-indice" aria-label="Secciones de la página">
          <div className="sw-indice-tit">Secciones, en el orden de la página</div>
          {secciones.map((s) => (
            <button key={s.key} type="button" className={'sw-item' + (s.key === actual.key ? ' on' : '')} aria-current={s.key === actual.key ? 'true' : undefined}
              onClick={() => setSec(s.key)}>
              <span className="sw-item-tit">{s.titulo}</span>
              <span className={'sw-item-res' + (s.aviso ? ' sw-item-res--on' : '')}>{s.resumen || '—'}</span>
            </button>
          ))}
          <button className="btn ghost sm sw-original" type="button"
            onClick={async () => {
              if (!(await confirmar('¿Regresar TODA la página pública al texto original? Se publica de inmediato y se pierde lo que hayan escrito.'))) return
              setDraft(resetLanding()); setCambios(false); setSaved(true)
            }}>
            Volver al texto original
          </button>
        </nav>

        <section className="card sw-panel" aria-label={actual.titulo}>
          <header className="sw-panel-head">
            <h3>{actual.titulo}</h3>
            <p>{actual.donde}</p>
          </header>
          {actual.cuerpo}
        </section>
      </div>
    </div>
  )
}
