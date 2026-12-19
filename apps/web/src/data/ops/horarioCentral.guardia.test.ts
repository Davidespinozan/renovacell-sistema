// GUARDIA (18 dic 2026, S330931): la regla «varios envíos a la central comparten horario» vivía en una sola función y las demás
// contestaban «ocupado». Toda función que aparte un horario del chofer debe contemplar la central en su última versión.
// (_entrega_aplicar la recibió por parche en 20270408960000, no como definición completa: aquí solo se revisa si se redefine después.)
import { describe, expect, it } from 'vitest'

const migraciones = import.meta.glob('../../../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const ultima = new Map<string, { archivo: string; cuerpo: string }>()
for (const ruta of Object.keys(migraciones).sort()) {
  for (const m of migraciones[ruta].matchAll(/create or replace function public\.(\w+)\s*\([\s\S]*?\sas (\$\w*\$)([\s\S]*?)\2/gi)) {
    ultima.set(m[1], { archivo: ruta.split('/').pop()!, cuerpo: m[3] })
  }
}
describe('horarios del chofer', () => {
  it('toda función que aparta un horario deja sumarse al que ya va a la central', () => {
    const apartan = [...ultima].filter(([n, f]) => /insert into public\.entrega_horarios/i.test(f.cuerpo) && !(n === '_entrega_aplicar' && f.archivo < '20270408960000'))
    expect(apartan.map(([n]) => n)).toEqual(expect.arrayContaining(['entrega_horario_reprogramar', 'entrega_salida_programar', 'pedido_cambiar_entrega']))
    expect(apartan.filter(([, f]) => !/_entrega_horario_central\(/.test(f.cuerpo)).map(([n]) => n)).toEqual([])
  })
})
