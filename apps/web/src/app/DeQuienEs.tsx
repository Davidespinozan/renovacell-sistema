// DE QUIÉN ES (16 dic 2026, Claudia: gasolina de Manuel aparte de la de Roberto). Pone la persona a un gasto que no la tiene.
import React, { useEffect, useState } from 'react'
import { personasDeGasto, ponerDeQuienEs, type PersonaGasto } from '../data/ops/gastosPorSeparado'

export function usePersonasDeGasto(activo: boolean): PersonaGasto[] {
  const [p, setP] = useState<PersonaGasto[]>([])
  useEffect(() => { if (!activo) return; let vivo = true; void personasDeGasto().then((x) => { if (vivo) setP(x) }); return () => { vivo = false } }, [activo])
  return p
}
export function DeQuienEs({ gastoEnvioId, personas, onListo }: { gastoEnvioId: string; personas: PersonaGasto[]; onListo: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return <span className="dq"><select value="" disabled={ocupado || !personas.length} aria-label="¿De quién es?" data-testid="de-quien-es" onChange={async (e) => {
    const v = e.target.value; if (!v) return
    setOcupado(true); setError(null); const r = await ponerDeQuienEs(gastoEnvioId, v); setOcupado(false)
    if (r) setError(r); else onListo()
  }}><option value="">{ocupado ? 'Guardando…' : '¿De quién es?'}</option>{personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>{error && <small role="alert" style={{ color: 'var(--danger)' }}>{error}</small>}</span>
}
