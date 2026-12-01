// @vitest-environment jsdom
// SIN PARPADEO (1 dic 2026) · al recargar con sesión guardada no se ve el formulario de entrada.
import { describe, it, expect, beforeEach } from 'vitest'
import { haySesionGuardada } from '../auth/RoleContext'
beforeEach(() => localStorage.clear())
describe('haySesionGuardada', () => {
  it('detecta la sesión de Supabase guardada (sin leerla) y nada más', () => {
    expect(haySesionGuardada()).toBe(false)
    localStorage.setItem('otra-cosa', '1'); expect(haySesionGuardada()).toBe(false)
    localStorage.setItem('sb-amurlvlvfohwucvxfdot-auth-token', '{}'); expect(haySesionGuardada()).toBe(true)
  })
})
