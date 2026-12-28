// COMISIONES DEL MES · lo calculado contra lo registrado (28 dic 2026, David: «¿qué de las comisiones?»).
// El camino para pagarlas existe desde el 30 nov: el vendedor sube el CFDI de su comisión, Dirección lo revisa y al
// pagarlo queda solo el gasto de «Comisiones». Lo que faltaba era saber que falta: no había ninguna factura subida ni
// ningún gasto registrado, con una cifra de seis dígitos ya ganada. Aquí no se recalcula nada: viene del servidor con la MISMA
// regla de «Metas y comisiones» (comisión = tasa × los productos cobrados de lo que vendió, más la del jefe de ventas).
import React, { useCallback, useEffect, useState } from 'react'
import { money } from '../../lib/format'
import { comisionesDelMes, type ResumenComisiones } from '../../data/ops/gastosFijos'

const pct = (t: number) => `${(t * 100).toFixed(t * 100 % 1 === 0 ? 0 : 1)}%`

export function ComisionesDelMes({ desde, hasta, etiqueta }: { desde: string; hasta: string; etiqueta: string }) {
  const [r, setR] = useState<ResumenComisiones | null>(null)
  const cargar = useCallback(async () => { const x = await comisionesDelMes(desde, hasta); if (x.ok) setR(x.data) }, [desde, hasta])
  useEffect(() => { void cargar() }, [cargar])
  if (!r || (r.calculada <= 0 && r.registrado <= 0)) return null
  const falta = Math.round((r.calculada - r.registrado) * 100) / 100
  return (
    <section className="card fin2-sec" style={{ padding: 0 }} data-testid="comisiones-del-mes">
      <div className="fin2-sec-head">
        <h3 className="fin2-tit" style={{ margin: 0 }}>Comisiones de {etiqueta}</h3>
      </div>
      <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 20px 10px' }}>
        Lo que el equipo se ganó en el periodo, con la misma cuenta de <b>Metas y comisiones</b>: la tasa de cada quien
        sobre los productos cobrados de lo que vendió. Para que quede pagado y contabilizado, cada vendedor sube la
        factura de su comisión y Dirección la paga; al pagarla entra sola como gasto de Comisiones.
      </p>
      <div className="pd-kpis ce-kpis">
        <div className="pd-kpi"><span className="pd-kpi-t">Ganado en el periodo</span><b className="pd-kpi-v">{money(r.calculada)}</b><span className="pd-kpi-p">según lo cobrado atribuido a cada quien</span></div>
        <div className="pd-kpi"><span className="pd-kpi-t">Registrado como gasto</span><b className="pd-kpi-v">{money(r.registrado)}</b><span className="pd-kpi-p">{r.facturas === 0 ? 'ninguna factura de comisión subida' : `${r.facturas} factura${r.facturas === 1 ? '' : 's'} de comisión`}</span></div>
        <div className={'pd-kpi' + (falta > 0 ? ' pd-kpi--dang' : ' pd-kpi--ok')}><span className="pd-kpi-t">Falta por registrar</span><b className="pd-kpi-v">{money(Math.max(0, falta))}</b><span className="pd-kpi-p">{falta > 0 ? 'la utilidad sale más alta de lo que es' : 'al corriente'}</span></div>
      </div>
      <div style={{ padding: '0 14px 8px' }}>
        <table className="tbl-cards">
          <thead><tr><th>Vendedor</th><th>Cobrado que comisiona</th><th>Tasa</th><th>Se ganó</th></tr></thead>
          <tbody>
            {r.vendedores.map((v) => (
              <tr key={v.email} data-testid="comision-fila">
                <td data-label="Vendedor">{v.nombre}<div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{v.pedidos} pedido{v.pedidos === 1 ? '' : 's'} cobrados{v.jefe > 0 ? ` · incluye ${money(v.jefe)} como jefe de ventas` : ''}</div></td>
                <td data-label="Cobrado que comisiona">{money(v.base)}</td>
                <td data-label="Tasa">{v.tasa > 0 ? pct(v.tasa) : <span style={{ color: 'var(--ink-3)' }}>sin comisión</span>}</td>
                <td data-label="Se ganó">{money(v.calculada)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
