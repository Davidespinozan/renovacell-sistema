// PRECIO PÚBLICO (14 dic 2026, Claudia) · en «Datos del cliente»: qué precios se le cobran. «Normal» = el general con
// mayoreo y promociones; «Precio público» = el de Catálogo → Precios, tal cual. Solo Dirección lo cambia.
import { useEffect, useState } from 'react'
import { LISTA_PUBLICO, asignarListaCliente, listaDelCliente } from '../data/store/pricingStore'
import { toast } from './Toast'
import { avisar } from './dialogos'

type Cliente = { listaDe: typeof listaDelCliente; asignar: typeof asignarListaCliente }
const porDefecto: Cliente = { listaDe: listaDelCliente, asignar: asignarListaCliente }

export function PrecioClienteEditor({ customerId, dir, cliente = porDefecto }: { customerId: string; dir: boolean; cliente?: Cliente }) {
  const [lista, setLista] = useState<string | null | undefined>(undefined)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => { let vivo = true; void cliente.listaDe({ customerId }).then((l) => { if (vivo) setLista(l) }); return () => { vivo = false } }, [customerId, cliente])
  const publico = lista === LISTA_PUBLICO
  const cambiar = async (v: boolean) => {
    setOcupado(true); const r = await cliente.asignar(customerId, v ? LISTA_PUBLICO : null); setOcupado(false)
    if (!r.ok) { void avisar(r.error ?? 'No se pudo cambiar.'); return }
    setLista(v ? LISTA_PUBLICO : null)
    toast(v ? 'Este cliente ya compra a precio público' : 'Este cliente vuelve a precios normales')
  }
  return (
    <div className="grid" style={{ gap: 10 }} data-testid="c360-precios">
      <div className="ms" style={{ color: 'var(--ink-3)' }}>«Normal» es el precio general, con medio mayoreo, mayoreo y promociones. «Precio público» cobra el precio público de cada producto (Catálogo → Precios) tal cual; si un producto no lo tiene, se cobra el normal.</div>
      <div className="seg" role="group" aria-label="Precios del cliente">
        <button type="button" className={!publico ? 'active' : undefined} disabled={!dir || ocupado || lista === undefined} onClick={() => publico && void cambiar(false)} data-testid="c360-precio-normal">Normal</button>
        <button type="button" className={publico ? 'active' : undefined} disabled={!dir || ocupado || lista === undefined} onClick={() => !publico && void cambiar(true)} data-testid="c360-precio-publico">Precio público</button>
      </div>
      {!dir && <div className="ms" style={{ color: 'var(--ink-3)' }}>Lo cambia Dirección.</div>}
    </div>
  )
}
