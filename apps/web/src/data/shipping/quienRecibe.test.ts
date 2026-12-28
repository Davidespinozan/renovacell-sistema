// QUIÉN RECIBE Y OCURRE (28 dic 2026, Alberto) · la revisión con los textos tal como vienen en los pedidos reales.
import { describe, it, expect } from 'vitest'
import { separarPersonas, juntarPersonas, separarTelefonos, mismoTelefono, mismaPersona, detectarOcurre, personasEnReferencias, revisarQuienRecibe, conSucursal, marcaSucursal, horarioSucursal, type SucursalDhl } from '../../../../../supabase/functions/_shared/quienRecibe'

const SUC: SucursalDhl = { id: 'AGU004', nombre: 'DHL Express Galerías Aguascalientes', line1: 'Av. Independencia 2351 Local 8', colonia: 'Galerías', cp: '20116', city: 'Aguascalientes', state: 'Aguascalientes', horario: 'lun–vie 09:00–19:00' }

describe('personas que reciben', () => {
  it('separa dos personas con y/o, Y/O, «/» o «y» entre nombres completos', () => {
    expect(separarPersonas('Ana Ruiz y/o Juan Pérez')).toEqual(['Ana Ruiz', 'Juan Pérez'])
    expect(separarPersonas('Zorayda Sofia Nuñez Hernandez Y/O Guadalupe Rios')).toEqual(['Zorayda Sofia Nuñez Hernandez', 'Guadalupe Rios'])
    expect(separarPersonas('Patricia Alatorre Icaza /Juan Raúl Maldonado')).toEqual(['Patricia Alatorre Icaza', 'Juan Raúl Maldonado'])
    expect(separarPersonas('MARIA ISABEL BOYZO URBINA y CECILIA ELENA RUIZ')).toEqual(['MARIA ISABEL BOYZO URBINA', 'CECILIA ELENA RUIZ'])
  })
  it('no parte nombres de negocio ni repite a la misma persona', () => {
    expect(separarPersonas('Clínica Salud y Belleza')).toEqual(['Clínica Salud y Belleza'])
    expect(separarPersonas('Ana Ruiz y/o ana ruiz')).toEqual(['Ana Ruiz'])
    expect(separarPersonas('  ')).toEqual([])
    expect(juntarPersonas(['Ana Ruiz', 'Juan Pérez'])).toBe('Ana Ruiz y/o Juan Pérez')
  })
  it('teléfonos: cada uno por separado (antes se pegaban en uno de 20 dígitos)', () => {
    expect(separarTelefonos('667 123 4567 / 667 765 4321')).toEqual(['6671234567', '6677654321'])
    expect(separarTelefonos('6671234567')).toEqual(['6671234567'])
    expect(separarTelefonos('123')).toEqual([])
    expect(mismoTelefono('+52 667 123 4567', '6671234567')).toBe(true)
    expect(mismoTelefono('6671234567', '6677654321')).toBe(false)
  })
  it('misma persona sin acentos ni mayúsculas', () => {
    expect(mismaPersona('BEATRIZ ANDREA LARRAZOLO ORTEGA', 'Beatriz Larrazolo')).toBe(true)
    expect(mismaPersona('Wendy Martínez', 'Beatriz Larrazolo')).toBe(false)
  })
})

describe('Ocurre', () => {
  it('reconoce los Ocurre como los escriben hoy, y de qué paquetería', () => {
    expect(detectarOcurre({ refs: 'OCURRE DHL GALERIAS AGUASCALIENTES' })).toEqual({ es: true, paqueteria: 'dhl', sucursalId: null })
    expect(detectarOcurre({ refs: 'OCURRE DHL · recoge en sucursal' }).paqueteria).toBe('dhl')
    expect(detectarOcurre({ refs: 'OCURRE -ESTAFETA - HERLINDA CAMUÑES' }).paqueteria).toBe('estafeta')
    expect(detectarOcurre({ refs: 'Ocurre' })).toEqual({ es: true, paqueteria: null, sucursalId: null })
    expect(detectarOcurre({ refs: 'Portón negro', line1: 'Calle 5' }).es).toBe(false)
    expect(detectarOcurre({ refs: 'Concurrencia alta' }).es).toBe(false)   // «ocurre» dentro de otra palabra no cuenta
  })
  it('la sucursal elegida de la lista de DHL viaja con su ID', () => {
    const a = conSucursal({ line1: 'Calle del cliente 10', cp: '20000', city: 'Ags', phone: '4491234567', refs: 'OCURRE DHL GALERIAS' }, SUC)
    expect(a).toMatchObject({ line1: SUC.line1, cp: '20116', city: 'Aguascalientes', phone: '4491234567' })
    expect(a.refs).toBe(marcaSucursal(SUC))
    expect(detectarOcurre(a)).toEqual({ es: true, paqueteria: 'dhl', sucursalId: 'AGU004' })
  })
  it('nombres escritos en las referencias: solo con «RECIBE» o «y/o», nunca el nombre de la sucursal', () => {
    expect(personasEnReferencias('OCURRE ESTAFETA RECIBE DANIELA IBARRA')).toEqual(['DANIELA IBARRA'])
    expect(personasEnReferencias('OCURRE DHL Erika Escobedo Moh Y/O JUAN ABELARDO ABAD CARDEÑA')).toEqual(['Erika Escobedo Moh', 'JUAN ABELARDO ABAD CARDEÑA'])
    expect(personasEnReferencias('OCURRE DHL GALERIAS AGUASCALIENTES')).toEqual([])
    expect(personasEnReferencias('OCURRE DHL · recoge en sucursal')).toEqual([])
  })
})

describe('revisarQuienRecibe', () => {
  const base = { cliente: 'Beatriz Andrea Larrazolo Ortega', telCliente: '6563958133', paqueteria: 'dhl' }
  const claves = (r: ReturnType<typeof revisarQuienRecibe>) => r.avisos.map((a) => `${a.nivel}:${a.clave}`)

  it('sin quién recibe va a nombre del cliente y no avisa nada', () => {
    const r = revisarQuienRecibe({ ...base, contacto: null, telefono: '6563958133', line1: 'Calle 5', refs: 'Portón negro' })
    expect(r.nombreGuia).toBe('Beatriz Andrea Larrazolo Ortega'); expect(r.recibeOtro).toBe(false); expect(r.avisos).toEqual([])
  })
  it('otra persona con el teléfono del cliente: se avisa que DHL llamaría al cliente', () => {
    const r = revisarQuienRecibe({ ...base, contacto: 'Wendy Martínez', telefono: '656 395 8133', line1: 'Calle 5' })
    expect(r.recibeOtro).toBe(true)
    expect(claves(r)).toEqual(['info:otra_persona', 'ojo:tel_del_cliente'])
  })
  it('dos personas: la guía dice «A y/o B»; con un solo teléfono se dice', () => {
    const r = revisarQuienRecibe({ ...base, contacto: 'Ana Ruiz / Juan Pérez', telefono: '6671234567', line1: 'Calle 5' })
    expect(r.nombreGuia).toBe('Ana Ruiz y/o Juan Pérez')
    expect(claves(r)).toEqual(['info:dos_personas', 'info:un_telefono'])
  })
  it('el nombre venía en las referencias: la guía lo usa y lo dice', () => {
    const r = revisarQuienRecibe({ ...base, contacto: null, telefono: '6671234567', refs: 'OCURRE ESTAFETA RECIBE DANIELA IBARRA', line1: 'Sinaloa 742', paqueteria: 'estafeta' })
    expect(r.nombreGuia).toBe('DANIELA IBARRA')
    expect(claves(r)).toContain('ojo:nombre_en_refs')
    expect(claves(r)).not.toContain('bloquea:ocurre_sin_sucursal')   // Ocurre de Estafeta con guía de Estafeta: no se bloquea
  })
  it('Ocurre DHL sin la sucursal real BLOQUEA la guía; con la sucursal confirmada ya no', () => {
    const sin = revisarQuienRecibe({ ...base, contacto: null, telefono: '4491234567', refs: 'OCURRE DHL GALERIAS AGUASCALIENTES', line1: 'Av. Independencia 2351' })
    expect(claves(sin)).toContain('bloquea:ocurre_sin_sucursal')
    const con = revisarQuienRecibe({ ...base, contacto: null, telefono: '4491234567', refs: 'OCURRE DHL GALERIAS AGUASCALIENTES', line1: 'Av. Independencia 2351', sucursal: SUC })
    expect(claves(con)).toContain('info:ocurre_ok')
    expect(con.avisos.some((a) => a.nivel === 'bloquea')).toBe(false)
    expect(con.avisos.find((a) => a.clave === 'ocurre_identificacion')?.texto).toContain('INE')
  })
  it('Ocurre de otra paquetería: se avisa, no se bloquea', () => {
    const r = revisarQuienRecibe({ ...base, contacto: null, telefono: '1', refs: 'OCURRE ESTAFETA', line1: 'x' })
    expect(claves(r)).toContain('ojo:ocurre_otra_paq')
    expect(r.avisos.some((a) => a.nivel === 'bloquea')).toBe(false)
    const t1 = revisarQuienRecibe({ ...base, contacto: null, telefono: '1', refs: 'OCURRE DHL', line1: 'x', paqueteria: 't1' })
    expect(claves(t1)).toContain('ojo:ocurre_dhl_otra_paq')
  })
})

describe('horario de la sucursal', () => {
  it('agrupa los días con el mismo horario', () => {
    const d = (dayOfWeek: string, o: string, c: string) => ({ dayOfWeek, openingTime: o, closingTime: c })
    expect(horarioSucursal([d('MONDAY', '10:00', '16:30'), d('TUESDAY', '10:00', '16:30'), d('WEDNESDAY', '10:00', '16:30'), d('THURSDAY', '10:00', '16:30'), d('FRIDAY', '10:00', '16:30'), d('SATURDAY', '10:00', '14:00')]))
      .toBe('lun–vie 10:00–16:30 · sáb 10:00–14:00')
    expect(horarioSucursal(null)).toBeNull()
  })
})
