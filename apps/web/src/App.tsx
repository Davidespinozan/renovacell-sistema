import React, { useEffect } from 'react'
import { RoleProvider, useRole } from './auth/RoleContext'
import { AppShell } from './app/AppShell'
import { LandingPreview } from './screens/LandingPreview'
import { Login } from './screens/Login'
import { ResetPassword } from './screens/ResetPassword'
import { Contacto } from './screens/chat/Contacto'
import { Invitacion } from './screens/Invitacion'
import { BajaCorreo } from './screens/BajaCorreo'
import { FacturaCliente } from './screens/FacturaCliente'

// `/chat` YA NO es una ruta pública (decisión del dueño, 10 oct 2026): la conversación con Renovacell
// —y con un asesor humano— existe DENTRO del sistema, una vez que el doctor envió su verificación y tiene
// acceso. La URL se conserva (netlify.toml la sirve con index.html) para no romper enlaces viejos, pero pasa
// por las mismas puertas que el resto: sin sesión → login; doctor sin verificar → verificación; con acceso →
// el portal, que abre al doctor en su conversación.
// `/contacto` SÍ es pública (decisión del dueño, 13 oct 2026): el enlace único que se comparte en grupos. Abre el
// MISMO chat del sistema, pero exige un prerregistro mínimo antes de conversar; no pasa por login ni por roles.
const esRutaContacto = typeof window !== 'undefined' && /^\/contacto(\/|$)/.test(window.location.pathname)
// `/invitacion` es pública: el cliente existente crea su cuenta con el enlace que le mandó su asesor.
const esRutaInvitacion = typeof window !== 'undefined' && /^\/invitacion(\/|$)/.test(window.location.pathname)
// `/factura` es pública: el cliente escanea el QR de su recibo y pide su factura (con la llave de esa compra).
const esRutaFactura = typeof window !== 'undefined' && /^\/factura\/?$/.test(window.location.pathname)
// `/baja` es pública: "dejar de recibir" de los correos de difusión (con el token del correo).
const esRutaBaja = typeof window !== 'undefined' && /^\/baja\/?$/.test(window.location.pathname)
const esRutaChat = typeof window !== 'undefined' && /^\/chat(\/|$)/.test(window.location.pathname)
// Vista previa visual del chat, SOLO en desarrollo (no existe en producción).
const esPreviewChat = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'chat'
const ChatPreview = import.meta.env.DEV ? React.lazy(() => import('./dev/ChatPreview').then((m) => ({ default: m.ChatPreview }))) : null
// CHV2-B · Vista previa visual de Inicio / alerta / Conversaciones / Atención comercial, SOLO en desarrollo.
const esPreviewHome = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'home'
const HomePreview = import.meta.env.DEV ? React.lazy(() => import('./dev/HomePreview').then((m) => ({ default: m.HomePreview }))) : null

function Root() {
  const { mode, role, setScreen, restaurando } = useRole()
  // CUENTA ≠ VERIFICACIÓN: el doctor con cuenta entra al portal aunque esté pendiente (sin precios ni compras).
  const conAcceso = mode === 'app'
  // Quien llega por un enlace viejo a /chat y sí tiene acceso cae directo en su conversación del portal.
  useEffect(() => {
    if (esRutaChat && conAcceso && role === 'doctor') setScreen('chat_cc')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conAcceso, role])

  let view
  if (esPreviewChat && ChatPreview) view = <React.Suspense fallback={null}><ChatPreview /></React.Suspense>
  else if (esPreviewHome && HomePreview) view = <React.Suspense fallback={null}><HomePreview /></React.Suspense>
  else if (esRutaContacto) view = <Contacto />
  else if (esRutaInvitacion) view = <Invitacion />
  else if (esRutaBaja) view = <BajaCorreo />
  else if (esRutaFactura) view = <FacturaCliente />
  else if (mode === 'landing') view = <LandingPreview />
  else if (mode === 'reset') view = <ResetPassword />
  else if (mode === 'login' && restaurando) view = <Arrancando />   // SIN PARPADEO al recargar con sesión
  else if (mode === 'login') view = <Login />
  else view = <AppShell />

  return (
    <div className="dev-root">
      <div className="dev-view">{view}</div>
    </div>
  )
}

export default function App() {
  return (
    <RoleProvider>
      <Root />
    </RoleProvider>
  )
}

/** Pantalla neutra mientras se confirma la sesión guardada (en vez de enseñar el formulario de entrada un instante). */
function Arrancando() {
  return (
    <div className="arrancando" data-testid="arrancando" aria-busy="true" aria-label="Cargando Renovacell">
      <img src="/brand/app-192-v2.png" alt="" width={56} height={56} />
    </div>
  )
}
