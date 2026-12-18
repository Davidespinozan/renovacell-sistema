// BOTONES EN LA BARRA DE ARRIBA (18 dic 2026, Alberto: «estos dos están abajo y estorban a veces»). Las burbujas de
// Chats y del asistente ya no flotan sobre la pantalla: su botón se dibuja en la barra de arriba, junto a la campana
// (con su número o su punto). Las ventanas siguen flotando y no se cierran al cambiar de pantalla. Si la barra no existe
// (pruebas, pantallas sin barra), el botón se queda donde estaba.
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/** Un lugar fijo por botón, para que no cambien de orden al abrir o cerrar una ventana. */
export const LUGAR_ASISTENTE = 'top-lanz-asistente'
export const LUGAR_CHATS = 'top-lanz-chats'

export function EnBarra({ lugar, children }: { lugar: string; children: React.ReactNode }) {
  const [destino, setDestino] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const buscar = () => setDestino(document.getElementById(lugar))
    buscar()
    // La barra se vuelve a montar al cambiar de rol o de «Ver como…»: se sigue a la nueva.
    const obs = new MutationObserver(() => { const d = document.getElementById(lugar); setDestino((x) => (x === d ? x : d)) })
    obs.observe(document.body, { childList: true, subtree: true })
    return () => obs.disconnect()
  }, [lugar])
  return destino ? createPortal(children, destino) : <>{children}</>
}
