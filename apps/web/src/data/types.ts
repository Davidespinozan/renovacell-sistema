// Tipos que reflejan EXACTAMENTE las tablas de packages/db/schema.sql.
// Mantener los nombres de campo idénticos a la BD para que conectar Supabase
// después sea solo cambiar el origen de datos, no las pantallas.

export type UUID = string
export type ISODate = string      // 'YYYY-MM-DD'
export type ISODateTime = string  // timestamptz
export type Json = Record<string, unknown> | null

export type RoleId =
  | 'admin' | 'doctor' | 'warehouse' | 'packing' | 'pos' | 'driver'

export interface Role {
  id: RoleId
  description: string | null
}

export interface Profile {
  id: UUID
  email: string | null
  full_name: string | null
  role_id: RoleId | null
  verified: boolean
  organization: string | null
  price_list_id?: UUID | null
  meta: Json
}

export interface Product {
  id: UUID
  sku: string
  name: string
  line: string | null      // 'prof' | 'cosm'
  category: string | null
  description: string | null
  price: number | null     // todos los productos llevan precio (null solo por compat. de esquema)
  unit: string | null
  image_url: string | null // imagen real del producto (Storage en el futuro)
  active?: boolean         // visible en el catálogo del doctor (default: true)
  metadata: Json           // interno (NO visible para no-admin)
  // Visibilidad por canal. `active` manda sobre ambas: si es falso, no se ve
  // en ningún lado. Estas solo deciden en qué escaparate aparece.
  show_landing?: boolean
  show_portal?: boolean
  // Modelo producto+variante (catálogo Odoo). family = agrupación visual; parent_product_id = la
  // variante apunta a su tarjeta padre; sellable = si se puede vender/agregar al carrito.
  family?: string | null
  parent_product_id?: UUID | null
  sellable?: boolean
  sobre_pedido?: boolean   // SOBRE PEDIDO (26 nov 2026) · se vende aunque no haya existencia
  junta_mayoreo?: boolean   // MAYOREO-50 · false = no suma a las 50 cajas del pedido (agujas H24/H36/HR, Mounjaro, Wegovy, Saxenda)
}

// Forma de la vista segura `products_safe` (sin metadata/costo/proveedor).
// Es lo que leen doctor y staff; el catálogo del portal usa ESTE tipo.
export type ProductSafe = Omit<Product, 'metadata'>

export interface ProductCost {
  product_id: UUID
  unit_cost: number | null
  supplier: string | null
  notes: string | null
  metadata: Json
  updated_at: ISODateTime
}

export interface Lot {
  id: UUID
  product_id: UUID
  lot_code: string
  manufacture_date: ISODate | null
  expiry_date: ISODate | null
  quantity: number
  location: string | null
  unit_cost?: number | null   // costo al que ENTRÓ el lote (compra/producción) → COGS real
  metadata: Json
}

export interface InventoryMovement {
  id: UUID
  lot_id: UUID
  change: number
  reason: string | null
  reference: string | null
  created_by: UUID | null
  created_at: ISODateTime
  unit_cost?: number | null // snapshot histórico del costo del lote en ese movimiento (Fase 2)
  order_id?: UUID | null    // pedido al que pertenece la salida o el regreso (W1); la demo usa `reference`
}

export type OrderStatus =
  | 'draft' | 'pending_payment' | 'paid' | 'picking' | 'packed'
  | 'shipped' | 'delivered' | 'fulfilled' | 'cancelled'

// W2 · vocabulario CERRADO y solo financiero (ck_orders_payment_status). 'parcial' = entró
// dinero pero no alcanza; 'failed' se conserva por compatibilidad y ningún comando lo escribe.
export type PaymentStatus = 'pending' | 'parcial' | 'paid' | 'refunded' | 'failed'

export interface Order {
  id: UUID
  external_ref: string | null
  doctor_id: UUID | null
  customer_id?: UUID | null    // identidad comercial (customers.id); independiente del portal
  total: number | null
  currency: string            // default 'MXN'
  status: OrderStatus | null
  payment_method: string | null
  payment_ref: string | null
  payment_status: PaymentStatus | null
  stripe_payment_id: string | null
  invoice_requested: boolean
  invoice_meta: Json
  shipping_meta: Json
  /** Flete cobrado (principal + envíos extra). Viene en ORDER_COLS; opcional porque los datos de prueba no lo traen. */
  shipping_cost?: number | null
  created_at: ISODateTime
}

export interface OrderItem {
  id: UUID
  order_id: UUID
  product_id: UUID | null
  lot_id: UUID | null
  qty: number
  unit_price: number | null
  /** DESCUENTOS (8 dic 2026) · precio normal cuando el renglón lleva descuento (unit_price = lo cobrado). */
  precio_lista?: number | null
  created_at: ISODateTime
}

export interface Shipment {
  id: UUID
  order_id: UUID
  carrier: string | null
  tracking_number: string | null
  label_url: string | null       // etiqueta/guía para imprimir (del agregador)
  label_path?: string | null     // 28 dic · el PDF de la guía subida a mano, en el almacén de archivos (para reimprimir)
  driver_id: UUID | null
  status: string | null
  dispatched_by?: string | null        // quién autorizó el despacho (Empaque/Admin)
  dispatched_at?: ISODateTime | null   // cuándo se entregó la carga al chofer
  load_confirmed_at?: ISODateTime | null // cuándo el chofer confirmó recibir la carga
  estimated_delivery_at: ISODateTime | null
  delivered_at: ISODateTime | null
  proof_image_url: string | null
  received_by: string | null    // nombre de quien recibió en destino (prueba de entrega)
  incident: ShipmentIncident | null // incidencia de entrega (ausente, dirección, rechazo…)
  created_at: ISODateTime
  pickup_confirmation?: string | null            // PAQ-B · confirmación de recolección de la paquetería (si se agendó)
  provider_meta?: Record<string, unknown> | null // PAQ-B · datos del proveedor (p. ej. la recolección agendada)
  paquete?: number                               // ENVÍOS EXTRA · 0 = principal, 1..n = envío extra del pedido
  provider?: string | null                       // EST-4 · dhl / t1 / estafeta (la recolección cambia según la paquetería)
}

export interface ShipmentIncident {
  type: string
  note: string | null
  at: ISODateTime
  resolved: boolean
}

export interface Prospect {
  id: UUID
  name: string | null
  email: string | null
  phone: string | null
  cedula: string | null
  source: string | null
  status: string | null
  assigned_to: UUID | null
  meta: Json
  created_at: ISODateTime
}

export interface Announcement {
  id: UUID
  title: string
  body: string | null
  start_at: ISODateTime | null
  end_at: ISODateTime | null
  created_by: UUID | null
  created_at: ISODateTime
  metadata: Json
}

export interface Asset {
  id: UUID
  key: string | null
  url: string | null
  uploaded_by: UUID | null
  tags: string[] | null
  metadata: Json
  created_at: ISODateTime
}

// --- Chat interno (tablas futuras: conversations / messages + realtime) ---
export interface Conversation {
  id: string
  kind: 'group' | 'dm'
  title: string | null      // título del grupo, o nombre del contacto en DM
  area: RoleId | 'miembros' | null   // grupo por área (opcional); 'miembros' = grupo con personas elegidas (3 dic 2026)
  member_ids: string[]
  created_at: ISODateTime
  last_message_at: ISODateTime | null
}

/** EQUIPO-ADJUNTOS · archivo de un mensaje del chat del equipo (bucket privado `equipo`). */
export interface Adjunto { path: string; nombre: string; tipo: string; tamano: number | null; clase: 'imagen' | 'video' | 'documento' }
export interface Message {
  id: string
  conversation_id: string
  sender_id: string
  sender_name: string | null
  body: string
  /** RESPONDER (19 nov 2026) · id del mensaje citado (misma conversación). */
  responde_a?: string | null
  adjunto?: Adjunto | null
  /** Solo en este navegador: el archivo aún se está subiendo. */
  subiendo?: boolean
  created_at: ISODateTime
}

// Estado estándar que devuelven los hooks de datos (igual con mock o Supabase).
export interface QueryResult<T> {
  data: T
  loading: boolean
  error: string | null
}
