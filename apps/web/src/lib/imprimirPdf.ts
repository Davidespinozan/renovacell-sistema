// IMPRIMIR UN PDF AL SUBIRLO (7 dic 2026, Alberto: «al momento de subir la guía al sistema, ¿me la puede imprimir o me
// sale para imprimir?»). El PDF se carga en un marco oculto y se abre el cuadro de impresión del navegador; si el
// navegador no deja imprimir desde el marco, se abre el PDF en otra pestaña para imprimirlo desde ahí.
export function imprimirPdf(archivo: Blob): void {
  const url = URL.createObjectURL(archivo)
  const viejo = document.getElementById('imprimir-pdf-marco')
  if (viejo) viejo.remove()
  const marco = document.createElement('iframe')
  marco.id = 'imprimir-pdf-marco'
  marco.setAttribute('aria-hidden', 'true')
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  marco.src = url
  marco.onload = () => {
    setTimeout(() => {
      try {
        marco.contentWindow?.focus()
        marco.contentWindow?.print()
      } catch {
        window.open(url, '_blank')
      }
    }, 300)
  }
  document.body.appendChild(marco)
  // Se suelta el archivo al rato (el cuadro de impresión ya lo tiene cargado).
  setTimeout(() => { URL.revokeObjectURL(url); marco.remove() }, 10 * 60 * 1000)
}
