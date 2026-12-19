// Hooks de Finanzas (gastos + cierres de caja). Mock hoy; con Supabase = tablas
// expenses / cash_closings. Solo Dirección los consume.
import { useSyncExternalStore } from 'react'
import { subscribe as subG, getSnapshot as snapG, addGasto, removeGasto, recargarGastos, type Gasto, type GastoCategoria } from '../store/gastosStore'
import { subscribe as subC, getSnapshot as snapC, registrarCierre, anularCierre, type Cierre } from '../store/cierresStore'
import { subscribe as subR, getSnapshot as snapR, autorizarReembolso, pagarReembolso, refundedByOrder, returnedByItem, type Refund, type RefundItem } from '../store/refundsStore'

export function useGastos() {
  const data = useSyncExternalStore(subG, snapG, snapG)
  return { data, addGasto, removeGasto, recargarGastos }
}

export function useCierres() {
  const data = useSyncExternalStore(subC, snapC, snapC)
  return { data, registrarCierre, anularCierre }
}

export function useRefunds() {
  const data = useSyncExternalStore(subR, snapR, snapR)
  // autorizar ≠ pagar: son dos comandos y dos hechos (W2).
  return { data, autorizarReembolso, pagarReembolso, refundedByOrder, returnedByItem }
}

export type { Gasto, GastoCategoria, Cierre, Refund, RefundItem }
