// Registro de pantallas: mapea pantalla -> componente.
// La vista común ('comun') pertenece al add-on Comunicación interna; solo se
// renderiza si el flag está activo. El resto son módulos por rol (hoy Placeholder).
import type { SeccionConfig } from './admin/Configuracion'
import { ConfiguracionInicio } from './admin/ConfiguracionInicio'   // TODA LA CONFIGURACIÓN (15 dic 2026)
import { ETAPAS_PEDIDOS } from '../app/roles'   // ETAPAS de Pedidos (1 dic 2026)
import type { EtapaEnvio } from '../data/ops/seguimientoVista'
import { Proveedores } from './admin/Proveedores'
import { Carteras } from './admin/Carteras'
import { HorarioAtencionPantalla } from './admin/HorarioAtencion'
import { CostosEnvio } from './logistics/CostosEnvio'
import { Embudo } from './sales/Embudo'   // CRM (2 nov 2026)
import { LlamarHoy } from './sales/LlamarHoy'
// PROSPECCIÓN (15 nov 2026)
import { Cargando } from '../app/EmptyState'
import { BotonAvisos } from '../app/BotonAvisos'
import React, { useEffect } from 'react'
import { useRole } from '../auth/RoleContext'
import { Placeholder } from './Placeholder'
// Pantallas con recharts: lazy para que la librería no cargue hasta abrirlas.
const Tablero = lazyPantalla(() => import('./admin/Tablero').then((m) => m.Tablero))
const Ventas = lazyPantalla(() => import('./admin/Ventas').then((m) => m.Ventas))
import { Pestanas } from '../app/Pestanas'
import { COMMON_SCREEN, CHAT_SCREEN, getRole, puedeStryvCare, type RoleKey } from '../app/roles'
import { FEATURES } from '../app/config'
import { Icon } from '../app/icons'
import { RoleHome } from './home/RoleHome'   // CHV2-B · Inicio por rol
import { lazyPantalla } from '../app/lazyPantalla'

// PERF · pantallas bajo demanda (antes todas viajaban en el paquete inicial, ~460 KB gz). Inicio y Placeholder quedan
// directos: son lo primero que se ve.
const Difusiones = lazyPantalla(() => import('./sales/Difusiones').then((m) => m.Difusiones))
const Seguimientos = lazyPantalla(() => import('./Seguimientos').then((m) => m.Seguimientos))
const MisVentas = lazyPantalla(() => import('./sales/MisVentas').then((m) => m.MisVentas))   // MIS VENTAS (23 nov 2026)
const MisComisiones = lazyPantalla(() => import('./sales/MisComisiones').then((m) => m.MisComisiones))
const LinksPago = lazyPantalla(() => import('./cobros/LinksPago').then((m) => m.LinksPago))   // LINK DE PAGO (2 nov 2026)
const ClasificarCartera = lazyPantalla(() => import('./ClasificarCartera').then((m) => m.ClasificarCartera))
const ProductosClientes = lazyPantalla(() => import('./sales/ProductosClientes').then((m) => m.ProductosClientes))
const CarteraPlazos = lazyPantalla(() => import('./sales/CarteraPlazos').then((m) => m.CarteraPlazos))
const MiVerificacion = lazyPantalla(() => import('./doctor/MiVerificacion').then((m) => m.MiVerificacion))
const Bandeja = lazyPantalla(() => import('./Bandeja').then((m) => m.Bandeja))
const Solicitudes = lazyPantalla(() => import('./Solicitudes').then((m) => m.Solicitudes))
const Calendario = lazyPantalla(() => import('./Calendario').then((m) => m.Calendario))
const Clientes = lazyPantalla(() => import('./Clientes').then((m) => m.Clientes))
const CommonView = lazyPantalla(() => import('./CommonView').then((m) => m.CommonView))
const Chat = lazyPantalla(() => import('./hub/Chat').then((m) => m.Chat))
const StryvCare = lazyPantalla(() => import('./stryv/StryvCare').then((m) => m.StryvCare))
const Catalogo = lazyPantalla(() => import('./doctor/Catalogo').then((m) => m.Catalogo))
const CatalogoPantalla = lazyPantalla(() => import('./doctor/Catalogo').then((m) => m.CatalogoPantalla))
const MisPedidos = lazyPantalla(() => import('./doctor/MisPedidos').then((m) => m.MisPedidos))
const Historial = lazyPantalla(() => import('./doctor/Historial').then((m) => m.Historial))
const MisPagosFacturas = lazyPantalla(() => import('./doctor/MisPagosFacturas').then((m) => m.MisPagosFacturas))
const MiCuenta = lazyPantalla(() => import('./doctor/MiCuenta').then((m) => m.MiCuenta))
const MisDatos = lazyPantalla(() => import('./doctor/MiCuenta').then((m) => m.MisDatos))
const Existencias = lazyPantalla(() => import('./warehouse/Existencias').then((m) => m.Existencias))
const Surtido = lazyPantalla(() => import('./warehouse/Surtido').then((m) => m.Surtido))
const HoyAlmacen = lazyPantalla(() => import('./warehouse/HoyAlmacen').then((m) => m.HoyAlmacen))
const Caducidades = lazyPantalla(() => import('./warehouse/Caducidades').then((m) => m.Caducidades))
const Entradas = lazyPantalla(() => import('./warehouse/Entradas').then((m) => m.Entradas))
const Devoluciones = lazyPantalla(() => import('./warehouse/Devoluciones').then((m) => m.Devoluciones))
const Cola = lazyPantalla(() => import('./packing/Cola').then((m) => m.Cola))
const Guias = lazyPantalla(() => import('./packing/Guias').then((m) => m.Guias))
const Seguimiento = lazyPantalla(() => import('./logistics/Seguimiento').then((m) => m.Seguimiento))
// Pedidos → En camino: solo lo que ya salió (Alberto, 2 dic 2026).
// 18 dic 2026 (Alberto: «tampoco tiene orden»): en «En camino» solo lo que va en camino; lo entregado vive en «Entregados».
const SOLO_YA_SALIO: EtapaEnvio[] = ['en_camino']
const SOLO_ENTREGADOS: EtapaEnvio[] = ['entregado']
const Despacho = lazyPantalla(() => import('./logistics/Despacho').then((m) => m.Despacho))
const MisEntregas = lazyPantalla(() => import('./driver/MisEntregas').then((m) => m.MisEntregas))
const AgendaEntregas = lazyPantalla(() => import('./logistics/AgendaEntregas').then((m) => m.AgendaEntregas))
const Trazabilidad = lazyPantalla(() => import('./admin/Trazabilidad').then((m) => m.Trazabilidad))
const ParaRecoger = lazyPantalla(() => import('./logistics/ParaRecoger').then((m) => m.ParaRecoger))
const PlantillasMeta = lazyPantalla(() => import('./admin/PlantillasMeta').then((m) => m.PlantillasMeta))
const DoctoresDirectorio = lazyPantalla(() => import('./admin/DoctoresDirectorio').then((m) => m.DoctoresDirectorio))
const ClientesRepetidos = lazyPantalla(() => import('./admin/ClientesRepetidos').then((m) => m.ClientesRepetidos))   // FUSIÓN DE REPETIDOS (23 nov 2026)
const Doctores = lazyPantalla(() => import('./admin/Doctores').then((m) => m.Doctores)) // cockpit de verificación (av_verif); av_doc queda como directorio comercial
const Facturacion = lazyPantalla(() => import('./admin/Facturacion').then((m) => m.Facturacion))
const PagosPorValidar = lazyPantalla(() => import('./admin/PagosPorValidar').then((m) => m.PagosPorValidar))
const RevisionEconomica = lazyPantalla(() => import('./admin/RevisionEconomica').then((m) => m.RevisionEconomica))   // PAY-EXP-01A-3
const ExamenRobot = lazyPantalla(() => import('./admin/ExamenRobot').then((m) => m.ExamenRobot))   // EXAMEN DEL ROBOTSITO (10 dic 2026)
const Finanzas = lazyPantalla(() => import('./admin/Finanzas').then((m) => m.Finanzas))
const CierreCaja = lazyPantalla(() => import('./admin/CierreCaja').then((m) => m.CierreCaja))
const Bitacora = lazyPantalla(() => import('./admin/Bitacora').then((m) => m.Bitacora))
const MapaChoferes = lazyPantalla(() => import('./logistics/MapaChoferes').then((m) => m.MapaChoferes))   // CHOFER EN EL MAPA
const ErroresApp = lazyPantalla(() => import('./admin/ErroresApp').then((m) => m.ErroresApp))   // BLOQUE1
const Reabastecimiento = lazyPantalla(() => import('./admin/Reabastecimiento').then((m) => m.Reabastecimiento))
const ControlInventario = lazyPantalla(() => import('./admin/ControlInventario').then((m) => m.ControlInventario))
const Disposicion = lazyPantalla(() => import('./admin/ControlInventario').then((m) => m.Disposicion))
const Equipo = lazyPantalla(() => import('./admin/Equipo').then((m) => m.Equipo))
const CatalogoAdmin = lazyPantalla(() => import('./admin/Contenido').then((m) => m.CatalogoAdmin))
const SitioWeb = lazyPantalla(() => import('./admin/Contenido').then((m) => m.SitioWeb))
const Precios = lazyPantalla(() => import('./admin/Precios').then((m) => m.Precios))
const HorariosLibres = lazyPantalla(() => import('./pos/HorariosLibres').then((m) => m.HorariosLibres))   // 4 dic 2026 (Roberto)
const Promociones = lazyPantalla(() => import('./admin/Promociones').then((m) => m.Promociones))
const FacturaGlobalPantalla = lazyPantalla(() => import('./admin/FacturaGlobal').then((m) => m.FacturaGlobalPantalla))
const RevisionFiscal = lazyPantalla(() => import('./admin/RevisionFiscal').then((m) => m.RevisionFiscal))
const Comunicaciones = lazyPantalla(() => import('./admin/Comunicaciones').then((m) => m.Comunicaciones))
const Comisiones = lazyPantalla(() => import('./admin/Comisiones').then((m) => m.Comisiones))
const VentasEquipo = lazyPantalla(() => import('./sales/VentasEquipo').then((m) => m.VentasEquipo))   // VENTAS DEL EQUIPO (jefe de ventas)
const Configuracion = lazyPantalla(() => import('./admin/Configuracion').then((m) => m.Configuracion))
const Conocimiento = lazyPantalla(() => import('./admin/Conocimiento').then((m) => m.Conocimiento)) // CC-3
const ManualVentas = lazyPantalla(() => import('./admin/ManualVentas').then((m) => m.ManualVentas)) // R4-C10
const AsesoraIA = lazyPantalla(() => import('./admin/AsesoraIA').then((m) => m.AsesoraIA)) // IA mejor que el humano
const AtencionComercialPantalla = lazyPantalla(() => import('./admin/AtencionComercial').then((m) => m.AtencionComercialPantalla)) // CC-7
const CarteraHorarioPantalla = lazyPantalla(() => import('./admin/AtencionComercial').then((m) => m.CarteraHorarioPantalla)) // CC-7
const Mermas = lazyPantalla(() => import('./admin/Mermas').then((m) => m.Mermas))
const Importar = lazyPantalla(() => import('./admin/Importar').then((m) => m.Importar))
const Eventos = lazyPantalla(() => import('./pos/Eventos').then((m) => m.Eventos))
const MiCustodia = lazyPantalla(() => import('./sales/MiCustodia').then((m) => m.MiCustodia))
const ExistenciasVentas = lazyPantalla(() => import('./sales/Existencias').then((m) => m.Existencias))   // 8 dic · Toño: ver existencias antes de vender
const Custodia = lazyPantalla(() => import('./warehouse/Custodia').then((m) => m.Custodia))
const Custodias = lazyPantalla(() => import('./admin/Custodias').then((m) => m.Custodias))
const Caja = lazyPantalla(() => import('./pos/Caja').then((m) => m.Caja))
const VentasEvento = lazyPantalla(() => import('./pos/VentasEvento').then((m) => m.VentasEvento))
const ChatCanonico = lazyPantalla(() => import('./chat/ChatCanonico').then((m) => m.ChatCanonico))
const AsesoriasPantalla = lazyPantalla(() => import('./chat/Asesorias').then((m) => m.AsesoriasPantalla))

// Pantallas reales ya construidas (por key de pantalla).
export const SCREENS: Record<string, () => React.ReactNode> = {
  inicio: () => <RoleHome />,   // CHV2-B · entrada de todos los roles
  bandeja: () => <Bandeja />,
  dis_solicitudes: () => <Solicitudes />,
  dis_calendario: () => <Calendario />,
  clientes: () => <Clientes />,
  catalogo: () => <CatalogoPantalla />,
  pedidosdr: () => <MisPedidos />,
  hist: () => <Historial />,
  pagosdr: () => <MisPagosFacturas />,
  g_pedidosdr: () => <Pestanas grupo="g_pedidosdr" pestanas={[{ key: 'pedidosdr', label: 'En curso', render: () => <MisPedidos /> }, { key: 'hist', label: 'Historial', render: () => <Historial /> }, { key: 'pagosdr', label: 'Pagos y facturas', render: () => <MisPagosFacturas /> }]} />,
  g_cuenta: () => <Pestanas grupo="g_cuenta" pestanas={[{ key: 'mi_cuenta', label: 'Mi cuenta', render: () => <MiCuenta /> }, { key: 'mi_datos', label: 'Direcciones y facturación', render: () => <MisDatos /> }, { key: 'mi_verificacion', label: 'Verificación', render: () => <MiVerificacion /> }]} />,   // TIENDA · cuenta del doctor
  mi_cuenta: () => <MiCuenta />,
  mi_datos: () => <MisDatos />,
  asist: () => <RedirigirChat />,   // UX-1 · alias heredado ('Asistente IA') → la conversación canónica
  stock: () => <Existencias />,
  alm_hoy: () => <HoyAlmacen />,   // ALM-1 · sin entrada de menú: Inicio de Almacén la incluye
  surtido: () => <Surtido />,
  caduc: () => <Caducidades />,
  entradas: () => <Entradas />,
  devoluciones: () => <Devoluciones />,
  cola: () => <Cola />,
  guia: () => <Guias />,
  seguimiento: () => <Seguimiento />,
  despacho: () => <Despacho />,
  driver_home: () => <MisEntregas />,
  agenda_entregas: () => <AgendaEntregas />,
  costos_envio: () => <CostosEnvio />,   // COSTOS DE ENVÍO (28 nov 2026)   // ENT-H · Almacén y Chofer (Dirección la ve como pestaña de Envíos)
  tablero: () => <Tablero />,
  av_ventas: () => <Ventas />,
  av_traza: () => <Trazabilidad />,
  av_doc: () => <DoctoresDirectorio />,
  av_verif: () => <Doctores />, // "Por verificar": gate del canal comercial (profiles.verified)
  av_fin: () => <Facturacion />,
  av_fiscal: () => <RevisionFiscal />,
  av_mensajes: () => <Comunicaciones />,
  av_pagos: () => <PagosPorValidar />,
  av_revision: () => <RevisionEconomica />,
  av_finanzas: () => <Finanzas />,
  av_cierre: () => <CierreCaja />,
  av_audit: () => <Bitacora />,
  cfg_inicio: () => <ConfiguracionInicio pantalla={pantallaConfig} />,
  horarios_libres: () => <HorariosLibres />,
  examen_robot: () => <ExamenRobot />,   // la abre «Toda la configuración»   // TODA LA CONFIGURACIÓN (15 dic 2026)
  sistema_errores: () => <ErroresApp />,
  mapa_choferes: () => <MapaChoferes />,
  av_inv: () => <Pestanas grupo="g_compras_dir" pestanas={[{ key: 'av_inv_compras', label: 'Compras', render: () => <Reabastecimiento /> }, { key: 'proveedores', label: 'Proveedores', render: () => <Proveedores /> }]} />,   // PROVEEDORES (28 nov 2026)
  proveedores: () => <Proveedores />,
  compras: () => <Reabastecimiento />,
  av_equipo: () => <Equipo />,
  av_catalogo: () => <CatalogoAdmin />,
  av_precios: () => <Precios />,
  av_promociones: () => <Promociones />,   // PROMO-2 · pestaña de Catálogo
  av_comisiones: () => <Comisiones />,
  ventas_equipo: () => <VentasEquipo />,
  av_conocimiento: () => <Conocimiento />,
  av_manual_ventas: () => <ManualVentas />,   // R4-C10
  av_ia: () => <AsesoraIA />,
  av_atencion: () => <AtencionComercialPantalla />,   // CC-7 · Conversaciones → Bandeja
  av_cartera: () => <Carteras />,       // CARTERAS (28 nov 2026) · Equipo → Carteras
  conv_horario: () => <HorarioAtencionPantalla />,   // Conversaciones → Horario y reparto
  av_config: () => <Configuracion />,
  av_mermas: () => <Mermas />,
  av_control_inv: () => <ControlInventario />,
  av_import: () => <Importar />,
  carga_inventario: () => <Importar solo="inventario" />,   // ALMACÉN · Alberto carga el inventario desde Excel
  av_sitio: () => <SitioWeb />,
  eventos: () => <Eventos />,
  caja: () => <Caja />,
  vev: () => <VentasEvento />,
  consigna: () => <MiCustodia />,
  consigna_alm: () => <Custodia />,
  disponer_alm: () => <Disposicion almacen />,   // 10 dic 2026: Alberto decide el destino; merma la autoriza Dirección
  av_custodias: () => <Custodias />,
  // CC-2 · conversación canónica
  chat_cc: () => <ChatCanonico embebido barra={<BotonAvisos />} />,
  mi_verificacion: () => <MiVerificacion />,   // cuenta ≠ verificación
  asesorias: () => <AsesoriasPantalla />,   // CC-7 · Dirección vs vendedor
  productos_clientes: () => <ProductosClientes />,   // HERRAMIENTAS DEL VENDEDOR · quién compró cada producto
  cartera_plazos: () => <CarteraPlazos />,   // CARTERA-PLAZO · por vencer + competencia
  links_pago: () => <LinksPago />,
  mis_ventas: () => <MisVentas />,
  mis_comisiones: () => <MisComisiones />,   // 15 dic 2026 · factura e historial de comisiones del vendedor
  av_links: () => <LinksPago />,
  crm_embudo: () => <Embudo />,
  llamar_hoy: () => <LlamarHoy />,   // PROSPECCIÓN (15 nov 2026) · a quién llamar hoy   // CRM (2 nov 2026) · embudo de ventas
  seguimientos: () => <Seguimientos />,   // HERRAMIENTAS DEL VENDEDOR · pendientes por retomar
  difusiones: () => <Difusiones />,   // HERRAMIENTAS DEL VENDEDOR · listas y difusiones
  // ── MENÚ DE DIRECCIÓN AGRUPADO (dueño, 17 oct 2026) · una entrada, pestañas internas; las claves sueltas siguen arriba ──
  g_clientes: () => <Pestanas grupo="g_clientes" pestanas={[{ key: 'av_doc', label: 'Clientes', render: () => <DoctoresDirectorio /> }, { key: 'av_repetidos', label: 'Repetidos', render: () => <ClientesRepetidos /> }, { key: 'crm_embudo', mas: true, label: 'Embudo de ventas', render: () => <Embudo /> }, { key: 'cartera_plazos', label: 'Plazos de cartera', render: () => <CarteraPlazos /> }, { key: 'av_verif', label: 'Por verificar', render: () => <Doctores /> }, { key: 'av_clasificar', label: 'Clasificar', render: () => <ClasificarCartera abiertoInicial /> }]} />,   // MENÚ SIN DUPLICADOS (26 nov 2026): «Difusiones» vive solo en Conversaciones
  g_conversaciones: () => <Pestanas grupo="g_conversaciones" pestanas={[{ key: 'av_atencion', label: 'Bandeja', render: () => <AtencionComercialPantalla /> }, { key: 'asesorias', label: 'Asignadas', render: () => <AsesoriasPantalla /> }, { key: 'seguimientos', label: 'Pendientes', render: () => <Seguimientos /> }]} />,
  g_difusiones: () => <Pestanas grupo="g_difusiones" pestanas={[{ key: 'difusiones', label: 'Difusiones', render: () => <Difusiones /> }, { key: 'av_mensajes', label: 'Correos al cliente', render: () => <Comunicaciones /> }]} />,   // 15 dic 2026 (David)
  g_catalogo: () => <Pestanas grupo="g_catalogo" pestanas={[{ key: 'av_catalogo', label: 'Productos', render: () => <CatalogoAdmin /> }, { key: 'av_precios', label: 'Precios', render: () => <Precios /> }, { key: 'av_promociones', label: 'Promociones', render: () => <Promociones /> }, { key: 'av_conocimiento', label: 'Conocimiento de producto', render: () => <Conocimiento /> }, { key: 'av_manual_ventas', label: 'Manual de ventas', render: () => <ManualVentas /> }]} />,
  av_existencias: () => <Existencias />,
  av_entradas: () => <Entradas />,
  // Dirección corrige conteos al alza y registra entradas sin compra (solo admin en el servidor): antes no tenía cómo llegar.
  g_inventario: () => <Pestanas grupo="g_inventario" pestanas={[{ key: 'av_existencias', label: 'Existencias', render: () => <Existencias /> }, { key: 'av_entradas', label: 'Entradas', render: () => <Entradas /> }, { key: 'av_traza', label: 'Trazabilidad', render: () => <Trazabilidad /> }, { key: 'av_mermas', label: 'Mermas', render: () => <Mermas /> }, { key: 'av_control_inv', label: 'Control de inventario', render: () => <ControlInventario /> }]} />,
  // 15 dic 2026 (David: «no me gusta que los hayas escondido tanto»): Eventos con su entrada en el menú y sus pestañas a la vista.
  g_eventos_dir: () => <Pestanas grupo="g_eventos_dir" pestanas={[{ key: 'eventos', label: 'Eventos', render: () => <Eventos /> }, { key: 'av_custodias', label: 'Custodias', render: () => <Custodias /> }, { key: 'vev', label: 'Ventas desde custodia', render: () => <VentasEvento /> }]} />,
  plantillas_wa: () => <div className="card" style={{ padding: 16 }}><PlantillasMeta /></div>,   // WA-PLANTILLAS-ALM · Almacén (Alberto)
  // ── MENÚ CORTO de Almacén (26 nov 2026, auditoría de UX): las pantallas de siempre, juntas por lo que son ──
  // MENÚ CORTO de Ventas (27 nov 2026): seguimiento de la cartera, herramientas para vender y, para el jefe de ventas, su equipo.
  g_seg_ven: () => <Pestanas grupo="g_seg_ven" pestanas={[{ key: 'seguimientos', label: 'Pendientes', render: () => <Seguimientos /> }, { key: 'cartera_plazos', label: 'Por vencer', render: () => <CarteraPlazos /> }, { key: 'crm_embudo', label: 'Embudo de ventas', render: () => <Embudo /> }]} />,
  g_herr_ven: () => <Pestanas grupo="g_herr_ven" pestanas={[{ key: 'productos_clientes', label: 'Productos', render: () => <ProductosClientes /> }, { key: 'existencias_ven', label: 'Existencias', render: () => <ExistenciasVentas /> }, { key: 'consigna', label: 'Mi inventario', render: () => <MiCustodia /> }, { key: 'difusiones', label: 'Difusiones', render: () => <Difusiones /> }, { key: 'av_promociones', label: 'Promociones', render: () => <Promociones /> }, { key: 'horarios_libres', label: 'Horarios libres', render: () => <HorariosLibres /> }]} />,
  g_equipo_ven: () => <Pestanas grupo="g_equipo_ven" pestanas={[{ key: 'ventas_equipo', label: 'Ventas del equipo', render: () => <VentasEquipo /> }, { key: 'av_comisiones', label: 'Metas y comisiones', render: () => <Comisiones /> }]} />,
  g_inv_alm: () => <Pestanas grupo="g_inv_alm" pestanas={[{ key: 'stock', label: 'Existencias', render: () => <Existencias /> }, { key: 'caduc', label: 'Por caducar', render: () => <Caducidades /> }, { key: 'devoluciones', label: 'Devoluciones', render: () => <Devoluciones /> }, { key: 'disponer_alm', label: 'Destino de devoluciones', render: () => <Disposicion almacen /> }, { key: 'consigna_alm', label: 'Custodia', render: () => <Custodia /> }]} />,
  g_ent_alm: () => <Pestanas grupo="g_ent_alm" pestanas={[{ key: 'entradas', label: 'Recibir mercancía', render: () => <Entradas /> }, { key: 'compras', label: 'Compras a proveedores', render: () => <Reabastecimiento /> }, { key: 'proveedores', label: 'Proveedores', render: () => <Proveedores /> }]} />,
  g_promo_alm: () => <Pestanas grupo="g_promo_alm" pestanas={[{ key: 'av_promociones', label: 'Promociones', render: () => <Promociones /> }, { key: 'plantillas_wa', label: 'Plantillas de WhatsApp', render: () => <div className="card" style={{ padding: 16 }}><PlantillasMeta /></div> }]} />,
  g_catsitio: () => <Pestanas grupo="g_catsitio" pestanas={[{ key: 'av_catalogo', label: 'Catálogo', render: () => <CatalogoAdmin /> }, { key: 'av_sitio', label: 'Sitio web', render: () => <SitioWeb /> }]} />,
  g_eventos: () => <Pestanas grupo="g_eventos" pestanas={[{ key: 'eventos', label: 'Eventos', render: () => <Eventos /> }, { key: 'caja', label: 'Punto de venta', render: () => <Caja /> }, { key: 'vev', label: 'Ventas desde custodia', render: () => <VentasEvento /> }]} />,
  g_inv_aux: () => <Pestanas grupo="g_inv_aux" pestanas={[{ key: 'stock', label: 'Existencias', render: () => <Existencias /> }, { key: 'caduc', label: 'Por caducar', render: () => <Caducidades /> }]} />,
  // ETAPAS (1 dic 2026, dueño aprobó del PDF «Una interfaz más directa por rol»): Pedidos por etapa del recorrido. Ninguna
  // pantalla se quita: Guías, Despacho, Horarios y Costos viven dentro de «Por enviar»; Seguimiento y Choferes en ruta
  // dentro de «En camino». Los avisos que apuntan a esas claves abren su etapa con la pantalla elegida.
  g_pedidos_aux: () => <Pestanas grupo="g_pedidos_aux" pestanas={[
    { key: 'surtido', label: 'Preparar', render: () => <Surtido /> },
    { key: 'etapa_enviar', label: ETAPAS_PEDIDOS.etapa_enviar, hijos: [
      { key: 'cola', label: 'Pedidos listos', render: () => <Cola /> },
      { key: 'despacho', label: 'Despacho', render: () => <Despacho /> },
      { key: 'agenda_entregas', label: 'Horarios', render: () => <AgendaEntregas sinTitulo /> }] },
    { key: 'para_recoger', label: 'Para recoger', render: () => <ParaRecoger /> },
    { key: 'entregados', label: 'Entregados', render: () => <Seguimiento soloEtapas={SOLO_ENTREGADOS} /> }]} />,   // Auxiliar: mismas etapas que Alberto (+ historial de entregados, 10 dic)
  g_pedidos: () => <Pestanas grupo="g_pedidos" pestanas={[
    { key: 'surtido', label: 'Preparar', render: () => <Surtido /> },
    { key: 'etapa_enviar', label: ETAPAS_PEDIDOS.etapa_enviar, hijos: [
      { key: 'cola', label: 'Pedidos listos', render: () => <Cola /> },
      { key: 'guia', label: 'Guías', render: () => <Guias /> },
      { key: 'despacho', label: 'Despacho', render: () => <Despacho /> },
      { key: 'agenda_entregas', label: 'Horarios', render: () => <AgendaEntregas sinTitulo /> },
      { key: 'costos_envio', label: 'Costos de envío', render: () => <CostosEnvio /> }] },
    { key: 'etapa_camino', label: ETAPAS_PEDIDOS.etapa_camino, hijos: [
      { key: 'seguimiento', label: 'Seguimiento', render: () => <Seguimiento soloEtapas={SOLO_YA_SALIO} /> },
      { key: 'mapa_choferes', label: 'Choferes en ruta', render: () => <MapaChoferes /> }] },
    // HISTORIAL (10 dic 2026, David: «¿por qué en Almacén no aparece un historial de todos los envíos ya entregados?»).
    // Existía, pero escondido en En camino → Seguimiento → Entregados; ahora es su propia etapa.
    { key: 'entregados', label: 'Entregados', render: () => <Seguimiento soloEtapas={SOLO_ENTREGADOS} /> },
    { key: 'para_recoger', label: 'Para recoger', render: () => <ParaRecoger /> }]} />,
  g_envios: () => <Pestanas grupo="g_envios" pestanas={[{ key: 'seguimiento', label: 'Seguimiento', render: () => <Seguimiento /> }, { key: 'surtido', label: 'Preparar', render: () => <Surtido /> }, { key: 'cola', label: 'Por enviar', render: () => <Cola /> }, { key: 'guia', mas: true, label: 'Guías', render: () => <Guias /> }, { key: 'despacho', label: 'Despacho', render: () => <Despacho /> }, { key: 'para_recoger', mas: true, label: 'Para recoger', render: () => <ParaRecoger /> }, { key: 'mapa_choferes', mas: true, label: 'Choferes en ruta', render: () => <MapaChoferes /> }, { key: 'agenda_entregas', label: 'Horarios de entrega', render: () => <AgendaEntregas sinTitulo /> }, { key: 'horarios_libres', mas: true, label: 'Horarios libres', render: () => <HorariosLibres /> }, { key: 'costos_envio', mas: true, label: 'Costos de envío', render: () => <CostosEnvio /> }]} />,
  g_diseno: () => <Pestanas grupo="g_diseno" pestanas={[{ key: 'dis_solicitudes', label: 'Solicitudes de recurso', render: () => <Solicitudes /> }, { key: 'dis_calendario', label: 'Calendario', render: () => <Calendario /> }]} />,   // MENÚ SIN DUPLICADOS (26 nov 2026) · Diseño de Dirección en una entrada
  g_finanzas: () => <Pestanas grupo="g_finanzas" pestanas={[{ key: 'av_finanzas', label: 'Finanzas', render: () => <Finanzas /> }, { key: 'av_cierre', label: 'Cierre de caja', render: () => <CierreCaja /> }]} />,
  g_cobros: () => <Pestanas grupo="g_cobros" pestanas={[{ key: 'av_pagos', label: 'Pagos por validar', render: () => <PagosPorValidar /> }, { key: 'av_links', label: 'Cobrar pedidos', render: () => <LinksPago /> }, { key: 'av_revision', label: 'Revisión económica', render: () => <RevisionEconomica /> }]} />,
  g_facturacion: () => <Pestanas grupo="g_facturacion" pestanas={[{ key: 'av_fin', label: 'Facturación', render: () => <Facturacion /> }, { key: 'av_global', label: 'Factura global', render: () => <FacturaGlobalPantalla /> }, { key: 'av_fiscal', label: 'Revisión fiscal', render: () => <RevisionFiscal /> }]} />,
  g_equipo: () => <Pestanas grupo="g_equipo" pestanas={[{ key: 'av_equipo', label: 'Personas', render: () => <Equipo /> }, { key: 'av_cartera', label: 'Carteras', render: () => <Carteras /> }, { key: 'av_comisiones', label: 'Metas y comisiones', render: () => <Comisiones /> }]} />,
  g_sistema: () => <ConfiguracionInicio pantalla={pantallaConfig} />,   // 15 dic 2026 (David): una sola pantalla; las pestañas repetían la portada (los enlaces a Bitácora, Asesora IA… la abren dentro)
}

// UX-1 · Enlaces/recuerdos a la pantalla retirada 'asist' caen en la conversación canónica (sin segunda implementación).
function RedirigirChat() {
  const { setScreen } = useRole()
  useEffect(() => { setScreen('chat_cc') }, [setScreen])
  return null
}

// «Toda la configuración» abre cada pantalla ahí mismo (sin cambiar de sección).
function pantallaConfig(key: string, seccion?: SeccionConfig): React.ReactNode {
  if (key === 'av_config' && seccion) return conCarga(<Configuracion seccion={seccion} />)
  const f = SCREENS[key]; return f ? conCarga(f()) : null
}
const conCarga = (el: React.ReactNode) => <React.Suspense fallback={<Cargando />}>{el}</React.Suspense>

export function renderScreen(role: RoleKey, screen: string, capabilities: string[] = []): React.ReactNode {
  if (screen === COMMON_SCREEN.key) {
    if (FEATURES.comunicacionInterna) return conCarga(<CommonView />)
    return <AddOnInactive title="Vista común" addon="Comunicación interna" />
  }
  if (screen === CHAT_SCREEN.key) {
    // Chat = comunicación interna: solo staff. Los doctores (clientes) no lo ven.
    if (!getRole(role).isStaff) return <Placeholder role={role} screen={screen} />
    if (FEATURES.comunicacionInterna) return conCarga(<Chat />)
    return <AddOnInactive title="Chat" addon="Comunicación interna" />
  }
  // STRYV Care: Dirección o quien tenga la capacidad 'stryv_care' (la Edge también lo exige).
  if (screen === 'stryv_care') return puedeStryvCare(role, capabilities) ? conCarga(<StryvCare />) : <Placeholder role={role} screen={screen} />
  const real = SCREENS[screen]
  if (real) return conCarga(real())
  return <Placeholder role={role} screen={screen} />
}

function AddOnInactive({ title, addon }: { title: string; addon: string }) {
  return (
    <div className="grid">
      <div className="eyebrow">Add-on no activo</div>
      <div className="card">
        <div className="sysnote" style={{ background: 'var(--warn-bg)', borderColor: '#EEDDB6', color: 'var(--warn)' }}>
          <Icon name="shield" />
          <span>
            <b>{title}</b> es parte del módulo <b>{addon}</b>, que no está contratado en este
            entorno. Actívalo en <code>config.ts</code> (FEATURES) para verlo.
          </span>
        </div>
      </div>
    </div>
  )
}
