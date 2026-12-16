// Lector de guías en PDF (4 dic 2026). Datos de prueba inventados (sin datos de clientes reales).
import { describe, it, expect } from 'vitest'
import { nombreEnGuia, md5, textoDeContenido, datosDeGuia } from './leerGuiaPdf'

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const enc = (s: string) => new TextEncoder().encode(s)

describe('md5 (para abrir los PDF cifrados de Estafeta)', () => {
  it('vectores del RFC 1321', () => {
    expect(hex(md5(enc('')))).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(hex(md5(enc('abc')))).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(hex(md5(enc('12345678901234567890123456789012345678901234567890123456789012345678901234567890')))).toBe('57edf4a22be3c955ac49da2e2107b67a')
  })
})

describe('texto de un flujo de contenido', () => {
  it('Tj, TJ, hexadecimales y escapes', () => {
    expect(textoDeContenido('BT /F1 9 Tf (WAYBILL 12 3456 7890)Tj ET BT [(Hola) -200 (mundo)]TJ ET <41424344>Tj (a\\(b\\)c)Tj')).toEqual(['WAYBILL 12 3456 7890', 'Holamundo', 'ABCD', 'a(b)c'])
  })
})

describe('datos de la guía', () => {
  it('DHL (MyDHL, también las hechas en T1): guía de 10 dígitos, servicio, peso y C.P. destino', () => {
    const t = ['EXPRESS DOMESTIC', '2026-11-24 MyDHL API 1.0 / *GLS certified label*', 'From :', 'RENOVACELL', '80197 Culiacán Mexico Sinaloa', 'MEXICO', 'Origin:', 'CUL',
      'To :', 'Dra. Prueba', 'Calle Falsa 123', '64000 Monterrey Mexico Nuevo Leon', 'MEXICO', 'Contact:', 'MX-NLE-MTY', '2.0 kg', '1/1', 'WAYBILL 12 3456 7890', '(J) JD01 4600 0000 0000 0000'].join('\n')
    expect(datosDeGuia(t)).toEqual({ paqueteria: 'DHL', guia: '1234567890', servicio: 'EXPRESS DOMESTIC', pesoKg: 2, cpDestino: '64000', fecha: '2026-11-24' })
  })
  it('Estafeta: código de rastreo de 10 dígitos, día siguiente y C.P. del destinatario (no el del remitente)', () => {
    const t = ['AV. JOSE VASCONCELOS NO. 105, PISO 4', 'COSMETICOS RED FRIA', 'RENOVACELL', 'CP:80197 SIN', 'DRA. PRUEBA', 'CP:36700 GUA', 'Dia Sig.', '1.0 KG', 'Código de Rastreo: 1234567890', 'Vigencia de guía: 30/11/2026'].join('\n')
    expect(datosDeGuia(t)).toEqual({ paqueteria: 'Estafeta', guia: '1234567890', servicio: 'Día siguiente', pesoKg: 1, cpDestino: '36700', fecha: null })
  })
  it('un PDF que no es guía no inventa nada', () => {
    expect(datosDeGuia('Factura 123\nTotal $500')).toBeNull()
  })
  it('nombreEnGuia: revisa a nombre de quién va la etiqueta (16 dic, Toño)', () => {
    const est = 'RENOVACEL SA DE CV\nREMITENTE PRUEBA\n* * *\nMario Lopez\n100 Centro'
    expect(nombreEnGuia(est, 'ANA RUIZ')).toBe(false)
    expect(nombreEnGuia(est, 'MARIO LOPEZ')).toBe(true)
    expect(nombreEnGuia('Receiver :\nLucía Pérez Gómez\nCalle', 'Lucia Perez Gomez')).toBe(true)
    expect(nombreEnGuia('To :\nLAURA SOFIA DIAZ MORA', 'Nombres: Laura Sofía Díaz Mora / Pedro Ríos Vega')).toBe(true)
  })
})
