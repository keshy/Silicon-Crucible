import { useEffect, useState } from 'react'
import type { Experiment, Material } from '../api'
import { api } from '../api'
import { BarChart } from './Chart'
import { StatusBadge } from './ResultsPanel'
import { NumField } from './StackEditor'
import { ago, fmt } from '../util'

type Catalog = Awaited<ReturnType<typeof api.experimentCatalog>>

type Props = {
  materials: Material[]
  activeExperimentId: string | null
  onSelectExperiment: (id: string | null) => void
  onOpenRun: (id: string) => void
  onAsk: (q: string) => void
  refreshKey: number
}

export function Experiments({ materials, activeExperimentId, onSelectExperiment, onOpenRun, onAsk, refreshKey }: Props) {
  const [catalog, setCatalog] = useState<Catalog>([])
  const [list, setList] = useState<Experiment[]>([])
  const [active, setActive] = useState<Experiment | null>(null)
  const [kind, setKind] = useState('stack_height')
  const [counts, setCounts] = useState('2, 4, 8, 12')
  const [bg, setBg] = useState(8)
  const [hs, setHs] = useState(4)
  const [staggered, setStaggered] = useState(false)
  const [mats, setMats] = useState<string[]>([])
  const [uncertainty, setUncertainty] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api.experimentCatalog().then(setCatalog)
  }, [])
  useEffect(() => {
    api.experiments().then(setList)
  }, [refreshKey])
  useEffect(() => {
    const c = catalog.find((c) => c.kind === kind)
    if (c && Array.isArray(c.params.materials)) setMats(c.params.materials as string[])
  }, [kind, catalog])
  useEffect(() => {
    if (!activeExperimentId) {
      setActive(null)
      return
    }
    let stop = false
    const load = async () => {
      const e = await api.experiment(activeExperimentId)
      if (stop) return
      setActive(e)
      if (e.runs?.some((r) => r.status === 'queued' || r.status === 'running')) setTimeout(load, 1200)
    }
    load()
    return () => {
      stop = true
    }
  }, [activeExperimentId, refreshKey])

  const meta = catalog.find((c) => c.kind === kind)
  const launch = async () => {
    setBusy(true)
    setErr(null)
    try {
      let params: Record<string, unknown> = {}
      if (kind === 'stack_height') {
        const layer_counts = counts
          .split(/[,\s]+/)
          .map((x) => parseInt(x))
          .filter((x) => x > 0 && x <= 24)
        params = { layer_counts, background_W: bg, hotspot_W: hs, staggered }
      } else if (kind === 'material_substitution' || kind === 'bond_interface') params = { materials: mats }
      const e = await api.startExperiment({ kind, params, uncertainty })
      setList((l) => [e, ...l])
      onSelectExperiment(e.id)
    } catch (e) {
      setErr(String((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  const done = active?.runs?.filter((r) => r.status === 'succeeded') ?? []
  const fullRuns = active?.runs ?? []
  const [envelopes, setEnvelopes] = useState<Record<string, { lo: number; hi: number }>>({})
  useEffect(() => {
    const need = done.map((r) => r.id).filter((id) => !envelopes[id])
    if (!need.length) return
    api.compare(need).then((rows) =>
      setEnvelopes((e) => {
        const n = { ...e }
        for (const r of rows) if (r.uncertainty) n[r.id] = { lo: r.uncertainty.peak_C_high_k, hi: r.uncertainty.peak_C_low_k }
        return n
      }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done.map((r) => r.id).join(',')])

  return (
    <div className="panel-body">
      <h4>New experiment</h4>
      <div className="exp-kinds">
        {catalog.map((c) => (
          <button key={c.kind} className={kind === c.kind ? 'on' : ''} onClick={() => setKind(c.kind)}>
            {c.name}
          </button>
        ))}
      </div>
      {meta && <div className="question">{meta.question}</div>}
      {kind === 'stack_height' && (
        <div className="section">
          <div className="row">
            <span className="lbl">Active layers</span>
            <input value={counts} onChange={(e) => setCounts(e.target.value)} style={{ width: 120 }} />
          </div>
          <div className="row">
            <span className="lbl">Per layer</span>
            <NumField value={bg} onChange={setBg} width={50} /> W uniform +
            <NumField value={hs} onChange={setHs} width={50} /> W hotspot
          </div>
          <label className="row check">
            <input type="checkbox" checked={staggered} onChange={(e) => setStaggered(e.target.checked)} /> stagger hotspots between tiers
          </label>
        </div>
      )}
      {(kind === 'material_substitution' || kind === 'bond_interface') && (
        <div className="section mat-picks">
          {materials.map((m) => (
            <label key={m.id} className="check">
              <input type="checkbox" checked={mats.includes(m.id)} onChange={(e) => setMats((s) => (e.target.checked ? [...s, m.id] : s.filter((x) => x !== m.id)))} />
              {m.name}
            </label>
          ))}
        </div>
      )}
      <div className="row">
        <label className="check">
          <input type="checkbox" checked={uncertainty} onChange={(e) => setUncertainty(e.target.checked)} /> material-range envelope (3× solves)
        </label>
        <button className="primary" disabled={busy} onClick={launch}>
          {busy ? 'Launching…' : 'Launch'}
        </button>
      </div>
      {err && <div className="error-box">{err}</div>}

      {active && (
        <div className="exp-detail">
          <div className="row between">
            <h4>{active.name}</h4>
            <button className="mini" onClick={() => onAsk('Compare the runs in this experiment and summarize the trend.')}>
              Ask assistant
            </button>
          </div>
          <div className="muted small">
            {done.length}/{fullRuns.length} complete · {ago(active.created_at)}
          </div>
          <BarChart
            title="Peak temperature (bars: material-range envelope)"
            unit="°C"
            refLine={{ value: 105, label: '105 °C junction limit' }}
            bars={fullRuns.map((r) => ({
              label: r.label || '',
              value: r.summary?.peak_C ?? null,
              lo: envelopes[r.id]?.lo,
              hi: envelopes[r.id]?.hi,
              pending: r.status !== 'succeeded',
            }))}
          />
          <BarChart
            title="Thermal resistance, peak-to-coolant"
            unit="K/W"
            height={160}
            bars={fullRuns.map((r) => ({ label: r.label || '', value: r.summary?.R_th_peak_K_W ?? null, pending: r.status !== 'succeeded' }))}
          />
          <table className="tbl">
            <thead>
              <tr>
                <th>Variant</th>
                <th>Peak °C</th>
                <th>Power W</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {fullRuns.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => onOpenRun(r.id)}>
                  <td>{r.label}</td>
                  <td>{fmt(r.summary?.peak_C, 1)}</td>
                  <td>{fmt(r.summary?.total_power_W, 0)}</td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h4>Past experiments</h4>
      <div className="run-list">
        {list.map((e) => (
          <div key={e.id} className={`run-item ${e.id === activeExperimentId ? 'sel' : ''}`} onClick={() => onSelectExperiment(e.id)}>
            <div className="run-item-main">
              <div className="run-item-title">{e.name}</div>
              <div className="muted small">
                {ago(e.created_at)} · {e.id}
              </div>
            </div>
          </div>
        ))}
        {!list.length && <div className="empty">None yet.</div>}
      </div>
    </div>
  )
}
