// Hook de solicitudes de recurso. Mock; con Supabase = tabla resource_requests.
import { useSyncExternalStore } from 'react'
import { subscribe, getSnapshot, addRequest, setStatus, deliver, remove, porTomar, type ResourceRequest, type ResourceStatus, type ResourceOrigin } from '../store/resourcesStore'

export function useResources() {
  const data = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return { data, addRequest, setStatus, deliver, remove }
}

/** Solicitudes del equipo por tomar; 0 si quien entra no tiene Diseño. */
export function useSolicitudesPorTomar(activo: boolean): number {
  const data = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return activo ? porTomar(data) : 0
}

export type { ResourceRequest, ResourceStatus, ResourceOrigin }
