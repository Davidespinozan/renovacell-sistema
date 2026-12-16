// IA-VENDEDORA · FICHA DEL PRODUCTO en el catálogo del doctor: qué es (ficha técnica aprobada por Renovacell, según su
// verificación), cuánto cuesta según las piezas (pieza, medio mayoreo, mayoreo, promoción y si se junta con otros
// productos), agregar al pedido y "Preguntar por este producto" (abre el chat con la pregunta escrita). Abrirla es señal:
// queda registrada para la IA y su vendedor.
import React, { useEffect, useState } from 'react'
import { Icon } from '../../app/icons'
import { money } from '../../lib/format'
import { leerFicha as leerPorDefecto, registrarActividad, SECCIONES_FICHA, type Ficha } from '../../data/ops/actividadCatalogo'
import { nombreNivel, promoTiers, volumeTiers, type VolumeRule } from '../../data/ops/volumePricing'
import { pedirAbrirChat } from '../../data/store/chatUiStore'
import type { ProductSafe } from '../../data/types'
import { aVista, esMediaCaja, numeroVista, precioVista } from '../../lib/cajas'

export interface Escalon { etiqueta: string; desde: number; precio: number; nota?: string }
/** La escalera de precio que ve el doctor (la misma que cobra el servidor). */
export function escalera(base: number | null, rules: readonly VolumeRule[], productId: string): Escalon[] {
  const out: Escalon[] = []
  if (base != null) out.push({ etiqueta: 'Pieza', desde: 1, precio: base })
  const tiers = volumeTiers(rules, productId).filter((t) => base == null || t.price < base)
  tiers.forEach((t, i) => {
    const nombre = nombreNivel(tiers, i)
    const nota = nombre === 'Mayoreo' ? 'y todo tu pedido pasa a mayoreo'
      : nombre === 'Medio mayoreo' && t.min_quantity === 10 ? 'puedes juntar piezas con otros productos de 10' : undefined
    out.push({ etiqueta: nombre, desde: t.min_quantity, precio: t.price, nota })
  })
  for (const t of promoTiers(rules, productId)) {
    const [, m, d] = (t.promo?.hasta ?? '').slice(0, 10).split('-').map(Number)
    const hasta = m && d ? ` · hasta el ${d} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][m - 1]}` : ''
    out.push({ etiqueta: t.promo?.nombre ?? 'Promoción', desde: t.min_quantity, precio: t.price, nota: `promoción${hasta}` })
  }
  return out
}

export function FichaProducto({ p, precio, verificado, reglas, qty, puedeAgregar, onAdd, onDec, onClose, leer = leerPorDefecto }: {
  p: ProductSafe; precio: number | null; verificado: boolean; reglas: readonly VolumeRule[]; qty: number; puedeAgregar: boolean
  onAdd: () => void; onDec: () => void; onClose: () => void; leer?: typeof leerPorDefecto
}) {
  const [ficha, setFicha] = useState<Ficha | null | undefined>(undefined)
  useEffect(() => {
    let vivo = true
    registrarActividad('ficha', { product_id: p.id })
    void leer(p.id).then((f) => { if (vivo) setFicha(f) })
    return () => { vivo = false }
  }, [p.id, leer])
  const pasos = verificado ? escalera(precio, reglas, p.id) : []
  const secciones = SECCIONES_FICHA.filter(([k]) => ficha?.conocimiento?.[k]?.contenido)
  const folleto = ficha?.folleto_url ?? (p as { brochure_url?: string | null }).brochure_url ?? null
  const preguntar = () => { pedirAbrirChat(`Hola, me interesa ${p.name}. ¿Me das más información?`); onClose() }

  const ref = (p as { odoo_reference?: string | null }).odoo_reference
  // El precio que le toca HOY con lo que lleva en el carrito (el escalón más alto que ya alcanzó).
  const vigente = precio == null ? null : pasos.filter((s) => qty >= s.desde).reduce((m, s) => Math.min(m, s.precio), precio)

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal dcat-ficha t-ficha" role="dialog" aria-modal="true" aria-label={p.name} onClick={(e) => e.stopPropagation()} data-testid="ficha-producto">
        <button className="mclose t-ficha-x" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="x" /></button>
        <div className="t-ficha-cuerpo">
          <div className="t-ficha-foto">
            {p.image_url ? <img src={p.image_url} alt={p.name} /> : <Icon name="leaf" />}
          </div>
          <div className="t-ficha-info">
            <div className="t-ficha-cat">{[p.category, ref].filter(Boolean).join(' · ')}</div>
            <h3>{p.name}</h3>

            {verificado ? (
              <>
                {vigente != null && (
                  <div className="t-ficha-precio" data-testid="ficha-precio">
                    {money(precioVista(p, vigente))}<span>{esMediaCaja(p) ? ' por caja' : ' c/u'}</span>
                    {precio != null && vigente < precio && <s>{money(precioVista(p, precio))}</s>}
                  </div>
                )}
                {pasos.length > 0 && (
                  <section aria-label="Precio por cantidad" data-testid="ficha-escalera" className="t-ficha-esc">
                    <div className="t-ficha-sub">Precio por cantidad</div>
                    {/* CAJAS-MEDIOS · media caja: «desde N cajas … por caja» (la escalera sigue en unidades internas) */}
                    {pasos.map((s) => (
                      <div key={s.etiqueta + s.desde} className={'t-ficha-paso' + (vigente === s.precio && qty >= s.desde && qty > 0 ? ' t-ficha-paso--tuyo' : '')}>
                        <span><b>{s.etiqueta}</b>{s.desde > 1 ? <span className="t-ficha-desde"> · desde {esMediaCaja(p) ? `${aVista(p, s.desde)} cajas` : `${s.desde} piezas`}</span> : null}
                          {s.nota && <small>{s.nota}</small>}</span>
                        <span className="mono">{money(precioVista(p, s.precio))}<i>{esMediaCaja(p) ? ' por caja' : ' c/u'}</i></span>
                      </div>
                    ))}
                  </section>
                )}
              </>
            ) : (
              <div className="sysnote" data-testid="ficha-sin-precio">Los precios y la ficha técnica completa se habilitan al aprobar tu verificación.</div>
            )}

            <div className="t-ficha-acc">
              {verificado && puedeAgregar && (qty > 0 ? (
                <span className="t-ficha-cant">
                  <button className="btn ghost sm" type="button" aria-label="Quitar uno" onClick={onDec}><Icon name="minus" /></button>
                  <b className="mono">{numeroVista(p, qty)}</b>{/* CAJAS-MEDIOS */}
                  <button className="btn sm" type="button" aria-label="Agregar uno" onClick={onAdd}><Icon name="plus" /></button>
                  <em>en tu pedido</em>
                </span>
              ) : <button className="btn t-ficha-agregar" type="button" onClick={onAdd} data-testid="ficha-agregar"><Icon name="cart" /> Agregar al pedido</button>)}
              <button className="btn ghost" type="button" onClick={preguntar} data-testid="ficha-preguntar"><Icon name="chat" /> Preguntar por este producto</button>
            </div>
            {folleto && <a className="t-ficha-folleto" href={folleto} target="_blank" rel="noreferrer"><Icon name="download" /> Ver folleto</a>}
          </div>
        </div>

        <div className="t-ficha-tec">
          {ficha === undefined ? <div className="t-ficha-carga">Cargando ficha…</div>
            : secciones.length === 0 ? (
              <div className="sysnote" data-testid="ficha-en-preparacion">La ficha técnica de este producto está en preparación. Pregúntanos lo que necesites saber.</div>
            ) : (
              <section aria-label="Ficha técnica" data-testid="ficha-secciones" className="t-ficha-secs">
                {secciones.map(([k, etiqueta]) => (
                  <div key={k}>
                    <div className="t-ficha-sub">{etiqueta}</div>
                    <p>{ficha!.conocimiento[k].contenido}</p>
                  </div>
                ))}
                {(ficha?.disclaimers ?? []).map((d) => <small key={d}>{d}</small>)}
              </section>
            )}
        </div>
      </div>
    </div>
  )
}
