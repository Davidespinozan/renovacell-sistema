// LINK DE PAGO POR WHATSAPP (4 dic 2026, Claudia: «¿por qué medio les llegan las ligas de pago?»): antes solo correo
// (y WhatsApp únicamente con conversación abierta). Ahora sale también por la plantilla aviso_link_pago.
import { describe, it, expect } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408780000_link_pago_whatsapp.sql?raw'
import meta from '../../../../../supabase/functions/_shared/plantillasMeta.ts?raw'

describe('link de pago por WhatsApp', () => {
  it('plantilla UTILITY con variables conocidas por Meta y ejemplo de link de BanBajío', () => {
    expect(mig).toMatch(/\('aviso_link_pago', 'Link de pago con tarjeta', 'UTILITY',/)
    expect(mig).toMatch(/array\['cliente', 'folio', 'total', 'enlace'\]/)
    expect(meta).toMatch(/aviso_link_pago: \{ total: '\$4,250\.00', enlace: 'https:\/\/ebc2\.cybersource\.com/)
    expect(mig).toMatch(/_wa_plantillas_llamar\('\{"accion":"enviar","nombre":"aviso_link_pago"\}'::jsonb\)/)
  })
  it('el correo link_pago tiene espejo por WhatsApp con folio, monto y URL', () => {
    expect(mig).toMatch(/when 'link_pago' then 'aviso_link_pago' end;/)
    expect(mig).toMatch(/when 'aviso_link_pago' then array\[v_nom, coalesce\(\(select o\.external_ref[\s\S]*?new\.payload ->> 'monto'[\s\S]*?new\.payload ->> 'url'\]/)
  })
  it('con la plantilla activa ya no se manda el texto libre a la conversación (no duplicar)', () => {
    expect(mig).toMatch(/if v_conv is not null and not exists \(select 1 from public\.cc_wa_plantillas where nombre = 'aviso_link_pago' and activa\) then/)
    expect(mig).not.toMatch(/alter table|drop /i)
  })
})
