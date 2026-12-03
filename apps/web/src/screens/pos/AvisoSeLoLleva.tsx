// ¿SE LO LLEVA HOY? (3 dic 2026). Una venta a Juan Carlos Gallardo se cobró con «Se lo lleva ahora» (la opción por
// omisión) y en realidad iba por DHL. Si el cliente elegido tiene domicilios guardados, la Caja lo recuerda antes de
// cobrar. Solo avisa: no bloquea la venta de mostrador.
import React, { useEffect, useState } from 'react'
import { listLocationsForCustomer } from '../../data/store/doctorLocationsStore'

export function AvisoSeLoLleva({ customerId, listar = listLocationsForCustomer }: { customerId: string | null | undefined; listar?: typeof listLocationsForCustomer }) {
  const [conDomicilios, setConDomicilios] = useState(false)
  useEffect(() => {
    setConDomicilios(false)
    if (!customerId) return
    let vivo = true
    void Promise.resolve(listar(customerId)).then((l) => { if (vivo) setConDomicilios((l ?? []).some((x) => x.active !== false)) }).catch(() => {})
    return () => { vivo = false }
  }, [customerId, listar])
  if (!customerId || !conDomicilios) return null
  return (
    <div className="sysnote" role="note" style={{ marginTop: 8, fontSize: 12.5 }} data-testid="pos-aviso-se-lo-lleva">
      <span>¿Se lo lleva hoy? Si es envío, elige «Enviar o recoger».</span>
    </div>
  )
}
