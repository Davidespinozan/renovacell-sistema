// AUTOBÚS SOLO CON CIUDAD (4 dic 2026, Roberto: «por Norte de Sinaloa no necesitamos código postal ni calle ni número;
// la ciudad sí»). Normalización, validación, texto para Almacén, ciudades sugeridas y paridad con la migración.
import { describe, it, expect, vi } from 'vitest'
import mig from '../../../../../supabase/migrations/20270408800000_autobus_solo_ciudad.sql?raw'

vi.mock('../../lib/supabase', () => ({ hasSupabase: true, supabase: { rpc: vi.fn() } }))
import {
  ciudadesTerminal, claveCiudad, destinoDeDireccion, direccionTerminal, esCiudadLocal, esOpcionAutobus, esTerminal, faltantesTerminal,
  lugarTerminal, mensajeTerminal, normalizarCiudad, ordenarCiudades, paqAutobus, telefono10, terminalCompleta, textoTerminal,
} from './terminalAutobus'
import { faltantesDeEntrega, formatAddress, isAddressDeliverable, lugarCorto } from './shippingAddress'
import { guardarEntregaPreferidaDetalle, leerEntregaPreferidaDetalle } from './entrega'

const T = { ciudad: 'los mochis', estado: '', recibe: ' Ana  López ', telefono: '668-123 45 67' }

describe('qué opciones son de autobús', () => {
  it('ETN, Unidos de Sinaloa y Norte de Sinaloa (por id de opción o paquetería); DHL/Estafeta/chofer no', () => {
    expect(paqAutobus('foraneo_tns')).toBe('tns'); expect(paqAutobus('etn')).toBe('etn'); expect(paqAutobus('foraneo_tus')).toBe('tus')
    expect(paqAutobus('foraneo_dhl')).toBeNull(); expect(paqAutobus('local_chofer')).toBeNull(); expect(paqAutobus(null)).toBeNull()
    expect(esOpcionAutobus({ id: 'foraneo_tns', paqueteria: 'tns' })).toBe(true)
    expect(esOpcionAutobus({ id: 'foraneo_estafeta', paqueteria: 'estafeta' })).toBe(false)
  })
})

describe('normalizar (igual que la base)', () => {
  it('ciudad: espacios, mayúscula inicial y conectores en minúscula', () => {
    expect(normalizarCiudad('  los   MOCHIS, ')).toBe('Los Mochis')
    expect(normalizarCiudad('villa DE ahome')).toBe('Villa de Ahome')
    expect(normalizarCiudad('el fuerte')).toBe('El Fuerte')
    expect(normalizarCiudad('GUAMÚCHIL')).toBe('Guamúchil')
    expect(normalizarCiudad('   ')).toBe('')
  })
  it('clave sin acentos ni mayúsculas', () => {
    expect(claveCiudad('Guamúchil')).toBe(claveCiudad('guamuchil'))
    expect(claveCiudad('Culiacán Rosales')).toBe('culiacan rosales')
  })
  it('teléfono: 10 dígitos con espacios, guiones o +52', () => {
    expect(telefono10('668-123 45 67')).toBe('6681234567')
    expect(telefono10('+52 1 668 123 4567')).toBe('6681234567')
    expect(telefono10('+52 (668) 123-4567')).toBe('6681234567')
    expect(telefono10('12345')).toBeNull()
  })
  it('Culiacán es zona local (con o sin acento, «Culiacán Rosales»); Navolato o Los Mochis no', () => {
    expect(esCiudadLocal('Culiacán')).toBe(true); expect(esCiudadLocal('culiacan rosales')).toBe(true)
    expect(esCiudadLocal('Navolato')).toBe(false); expect(esCiudadLocal('Los Mochis')).toBe(false)
  })
})

describe('validar y guardar la terminal', () => {
  it('pide ciudad, quién recoge y teléfono de 10 dígitos; rechaza Culiacán', () => {
    expect(faltantesTerminal(T)).toEqual([])
    expect(terminalCompleta(T)).toBe(true)
    expect(faltantesTerminal({ ...T, ciudad: '' })).toEqual(['la ciudad de la terminal'])
    expect(faltantesTerminal({ ...T, ciudad: 'Culiacán' })[0]).toMatch(/Culiacán es entrega local/)
    expect(faltantesTerminal({ ...T, recibe: '' })).toEqual(['quién recoge'])
    expect(faltantesTerminal({ ...T, telefono: '668 12' })).toEqual(['teléfono de quien recoge (10 dígitos)'])
  })
  it('la forma guardada es la misma que arma el servidor (sin C.P.; estado Sinaloa por omisión)', () => {
    expect(direccionTerminal(T, 'tns')).toEqual({ tipo: 'terminal', ocurre: true, paqueteria: 'tns', line1: 'Recoge en terminal Norte de Sinaloa',
      city: 'Los Mochis', state: 'Sinaloa', recibe: 'Ana López', phone: '6681234567' })
    expect(destinoDeDireccion(direccionTerminal(T, 'tns'))).toEqual({ ciudad: 'Los Mochis', estado: 'Sinaloa', recibe: 'Ana López', telefono: '6681234567' })
    expect(destinoDeDireccion({ line1: 'Calle 1', cp: '81200' })).toBeNull()
  })
  it('Almacén, remisión y Ventas la leen como «Recoge en terminal …» (no como domicilio roto)', () => {
    const a = direccionTerminal(T, 'tns')
    expect(esTerminal(a)).toBe(true)
    expect(textoTerminal(a)).toBe('Recoge en terminal Norte de Sinaloa · Los Mochis, Sinaloa · Ana López · 668 123 4567')
    expect(formatAddress(a)).toBe(textoTerminal(a))
    expect(lugarTerminal(a)).toBe('Terminal Norte de Sinaloa · Los Mochis, Sinaloa')
    expect(lugarCorto(a)).toBe('Terminal Norte de Sinaloa · Los Mochis, Sinaloa')
    expect(lugarCorto({ line1: 'Calle 1', city: 'Guasave', state: 'Sinaloa' })).toBe('Guasave, Sinaloa')
    // «entregable» sin calle ni C.P. cuando es terminal; un domicilio normal sigue exigiendo todo
    expect(isAddressDeliverable(a)).toBe(true)
    expect(faltantesDeEntrega({ line1: '', city: 'Guasave' })).toContain('código postal de 5 dígitos')
  })
  it('los errores del servidor en palabras', () => {
    expect(mensajeTerminal('ENTREGA_TERMINAL_LOCAL: Culiacán…')).toMatch(/entrega local/)
    expect(mensajeTerminal('ENTREGA_TERMINAL_TELEFONO: …')).toMatch(/10 dígitos/)
    expect(mensajeTerminal('OTRA_COSA')).toBeNull()
  })
})

describe('ciudades sugeridas (las ya usadas, sin lista fija)', () => {
  it('junta sin distinguir mayúsculas ni acentos, las más usadas primero, forma limpia', () => {
    const r = ordenarCiudades([
      { ciudad: 'guasave', estado: 'sinaloa', usos: 1 }, { ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 2 },
      { ciudad: 'LOS MOCHIS ', estado: null, usos: 1 }, { ciudad: 'Guamuchil', estado: 'Sinaloa', usos: 1 }, { ciudad: 'Guamúchil', estado: 'Sinaloa', usos: 1 },
      { ciudad: '  ', estado: 'Sinaloa', usos: 9 },
    ])
    expect(r).toEqual([
      { ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 3 },
      { ciudad: 'Guamúchil', estado: 'Sinaloa', usos: 2 },   // empate de forma: gana la que lleva acento
      { ciudad: 'Guasave', estado: 'Sinaloa', usos: 1 },
    ])
  })
  it('del servidor: respeta su orden (paquetería primero), limpia y no repite; con error, lista vacía', async () => {
    const rpc = vi.fn(async () => ({ data: [{ ciudad: 'Guasave', estado: 'Sinaloa', usos: 1 }, { ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 5 }, { ciudad: 'guasave', estado: 'sinaloa', usos: 1 }], error: null }))
    expect(await ciudadesTerminal('tns', rpc)).toEqual([{ ciudad: 'Guasave', estado: 'Sinaloa', usos: 1 }, { ciudad: 'Los Mochis', estado: 'Sinaloa', usos: 5 }])
    expect(rpc).toHaveBeenCalledWith('entrega_ciudades_terminal', { p_paqueteria: 'tns' })
    expect(await ciudadesTerminal('tns', async () => ({ data: null, error: { message: 'x' } }))).toEqual([])
  })
})

describe('entrega preferida con terminal', () => {
  it('lee la opción y la terminal; guarda la terminal normalizada solo con autobús', async () => {
    const leer = vi.fn(async () => ({ data: { opcion: 'foraneo_tns', destino: direccionTerminal(T, 'tns') }, error: null }))
    expect(await leerEntregaPreferidaDetalle('c1', leer)).toEqual({ opcion: 'foraneo_tns', destino: { ciudad: 'Los Mochis', estado: 'Sinaloa', recibe: 'Ana López', telefono: '6681234567' } })
    const guardar = vi.fn(async () => ({ data: {}, error: null }))
    await guardarEntregaPreferidaDetalle('c1', 'foraneo_tns', T, guardar)
    expect(guardar).toHaveBeenCalledWith('cliente_entrega_preferida_guardar_destino', { p_customer: 'c1', p_opcion: 'foraneo_tns', p_destino: direccionTerminal(T, 'tns') })
    await guardarEntregaPreferidaDetalle('c1', 'foraneo_dhl', T, guardar)
    expect(guardar).toHaveBeenLastCalledWith('cliente_entrega_preferida_guardar_destino', { p_customer: 'c1', p_opcion: 'foraneo_dhl', p_destino: null })
    const mal = await guardarEntregaPreferidaDetalle('c1', 'foraneo_tns', T, async () => ({ data: null, error: { message: 'ENTREGA_TERMINAL_LOCAL: x' } }))
    expect(mal).toEqual({ ok: false, error: 'Culiacán es entrega local: elige chofer o recoger en sucursal.' })
  })
})

describe('paridad con la migración (la base decide)', () => {
  it('misma forma guardada, mismos conectores, misma regla de Culiacán y de teléfono', () => {
    expect(mig).toContain("'tipo', 'terminal', 'ocurre', true, 'paqueteria', p_paq, 'line1', 'Recoge en terminal ' || v_nombre_paq")
    expect(mig).toContain("'city', v_ciudad, 'state', v_estado, 'recibe', v_recibe, 'phone', v_tel")
    expect(mig).toContain("lower(w) in ('de', 'del', 'la', 'las', 'los', 'el', 'y')")
    expect(mig).toContain("~ '^culiacan( |$)'")
    expect(mig).toContain("length(d) = 13 and left(d, 3) = '521'")
    expect(mig).toContain("when 'foraneo_etn' then 'etn' when 'foraneo_tus' then 'tus' when 'foraneo_tns' then 'tns'")
    for (const c of ['ENTREGA_TERMINAL_CIUDAD', 'ENTREGA_TERMINAL_LOCAL', 'ENTREGA_TERMINAL_NOMBRE', 'ENTREGA_TERMINAL_TELEFONO']) expect(mensajeTerminal(c)).not.toBeNull()
  })
  it('las opciones de autobús ya no piden domicilio; DHL/Estafeta no se tocan', () => {
    expect(mig).toContain("foreach x in array array['etn', 'tus', 'tns']")
    expect(mig).toContain('not (v_doc and v_local),')
    expect(mig).not.toMatch(/foraneo_(dhl|estafeta)', ''foraneo''/)
  })
  it('todas las puertas que crean o cambian la entrega aceptan la terminal', () => {
    for (const f of ['crear_pedido_con_entrega(uuid,text,uuid,jsonb,jsonb,boolean,uuid,jsonb,jsonb)', 'venta_pos_a_envio(uuid,jsonb,jsonb,text)',
      'pedido_cambiar_entrega(uuid,jsonb,text)', 'cc_checkout_revisar(uuid,uuid,jsonb,jsonb)']) expect(mig).toContain(`pg_get_functiondef('public.${f}'::regprocedure)`)
    expect(mig).toContain("p_entrega ? ''terminal''")
  })
  it('sugerencias: solo con sesión, solo ciudad/estado/usos; piezas internas no expuestas', () => {
    expect(mig).toContain("jsonb_build_object('ciudad', ciudad, 'estado', estado, 'usos', usos)")
    expect(mig).toMatch(/grant execute on function public\.cliente_entrega_preferida_detalle\(uuid\), public\.cliente_entrega_preferida_guardar_destino\(uuid, text, jsonb\),\s+public\.entrega_ciudades_terminal\(text\) to authenticated/)
    expect(mig).toMatch(/public\._entrega_paq_autobus\(text\), public\._entrega_usa_terminal\(jsonb\), public\._entrega_destino_terminal\(jsonb, text\) from public, anon, authenticated/)
  })
})
