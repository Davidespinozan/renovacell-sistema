// CÓDIGO POSTAL → ESTADO Y CIUDAD (21 dic 2026, Claudia: «cuando se pone el C.P. el sistema debe poner por default el
// estado y la ciudad; si lo pone una, es más margen de error»). Catálogo de Correos de México en la base (cp_buscar).
import React, { useEffect, useRef, useState } from 'react'
import { hasSupabase, supabase } from '../../lib/supabase'

export interface DatosCP { cp: string; estado: string; municipio: string; ciudad: string; colonias: string[] }
type Buscar = (cp: string) => Promise<DatosCP | null>

const cache = new Map<string, DatosCP | null>()
export const buscarCP: Buscar = async (cp) => {
  const c = cp.trim()
  if (!/^\d{5}$/.test(c) || !hasSupabase) return null
  if (cache.has(c)) return cache.get(c) ?? null
  const { data, error } = await supabase.rpc('cp_buscar' as never, { p_cp: c } as never)
  if (error) return null
  const d = (data as DatosCP | null) ?? null
  cache.set(c, d)
  return d
}

/** Los datos del CP en cuanto tiene 5 dígitos (null mientras no, o si no existe). `noExiste` = 5 dígitos sin resultado. */
export function useCodigoPostal(cp: string | null | undefined, buscar: Buscar = buscarCP): { datos: DatosCP | null; noExiste: boolean } {
  const [r, setR] = useState<{ cp: string; datos: DatosCP | null } | null>(null)
  const c = (cp ?? '').trim()
  useEffect(() => {
    if (!/^\d{5}$/.test(c)) return
    let vivo = true
    void buscar(c).then((d) => { if (vivo) setR({ cp: c, datos: d }) })
    return () => { vivo = false }
  }, [c, buscar])
  if (!r || r.cp !== c) return { datos: null, noExiste: false }
  return { datos: r.datos, noExiste: hasSupabase && r.datos == null }
}

/** Al escribir un CP nuevo, estado y ciudad se ponen solos (se pueden corregir a mano). */
export function autollenar<T extends { city?: string | null; state?: string | null }>(f: T, d: DatosCP): T {
  return { ...f, city: d.ciudad, state: d.estado }
}

/** En un formulario: cuando el usuario escribe un CP DISTINTO al que traía, se llama `aplicar` con sus datos (estado,
 *  ciudad, colonias). Al abrir un domicilio ya guardado no se toca nada. */
export function useAutollenarCP(cp: string | null | undefined, aplicar: (d: DatosCP) => void, buscar: Buscar = buscarCP) {
  const r = useCodigoPostal(cp, buscar)
  const inicial = useRef((cp ?? '').trim())
  const fn = useRef(aplicar)
  fn.current = aplicar
  useEffect(() => {
    if (r.datos && r.datos.cp !== inicial.current) { inicial.current = r.datos.cp; fn.current(r.datos) }
  }, [r.datos])
  return r
}

/** Debajo del C.P.: «Culiacán, Sinaloa» o el aviso de que no existe. */
export function PistaCP({ datos, noExiste }: { datos: DatosCP | null; noExiste: boolean }) {
  if (datos) return React.createElement('div', { style: { fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }, 'data-testid': 'cp-pista' }, `${datos.ciudad}, ${datos.estado}`)
  if (noExiste) return React.createElement('div', { style: { fontSize: 11.5, color: 'var(--warn)', marginTop: 4 }, 'data-testid': 'cp-no-existe' }, 'Ese C.P. no aparece en el catálogo de Correos; revísalo.')
  return null
}

/** Para formularios que se abren y cierran: se monta con el formulario (así un domicilio guardado no se toca) y pone
 *  debajo del C.P. la pista y la lista de colonias (`<datalist id={listaId}>`). */
export function AutollenarCP({ cp, aplicar, listaId }: { cp: string; aplicar: (d: DatosCP) => void; listaId: string }) {
  const r = useAutollenarCP(cp, aplicar)
  return React.createElement(React.Fragment, null,
    React.createElement(PistaCP, r),
    r.datos ? React.createElement('datalist', { id: listaId }, r.datos.colonias.map((c) => React.createElement('option', { key: c, value: c }))) : null)
}
