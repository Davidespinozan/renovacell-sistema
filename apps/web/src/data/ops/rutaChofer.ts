// CHOFER · MENOS PASOS PARA REGISTRAR (27 nov 2026, «sistema sencillo por rol»): hasta hoy el chofer confirmaba su carga
// pedido por pedido (6 pedidos = 6 toques antes de poder entregar el primero), escribía SIEMPRE el nombre de quien
// recibe y «Ir a la entrega» lo dejaba en lo alto de toda la lista. Aquí vive la lógica pura de los tres atajos; las
// reglas no cambian: cada pedido sigue confirmándose con el mismo comando y un problema se reporta en SU pedido.

/** Envíos que Almacén ya le entregó al chofer y él todavía no confirma. */
export const cargaPorConfirmar = <T extends { status?: string | null }>(envios: T[]): T[] => envios.filter((s) => s.status === 'despachado')

export interface ResultadoCarga { folio: string; ok: boolean; error?: string | null }

/** Lo que se le dice al chofer después de confirmar varios pedidos: nunca «todo bien» si alguno no quedó. */
export function resumenCarga(rs: ResultadoCarga[]): { ok: boolean; texto: string } {
  if (rs.length === 0) return { ok: true, texto: 'No hay carga por confirmar.' }
  const mal = rs.filter((r) => !r.ok)
  const bien = rs.length - mal.length
  if (mal.length === 0) return { ok: true, texto: `Carga recibida: ${bien} pedido${bien === 1 ? '' : 's'}.` }
  return { ok: false, texto: `Se confirmaron ${bien} de ${rs.length}. No quedó: ${mal.map((m) => m.folio).join(', ')}. ${mal[0].error ?? 'Intenta de nuevo.'}` }
}

/** Confirma toda la carga, pedido por pedido. No se detiene en el primer fallo: cada pedido responde por sí mismo. */
export async function confirmarTodaLaCarga(
  envios: Array<{ id: string; folio: string }>, quien: string,
  confirmar: (id: string, quien: string, folio: string) => Promise<{ ok: boolean; error?: string }>,
): Promise<{ ok: boolean; texto: string }> {
  const rs: ResultadoCarga[] = []
  for (const e of envios) {
    const r = await confirmar(e.id, quien, e.folio)
    rs.push({ folio: e.folio, ok: r.ok, error: r.ok ? null : r.error })
  }
  return resumenCarga(rs)
}

/** Nombre que el chofer puede TOCAR en vez de escribir. Un nombre genérico no se sugiere: se escribe el real. */
export function nombreSugerido(nombre: string | null | undefined): string | null {
  const n = (nombre ?? '').trim()
  return n.length >= 3 && !/^(cliente|mostrador|p[uú]blico( en)? general)$/i.test(n) ? n : null
}

// Parada a la que el chofer quiere llegar desde Inicio. «Mi ruta» la toma UNA vez al abrir y baja hasta ella.
let paradaPedida: string | null = null
export const pedirParada = (shipmentId: string): void => { paradaPedida = shipmentId }
export const tomarParada = (): string | null => { const p = paradaPedida; paradaPedida = null; return p }

// ── LA RUTA COMO HORARIOS (19 dic 2026, Alberto: «la pantalla del chofer está bien enredosa, no te muestra bien los
// horarios… abajo que sea como se ven los horarios y al dar click que salga la firma, entregar y fallar, con la info y las
// notas») ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Cuándo toca la parada: el horario reservado (día y media hora) o, sin horario, el día prometido. */
export interface HoraParada { dia: string | null; inicio: string | null; fin: string | null }
type EntregaHora = { horario?: { fecha?: string | null; inicio?: string | null; fin?: string | null } | null; llega_desde?: string | null } | null | undefined

export function horaDeParada(entrega: EntregaHora, estimada?: string | null, diaDe: (iso: string) => string = (x) => x.slice(0, 10)): HoraParada {
  const h = entrega?.horario
  if (h?.fecha) return { dia: h.fecha, inicio: h.inicio ?? null, fin: h.fin ?? null }
  const dia = entrega?.llega_desde || (estimada ? diaDe(estimada) : null)
  return { dia: dia ? dia.slice(0, 10) : null, inicio: null, fin: null }
}

/** Orden de la ruta: por día y hora (lo atrasado primero, sin hora al final de su día, sin fecha al final de todo);
 *  a la misma hora, el orden que el chofer ya tenía guardado y luego el de llegada. */
export function ordenarParadas<T>(paradas: T[], hora: (x: T) => HoraParada, id: (x: T) => string, rutaGuardada: string[] = []): T[] {
  const pos = (x: T) => { const i = rutaGuardada.indexOf(id(x)); return i < 0 ? Number.MAX_SAFE_INTEGER : i }
  const llegada = new Map(paradas.map((x, i) => [x, i]))
  return [...paradas].sort((a, b) => {
    const ha = hora(a), hb = hora(b)
    return (ha.dia ?? '9999').localeCompare(hb.dia ?? '9999') || (ha.inicio ?? '99').localeCompare(hb.inicio ?? '99') || pos(a) - pos(b) || (llegada.get(a)! - llegada.get(b)!)
  })
}

export interface GrupoParadas<T> { clave: string; dia: string | null; tarde: boolean; paradas: Array<{ parada: T; hora: HoraParada }> }
/** Grupos para la lista: «Atrasadas» (día ya pasado), cada día desde hoy, y «Sin fecha». Ya ordenados. */
export function agruparParadas<T>(paradas: T[], hora: (x: T) => HoraParada, id: (x: T) => string, hoy: string, rutaGuardada: string[] = []): Array<GrupoParadas<T>> {
  const grupos: Array<GrupoParadas<T>> = []
  for (const p of ordenarParadas(paradas, hora, id, rutaGuardada)) {
    const h = hora(p)
    const clave = h.dia == null ? 'sin-fecha' : h.dia < hoy ? 'atrasadas' : h.dia
    let g = grupos.find((x) => x.clave === clave)
    if (!g) { g = { clave, dia: clave === 'atrasadas' || clave === 'sin-fecha' ? null : clave, tarde: clave === 'atrasadas', paradas: [] }; grupos.push(g) }
    g.paradas.push({ parada: p, hora: h })
  }
  return grupos
}
