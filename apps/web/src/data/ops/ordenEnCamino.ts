// EN CAMINO CON ORDEN (18 dic 2026, Alberto: «En camino le falta MUCHO orden»). Con los datos reales: 13 paquetes, todos
// por paquetería, ninguno con salida registrada (la fecha que había era la de la guía) y 3 que ya debieron llegar
// revueltos entre los demás porque se agrupaba por paquetería. Ahora se agrupa por CUÁNDO DEBE LLEGAR: primero lo que
// ya debió llegar, luego hoy, mañana y los días siguientes; la paquetería queda en los botones y en cada renglón.
import { diaNegocio, diasEntre, sumarDias, type Dia } from '../periodo'
import { entregaDelPedido } from './entrega'
import { tituloDia } from './entregados'

type EnvioMin = { estimated_delivery_at?: string | null; dispatched_at?: string | null; created_at?: string | null } | null | undefined

/** Día en que debe llegar: lo que estimó la paquetería; si no, lo que se le prometió al cliente. */
export function llegadaDe(order: { shipping_meta?: unknown }, envio: EnvioMin): Dia | null {
  const est = envio?.estimated_delivery_at
  if (est) return diaNegocio(est)
  const hasta = entregaDelPedido(order.shipping_meta)?.llega_hasta
  return hasta ? hasta.slice(0, 10) : null
}

/** Día en que salió; si no se registró la salida, el día en que se hizo la guía (y se dice así). */
export function salidaDe(envio: EnvioMin): { dia: Dia | null; esGuia: boolean } {
  if (envio?.dispatched_at) return { dia: diaNegocio(envio.dispatched_at), esGuia: false }
  return { dia: envio?.created_at ? diaNegocio(envio.created_at) : null, esGuia: true }
}

export interface GrupoLlegada<T> { clave: string; titulo: string; tarde: boolean; filas: T[] }
/** «Ya debió llegar» → «Llega hoy · …» → «Llega mañana · …» → «Llega lunes 22 dic» → «Sin fecha estimada».
 *  Dentro de cada grupo, lo que salió (o se hizo la guía) hace más tiempo va primero. */
export function porDiaDeLlegada<T>(filas: T[], llegada: (x: T) => Dia | null, salida: (x: T) => string, hoy: Dia): Array<GrupoLlegada<T>> {
  const m = new Map<string, GrupoLlegada<T>>()
  for (const x of [...filas].sort((a, b) => salida(a).localeCompare(salida(b)))) {
    const d = llegada(x)
    const clave = d == null ? '9' : d < hoy ? '0' : `1${d}`
    const titulo = clave === '0' ? 'Ya debió llegar' : clave === '9' ? 'Sin fecha estimada de llegada'
      : d === hoy ? `Llega hoy · ${tituloDia(d, hoy).replace(/^Hoy · /, '')}` : d === sumarDias(hoy, 1) ? `Llega mañana · ${tituloDia(d!, hoy).toLowerCase()}` : `Llega el ${tituloDia(d!, hoy).toLowerCase()}`
    const g = m.get(clave) ?? { clave, titulo, tarde: clave === '0', filas: [] }
    g.filas.push(x)
    m.set(clave, g)
  }
  return [...m.values()].sort((a, b) => a.clave.localeCompare(b.clave))
}

/** «3 días tarde» / «1 día tarde». */
export const diasTarde = (llegada: Dia | null, hoy: Dia): number => (llegada && llegada < hoy ? diasEntre(llegada, hoy) : 0)
