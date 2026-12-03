import { useRef, useState } from 'react'
import type React from 'react'

// ARRASTRAR Y PEGAR ARCHIVOS EN EL CHAT (2 dic 2026, Alberto: «no me deja arrastrar imágenes al chat del equipo»).
// Antes solo servía el clip; al soltar una imagen el navegador la abría en lugar de mandarla. Ahora la conversación
// acepta archivos soltados encima y capturas pegadas con Ctrl+V / ⌘V, y los manda por el mismo camino que el clip.

export const traeArchivos = (dt: DataTransfer | null | undefined): boolean => !!dt && Array.from(dt.types ?? []).includes('Files')

export function useSoltarArchivos(alRecibir: (files: File[]) => void, activo: boolean) {
  const [encima, setEncima] = useState(false)
  const capas = useRef(0)   // dragenter/leave se disparan por cada hijo: se cuentan para no parpadear
  const soltar: React.HTMLAttributes<HTMLElement> = {
    onDragEnter: (e) => { if (!activo || !traeArchivos(e.dataTransfer)) return; e.preventDefault(); capas.current += 1; setEncima(true) },
    onDragOver: (e) => { if (!activo || !traeArchivos(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy' },
    onDragLeave: () => { if (capas.current === 0) return; capas.current -= 1; if (capas.current === 0) setEncima(false) },
    onDrop: (e) => {
      if (!traeArchivos(e.dataTransfer)) return
      e.preventDefault()   // aunque no se pueda mandar, que el navegador no abra el archivo encima del sistema
      capas.current = 0; setEncima(false)
      if (!activo) return
      const files = Array.from(e.dataTransfer.files ?? [])
      if (files.length) alRecibir(files)
    },
  }
  const alPegar = (e: React.ClipboardEvent) => {
    if (!activo) return
    const files = Array.from(e.clipboardData?.files ?? [])
    if (files.length) { e.preventDefault(); alRecibir(files) }
  }
  return { encima, soltar, alPegar }
}
