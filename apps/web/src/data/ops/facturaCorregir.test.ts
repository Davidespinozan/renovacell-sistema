// CORREGIR Y VOLVER A TIMBRAR (4 dic 2026, Claudia: «no permite editar para corregir y que se pueda solicitar el timbrado
// de nuevo»; Ethel Berenice Aispuro: venta 30 oct a crédito, pagó el 1 dic, la factura indicaba forma de pago 99).
import { describe, it, expect } from 'vitest'
import { errorPago, explicarFallo, formaDesdeCobros, FORMAS_PAGADO, pagoSugerido, sePuedeCorregir } from './facturaCorregir'
import { armarConceptos, formaDePago, FORMA_99_EN_PUE, comprobante, type Preparado } from '../../../../../supabase/functions/_shared/cfdiConceptos'
import mig from '../../../../../supabase/migrations/20270408820000_factura_corregir_reintentar.sql?raw'

const f16 = { clave_prod_serv: '51182001', clave_unidad: 'H87', objeto_imp: '02', tratamiento_iva: 'gravado', iva_tasa: 0.16, descripcion_fiscal: 'TOXINA', validado: true }
const prep = (over: Partial<Preparado> = {}): Preparado => ({
  doc_id: 'd1', status: 'pendiente',
  receiver: { rfc: 'AIEB800101AB1', razon_social: 'ETHEL BERENICE AISPURO', regimen: '612', cp: '80000', uso_cfdi: 'G03', email_facturacion: 'e@x.mx' },
  order: { id: 'o1', folio: 'S1', status: 'delivered', payment_status: 'paid', total: 2320, shipping_cost: 0, currency: 'MXN' },
  lineas: [{ product_id: 'p1', sku: 'B', nombre: 'Botox', qty: 2, unit_price: 1160, ...f16 }],
  envio: null, cobros: [{ method: 'transferencia', amount: 2320 }],
  emisor: { rfc: 'REN160406PSA', razon_social: 'RENOVACELL', regimen_fiscal: '601', cp: '80020' }, faltantes: [], listo: true, ...over,
})

describe('qué se puede corregir', () => {
  it('solo lo que NO salió al SAT: pendiente o rechazada; nunca timbrada, en proceso, por conciliar ni cancelada', () => {
    expect(sePuedeCorregir('pendiente')).toBe(true)
    expect(sePuedeCorregir('fallido')).toBe(true)
    for (const s of ['timbrado', 'en_proceso', 'incierto', 'cancelado', 'sin_solicitud', null]) expect(sePuedeCorregir(s)).toBe(false)
  })
})

describe('forma de pago desde los cobros reales', () => {
  it('efectivo 01, transferencia 03, cheque 02; tarjeta con tipo anotado: crédito 04, débito 28', () => {
    expect(formaDesdeCobros([{ method: 'efectivo', amount: 100 }]).forma).toBe('01')
    expect(formaDesdeCobros([{ method: 'transferencia', amount: 100 }]).forma).toBe('03')
    expect(formaDesdeCobros([{ method: 'cheque', amount: 100 }]).forma).toBe('02')
    expect(formaDesdeCobros([{ method: 'tarjeta', amount: 100, tarjeta: 'credito' }]).forma).toBe('04')
    expect(formaDesdeCobros([{ method: 'tarjeta', amount: 100, tarjeta: 'debito' }]).forma).toBe('28')
  })
  it('tarjeta sin tipo, pago en línea u «otro»: NO se inventa (y nunca 99): se pide elegir', () => {
    for (const c of [{ method: 'tarjeta', amount: 1 }, { method: 'stripe', amount: 1 }, { method: 'otro', amount: 1 }]) {
      const r = formaDesdeCobros([c]); expect(r.forma).toBeNull(); expect(r.motivo).toMatch(/el[ií]g/i)
    }
    expect(formaDesdeCobros([]).forma).toBeNull()
  })
  it('con varios cobros manda el mayor (igual que al timbrar)', () => {
    const c = [{ method: 'efectivo', amount: 300 }, { method: 'transferencia', amount: 2020 }]
    expect(formaDesdeCobros(c)).toMatchObject({ forma: '03', motivo: expect.stringMatching(/cobro mayor/) })
    const t = formaDePago(c); expect(t.ok && t.forma).toBe('03')
  })
  it('misma respuesta que la Edge cuando la forma es clara', () => {
    for (const c of [{ method: 'efectivo', amount: 1 }, { method: 'transferencia', amount: 1 }, { method: 'tarjeta', amount: 1, tarjeta: 'credito' as const }, { method: 'tarjeta', amount: 1, tarjeta: 'debito' as const }]) {
      const e = formaDePago([c]); expect(e.ok && e.forma).toBe(formaDesdeCobros([c]).forma)
    }
  })
})

describe('regla PUE / PPD', () => {
  it('pedido PAGADO (aunque la venta fue a crédito) → PUE con la forma real de los cobros; 99 no se ofrece', () => {
    const s = pagoSugerido({ pagado: true, forma_pago: null, cobros: [{ method: 'transferencia', amount: 2320 }] })
    expect(s).toMatchObject({ forma: '03', metodo: 'PUE', bloqueado: false })
    expect(FORMAS_PAGADO.map(([k]) => k)).not.toContain('99')
    expect(errorPago(true, '99')).toMatch(/no se ha cobrado/)
    expect(errorPago(true, '')).toMatch(/Elige/)
    expect(errorPago(true, '03')).toBeNull()
  })
  it('una forma guardada en la corrección anterior se respeta; una 99 guardada no', () => {
    expect(pagoSugerido({ pagado: true, forma_pago: '28', cobros: [{ method: 'efectivo', amount: 1 }] }).forma).toBe('28')
    expect(pagoSugerido({ pagado: true, forma_pago: '99', cobros: [{ method: 'efectivo', amount: 1 }] }).forma).toBe('01')
  })
  it('pedido SIN PAGAR → «99 · Por definir» / PPD solo informativo; el timbrado espera el pago', () => {
    const s = pagoSugerido({ pagado: false, forma_pago: null, cobros: [] })
    expect(s).toMatchObject({ forma: '99', metodo: 'PPD', bloqueado: true })
    expect(s.motivo).toMatch(/no está pagado/)
    expect(errorPago(false, '99')).toBeNull()
  })
})

describe('el timbrado usa lo corregido y no sale PUE con 99', () => {
  it('la forma guardada en la solicitud gana sobre la del cobro; la elegida en pantalla gana sobre ambas', () => {
    const a = armarConceptos(prep({ forma_pago: '04', metodo_pago: 'PUE' })); expect(a.ok && a.formaPago).toBe('04')
    const b = armarConceptos(prep({ forma_pago: '04' }), '28'); expect(b.ok && b.formaPago).toBe('28')
    if (a.ok) expect(comprobante({ serie: 'A', folio: '1', provider_date_sent: '2026-12-04T10:00:00', order_number: 'S1' }, prep(), a)).toMatchObject({ PaymentForm: '04', PaymentMethod: 'PUE' })
  })
  it('cobro «otro» (99) en una factura de contado → no se timbra y dice cómo corregirlo (caso Ethel)', () => {
    const a = armarConceptos(prep({ cobros: [{ method: 'otro', amount: 2320 }] }))
    expect(a.ok).toBe(false); if (!a.ok) expect(a.faltantes).toContain(FORMA_99_EN_PUE)
    expect(FORMA_99_EN_PUE).toMatch(/Corregir y volver a timbrar/)
  })
  it('tarjeta con tipo anotado al cobrar ya no pregunta crédito/débito', () => {
    const a = armarConceptos(prep({ cobros: [{ method: 'tarjeta', amount: 2320, tarjeta: 'debito' }] })); expect(a.ok && a.formaPago).toBe('28')
    const b = armarConceptos(prep({ cobros: [{ method: 'tarjeta', amount: 2320 }] })); expect(b.ok).toBe(false)
  })
})

describe('por qué no se timbró, en palabras simples', () => {
  it('reconoce el campo que el SAT rechazó', () => {
    expect(explicarFallo('validacion', 'CFDI40147 - El campo DomicilioFiscalReceptor del receptor debe pertenecer al RFC').campo).toBe('cp')
    expect(explicarFallo('validacion', 'CFDI40157 - La clave del campo RegimenFiscalReceptor debe corresponder con el tipo de persona').campo).toBe('regimen')
    expect(explicarFallo('validacion', 'CFDI40161 - La clave del campo UsoCFDI debe corresponder con el régimen fiscal del receptor').campo).toBe('uso_cfdi')
    expect(explicarFallo('validacion', 'CFDI40145 - El campo Nombre del receptor debe pertenecer al nombre asociado al RFC').campo).toBe('razon_social')
    expect(explicarFallo('validacion', 'CFDI40143 - Este RFC del receptor no existe en la lista de RFC inscritos no cancelados del SAT').campo).toBe('rfc')
    expect(explicarFallo('validacion', 'El campo FormaPago no es válido').campo).toBe('forma_pago')
    expect(explicarFallo('validacion', 'El campo MetodoPago debe ser PPD').campo).toBe('metodo_pago')
  })
  it('credenciales: no es culpa de los datos del cliente; sin mensaje: guía general', () => {
    expect(explicarFallo('configuracion', 'x')).toMatchObject({ campo: 'configuracion', queHacer: expect.stringMatching(/Dirección/) })
    const g = explicarFallo('validacion', ''); expect(g.campo).toBeNull(); expect(g.detalle).toBeNull(); expect(g.queHacer).toMatch(/Constancia/)
  })
})

describe('migración: corregir_solicitud_cfdi', () => {
  it('SECURITY DEFINER, solo Dirección/Facturación, con idempotencia de op', () => {
    expect(mig).toMatch(/create or replace function public\.corregir_solicitud_cfdi\([\s\S]*?security definer set search_path to 'public'/)
    expect(mig).toMatch(/if not \(v_role = any \(array\['admin','billing'\]\)\) then\s+raise exception 'NO_AUTORIZADO/)
    expect(mig).toMatch(/_w3_op_begin\(p_op_id, 'cfdi_actualizado', v_req\)/)
    expect(mig).toMatch(/_w3_op_finish\(p_op_id, 'cfdi_actualizado', v_req, v_res\)/)
    expect(mig).toMatch(/revoke all on function public\.corregir_solicitud_cfdi\(uuid, uuid, jsonb, text, text, text\) from public, anon;/)
  })
  it('rechaza timbrada, en proceso, por conciliar y cancelada; solo pendiente o fallida; no partes', () => {
    for (const x of ["d.status = 'timbrado' then\\s+raise exception 'YA_TIMBRADA", "d.status = 'en_proceso' then\\s+raise exception 'CFDI_EN_PROCESO", "d.status = 'incierto' then\\s+raise exception 'CFDI_INCIERTO", "d.status = 'cancelado' then\\s+raise exception 'CFDI_CANCELADO"]) expect(mig).toMatch(new RegExp(x))
    expect(mig).toMatch(/d\.status not in \('pendiente', 'fallido'\)/)
    expect(mig).toMatch(/d\.parte is not null then\s+raise exception 'FACTURA_EN_PARTES/)
    expect(mig).toMatch(/YA_HAY_OTRA_FACTURA/)
  })
  it('PUE/PPD: pagado → PUE con 01/02/03/04/28 (99 rechazada); sin pagar → forma y método quedan por definir (null)', () => {
    expect(mig).toMatch(/v_pagado := o\.payment_status = 'paid'/)
    expect(mig).toMatch(/if v_forma is null or v_forma = '99' then\s+raise exception 'FORMA_PAGO_REQUERIDA/)
    expect(mig).toMatch(/v_forma <> all \(array\['01','02','03','04','28'\]\)/)
    expect(mig).toMatch(/v_metodo <> 'PUE' then\s+raise exception 'METODO_PAGO_INVALIDO/)
    expect(mig).toMatch(/v_forma := null; v_metodo := null;/)
  })
  it('pendiente se corrige en su lugar; fallida → solicitud NUEVA pendiente y la fallida queda como historia; todo con rastro', () => {
    expect(mig).toMatch(/update public\.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp[\s\S]*forma_pago = v_forma, metodo_pago = v_metodo/)
    expect(mig).toMatch(/insert into public\.fiscal_documents \(id, order_id, kind, status,[\s\S]*?'pendiente'/)
    expect(mig).toMatch(/'solicitud_corregida'/); expect(mig).toMatch(/'fallido', 'fallido', 'corregida'/)
    expect(mig).toMatch(/'antes', jsonb_build_object\(/); expect(mig).toMatch(/'despues', jsonb_build_object\(/)
    expect(mig).toMatch(/perform public\._w3_proyectar\(d\.order_id\)/)
    expect(mig).toMatch(/log_audit\('Factura corregida para volver a timbrar'/)
    // no vuelve a cobrar el límite del mes de la venta (se pidió a tiempo) y no hay un camino nuevo de timbrado
    expect(mig).not.toMatch(/FACTURA_FUERA_DE_MES/)
    expect(mig).not.toMatch(/reclamar_cfdi|registrar_resultado_cfdi/)
  })
  it('cfdi_preparar entrega la forma/método guardados y el tipo de tarjeta de cada cobro; solo funciones', () => {
    expect(mig).toMatch(/'forma_pago', d\.forma_pago, 'metodo_pago', d\.metodo_pago/)
    expect(mig).toMatch(/v_cobros := public\._cfdi_cobros\(d\.order_id\)/)
    expect(mig).toMatch(/substring\(coalesce\(e\.evidence_ref, ''\) from 'tarjeta=\(credito\|debito\)'\)/)
    expect(mig).toMatch(/if d\.status <> 'pendiente' then/)
    expect(mig).toMatch(/if o\.payment_status <> 'paid' then v_falta := v_falta \|\| 'El pedido debe estar pagado\.'/)
    expect(mig).not.toMatch(/alter table|drop /i)
  })
})

describe('aviso: la forma elegida no coincide con el cobro registrado', () => {
  it('avisa (sin bloquear) cuando ningún cobro dice esa forma; no avisa si alguno la dice o si no se sabe', async () => {
    const { avisoFormaDistinta, formasDeCobros } = await import('./facturaCorregir')
    const tarjetas = [{ method: 'tarjeta', amount: 2500, tarjeta: 'credito' as const }, { method: 'efectivo', amount: 100 }]
    expect(formasDeCobros(tarjetas)).toEqual(['04', '01'])
    expect(avisoFormaDistinta('03', tarjetas)).toMatch(/el cobro registrado dice 04 · Tarjeta de crédito \/ 01 · Efectivo[\s\S]*Puedes continuar/)
    expect(avisoFormaDistinta('01', tarjetas)).toBeNull()        // una factura en partes puede ser del cobro menor
    expect(avisoFormaDistinta('03', [{ method: 'otro', amount: 1 }])).toBeNull()
    expect(avisoFormaDistinta('', tarjetas)).toBeNull()
  })
})

describe('migración 20270408830000: vendedores y partes', async () => {
  const m = (await import('../../../../../supabase/migrations/20270408830000_corregir_factura_vendedores_partes.sql?raw')).default
  it('causa de «no pude timbrar»: pedido_fiscalmente_listo deja pasar al vendedor de SU pedido (cfdi_preparar lo llama)', () => {
    expect(m).toMatch(/FUNCTION public\.pedido_fiscalmente_listo\(p_order uuid\)/)
    expect(m).toMatch(/if not \(public\.auth_role\(\) = 'pos' and public\._sec_c1_pos_ve_pedido\(p_order\)\) then\s+perform public\._pf_autorizar\(\);/)
  })
  it('corregir y leer: Dirección/Facturación o el vendedor del documento (_cfdi_vendedor_doc); el rol queda en la bitácora', () => {
    expect(m).toMatch(/if not \(v_role = any \(array\['admin','billing'\]\) or public\._cfdi_vendedor_doc\(p_doc_id\)\) then\s+raise exception 'NO_AUTORIZADO/)
    expect(m).toMatch(/if not \(public\.auth_role\(\) = any \(array\['admin','billing'\]\) or public\._cfdi_vendedor_doc\(p_doc\)\) then/)
    expect(m).toMatch(/'rol', coalesce\(v_role, ''\)/)
    expect(m).toMatch(/FACTURA_EN_GLOBAL/); expect(m).toMatch(/YA_TIMBRADA/); expect(m).toMatch(/CFDI_INCIERTO/); expect(m).toMatch(/CFDI_EN_PROCESO/)
    expect(m).not.toMatch(/raise exception 'FACTURA_EN_PARTES/)
  })
  it('partes: forma 01/02/03/04/28 y PUE; la forma vive SOLO en parte->>forma_pago; pendiente en su lugar, fallida → misma parte nueva', () => {
    expect(m).toMatch(/v_parte := jsonb_set\(d\.parte, '\{forma_pago\}', to_jsonb\(v_forma\), true\)/)
    expect(m).toMatch(/update public\.fiscal_documents set receiver = v_recv, request_fingerprint = v_fp, parte = v_parte where id = d\.id/)
    expect(m).toMatch(/insert into public\.fiscal_documents \(id, order_id, kind, status, request_fingerprint, receiver, total, currency, actor, actor_role, op_id, parte\)\s+values \(v_id, d\.order_id, 'ingreso', 'pendiente', v_fp, v_recv, d\.total/)
    expect(m).toMatch(/_w3_fingerprint\(d\.order_id, v_recv\) \|\| ':p' \|\| v_n/)
    expect(m).toMatch(/PARTE_REEMPLAZADA/); expect(m).toMatch(/YA_CORREGIDA/)
    expect(m).toMatch(/v_errs := public\._cfdi_partes_errores\(d\.order_id\)/)
    expect(m).toMatch(/PEDIDO_SIN_PAGAR: las facturas en partes/)
    // la parte no escribe la columna forma_pago (una sola fuente)
    const partes = m.slice(m.indexOf('-- ── FACTURA EN PARTES'), m.indexOf('-- ── FACTURA COMPLETA'))
    expect(partes).not.toMatch(/forma_pago = v_forma/)
  })
  it('partes_fiscales_pedido muestra la fallida que todavía se puede corregir; solo funciones', () => {
    expect(m).toMatch(/'corregible', f\.status = 'pendiente' or \(f\.status = 'fallido' and public\._cfdi_parte_corregible\(f\.id\)\)/)
    expect(m).toMatch(/and \(f\.status <> 'fallido' or public\._cfdi_parte_corregible\(f\.id\)\)/)
    expect(m).toMatch(/coalesce\(f\.error_code, ''\) <> 'descartada'/)
    expect(m).not.toMatch(/alter table|drop /i)
  })
})

describe('sin folios en Facturama (14 dic · Claudia)', () => {
  it('lo dice claro y no culpa a los datos del cliente', () => {
    const e = explicarFallo('validacion', 'Lo sentimos pero no cuentas con folios suficientes para crear facturas')
    expect(e.titulo).toMatch(/timbres \(folios\)/)
    expect(e.campo).toBe('configuracion')
  })
})
