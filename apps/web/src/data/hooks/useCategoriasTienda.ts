// TIENDA (16 dic 2026) · categorías del catálogo del portal con cuántos productos tiene cada una y una foto que la
// representa (las de más productos primero). Las usan la cabecera de la tienda y la portada del doctor.
import { useMemo } from 'react'
import { useProducts, isPortalProduct } from './useProducts'
import { esRegaloSuelto } from '../ops/productVariants'

export interface CategoriaTienda { nombre: string; n: number; foto: string | null }
export function useCategoriasTienda(): CategoriaTienda[] {
  const { data: products } = useProducts()
  return useMemo(() => {
    const m = new Map<string, { n: number; foto: string | null }>()
    for (const p of products) {
      if (!isPortalProduct(p) || esRegaloSuelto(p) || p.parent_product_id || !p.category?.trim()) continue
      const c = m.get(p.category) ?? { n: 0, foto: null }
      c.n += 1; if (!c.foto && p.image_url) c.foto = p.image_url
      m.set(p.category, c)
    }
    return [...m.entries()].map(([nombre, v]) => ({ nombre, ...v })).sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'))
  }, [products])
}
