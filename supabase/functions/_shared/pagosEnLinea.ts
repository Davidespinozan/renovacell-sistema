// PAGOS EN LÍNEA · interruptor de Dirección (pagos_config, mig 20270202). Las Edges que INICIAN un cobro con tarjeta en
// línea lo leen con la llave de servidor y se niegan si está apagado. Falla cerrado: sin fila o con error, no hay cobro.
// deno-lint-ignore no-explicit-any
//
// PRUEBAS DEL BANCO (30 nov 2026): con el interruptor APAGADO, una cuenta INTERNA (profiles.interna, oculta a Renovacell)
// puede cobrar SOLO si las llaves cargadas son de PRUEBA (CS_API_ENV=test). Así se corren los casos de BanBajío sin que
// ningún doctor real vea la tarjeta.
export function esAmbientePrueba(env: (k: string) => string | undefined = (k) => Deno.env.get(k)): boolean {
  return (env('CS_API_ENV') ?? '').trim().toLowerCase() === 'test'
}
// CERTIFICACIÓN EN PRODUCCIÓN (8 dic 2026): BanBajío entregó las credenciales LIVE y exige «transacciones nuevamente bajo
// este esquema productivo con tarjetas reales» ANTES de liberar la afiliación; mientras tanto «no se debe abrir al público
// en general». CS_LIVE_PRUEBAS=on extiende el permiso de la cuenta INTERNA a las llaves de producción: cobra de verdad,
// con su tarjeta, y ningún doctor ve el botón porque el interruptor sigue apagado. Al borrar el secreto se cierra solo.
export function pruebasLiveActivas(env: (k: string) => string | undefined = (k) => Deno.env.get(k)): boolean {
  return (env('CS_LIVE_PRUEBAS') ?? '').trim().toLowerCase() === 'on'
}
// deno-lint-ignore no-explicit-any
export async function tarjetaEnLineaActiva(admin: any, uid?: string | null, env?: (k: string) => string | undefined): Promise<boolean> {
  try {
    const { data, error } = await admin.from('pagos_config').select('tarjeta_en_linea').eq('id', 1).maybeSingle()
    if (!error && data?.tarjeta_en_linea === true) return true
    if (!uid || !(esAmbientePrueba(env) || pruebasLiveActivas(env))) return false
    const { data: p, error: e2 } = await admin.from('profiles').select('interna').eq('id', uid).maybeSingle()
    return !e2 && p?.interna === true
  } catch { return false }
}
export const RESPUESTA_APAGADO = { error: 'pagos_en_linea_apagados', message: 'El pago con tarjeta en línea aún no está disponible. Puedes pagar por transferencia, o en efectivo o con tarjeta en sucursal.' }
