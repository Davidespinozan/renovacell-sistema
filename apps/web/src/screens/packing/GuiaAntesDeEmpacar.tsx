// GUÍA ANTES DE EMPACAR (21 dic 2026, Alberto: «al día de hoy no me deja subir la guía antes de que Blanca le ponga
// preparar… quiero que SOLO a mí me deje subir la guía antes de que se empaque un pedido y que a Blanca le salga que ya
// está cargada la guía»).
// · Almacén (Alberto) —y Dirección— ven «Cargar la guía antes de empacar» en un pedido de paquetería que aún no se empaca.
//   La guía se guarda SIN darle salida ni marcarlo enviado (AsignarModal en modo «antes de empacar»).
// · La auxiliar (Blanca, rol packing) no tiene el botón (el servidor tampoco le deja hacer guías); ve el aviso de que la guía
//   ya está cargada. Al empacarlo, el pedido pasa a «Con guía · falta salida» y se le da salida como siempre.
import React, { useState } from 'react'
import { Icon } from '../../app/icons'
import { useRoleOpcional } from '../../auth/RoleContext'
import { useShipments } from '../../data/hooks/useShipments'
import type { OrderWithItems } from '../../data/hooks/useOrders'
import type { Shipment } from '../../data/types'
import { extrasDe } from '../../data/ops/enviosExtra'
import { AsignarModal, entregaDe, metodoSugerido } from './Cola'
import { enlaceEtiqueta } from '../../data/shipping/etiqueta'

/** La guía del paquete principal ya cargada en un pedido que todavía no se empaca (null si no hay). */
export function guiaAntesDeEmpacar(o: Pick<OrderWithItems, 'id' | 'status'>, envios: readonly Shipment[]): Shipment | null {
  if (['packed', 'shipped', 'delivered', 'fulfilled', 'cancelled'].includes(o.status ?? '')) return null
  const vivos = envios.filter((s) => s.order_id === o.id && (s.paquete ?? 0) === 0 && s.status !== 'cancelado' && !!(s.tracking_number ?? '').trim() && !s.driver_id)
  return vivos.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
}

export function GuiaAntesDeEmpacar({ o, bloqueado = false, onCargar }: {
  o: OrderWithItems
  /** Ventas pidió «no darle salida»: no se hace guía todavía. */
  bloqueado?: boolean
  /** Si la pantalla abre la ventana de la guía por su cuenta (p. ej. cerrar la hoja del celular antes). */
  onCargar?: () => void
}) {
  const sesion = useRoleOpcional()
  const { data: envios } = useShipments()
  const [abierta, setAbierta] = useState(false)
  const [bajando, setBajando] = useState(false)
  const [errImp, setErrImp] = useState<string | null>(null)
  const g = guiaAntesDeEmpacar(o, envios ?? [])
  // La ventana sigue abierta aunque la guía ya esté guardada: ahí está la confirmación y el botón de imprimir.
  const ventana = abierta && <AsignarModal order={o} onClose={() => setAbierta(false)} />
  // IMPRIMIRLA MIENTRAS SE EMPACA (28 dic 2026, David: «que una vez subida la guía Blanca la pueda imprimir»). Quien
  // empaca necesita el papel en la mano, no solo saber que existe. La pestaña se abre en el toque, porque si se abre
  // después de la espera el navegador la bloquea.
  const imprimir = async () => {
    if (bajando) return
    setBajando(true); setErrImp(null)
    const w = window.open('', '_blank')
    const url = await enlaceEtiqueta(g!)
    if (url) { if (w) w.location.href = url; else window.location.href = url }
    else { w?.close(); setErrImp('Esa guía se capturó sin archivo, no hay etiqueta que imprimir. Pídesela a quien la hizo.') }
    setBajando(false)
  }
  if (g) return (
    <>
      <div className="hoy-guia-cargada" data-testid={`guia-cargada-${o.id}`}>
        <Icon name="check" />
        <span><b>La guía ya está cargada</b> · {g.carrier ?? 'Paquetería'} <span className="mono">{g.tracking_number}</span>. Empácalo con esta guía; después solo falta darle salida.</span>
        <button className="btn ghost sm" type="button" disabled={bajando} onClick={() => void imprimir()} data-testid={`guia-imprimir-${o.id}`}>
          <Icon name="download" /> {bajando ? 'Abriendo…' : 'Imprimir guía'}
        </button>
      </div>
      {errImp && <div className="pc-msg" role="alert">{errImp}</div>}
      {ventana}
    </>
  )
  const role = sesion?.role
  if (role !== 'warehouse' && role !== 'admin') return null
  const ent = entregaDe(o)
  if (bloqueado || !ent || metodoSugerido(ent) !== 'paqueteria' || extrasDe(o).length) return null
  return (
    <>
      <div className="hoy-guia-antes">
        <button className="btn ghost sm" type="button" onClick={() => (onCargar ? onCargar() : setAbierta(true))} data-testid={`guia-antes-${o.id}`}>
          <Icon name="truck" /> Cargar la guía antes de empacar
        </button>
      </div>
      {ventana}
    </>
  )
}
