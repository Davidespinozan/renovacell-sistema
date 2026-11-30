// PEDIDOS RECIENTES (30 nov 2026, Toño) · la IA no vuelve a preguntar producto/piezas/entrega de un pedido ya capturado, y no
// le contesta a la bienvenida automática del consultorio que responde a nuestro aviso. Fixtures = textos reales del 30 nov.
import { describe, it, expect } from 'vitest'
import { frenoBot } from '../../../../../supabase/functions/_shared/ia/antibot'
import { textoPedidosRecientes } from '../../../../../supabase/functions/_shared/ia/orquestador'
import { respuestaSeguraCanal } from '../../../../../supabase/functions/_shared/ia/validacion'

const ALEJANDRA = 'Gracias por comunicarte con Alejandra Cuevas. Por favor, haznos saber cómo podemos ayudarte.'
const JACQUIE = 'Buen día! Gracias por comunicarte con nosotras 😊  Te atiende el equipo de la *Dra Jacquie Mejía - Medicina Estética*, por favor indícanos tu nombre completo y qué servicio te interesa:'

describe('IA · pedidos recientes y bienvenidas automáticas', () => {
  it('las bienvenidas automáticas de consultorio no se contestan (freno antes de llamar al modelo)', () => {
    expect(frenoBot([], ALEJANDRA)).toBe('automatico')
    expect(frenoBot([], JACQUIE)).toBe('automatico')
    expect(frenoBot([], 'Hola buen día !! 10 frascos de nabota de 100, por favor')).toBeNull()   // una persona real sí se contesta
  })
  it('el bloque del prompt trae el pedido y la regla de no volver a preguntar', () => {
    const t = textoPedidosRecientes([{ folio: 'S833814', creado: '2026-11-30 13:17', productos: 'NABOTA 100 UI × 10', entrega: 'Envío por DHL', destino: 'Cortázar, Guanajuato', pagado: true, estado: 'pagado, en preparación', vendedor: 'Alejandra Cázarez' }])
    expect(t).toContain('S833814'); expect(t).toContain('NABOTA 100 UI × 10'); expect(t).toContain('Cortázar, Guanajuato'); expect(t).toContain('pagado')
    expect(t).toMatch(/NO le preguntes qué producto, cuántas piezas, a qué ciudad/)
  })
  it('con pedido reciente el respaldo de canal no pregunta piezas ni ciudad', () => {
    const r = respuestaSeguraCanal('pedido_sin_evidencia', { limiteClinico: false, evidencia: ['PEDIDO_RECIENTE_EVIDENCE'], textoLimiteClinico: 'x', textoGenerico: 'y', asesor: 'Alejandra' })
    expect(r).toBe('Su pedido ya quedó registrado y Alejandra le da seguimiento por aquí. ¿Necesita algo adicional?')
    expect(respuestaSeguraCanal('pedido_sin_evidencia', { limiteClinico: false, evidencia: [], textoLimiteClinico: 'x', textoGenerico: 'y' })).toMatch(/piezas/)
  })
})
