// COTIZACIÓN EN PDF (14 dic 2026, Alejandra: «¿no se puede descargar en PDF una cotización?»). Antes solo salía como
// texto por WhatsApp o correo. Ahora la misma hoja con marca que la nota de venta: cliente, productos con precio,
// total, vigencia y la nota; se imprime o se guarda en PDF desde el navegador (el nombre del archivo es el folio).
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { BrandLogo } from './BrandLogo'
import { LEMA_MARCA } from './NotaVenta'
import { money, fmtDate } from '../lib/format'
import { montoEnLetras } from '../lib/enLetras'
import { capitalizarNombre } from '../lib/nombres'
import { cantidadVista, precioVista } from '../lib/cajas'
import { useProducts } from '../data/hooks/useProducts'
import { currentCompany } from '../data/store/companyStore'
import type { LineaCotizacion } from '../data/ops/cotizaciones'

export interface CotizacionParaPDF { folio: string; lineas: LineaCotizacion[]; total: number; vigente_hasta: string; created_at: string; notas: string | null }

const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mazatlan' })

export function CotizacionView({ cot, cliente }: { cot: CotizacionParaPDF; cliente?: string | null }) {
  const { data: products } = useProducts()
  const empresa = currentCompany()
  const pie = [empresa.direccion?.trim(), empresa.telefono?.trim() ? `Tel. ${empresa.telefono.trim()}` : ''].filter(Boolean).join(' · ')
  return (
    <div className="recibo nota-venta" data-testid="cotizacion-pdf">
      <div className="rhead">
        <div className="rbrand">
          <BrandLogo />
          <div><div className="rbn">Renovacell</div><div className="rbs">{LEMA_MARCA}</div></div>
        </div>
        <div className="rdoc"><div className="t">Cotización</div><div className="f">{cot.folio}</div></div>
      </div>
      <div className="rmeta">
        <div><div className="k">Cliente</div><div className="v">{capitalizarNombre(cliente ?? '') || 'Cliente'}</div></div>
        <div><div className="k">Fecha</div><div className="v">{fmtDate(cot.created_at)}</div></div>
        <div><div className="k">Vigente hasta</div><div className="v" data-testid="cotizacion-pdf-vigencia">{fechaLarga(cot.vigente_hasta)}</div></div>
      </div>
      <div className="rbody">
        <table>
          <thead><tr><th>Producto</th><th>Cant.</th><th className="nv-num">Precio</th><th className="nv-num">Importe</th></tr></thead>
          <tbody>
            {cot.lineas.map((l) => {
              const p = products.find((x) => x.id === l.product_id)
              return (
                <tr key={l.product_id}>
                  <td>{p?.name ?? l.nombre}</td>
                  <td className="mono">{cantidadVista(p, l.qty)}</td>
                  <td className="mono nv-num">{money(precioVista(p, l.unit_price ?? (l.qty ? l.subtotal / l.qty : 0)))}</td>
                  <td className="mono nv-num">{money(l.subtotal)}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot><tr><td colSpan={3}>Total</td><td className="mono nv-num nv-total" data-testid="cotizacion-pdf-total">{money(cot.total)}</td></tr></tfoot>
        </table>
        <div className="nv-letras">Son: {montoEnLetras(cot.total)}</div>
        <div className="nv-letras">El envío se confirma al hacer tu pedido.</div>
        {cot.notas?.trim() ? <div className="nv-letras" data-testid="cotizacion-pdf-notas">{cot.notas.trim()}</div> : null}
      </div>
      <div className="rfoot">
        <div className="note">{pie ? <>Renovacell · {pie}<br /></> : null}Precios en pesos mexicanos con IVA incluido. Esta cotización no es una venta ni un comprobante fiscal.</div>
        <Icon name="shield" style={{ width: 22, height: 22, color: 'var(--green-deep)' }} />
      </div>
    </div>
  )
}

/** Botón «PDF»: abre directo el cuadro de imprimir del navegador, donde se elige «Guardar como PDF». */
export function BotonCotizacionPDF({ cot, cliente, className = 'btn ghost sm', etiqueta = 'PDF' }: { cot: CotizacionParaPDF; cliente?: string | null; className?: string; etiqueta?: string }) {
  const [imprimiendo, setImprimiendo] = useState(false)
  useEffect(() => {
    if (!imprimiendo) return
    const tituloPrevio = document.title
    const fin = () => { document.title = tituloPrevio; document.body.classList.remove('printing-remision'); window.removeEventListener('afterprint', fin); setImprimiendo(false) }
    const cuadro = requestAnimationFrame(() => requestAnimationFrame(() => {
      document.title = `Cotización ${cot.folio}`
      document.body.classList.add('printing-remision')
      window.addEventListener('afterprint', fin)
      window.print()
    }))
    return () => { cancelAnimationFrame(cuadro); document.title = tituloPrevio; document.body.classList.remove('printing-remision'); window.removeEventListener('afterprint', fin) }
  }, [imprimiendo, cot.folio])
  return (
    <>
      <button type="button" className={className} disabled={imprimiendo} onClick={() => setImprimiendo(true)} title="Imprimir o guardar en PDF" data-testid="cotizacion-pdf-boton">
        <Icon name="download" style={{ width: 13, height: 13 }} /> {etiqueta}
      </button>
      {imprimiendo && createPortal(<div className="remision-print-root"><CotizacionView cot={cot} cliente={cliente} /></div>, document.body)}
    </>
  )
}
