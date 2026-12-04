// PRIMER AVISO = LA GUÍA (4 dic 2026, Toño): por WhatsApp ya no sale «recibimos su pedido» ni «confirmamos su pago»; el primer
// mensaje es el de la guía con lo que compró, el total y el enlace de rastreo. Quien recoge no recibe «va en camino».
import { describe, it, expect } from 'vitest'
import migracion from '../../../../../supabase/migrations/20270408700000_aviso_primero_guia.sql?raw'
import { payloadMeta, EJEMPLO_PLANTILLA } from '../../../../../supabase/functions/_shared/plantillasMeta'

describe('aviso por WhatsApp: primero la guía', () => {
  it('recibido y pago ya no se encolan por WhatsApp; recoger en sucursal tampoco', () => {
    expect(migracion).toContain("if new.plantilla in ('pedido_recibido', 'pago_recibido') then return new; end if;")
    expect(migracion).toContain("if new.plantilla = 'pedido_enviado' and coalesce(new.payload ->> 'metodo', '') = 'recoge' then return new; end if;")
  })
  it('con guía DHL/Estafeta y la plantilla aprobada sale la nueva con compra, total y rastreo; si no, la de siempre', () => {
    expect(migracion).toMatch(/when v_paq ~\* 'dhl' then 'https:\/\/www\.dhl\.com\/mx-es\/home\/rastreo\.html\?tracking-id=' \|\| v_guia/)
    expect(migracion).toMatch(/when v_paq ~\* 'estafeta' then 'https:\/\/www\.estafeta\.com\/Herramientas\/Rastreo\?guias=' \|\| v_guia/)
    expect(migracion).toMatch(/v_link is not null\s+and exists \(select 1 from public\.cc_wa_plantillas where nombre = 'aviso_pedido_guia' and activa\)/)
    expect(migracion).toMatch(/when 'aviso_pedido_guia' then array\[v_nom, [^\n]+v_envio,/)
    expect(migracion).toMatch(/'\\s\*\\\(T1\\\)'/)   // al cliente no se le dice «(T1)»
  })
  it('la plantilla: UTILITY, 6 datos en orden, sin empezar ni terminar en variable; se sincroniza con Meta sola', () => {
    const m = migracion.match(/\('aviso_pedido_guia', 'Pedido en camino con guía', 'UTILITY',\s*'([^']+)',\s*array\[([^\]]+)\]/)!
    expect(m).toBeTruthy()
    expect([...m[1].matchAll(/\{\{(\d)\}\}/g)].map((x) => x[1])).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(m[1]).not.toMatch(/^\{\{|\}\}$/)
    expect(m[2]).toBe("'cliente', 'folio', 'envio', 'mensaje', 'total', 'enlace'")
    expect(migracion).toContain("cron.schedule('renovacell-wa-plantillas-sync', '*/30 * * * *'")
    expect(migracion).not.toMatch(/alter table/i)
  })
  it('Meta revisa con ejemplos que se parecen a lo que sale', () => {
    const p = payloadMeta({ nombre: 'aviso_pedido_guia', categoria: 'UTILITY', cuerpo: 'Hola {{1}} … {{6}} fin', variables: ['cliente', 'folio', 'envio', 'mensaje', 'total', 'enlace'], botones: [] })
    const ej = ((p.components as Array<{ example?: { body_text: string[][] } }>)[0].example!.body_text[0])
    expect(ej[3]).toBe(EJEMPLO_PLANTILLA.aviso_pedido_guia.mensaje)
    expect(ej[5]).toMatch(/^https:\/\/www\.dhl\.com/)
  })
})
