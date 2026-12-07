import { useSyncExternalStore } from 'react'
import { useMemo } from 'react'
import { subscribe, getSnapshot, addBankAccount, updateBankAccount, setDefaultBankAccount, setBankActive, esTarjeta } from '../store/companyBankStore'
import type { BankAccount } from '../store/companyBankStore'

export function useBankAccounts(): {
  /** Cuentas bancarias (a las que transfiere el cliente). NO incluye tarjetas de crédito. */
  data: BankAccount[]
  /** Tarjetas de crédito de la empresa: solo para pagar compras a proveedores. */
  tarjetas: BankAccount[]
  addBankAccount: typeof addBankAccount
  updateBankAccount: typeof updateBankAccount
  setDefaultBankAccount: typeof setDefaultBankAccount
  setBankActive: typeof setBankActive
} {
  const todas = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [data, tarjetas] = useMemo(() => [todas.filter((a) => !esTarjeta(a)), todas.filter(esTarjeta)], [todas])
  return { data, tarjetas, addBankAccount, updateBankAccount, setDefaultBankAccount, setBankActive }
}
