// FINANZAS (Dirección). Estado de resultados (utilidad real con costos),
// posición financiera (por cobrar / por pagar) y registro de gastos. Datos
// SENSIBLES (costos/utilidad): solo Dirección. Lógica pura en data/ops/finanzas.
import { useBankAccounts } from '../../data/hooks/useBankAccounts'
import { hasSupabase, supabase } from '../../lib/supabase'
import type { addGasto as addGastoTipo } from '../../data/store/gastosStore'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { CargandoKpis } from '../../app/EmptyState'
import { confirmar } from '../../app/dialogos'   // CALIDAD VISUAL · diálogos del sistema
import { Plus, X, Trash2, AlertTriangle } from 'lucide-react'
import { money, fmtDate } from '../../lib/format'
import { PageHead } from '../../app/PageHead'
import { ExportButton } from '../../app/ExportButton'
import { useCompras } from '../../data/hooks/useCompras'
import { useGastos, type Gasto, type GastoCategoria } from '../../data/hooks/useFinanzas'
import { GASTO_CATEGORIAS } from '../../data/store/gastosStore'
import { cuentasPorPagar, gastosPorCategoria } from '../../data/ops/finanzas'
import { useKpiVentas, useKpiPorCobrar, useKpiResultado } from '../../data/hooks/useKpis'
import { avanceDeCobro } from '../../data/kpis'
import { esteMes, mesPasado, todoElHistorico, enPeriodo, hoyNegocio } from '../../data/periodo'
import { porPaqueteria, gasolinaPorPersona, type RenglonResumen } from '../../data/ops/gastosPorSeparado'
import { FacturaPaqueteria, PagarGasto, ArchivosGasto } from './FacturaPaqueteria'
import { RegistrarGasto } from '../logistics/CostosEnvio'
import { DeQuienEs, usePersonasDeGasto } from '../../app/DeQuienEs'
// GASTOS FIJOS DEL MES (28 dic 2026): lo que se paga siempre y nada recordaba. Ver GastosFijos.tsx.
import { GastosFijos } from './GastosFijos'
import { listarGastosFijos, avisoDelMes, comisionesDelMes, avisoComisiones, type GastoFijo, type ResumenComisiones } from '../../data/ops/gastosFijos'
import { ComisionesDelMes } from './ComisionesDelMes'
import { cifra, AvisoKpi } from '../../app/Kpi'

const pct = (n: number) => `${n.toFixed(1)}%`

// CALIDAD VISUAL · resta en la cascada: «−$1,200»; en cero, «$0» (no «−$0»)
const menos = (n: number | null | undefined) => (n && n > 0 ? `−${money(n)}` : money(0))

export function Finanzas() {
  const { data: compras, markPaid } = useCompras()
  const { data: gastos, addGasto, removeGasto, recargarGastos } = useGastos()
  const [open, setOpen] = useState(false)
  const [facturaPaq, setFacturaPaq] = useState(false)
  const [gasolina, setGasolina] = useState(false)
  const [pagando, setPagando] = useState<Gasto | null>(null)
  const [avisoGasto, setAvisoGasto] = useState<string | null>(null)
  const gastoListo = (t: string) => { setFacturaPaq(false); setGasolina(false); setPagando(null); setAvisoGasto(t); void recargarGastos() }

  // Periodo en DÍAS DEL NEGOCIO (America/Mazatlan): el mismo corte que aplica el servidor.
  const [period, setPeriod] = useState<'mes' | 'pasado' | 'todo'>('mes')
  const hoy = hoyNegocio()
  const range = useMemo(
    () => (period === 'todo' ? todoElHistorico() : period === 'pasado' ? mesPasado() : esteMes()),
    [period, hoy], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // GASTOS FIJOS · el mes que se está viendo (con «Todo» se toma el mes en curso, que es el que se puede capturar).
  const mesFijos = useMemo(() => (period === 'pasado' ? (range.desde ?? hoy) : hoy).slice(0, 10), [period, range.desde, hoy])
  const etiquetaFijos = period === 'pasado' ? 'el mes pasado' : 'este mes'
  const [fijos, setFijos] = useState<GastoFijo[]>([])
  const recargarFijos = useCallback(async () => { const r = await listarGastosFijos(mesFijos); if (r.ok) setFijos(r.data) }, [mesFijos])
  useEffect(() => { void recargarFijos() }, [recargarFijos])
  const avisoFijos = avisoDelMes(fijos, period === 'pasado' ? 'El mes pasado' : 'Este mes')
  // COMISIONES DEL MES (28 dic 2026): lo ganado contra lo registrado como gasto. El cálculo lo hace el servidor.
  const [comis, setComis] = useState<ResumenComisiones | null>(null)
  useEffect(() => { let vivo = true; void comisionesDelMes(range.desde ?? hoy, range.hasta ?? hoy).then((r) => { if (vivo && r.ok) setComis(r.data) }); return () => { vivo = false } }, [range.desde, range.hasta, hoy])
  const avisoCom = avisoComisiones(comis, period === 'pasado' ? 'El mes pasado' : period === 'todo' ? 'En total' : 'Este mes')

  // CIFRAS DE CABECERA: las responde el servidor. Utilidad y margen llegan en null
  // cuando el costo de lo vendido no se conoce completo (er.costo_confiable = false).
  const res = useKpiResultado(range)
  const ven = useKpiVentas(range)
  const cxc = useKpiPorCobrar()
  const er = res.data
  const cogsUnreliable = !!er && !er.costo_confiable
  const netaUnreliable = !!er && !er.utilidad_neta_confiable
  const avance = ven.data ? avanceDeCobro(ven.data) : null

  // `fecha` de un gasto ya es un día del negocio: se compara como fecha, sin zonas.
  const fGastos = useMemo(() => gastos.filter((g) => enPeriodo(g.fecha, range)), [gastos, range])
  const cxp = useMemo(() => cuentasPorPagar(compras), [compras])
  const porPagar = useMemo(() => compras.filter((p) => p.kind === 'compra' && !p.paid), [compras])
  // 18 dic 2026 · Claudia: cada paquetería y la gasolina de cada persona, por separado.
  const paqs = useMemo(() => porPaqueteria(fGastos), [fGastos])
  const gasol = useMemo(() => gasolinaPorPersona(fGastos), [fGastos])
  const sinPagar = useMemo(() => gastos.filter((g) => g.por_pagar && !g.cancelado), [gastos])
  const totalSinPagar = sinPagar.reduce((s, g) => s + g.monto, 0)
  const personas = usePersonasDeGasto(fGastos.some((g) => g.gasto_envio_id && !g.persona_id && !g.cancelado))
  const porCat = useMemo(() => gastosPorCategoria(fGastos.filter((g) => !g.cancelado)), [fGastos])   // los cancelados no cuentan
  const dinero = (n: number | null | undefined) => (n == null ? 'No confiable' : money(n))

  const [detalleCosto, setDetalleCosto] = useState(false)
  const exportRows = er ? [
    ...(cogsUnreliable ? [{ concepto: `AVISO: costo conocido solo para ${er.cobertura_pct}% de las unidades vendidas — utilidad y margen NO son confiables`, monto: '' as number | string }] : []),
    { concepto: 'Ventas', monto: er.ventas as number | string },
    { concepto: 'Devoluciones', monto: -er.devoluciones },
    { concepto: 'Ventas netas', monto: er.ventas_netas },
    { concepto: cogsUnreliable ? 'Costo de ventas conocido (incompleto)' : 'Costo de ventas', monto: -er.costo_ventas_conocido },
    { concepto: 'Utilidad bruta', monto: er.utilidad_bruta ?? 'no confiable' },
    { concepto: 'Gastos', monto: -er.gastos },
    { concepto: er.merma_unidades_sin_costo > 0 ? 'Mermas con costo conocido (incompleto)' : 'Mermas', monto: -er.mermas_conocidas },
    { concepto: 'Utilidad neta', monto: er.utilidad_neta ?? 'no confiable' },
    { concepto: 'Margen bruto %', monto: er.margen_bruto_pct ?? 'no confiable' },
    { concepto: 'Margen neto %', monto: er.margen_neto_pct ?? 'no confiable' },
  ] : []

  // FINANZAS v2 (10 dic 2026, David: «puede mejorar por mucho»). Antes: una cascada angosta con media pantalla
  // vacía, el aviso de costo como párrafo amarillo y todo apilado. Ahora: periodo + exportar en una fila, tira de 4
  // cifras, resultados | cobranza en dos columnas y abajo Gastos | Por pagar.
  return (
    <div className="grid fin2" style={{ gap: 16 }}>
      <PageHead title="Finanzas">
        La salud real del negocio: cuánto vendiste, cuánto costó, cuánto gastaste y
        <b> cuánto ganaste</b> — más lo que te deben y lo que debes. (Solo Dirección.)
      </PageHead>

      <AvisoKpi estados={[res, ven, cxc]} />

      <div className="fin2-barra">
        <div className="seg">
          <button type="button" className={period === 'mes' ? 'active' : undefined} onClick={() => setPeriod('mes')}>Este mes</button>
          <button type="button" className={period === 'pasado' ? 'active' : undefined} onClick={() => setPeriod('pasado')}>Mes pasado</button>
          <button type="button" className={period === 'todo' ? 'active' : undefined} onClick={() => setPeriod('todo')}>Todo</button>
        </div>
        <span className="fin2-periodo">{range.etiqueta}</span>
        {er && <ExportButton name={`estado-de-resultados-${range.etiqueta}`} style={{ marginLeft: 'auto' }} rows={exportRows}
          columns={[{ key: 'concepto', label: 'Concepto' }, { key: 'monto', label: 'Monto' }]} />}
      </div>

      {/* GASTOS FIJOS · el aviso que faltaba: la pantalla se veía igual de sana con 4 gastos que con 40. */}
      {(avisoFijos || avisoCom) && (
        <div className="fin2-aviso" role="note" data-testid="fin-aviso-fijos">
          {avisoFijos && <div className="fin2-aviso-linea"><AlertTriangle size={15} /><span>{avisoFijos}</span></div>}
          {avisoCom && <div className="fin2-aviso-linea" data-testid="fin-aviso-comisiones"><AlertTriangle size={15} /><span>{avisoCom}</span></div>}
        </div>
      )}

      {er && (cogsUnreliable || netaUnreliable) && (
        <div className="fin2-aviso" role="note">
          <div className="fin2-aviso-linea">
            <AlertTriangle size={15} />
            <span>{cogsUnreliable
              ? <><b>Costo incompleto</b> (se conoce el {er.cobertura_pct}% de lo vendido): utilidad y margen no son confiables.</>
              : <><b>Mermas sin costo</b>: la utilidad neta no es confiable.</>}</span>
            <button type="button" className="btn ghost sm" onClick={() => setDetalleCosto((v) => !v)}>{detalleCosto ? 'Ocultar' : 'Ver detalle'}</button>
          </div>
          {detalleCosto && (
            <div className="fin2-aviso-det">
              {cogsUnreliable ? <>
                Se conoce el costo de {er.cobertura_pct}% de las {er.unidades_vendidas} unidades vendidas.{' '}
                {er.unidades_sin_surtir > 0 && <>{er.unidades_sin_surtir} {er.unidades_sin_surtir === 1 ? 'unidad vendida aún no se surte' : 'unidades vendidas aún no se surten'}: su costo se conoce al salir del almacén. </>}
                {er.unidades_sin_costo > 0 && <>{er.unidades_sin_costo} unidad(es) salieron sin costo registrado. </>}
                Un costo desconocido no se cuenta como cero.
              </> : <>
                {er.merma_unidades_sin_costo} unidad(es) dadas de baja no tienen costo registrado. La utilidad bruta sí es confiable; la neta no, porque esa merma no vale cero.
              </>}
            </div>
          )}
        </div>
      )}

      <div className="fin2-kpis" data-testid="fin-kpis">
        <Cifra k="Vendido" v={cifra(ven, (k) => money(k.ventas))} s="pedidos levantados en el periodo" />
        <Cifra k="Cobrado" v={cifra(ven, (k) => money(k.cobrado_neto))} s="dinero que entró en el periodo" tono="ok" />
        <Cifra k="Por cobrar" v={cifra(cxc, (c) => money(c.total))} s={cxc.data ? `${cxc.data.pedidos} ${cxc.data.pedidos === 1 ? 'pedido' : 'pedidos'} con saldo · a hoy` : 'a hoy'} tono={cxc.data && cxc.data.vencido > 0 ? 'mal' : undefined} />
        <Cifra k="Por pagar" v={money(cxp.total)} s={`${cxp.count} ${cxp.count === 1 ? 'compra' : 'compras'} a proveedor`} tono={cxp.total > 0 ? 'warn' : undefined} />
      </div>

      <div className="fin2-dos">
        {/* Estado de resultados en cascada: se lee de arriba abajo hasta la utilidad neta. */}
        <section className="card fin2-sec">
          <h3 className="fin2-tit">Estado de resultados</h3>
          {er ? (
            <div className="cascada" data-testid="estado-resultados">
              <div className="cas-fila"><span>Ventas<small>pedidos levantados</small></span><b>{money(er.ventas)}</b></div>
              {er.devoluciones > 0 && <div className="cas-fila menos"><span>Devoluciones</span><b>{menos(er.devoluciones)}</b></div>}
              <div className={'cas-fila menos' + (cogsUnreliable ? ' aviso' : '')}><span>Costo de ventas<small>{cogsUnreliable ? `faltan costos · conocido ${money(er.costo_ventas_conocido)}` : 'lo que costó lo vendido'}</small></span><b>{er.costo_ventas == null ? '—' : menos(er.costo_ventas)}</b></div>
              <div className="cas-fila sub"><span>Utilidad bruta<small>{cogsUnreliable ? 'no confiable: falta costo' : `margen ${pct(er.margen_bruto_pct ?? 0)}`}</small></span><b>{dinero(er.utilidad_bruta)}</b></div>
              <div className="cas-fila menos"><span>Gastos<small>operativos</small></span><b>{menos(er.gastos)}</b></div>
              <div className="cas-fila menos"><span>Mermas<small>{er.merma_unidades_sin_costo > 0 ? `+ ${er.merma_unidades_sin_costo} unidad(es) sin costo` : 'caducidad / daño'}</small></span><b>{menos(er.mermas_conocidas)}</b></div>
              <div className={'cas-fila total ' + (er.utilidad_neta == null ? 'aviso' : er.utilidad_neta >= 0 ? 'pos' : 'neg')}><span>Utilidad neta<small>{er.utilidad_neta == null ? 'falta costo para calcularla' : `margen neto ${pct(er.margen_neto_pct ?? 0)}`}</small></span><b>{dinero(er.utilidad_neta)}</b></div>
            </div>
          ) : <CargandoKpis n={4} etiqueta="Cargando estado de resultados…" />}
        </section>

        {/* Cobranza: lo vendido en el periodo y el dinero que entró EN el periodo */}
        <section className="card fin2-sec">
          <h3 className="fin2-tit">Cobranza</h3>
          <div className="fin2-avance">
            <div className="fin2-avance-num"><b>{avance == null ? '—' : pct(avance)}</b><span>de lo vendido ya está cobrado</span></div>
            <div className="fin2-barra-av"><div style={{ width: `${Math.min(100, Math.max(0, avance ?? 0))}%` }} className={avance != null && avance < 50 ? 'bajo' : avance != null && avance < 80 ? 'medio' : ''} /></div>
          </div>
          <div className="fin2-filas">
            <div className="fin2-fila"><span>Vendido<small>pedidos levantados en el periodo</small></span><b>{cifra(ven, (k) => money(k.ventas))}</b></div>
            <div className="fin2-fila"><span>Cobrado en el periodo<small>por fecha de pago, sea de pedidos de este periodo o de anteriores</small></span><b className="ok">{cifra(ven, (k) => money(k.cobrado_neto))}</b></div>
            {ven.data && ven.data.cobrado_salidas > 0 && (
              <div className="fin2-fila"><span>Salidas<small>reembolsos y reversas · entraron {money(ven.data.cobrado_entradas)}</small></span><b className="mal">{menos(ven.data.cobrado_salidas)}</b></div>
            )}
            <div className="fin2-fila"><span>Falta cobrar de lo vendido<small>saldo a hoy de los pedidos del periodo</small></span><b>{cifra(ven, (k) => money(k.saldo_ventas))}</b></div>
            <div className="fin2-fila fin2-fila--sep"><span>Por cobrar en total<small>{cxc.data ? `${money(cxc.data.a_credito)} a crédito${cxc.data.vencido > 0 ? ` · ${money(cxc.data.vencido)} vencido` : ''} · no depende del periodo` : 'no depende del periodo'}</small></span><b className={cxc.data && cxc.data.vencido > 0 ? 'mal' : undefined}>{cifra(cxc, (c) => money(c.total))}</b></div>
          </div>
        </section>
      </div>

      <div className="fin2-abajo">
        <GastosFijos mes={mesFijos} etiqueta={etiquetaFijos} onCambio={() => { void recargarGastos(); void recargarFijos() }} />
        <ComisionesDelMes desde={range.desde ?? hoy} hasta={range.hasta ?? hoy} etiqueta={range.etiqueta} />
        {/* Gastos */}
        <section className="card fin2-sec" style={{ padding: 0 }}>
          <div className="fin2-sec-head">
            <h3 className="fin2-tit" style={{ margin: 0 }}>Gastos</h3>
            <div className="fin2-acc">
              <button className="btn sm" type="button" onClick={() => { setAvisoGasto(null); setFacturaPaq(true) }} data-testid="fin-factura-paqueteria"><Plus size={14} /> Factura de paquetería</button>
              <button className="btn sm" type="button" onClick={() => { setAvisoGasto(null); setGasolina(true) }} data-testid="fin-gasolina"><Plus size={14} /> Registrar gasolina</button>
              <button className="btn ghost sm" type="button" onClick={() => setOpen(true)}><Plus size={14} /> Registrar gasto</button>
            </div>
          </div>
          {avisoGasto && <div className="pc-msg ok" role="status" style={{ margin: '0 20px 10px' }}>{avisoGasto}</div>}
          {(paqs.length > 0 || gasol.length > 0) && (
            <div className="fin2-sep" data-testid="gastos-por-separado">
              <Separado titulo="Paqueterías" filas={paqs} una="factura" varias="facturas" vacio="Sin facturas de paquetería en el periodo." />
              <Separado titulo="Gasolina" filas={gasol} una="carga" varias="cargas" vacio="Sin gasolina en el periodo." />
            </div>
          )}
          {porCat.length > 0 && (
            <div className="fin2-cats">
              {porCat.slice(0, 5).map((c) => <span key={c.categoria} className="fin2-cat"><span>{c.categoria}</span><b>{money(c.monto)}</b></span>)}
            </div>
          )}
          <div style={{ padding: '0 14px 8px' }}>
            <table className="tbl-cards">
              <thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto</th><th>Monto</th><th>Pagado con</th><th></th></tr></thead>
              <tbody>
                {fGastos.map((g) => (
                  <tr key={g.id} style={g.cancelado ? { opacity: 0.5 } : undefined}>
                    <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{fmtDate(g.fecha)}</td>
                    <td data-label="Categoría"><span className="pill p-neu">{g.categoria}</span></td>
                    <td data-label="Concepto">{g.concepto}{g.factura ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Factura {g.factura}</div> : null}<ArchivosGasto lista={g.archivos ?? []} />{g.gasto_envio_id && !g.persona_id && !g.cancelado ? <div style={{ marginTop: 4 }}><DeQuienEs gastoEnvioId={g.gasto_envio_id} personas={personas} onListo={() => void recargarGastos()} /></div> : null}{g.cancelado ? <div style={{ fontSize: 11.5, color: 'var(--danger)' }}>Cancelado: {g.cancelado_motivo}</div> : null}</td>
                    <td data-label="Monto" data-rol="valor" className="mono">{g.cancelado ? <s>{money(g.monto)}</s> : money(g.monto)}{g.iva ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>IVA {money(g.iva)}</div> : null}</td>
                    <td data-label="Pagado con" style={{ fontSize: 12.5 }}>{g.por_pagar && !g.cancelado ? <button className="btn sm" type="button" onClick={() => { setAvisoGasto(null); setPagando(g) }}>Registrar pago</button> : pagoDe(g)}{g.pagado_el && g.pagado_el !== g.fecha ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>el {fmtDate(g.pagado_el)}</div> : null}</td>
                    <td data-label="" style={{ textAlign: 'right' }}>
                      {!g.cancelado && <button className="btn ghost sm" type="button" title="Cancelar gasto" onClick={() => { const m = window.prompt?.(`¿Por qué se cancela «${g.concepto}» por ${money(g.monto)}?`) ?? ''; if (m.trim().length >= 3) void removeGasto(g.id, m.trim()) }}><Trash2 size={14} /></button>}
                    </td>
                  </tr>
                ))}
                {fGastos.length === 0 && <tr><td colSpan={6} style={{ color: 'var(--ink-3)' }}>Sin gastos en el periodo.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {/* Por pagar a proveedores (a hoy) */}
        <section className="card fin2-sec">
          <h3 className="fin2-tit">Por pagar a proveedores</h3>
          <div className="fin2-pp-total"><b>{money(cxp.total)}</b><span>{cxp.count} {cxp.count === 1 ? 'compra' : 'compras'} sin pagar (a costo real)</span></div>
          {sinPagar.length > 0 && (
            <div className="fin2-pp-lista" data-testid="gastos-por-pagar" style={{ marginBottom: 12 }}>
              <div className="ce-ayuda">Facturas de gastos sin pagar: <b>{money(totalSinPagar)}</b></div>
              {sinPagar.map((g) => (
                <div key={g.id} className="fin2-pp">
                  <span className="fin2-pp-nom">{g.pagado_a ?? g.concepto}<small>{g.factura ? `Factura ${g.factura} · ` : ''}{fmtDate(g.fecha)}</small></span>
                  <span className="mono">{money(g.monto)}</span>
                  <button className="btn ghost sm" type="button" onClick={() => { setAvisoGasto(null); setPagando(g) }}>Registrar pago</button>
                </div>
              ))}
            </div>
          )}
          {porPagar.length > 0 ? (
            <div className="fin2-pp-lista">
              {porPagar.map((p) => (
                <div key={p.id} className="fin2-pp">
                  <span className="fin2-pp-nom">{p.product_name}{p.supplier ? <small>{p.supplier}</small> : null}</span>
                  <span className="mono">{money(p.unit_cost * p.qty)}</span>
                  <button className="btn ghost sm" type="button" onClick={() => void markPaid(p.id)}>Pagar</button>
                </div>
              ))}
            </div>
          ) : <div className="fin2-vacio">No hay compras pendientes de pago.</div>}
        </section>
      </div>

      {facturaPaq && <FacturaPaqueteria onCerrar={() => setFacturaPaq(false)} onListo={gastoListo} />}
      {pagando && <PagarGasto g={pagando} onCerrar={() => setPagando(null)} onListo={gastoListo} />}
      <RegistrarGasto abierto={gasolina} onCerrar={() => setGasolina(false)} onListo={gastoListo} />
      {/* El modal solo se cierra si el gasto quedó guardado; si no, conserva lo capturado. */}
      {open && <GastoModal onClose={() => setOpen(false)} onSave={async (g) => { const r = await addGasto(g); if (r.ok) setOpen(false) }} />}
    </div>
  )
}

function Separado({ titulo, filas, una, varias, vacio }: { titulo: string; filas: RenglonResumen[]; una: string; varias: string; vacio: string }) {
  return (
    <div className="fin2-sep-col">
      <h4>{titulo}<b>{money(filas.reduce((s, f) => s + f.monto, 0))}</b></h4>
      {filas.length === 0 ? <small>{vacio}</small> : filas.map((f) => <div key={f.clave || 'sin'} className="fin2-sep-fila"><span>{f.nombre}<small>{f.veces} {f.veces === 1 ? una : varias}{f.porPagar > 0 ? ` · ${money(f.porPagar)} por pagar` : ''}</small></span><b>{money(f.monto)}</b></div>)}
    </div>
  )
}

function pagoDe(g: { pagado_con?: string | null; cuenta_id?: string | null }): string {
  if (!g.pagado_con) return '—'
  return g.pagado_con === 'efectivo' ? 'Efectivo (caja)' : g.pagado_con === 'tarjeta' ? 'Tarjeta' : 'Transferencia'
}

function Cifra({ k, v, s, tono }: { k: string; v: string; s: string; tono?: 'ok' | 'warn' | 'mal' }) {
  return (
    <div className={'fin2-kpi' + (tono ? ` fin2-kpi--${tono}` : '')}>
      <span className="fin2-kpi-k">{k}</span>
      <b className="fin2-kpi-v">{v}</b>
      <span className="fin2-kpi-s">{s}</span>
    </div>
  )
}

function GastoModal({ onClose, onSave }: { onClose: () => void; onSave: (g: Parameters<typeof addGastoTipo>[0]) => void }) {
  const today = hoyNegocio()
  const [fecha, setFecha] = useState(today)
  const [categoria, setCategoria] = useState<GastoCategoria>('Otros')
  const [concepto, setConcepto] = useState('')
  const [monto, setMonto] = useState('')
  const [iva, setIva] = useState('')
  const [pago, setPago] = useState<'efectivo' | 'tarjeta' | 'transferencia'>('transferencia')
  const { data: cuentasTodas } = useBankAccounts()
  const cuentas = cuentasTodas.filter((c) => c.active)
  const [cuenta, setCuenta] = useState('')
  const [proveedor, setProveedor] = useState('')
  const [factura, setFactura] = useState('')
  const [proveedores, setProveedores] = useState<Array<{ id: string; nombre: string }>>([])
  useEffect(() => { if (!hasSupabase) return; void (supabase.from('proveedores' as never) as unknown as { select: (c: string) => { eq: (k: string, v: boolean) => { order: (k: string) => PromiseLike<{ data: unknown }> } } }).select('id, nombre').eq('activo', true).order('nombre').then(({ data }) => setProveedores((data ?? []) as Array<{ id: string; nombre: string }>)) }, [])
  useEffect(() => { if (!cuenta && cuentas.length) setCuenta((cuentas.find((c) => c.is_default) ?? cuentas[0]).id) }, [cuentas.length])   // eslint-disable-line react-hooks/exhaustive-deps
  const n = Math.max(0, Number(monto) || 0)
  const valid = concepto.trim() !== '' && n > 0

  const fld: React.CSSProperties = { width: '100%', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 14, fontFamily: 'inherit', fontSize: 14, outline: 'none', marginTop: 6 }
  const lbl: React.CSSProperties = { display: 'block', fontSize: 11.5, fontWeight: 700, letterSpacing: '.03em', textTransform: 'uppercase', color: 'var(--ink-3)', marginTop: 14 }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mhead">
          <div><h3>Registrar gasto</h3><div className="ms">Resta a la utilidad del periodo.</div></div>
          <button className="mclose" type="button" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mbody">
          <div className="form-grid-2">
            <div>
              <label style={{ ...lbl, marginTop: 0 }}>Fecha</label>
              <input type="date" style={fld} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
            <div>
              <label style={{ ...lbl, marginTop: 0 }}>Categoría</label>
              <select style={fld} value={categoria} onChange={(e) => setCategoria(e.target.value as GastoCategoria)}>
                {GASTO_CATEGORIAS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <label style={lbl}>Concepto</label>
          <input style={fld} value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder="p. ej. Renta bodega" autoFocus />
          <div className="form-grid-2">
            <div><label style={lbl}>Monto total (MXN)</label>
              <input type="number" min={1} style={fld} value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="0" /></div>
            <div><label style={lbl}>IVA incluido (opcional)</label>
              <input type="number" min={0} style={fld} value={iva} onChange={(e) => setIva(e.target.value)} placeholder={n > 0 ? `p. ej. ${(n - n / 1.16).toFixed(2)}` : '0'} /></div>
          </div>
          <div className="form-grid-2">
            <div><label style={lbl}>¿Con qué se pagó?</label>
              <select style={fld} value={pago} onChange={(e) => setPago(e.target.value as typeof pago)}><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="efectivo">Efectivo (caja)</option></select></div>
            {pago !== 'efectivo' && <div><label style={lbl}>De qué cuenta</label>
              <select style={fld} value={cuenta} onChange={(e) => setCuenta(e.target.value)}><option value="">— Sin especificar —</option>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.bank_name} ·{(c.clabe ?? c.account_number ?? '').slice(-4)}</option>)}</select></div>}
          </div>
          <div className="form-grid-2">
            <div><label style={lbl}>Proveedor (opcional)</label>
              <select style={fld} value={proveedor} onChange={(e) => setProveedor(e.target.value)}><option value="">— Ninguno —</option>{proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></div>
            <div><label style={lbl}>Factura (folio, opcional)</label>
              <input style={fld} value={factura} maxLength={80} onChange={(e) => setFactura(e.target.value)} placeholder="p. ej. A-1234" /></div>
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
            <button className="btn ghost" type="button" onClick={onClose}>Cancelar</button>
            <button className="btn" type="button" disabled={!valid} style={!valid ? { opacity: 0.5, cursor: 'not-allowed' } : undefined} onClick={() => onSave({ fecha, categoria, concepto: concepto.trim(), monto: n, iva: iva === '' ? null : Number(iva), pagado_con: pago, cuenta_id: pago === 'efectivo' ? null : cuenta || null, proveedor_id: proveedor || null, factura })}>Guardar gasto</button>
          </div>
        </div>
      </div>
    </div>
  )
}
