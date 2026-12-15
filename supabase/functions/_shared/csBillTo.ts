// Datos del tarjetahabiente para 3DS y la venta (cs-3ds y cs-pago usan EXACTAMENTE lo mismo).
// El banco exige domicilio y teléfono aunque el pedido sea «Recoger en sucursal». Orden:
//   domicilio: el del pedido → el guardado del doctor/cliente (activo y predeterminado primero) → el de la sucursal.
//   teléfono: el del domicilio → el del cliente → el del domicilio guardado → el de la sucursal.
// profiles no tiene teléfono: del perfil solo salen nombre y correo.
// deno-lint-ignore no-explicit-any
type Admin = any

export async function datosTarjetahabiente(admin: Admin, p: { orderId: string; doctorId: string; correoSesion?: string | null }): Promise<{ nombre: string; email: string; phone: string; address: Record<string, unknown> | null }> {
  const [{ data: o }, { data: pr }] = await Promise.all([
    admin.from('orders').select('shipping_meta, customer_id').eq('id', p.orderId).maybeSingle(),
    admin.from('profiles').select('full_name, email').eq('id', p.doctorId).maybeSingle(),
  ])
  const meta = ((o as { shipping_meta?: Record<string, unknown> } | null)?.shipping_meta ?? {}) as Record<string, unknown>
  let address = (meta.address && typeof meta.address === 'object' ? meta.address : null) as Record<string, unknown> | null
  const perfil = (pr ?? {}) as { full_name?: string; email?: string }
  const customerId = (o as { customer_id?: string } | null)?.customer_id
  let cliente: { full_name?: string; email?: string; phone?: string } = {}
  if (customerId) { const { data: c } = await admin.from('customers').select('full_name, email, phone').eq('id', customerId).maybeSingle(); cliente = (c ?? {}) as typeof cliente }

  let telGuardado = ''
  let sucursal: { direccion?: string; cp?: string; ciudad?: string; estado?: string; telefono?: string } | null = null
  const leerSucursal = async () => { if (!sucursal) { const { data } = await admin.from('company_settings').select('direccion, cp, ciudad, estado, telefono').limit(1).maybeSingle(); sucursal = (data ?? {}) as NonNullable<typeof sucursal> } return sucursal! }

  if (!address?.line1 || !address?.cp) {
    const filtro = customerId ? `doctor_id.eq.${p.doctorId},customer_id.eq.${customerId}` : `doctor_id.eq.${p.doctorId}`
    const { data: locs } = await admin.from('doctor_locations').select('line1, exterior_number, postal_code, city, state, contact_phone, is_default, active').or(filtro).order('active', { ascending: false }).order('is_default', { ascending: false }).limit(1)
    const l = ((locs ?? [])[0] ?? null) as { line1?: string; exterior_number?: string; postal_code?: string; city?: string; state?: string; contact_phone?: string } | null
    if (l?.line1 && l.postal_code) {
      address = { ...(address ?? {}), line1: [l.line1, l.exterior_number].filter(Boolean).join(' '), cp: l.postal_code, city: l.city, state: l.state }
      telGuardado = l.contact_phone ?? ''
    } else {
      const s = await leerSucursal()
      address = { ...(address ?? {}), line1: s.direccion, cp: s.cp, city: s.ciudad, state: s.estado }
    }
  }
  const diez = (t: unknown) => String(t ?? '').replace(/\D/g, '').length >= 10
  let phone = [address?.phone, cliente.phone, telGuardado].find(diez) as string | undefined
  if (!phone) phone = (await leerSucursal()).telefono ?? ''
  return {
    nombre: String(address?.nombre ?? cliente.full_name ?? perfil.full_name ?? ''),
    email: String(cliente.email ?? perfil.email ?? p.correoSesion ?? ''),
    phone: String(phone ?? ''),
    address,
  }
}

/** Titular capturado en el formulario de tarjeta (nombre y domicilio de ESA tarjeta, como Stripe). Si viene completo, manda sobre
 *  lo que el ERP sabe del pedido; si viene incompleto o no viene, se usa lo del ERP. El correo sigue siendo el de la cuenta. */
export function conTitular(th: { nombre: string; email: string; phone: string; address: Record<string, unknown> | null }, raw: unknown) {
  if (!raw || typeof raw !== 'object') return th
  const t = raw as Record<string, unknown>
  const s = (k: string, max: number) => (typeof t[k] === 'string' ? (t[k] as string).trim().slice(0, max) : '')
  const nombre = s('nombre', 120), calle = s('calle', 60), cp = s('cp', 9).replace(/\D/g, ''), ciudad = s('ciudad', 50), estado = s('estado', 50), tel = s('telefono', 15).replace(/\D/g, '')
  if (nombre.split(/\s+/).filter(Boolean).length < 2 || calle.length < 4 || cp.length !== 5 || ciudad.length < 2 || estado.length < 2 || tel.length < 10) return th
  return { nombre, email: th.email, phone: tel, address: { line1: calle, cp, city: ciudad, state: estado, phone: tel } }
}
