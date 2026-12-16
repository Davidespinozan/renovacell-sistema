// Edge Function (se despliega con --no-verify-jwt; valida ella misma): AUTOFACTURA POR QR.
//
// El recibo y la remisión llevan un QR con el enlace de ESA compra. El cliente lo abre sin sesión y captura sus datos
// fiscales. El portal del doctor usa la misma llave (la pide con su sesión) para facturar sin salir de su cuenta.
//
// EL CLIENTE SE TIMBRA SU FACTURA (16 dic 2026, dueño: «no nomás pedir factura, se tiene que poder autofacturar»): si la
// compra ya está pagada y todo está completo, la factura se timbra EN ESE MOMENTO (`autotimbrar`, el mismo camino seguro
// del personal). Si falta algo (el pago, una clave del SAT, el tipo de tarjeta) queda PEDIDA como antes; lo que espera el
// pago se timbra solo con el barrido de cada 10 minutos. `AUTOFACTURA_TIMBRAR=off` vuelve a «solo pedir» sin desplegar.
//
// Acciones:
//   enlaces    — con sesión del personal. Devuelve el enlace de las compras que ESA persona ya puede ver (lo decide la
//                base con su JWT). Lo usan el recibo y la remisión para pintar el QR.
//   ver        — sin sesión, con la llave del enlace. Folio, fecha, total, fecha límite y en qué va la factura.
//   solicitar  — sin sesión, con la llave del enlace. Registra la solicitud con los datos fiscales (misma orden
//                `solicitar_cfdi` que usa el personal: aplica la regla del mes y la de la factura global) y la timbra
//                si ya se puede.
//   timbrar    — sin sesión, con la llave del enlace. Timbra la solicitud que ya estaba pedida (p. ej. la que esperaba
//                el pago, o la que necesita saber si la tarjeta fue de crédito o débito).
//   (barrido)  — solo el cron (x-cron-secret): timbra lo que el cliente dejó pedido y ya quedó pagado.
//   descargar  — sin sesión, con la llave del enlace Y el RFC de la factura. Entrega el PDF o el XML de una factura
//                YA timbrada (misma lectura a Facturama que la descarga del personal). Solo lectura.
//
// La llave es un HMAC del pedido con un secreto del servidor: no se guarda y no se puede fabricar. Viaja solo en el
// cuerpo (nunca en la URL de esta función). Lo público tiene límite por IP y techo global.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { conCors } from '../_shared/cors.ts'
import { resolverQuien, esSesionDeUsuario } from '../_shared/quien.ts'
import { limitarTodas, respuestaLimite, sujetoPublico, sujetoUid } from '../_shared/limite.ts'
import {
  correoEnmascarado, diaNegocio, enlaceFactura, estadoAutofactura, faltaEnReceptor, fechaLimite, limpiarReceptor, llaveDePedido,
  llaveValida, mensajeDeError, MENSAJE_ESTADO, rfcIgual, URL_SISTEMA,
} from '../_shared/autofactura.ts'
import { formatoValido, mimeDe, nombreArchivo, puedeDescargar } from '../cfdi-download/rules.ts'
import { resolverFacturama } from '../_shared/facturama.ts'
import type { DepsPAC } from '../_shared/pac.ts'
import { autotimbrar, barrer, esTarjeta, mensajeAuto, type Auto, type DepsAuto } from '../_shared/autotimbrado.ts'

const cors = { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NO_EXISTE = { error: 'enlace', message: 'Este enlace no es válido. Revisa que el código de tu recibo se haya leído completo.' }

async function iguales(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false
  const h = async (t: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))
  const [x, y] = await Promise.all([h(a), h(b)])
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]
  return d === 0
}

Deno.serve(conCors(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'método no permitido' })
  const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const servicio = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  // Secreto propio si existe; si no, se deriva de la llave del servidor (que ya es secreta y solo vive aquí).
  const secreto = (Deno.env.get('AUTOFACTURA_SECRET') ?? '').trim() || servicio
  const admin = createClient(url, servicio, { auth: { persistSession: false } })
  const base = Deno.env.get('AUTOFACTURA_URL_BASE') ?? URL_SISTEMA

  // Timbrado por el cliente: encendido salvo que se apague a propósito. Sin Facturama configurado nunca se sale al PAC.
  const TIMBRA = (Deno.env.get('AUTOFACTURA_TIMBRAR') ?? 'on').trim().toLowerCase() !== 'off'
  const entFac = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
  const usuarioFac = Deno.env.get('FACTURAMA_USER') ?? ''; const claveFac = Deno.env.get('FACTURAMA_PASSWORD') ?? ''
  const pac: DepsPAC | null = entFac.ok && usuarioFac && claveFac ? { fetch, base: entFac.base, auth: 'Basic ' + btoa(`${usuarioFac}:${claveFac}`) } : null
  const depsAuto = (limites: Array<{ scope: string; sujeto: string }>): DepsAuto => ({
    rpc: (fn, args) => admin.rpc(fn, args),
    unidades: async (ids) => {
      const { data, error } = await admin.from('products').select('id, unit').in('id', ids)
      if (error) throw new Error('productos')
      return new Map(((data ?? []) as Array<{ id: string; unit: string | null }>).map((x) => [x.id, x.unit]))
    },
    pac, entorno: entFac.ok ? entFac.entorno : null,
    permitir: async () => (await limitarTodas(admin, limites)).permitido,
  })
  const TECHO = { scope: 'autofactura_timbrar_global', sujeto: 'global' }
  // Qué pasó, sin datos del cliente: para leerlo en la bitácora de la función.
  const anotar = (origen: string, doc: string, a: Auto) => console.log(JSON.stringify({ fn: 'autofactura', origen, doc, clase: a.clase, ...(a.clase === 'equipo' ? { faltantes: a.faltantes } : {}), ...(a.clase === 'fallido' ? { motivo: a.motivo } : {}) }))

  // ── barrido (solo el cron): lo que el cliente dejó pedido y ya quedó pagado se timbra solo ──
  const cron = req.headers.get('x-cron-secret')
  if (cron) {
    const secretoCron = (Deno.env.get('CORREOS_CRON_SECRET') ?? '').trim()
    if (!(secretoCron.length >= 32 && await iguales(cron, secretoCron))) return json(401, { error: 'no autorizado' })
    if (!TIMBRA) return json(200, { apagado: true })
    const hace = new Date(Date.now() - 62 * 24 * 3600_000).toISOString()
    const { data: docs, error: eDocs } = await admin.from('fiscal_documents').select('id, order_id').eq('kind', 'ingreso').eq('status', 'pendiente')
      .is('parte', null).eq('actor_role', 'cliente_qr').gte('created_at', hace).order('created_at', { ascending: true }).limit(200)
    if (eDocs) return json(500, { error: 'No se pudieron leer las solicitudes.' })
    const lista = (docs ?? []) as Array<{ id: string; order_id: string }>
    if (!lista.length) return json(200, { revisadas: 0, timbradas: 0, rechazadas: 0, en_espera: 0, detenido: false })
    const { data: pagados, error: ePag } = await admin.from('orders').select('id').in('id', [...new Set(lista.map((d) => d.order_id))]).eq('payment_status', 'paid').neq('status', 'cancelled')
    if (ePag) return json(500, { error: 'No se pudieron leer los pedidos.' })
    const pagado = new Set(((pagados ?? []) as Array<{ id: string }>).map((o) => o.id))
    const resumen = await barrer(depsAuto([TECHO]), lista.filter((d) => pagado.has(d.order_id)).map((d) => d.id))
    console.log(JSON.stringify({ fn: 'autofactura', origen: 'barrido', ...resumen }))
    return json(200, resumen)
  }

  const b = await req.json().catch(() => ({})) as { accion?: string; pedidos?: unknown; pedido?: string; llave?: string; receptor?: unknown; rfc?: string; formato?: unknown; tarjeta?: unknown }
  const accion = b.accion ?? ''

  // ── enlaces: personal con sesión; solo de las compras que su sesión ya puede leer ──
  if (accion === 'enlaces') {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!esSesionDeUsuario(authHeader)) return json(401, { error: 'sin_sesion', message: 'Inicia sesión.' })
    const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } } })
    const q = await resolverQuien(caller, admin)
    if (!q.ok) return json(q.status, q.body)
    // El doctor también (16 dic 2026): el RLS de orders ya le deja ver solo sus pedidos (nota de venta y «Pedir factura» del portal).
    if (q.quien.role === '') return json(403, { error: 'no_autorizado' })
    const v = await limitarTodas(admin, [{ scope: 'autofactura_enlaces_uid', sujeto: sujetoUid(q.quien.uid) }])
    if (!v.permitido) return respuestaLimite(v)
    const ids = [...new Set((Array.isArray(b.pedidos) ? b.pedidos : []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(0, 50)
    if (!ids.length) return json(200, { enlaces: {} })
    const { data, error } = await caller.from('orders').select('id, created_at').in('id', ids)   // RLS de quien pregunta
    if (error) return json(503, { error: 'no_disponible', message: 'No se pudieron leer los pedidos.' })
    const enlaces: Record<string, { url: string; limite: string }> = {}
    for (const o of (data ?? []) as Array<{ id: string; created_at: string }>) {
      enlaces[o.id] = { url: enlaceFactura(o.id, await llaveDePedido(o.id, secreto), base), limite: fechaLimite(o.created_at) }
    }
    return json(200, { enlaces })
  }

  if (accion !== 'ver' && accion !== 'solicitar' && accion !== 'timbrar' && accion !== 'descargar') return json(400, { error: 'accion_invalida' })

  // ── público: límite antes de mirar nada (también frena adivinar llaves) ──
  const sujeto = await sujetoPublico(req)
  const v = await limitarTodas(admin, accion === 'ver'
    ? [{ scope: 'autofactura_ver', sujeto }, { scope: 'autofactura_ver_global', sujeto: 'global' }]
    : accion === 'descargar'
    ? [{ scope: 'autofactura_descargar', sujeto }, { scope: 'autofactura_descargar_global', sujeto: 'global' }]
    : accion === 'timbrar'
    ? [{ scope: 'autofactura_timbrar', sujeto }, { scope: 'autofactura_solicitar_global', sujeto: 'global' }]
    : [{ scope: 'autofactura_solicitar', sujeto }, { scope: 'autofactura_solicitar_global', sujeto: 'global' }])
  if (!v.permitido) return respuestaLimite(v)

  const pedido = typeof b.pedido === 'string' ? b.pedido.toLowerCase() : ''
  if (!(await llaveValida(pedido, typeof b.llave === 'string' ? b.llave : '', secreto))) return json(404, NO_EXISTE)

  const leer = async () => {
    const { data: o } = await admin.from('orders').select('id, external_ref, created_at, total, status, payment_status, invoice_meta').eq('id', pedido).maybeSingle()
    if (!o) return null
    const { data: doc } = await admin.from('fiscal_documents').select('status, receiver, serie, folio').eq('order_id', pedido).eq('kind', 'ingreso')
      .in('status', ['pendiente', 'en_proceso', 'timbrado', 'incierto']).order('created_at', { ascending: false }).limit(1).maybeSingle()
    const { data: glob } = await admin.rpc('_pedido_en_global', { p_order: pedido })
    const meta = (o.invoice_meta ?? {}) as { status?: string; receiver?: Record<string, string> }
    const estado = estadoAutofactura({
      status_pedido: o.status, venta: o.created_at, hoy: diaNegocio(new Date()),
      fiscal_status: doc?.status ?? null, timbrada: meta.status === 'timbrada' || meta.status === 'emitida', en_global: glob === true,
    })
    const rec = (doc?.receiver ?? meta.receiver ?? null) as Record<string, string> | null
    return {
      estado, mensaje: MENSAJE_ESTADO[estado], folio: o.external_ref as string | null, fecha: diaNegocio(o.created_at), total: Number(o.total ?? 0),
      limite: fechaLimite(o.created_at), pagado: o.payment_status === 'paid',
      // ¿Aquí el cliente se la timbra él mismo? (false = solo queda pedida) y, ya timbrada, su folio.
      auto: TIMBRA && !!pac,
      factura: estado === 'facturada' && doc?.status === 'timbrado' ? { folio: [doc.serie, doc.folio].filter(Boolean).join('-') || null } : null,
      // Lo ya capturado se devuelve SOLO mientras se puede corregir, a quien trae la llave del recibo; el correo, enmascarado.
      receptor: estado === 'solicitada' && rec ? { rfc: rec.rfc ?? '', razon_social: rec.razon_social ?? '', regimen: rec.regimen ?? '', cp: rec.cp ?? '', uso_cfdi: rec.uso_cfdi ?? '', correo: correoEnmascarado(rec.email_facturacion) } : null,
    }
  }

  if (accion === 'ver') {
    const r = await leer()
    return r ? json(200, r) : json(404, NO_EXISTE)
  }

  // ── descargar: solo una factura YA timbrada, y solo a quien además sabe a qué RFC se facturó ──
  if (accion === 'descargar') {
    if (!formatoValido(b.formato)) return json(422, { error: 'formato', message: 'Elige PDF o XML.' })
    const { data: o } = await admin.from('orders').select('external_ref, invoice_meta').eq('id', pedido).maybeSingle()
    if (!o) return json(404, NO_EXISTE)
    const meta = (o.invoice_meta ?? {}) as { receiver?: { rfc?: string } }
    const gate = puedeDescargar(o.invoice_meta)
    if (!gate.ok) return json(409, { error: 'sin_factura', message: 'Tu factura todavía no está lista para descargar.' })
    if (!rfcIgual(b.rfc, meta.receiver?.rfc)) return json(403, { error: 'rfc', message: 'Ese RFC no coincide con el de la factura. Escríbelo tal como lo capturaste.' })
    const usuario = Deno.env.get('FACTURAMA_USER'); const clave = Deno.env.get('FACTURAMA_PASSWORD')
    const fac = resolverFacturama(Deno.env.get('FACTURAMA_ENV'))
    if (!usuario || !clave || !fac.ok) return json(503, { error: 'no_disponible', message: 'La descarga no está disponible en este momento. Revisa tu correo o pídela a tu asesor.' })
    // Misma lectura que la descarga del personal (cfdi-download): el identificador sale de la base, nunca del cliente.
    const r = await fetch(`${fac.base}/api/Cfdi/${b.formato}/issued/${gate.facturamaId}`, { headers: { Authorization: 'Basic ' + btoa(`${usuario}:${clave}`), Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
    const cuerpo = r ? await r.json().catch(() => ({})) as { Content?: string } : {}
    if (!r || !r.ok || !cuerpo.Content) return json(502, { error: 'proveedor', message: 'No se pudo obtener tu factura en este momento. Intenta de nuevo en unos minutos.' })
    return json(200, { filename: nombreArchivo(o.external_ref, gate.uuid, b.formato), contentType: mimeDe(b.formato), base64: cuerpo.Content })
  }

  // Timbra la solicitud pendiente de ESA compra (si se puede) y contesta en qué quedó, en palabras del cliente.
  const LIMITES_PEDIDO = [{ scope: 'autofactura_timbrar_pedido', sujeto: `pedido:${pedido}` }, TECHO]
  const tarjeta = esTarjeta(b.tarjeta) ? b.tarjeta : null
  const responder = async (auto: Auto | null) => {
    const despues = await leer()
    if (!despues) return json(404, NO_EXISTE)
    return json(200, auto ? { ...despues, timbrado: auto.clase, mensaje: mensajeAuto(auto), ...(auto.clase === 'fallido' ? { motivo: auto.motivo } : {}) } : despues)
  }
  const pendienteDe = async (): Promise<string | null> => {
    const { data } = await admin.from('fiscal_documents').select('id').eq('order_id', pedido).eq('kind', 'ingreso').is('parte', null).eq('status', 'pendiente')
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    return (data as { id?: string } | null)?.id ?? null
  }

  // ── timbrar: la solicitud ya estaba pedida ──
  if (accion === 'timbrar') {
    const antes = await leer()
    if (!antes) return json(404, NO_EXISTE)
    if (antes.estado !== 'solicitada' || !TIMBRA) return json(200, antes)
    const doc = await pendienteDe()
    if (!doc) return json(200, antes)
    const auto = await autotimbrar(depsAuto(LIMITES_PEDIDO), doc, tarjeta)
    anotar('timbrar', doc, auto)
    return await responder(auto)
  }

  // ── solicitar ──
  const antes = await leer()
  if (!antes) return json(404, NO_EXISTE)
  if (antes.estado !== 'disponible' && antes.estado !== 'solicitada') return json(409, { estado: antes.estado, message: antes.mensaje })
  const receptor = limpiarReceptor(b.receptor)
  const falta = faltaEnReceptor(receptor)
  if (falta) return json(400, { error: 'datos', message: falta })
  const { error } = await admin.rpc('solicitar_cfdi', { p_op_id: crypto.randomUUID(), p_order_id: pedido, p_receiver: receptor })
  if (error) {
    const e = mensajeDeError(error.message)
    return json(409, { estado: e.estado, message: e.mensaje })
  }
  // Ya quedó pedida. Si se puede, se timbra en este momento; si no, se queda pedida y se le dice qué sigue.
  const doc = TIMBRA ? await pendienteDe() : null
  if (!doc) return await responder(null)
  const auto = await autotimbrar(depsAuto(LIMITES_PEDIDO), doc, tarjeta)
  anotar('solicitar', doc, auto)
  return await responder(auto)
}))
