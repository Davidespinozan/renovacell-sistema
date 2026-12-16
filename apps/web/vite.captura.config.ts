// SOLO PARA CAPTURAS EN MI MÁQUINA (no se publica ni forma parte del sistema): arranca el modo demo con pedidos de
// ejemplo parecidos a un día real, para poder enseñar pantallas reales antes de publicarlas. No cambia ningún archivo
// del sistema: agrega los pedidos al vuelo, en memoria, al cargar los datos de demostración.
import { mergeConfig, type Plugin } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import base from './vite.config'

const SEMILLA = '/private/tmp/claude-501/-Users-davidespinoza-renovacell-sistema/d2746990-bc0c-47f6-93e2-964f2b9a9801/scratchpad/capt/semilla.ts.txt'

function semilla(): Plugin {
  return {
    name: 'captura-semilla', enforce: 'pre',
    transform(code, id) {
      const archivo = id.replace(/\?.*$/, '')
      if (!archivo.endsWith('/src/data/store/customersStore.ts') && !existsSync(SEMILLA)) return null
      // Cartera de ejemplo (en el sistema real viene del servidor): tres clientes inventados para poder abrir un pedido.
      if (archivo.endsWith('/src/data/ops/cartera.ts')) {
        return code + `\nClienteCartera.prototype.miCartera = async function () { return { ok: true, data: [
  { profile_id: 'doctor-1', customer_id: 'c-demo-1', nombre: 'MARIANA SOTO LIZARRAGA', asignado_at: '2026-11-01' },
  { profile_id: 'doctor-2', customer_id: 'c-demo-2', nombre: 'JORGE LUIS BELTRAN OCHOA', asignado_at: '2026-11-02' },
  { profile_id: 'doctor-3', customer_id: 'c-demo-3', nombre: 'CLINICA DERMA NORTE', asignado_at: '2026-11-03' },
] } as never }\n`
      }
      // Directorio con el cliente de ejemplo (en el sistema real viene de la tabla customers).
      if (archivo.endsWith('/src/data/store/customersStore.ts')) return code.replace("if (!hasSupabase) return []", "if (!hasSupabase) return Array.from({ length: 250 }, (_, i) => ({ id: 'c-demo-' + (i + 1), full_name: ['Aaron Enrique Ortega Perez','ABRAHAM ALAMILLA OLGUIN','Abril Diaz'][i % 3] + ' ' + i, email: 'x' + i + '@gmail.com', phone: '66775526' + String(i).padStart(2, '0'), city: ['Poza Rica de Hidalgo','San Luis Río Colorado','Culiacán'][i % 3], country: 'México', seller_name: 'ROBERTO ANGEL IBARRA ESPINOZA', active: true, profile_id: i < 10 ? 'doctor-' + (i + 1) : null, origen: 'odoo', created_at: '2026-07-14T10:00:00Z' })) as unknown as Customer[]")
      // Ficha del cliente de ejemplo (en el sistema real la arma el servidor con cliente_360).
      if (archivo.endsWith('/src/data/ops/customer360.ts')) return code.replace("leer(customerId: string | null) { return this.llamar<Cliente360>('cliente_360', { p_customer: customerId }) }", "leer(_customerId: string | null) { return Promise.resolve({ ok: true as const, data: " + readFileSync(SEMILLA.replace('semilla.ts.txt', 'semilla-c360.json'), 'utf8') + " as Cliente360 }) }")
      if (archivo.endsWith('/src/data/mock/shipments.ts') && existsSync(SEMILLA.replace('semilla.ts.txt', 'semilla-envios.ts.txt'))) return code + '\n' + readFileSync(SEMILLA.replace('semilla.ts.txt', 'semilla-envios.ts.txt'), 'utf8')
      if (archivo.endsWith('/src/data/mock/orders.ts') && process.env.VENDEDOR_DEMO) return code + `\nfor (const o of MOCK_ORDERS) { const m = (o.shipping_meta ?? {}) as Record<string, unknown>; o.shipping_meta = { ...m, seller: '${process.env.VENDEDOR_DEMO}', seller_profile_id: null, address: m.address ?? { line1: 'Av. Obregón 123', colonia: 'Centro', cp: '80000', city: 'Culiacán', state: 'Sinaloa', phone: '6671234567', refs: 'Portón negro' } } as never }\n`
      if (!archivo.endsWith('/src/data/mock/orders.ts')) return null
      return code + '\n' + readFileSync(SEMILLA, 'utf8')
    },
  }
}

// Sin el recuadro de error del servidor local: aquí falta la librería del mapa y el recuadro tapaba las capturas.
export default mergeConfig(base, { plugins: [semilla()], server: { hmr: { overlay: false } } })
