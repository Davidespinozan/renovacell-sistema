import React, { useEffect, useState } from 'react'

// CANTIDAD QUE SE PUEDE BORRAR (5 dic 2026, video de Ventas): al borrar el número para escribir otro, el campo quedaba
// vacío = «quitar producto» y desaparecía; había que escribir alrededor del 1 y salían 201 o 190. Ahora vacío es «estoy
// escribiendo»: el producto se queda, al entrar se selecciona el número (escribir lo reemplaza) y al salir vacío vuelve
// a la cantidad que tenía. Escribir 0 sigue quitándolo; el tope de existencia se ve al momento.
export function CampoCantidad({ qty, etiqueta, onPoner, testid = 'np-cantidad' }: { qty: number; etiqueta: string; onPoner: (texto: string) => void; testid?: string }) {
  const [texto, setTexto] = useState<string | null>(null)
  useEffect(() => { setTexto((t) => (t === '' ? t : null)) }, [qty])
  return (
    <input className="np-cant mono" type="number" inputMode="numeric" min={0} value={texto ?? String(qty)} aria-label={etiqueta}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => { const v = e.target.value; setTexto(v); if (v.trim() !== '') onPoner(v) }}
      onBlur={() => setTexto(null)}
      data-testid={testid} />
  )
}
