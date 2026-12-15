// COTIZACIÓN COMO ARCHIVO PDF (15 dic 2026, David: «no permite mandarla ahí mismo en conversaciones cuando la estás
// generando… y asegurarnos de que esté bien membretada»). Antes el PDF salía del cuadro de imprimir del navegador:
// no había archivo que mandar por el chat, y según el navegador se colaban la dirección de la página y la fecha.
// Ahora se arma un PDF real con membrete (logo, Renovacell, razón social, RFC, domicilio y teléfono), el mismo para
// descargarlo y para mandarlo por la conversación (WhatsApp o portal).
import { money, fmtDate } from '../lib/format'
import { montoEnLetras } from '../lib/enLetras'
import { capitalizarNombre } from '../lib/nombres'
import { cantidadVista, precioVista } from '../lib/cajas'
import type { CompanySettings } from '../data/store/companyStore'
import type { CotizacionParaPDF } from './CotizacionPDF'

export const LEMA = 'Tecnologías Antiedad'
const VERDE: [number, number, number] = [22, 101, 52]
const VERDE_SUAVE: [number, number, number] = [234, 244, 237]
const TINTA: [number, number, number] = [23, 28, 26]
const GRIS: [number, number, number] = [96, 106, 101]

const fechaLarga = (iso: string) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mazatlan' })

/** Renglones del membrete con lo que Dirección capturó en «Datos de la empresa» (lo vacío no sale). */
export function membrete(e: Partial<CompanySettings>): string[] {
  const fiscal = [e.razon_social?.trim(), e.rfc?.trim() ? `RFC ${e.rfc.trim()}` : ''].filter(Boolean).join(' · ')
  const domicilio = [e.direccion?.trim(), e.cp?.trim() ? `C.P. ${e.cp.trim()}` : '', 'Culiacán, Sinaloa'].filter(Boolean).join(', ')
  const contacto = [e.telefono?.trim() ? `Tel. ${e.telefono.trim()}` : '', 'renovacell.mx'].filter(Boolean).join(' · ')
  return [fiscal, e.direccion?.trim() ? domicilio : '', contacto].filter(Boolean)
}

export const nombreArchivoCotizacion = (cot: Pick<CotizacionParaPDF, 'folio'>, cliente?: string | null) =>
  `Cotizacion ${cot.folio}${cliente ? ' ' + capitalizarNombre(cliente).replace(/[^\p{L}\p{N} ]/gu, '').trim() : ''}.pdf`

async function logoComoDato(url: string): Promise<string | null> {
  try {
    const r = await fetch(url)
    if (!r.ok) return null
    const b = await r.blob()
    return await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => ok(null); fr.readAsDataURL(b) })
  } catch { return null }
}

export async function pdfCotizacion(args: {
  cot: CotizacionParaPDF; cliente?: string | null; products: Array<NonNullable<Parameters<typeof cantidadVista>[0]> & { id: string; name: string }>; empresa: Partial<CompanySettings>; logoUrl: string; atiende?: string | null
}): Promise<File> {
  const { cot, cliente, products, empresa, logoUrl, atiende } = args
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 44

  // ── Membrete ──
  doc.setFillColor(...VERDE); doc.rect(0, 0, W, 6, 'F')
  const logo = await logoComoDato(logoUrl)
  let x = M
  if (logo) { try { doc.addImage(logo, 'PNG', M, 28, 48, 46); x = M + 60 } catch { /* sin logo */ } }
  doc.setTextColor(...TINTA); doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.text('Renovacell', x, 50)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRIS); doc.text(LEMA, x, 64)
  doc.setTextColor(...VERDE); doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('COTIZACIÓN', W - M, 46, { align: 'right' })
  doc.setTextColor(...TINTA); doc.setFontSize(11); doc.text(cot.folio, W - M, 62, { align: 'right' })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS); doc.text(fmtDate(cot.created_at), W - M, 75, { align: 'right' })
  let y = 92
  doc.setFontSize(8.5)
  for (const l of membrete(empresa)) { doc.text(l, M, y); y += 11 }
  doc.setDrawColor(...VERDE); doc.setLineWidth(1.2); doc.line(M, y + 2, W - M, y + 2)
  y += 20

  // ── Para quién ──
  doc.setFillColor(...VERDE_SUAVE); doc.roundedRect(M, y, W - 2 * M, 46, 6, 6, 'F')
  const col = (k: string, v: string, cx: number) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS); doc.text(k.toUpperCase(), cx, y + 17)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...TINTA); doc.text(v, cx, y + 33, { maxWidth: (W - 2 * M) / 3 - 16 })
  }
  const ancho = (W - 2 * M) / 3
  col('Para', capitalizarNombre(cliente ?? '') || 'Cliente', M + 14)
  col('Vigente hasta', fechaLarga(cot.vigente_hasta), M + 14 + ancho)
  col('Le atiende', atiende?.trim() ? capitalizarNombre(atiende) : 'Renovacell', M + 14 + 2 * ancho)
  y += 62

  // ── Productos ──
  autoTable(doc, {
    startY: y, margin: { left: M, right: M },
    head: [['Producto', { content: 'Cantidad', styles: { halign: 'center' } }, { content: 'Precio', styles: { halign: 'right' } }, { content: 'Importe', styles: { halign: 'right' } }]],
    body: cot.lineas.map((l) => {
      const p = products.find((x) => x.id === l.product_id)
      return [p?.name ?? l.nombre ?? '', cantidadVista(p, l.qty), money(precioVista(p, l.unit_price ?? (l.qty ? l.subtotal / l.qty : 0))), money(l.subtotal)]
    }),
    foot: [['', '', { content: 'Total', styles: { halign: 'right' } }, { content: money(cot.total), styles: { halign: 'right' } }]],
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 9.5, textColor: TINTA, cellPadding: { top: 7, bottom: 7, left: 8, right: 8 }, lineColor: [226, 232, 228], lineWidth: { bottom: 0.6 } },
    headStyles: { fillColor: VERDE, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    footStyles: { fontStyle: 'bold', fontSize: 11, textColor: TINTA, fillColor: VERDE_SUAVE },
    columnStyles: { 0: { cellWidth: 'auto' }, 1: { halign: 'center', cellWidth: 80 }, 2: { halign: 'right', cellWidth: 90 }, 3: { halign: 'right', cellWidth: 95 } },
  })
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS)
  const parrafo = (t: string) => { const ls = doc.splitTextToSize(t, W - 2 * M) as string[]; doc.text(ls, M, y); y += ls.length * 12 + 4 }
  parrafo(`Son: ${montoEnLetras(cot.total)}`)
  parrafo('El envío se confirma al hacer tu pedido.')
  if (cot.notas?.trim()) { doc.setTextColor(...TINTA); parrafo(`Nota: ${cot.notas.trim()}`) }

  // ── Pie ──
  doc.setDrawColor(226, 232, 228); doc.setLineWidth(0.6); doc.line(M, H - 58, W - M, H - 58)
  doc.setFontSize(8); doc.setTextColor(...GRIS)
  doc.text('Precios en pesos mexicanos con IVA incluido. Esta cotización no es una venta ni un comprobante fiscal.', M, H - 44)
  doc.text(`Renovacell · ${cot.folio}`, W - M, H - 30, { align: 'right' })
  doc.setFillColor(...VERDE); doc.rect(0, H - 6, W, 6, 'F')

  const blob = doc.output('blob')
  return new File([blob], nombreArchivoCotizacion(cot, cliente), { type: 'application/pdf' })
}

/** Descarga el archivo en el equipo (el mismo que se manda por el chat). */
export function descargarArchivo(f: File): void {
  const url = URL.createObjectURL(f)
  const a = document.createElement('a'); a.href = url; a.download = f.name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
