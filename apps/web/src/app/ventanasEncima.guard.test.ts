// VENTANAS ENCIMA (16 dic 2026, Toño: «Cambiar quién recibe… no están habilitados»). Esas ventanitas tenían una capa
// (z-index 60) MENOR que la ventana de la venta (.overlay = 80): se abrían detrás, borrosas, y no se podía escribir.
// Este candado evita que una ventana vuelva a declarar una capa menor que la base.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'

const raiz = resolve(__dirname, '..')
const archivos = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? archivos(p) : /\.tsx$/.test(f) && !/\.test\./.test(f) ? [p] : [] })

describe('ventanas sobre la ventana de la venta', () => {
  it('ninguna .overlay declara una capa menor que 80', () => {
    const malas = archivos(raiz).flatMap((p) => [...readFileSync(p, 'utf8').matchAll(/className="overlay"[^>]*zIndex:\s*(\d+)/g)].filter((m) => Number(m[1]) < 80).map(() => p.replace(raiz, '')))
    expect(malas).toEqual([])
  })
})
