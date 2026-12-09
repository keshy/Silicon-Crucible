import { useEffect, useState } from 'react'
import type { RunLight } from '../api'
import { api } from '../api'
import { BarChart } from './Chart'
import { StatusBadge } from './ResultsPanel'
import { ago, fmt } from '../util'

type Props = {
  runs: RunLight[]
  currentDesignId: string | null
  activeRunId: string | null
  onOpenRun: (id: string) => void
}

export function Notebook({ runs, currentDesignId, activeRunId, onOpenRun }: Props) {
  const [onlyDesign, setOnlyDesign] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [cmp, setCmp] = useState<Awaited<ReturnType<typeof api.compare>> | null>(null)
  const list = onlyDesign && currentDesignId ? runs.filter((r) => r.design_id === currentDesignId) : runs

  useEffect(() => {
    if (picked.length < 2) {
      setCmp(null)
      return
    }
    api.compare(picked).then(setCmp)
  }, [picked])

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 6 ? p : [...p, id]))

  const layerIds = cmp ? cmp[0].layers.map((l) => l.id).filter((id) => cmp.every((c) => c.layers.some((l) => l.id === id))) : []

  return (
    <div className="panel-body">
      <div className="row between">
        <label className="check">
          <input type="checkbox" checked={onlyDesign} onChange={(e) => setOnlyDesign(e.target.checked)} /> only current design
        </label>
        <span className="muted">tick 2–6 runs to compare</span>
      </div>
      <div className="run-list">
        {list.map((r) => (
          <div key={r.id} className={`run-item ${r.id === activeRunId ? 'sel' : ''}`} onClick={() => onOpenRun(r.id)}>
            <input
              type="checkbox"
              disabled={r.status !== 'succeeded'}
              checked={picked.includes(r.id)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => toggle(r.id)}
            />
            <div className="run-item-main">
              <div className="run-item-title">
                {r.label || r.design_name} {r.reproduces && <span className="badge">repro</span>} {r.experiment_id && <span className="badge">exp</span>}
              </div>
              <div className="muted small">
                {ago(r.created_at)} · {r.id}
                {r.question ? ` · ${r.question.slice(0, 60)}` : ''}
              </div>
            </div>
            <div className="run-item-val">{r.summary ? `${fmt(r.summary.peak_C, 1)} °C` : ''}</div>
            <StatusBadge status={r.status} />
          </div>
        ))}
        {!list.length && <div className="empty">No runs yet.</div>}
      </div>

      {cmp && cmp.length >= 2 && (
        <div className="compare">
          <h4>Comparison</h4>
          <BarChart
            title="Peak temperature"
            unit="°C"
            bars={cmp.map((c) => ({ label: c.label, value: c.summary.peak_C, lo: c.uncertainty?.peak_C_high_k, hi: c.uncertainty?.peak_C_low_k }))}
            refLine={{ value: 105, label: '105 °C' }}
          />
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th></th>
                  {cmp.map((c) => (
                    <th key={c.id}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Peak °C</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{fmt(c.summary.peak_C, 1)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Δ vs first</td>
                  {cmp.map((c) => (
                    <td key={c.id} className={c.summary.peak_C - cmp[0].summary.peak_C < 0 ? 'good' : c.summary.peak_C - cmp[0].summary.peak_C > 0 ? 'bad' : ''}>
                      {fmt(c.summary.peak_C - cmp[0].summary.peak_C, 1)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>R_th K/W</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{c.summary.R_th_peak_K_W?.toFixed(3)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Power W</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{fmt(c.summary.total_power_W, 1)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Peak layer</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{c.summary.peak_location.layer_name}</td>
                  ))}
                </tr>
                <tr>
                  <td>Envelope °C</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{c.uncertainty ? `${fmt(c.uncertainty.peak_C_high_k, 0)}–${fmt(c.uncertainty.peak_C_low_k, 0)}` : '—'}</td>
                  ))}
                </tr>
                <tr>
                  <td>Mesh Δ</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{c.convergence ? `${(c.convergence.rel_change * 100).toFixed(2)}%` : '—'}</td>
                  ))}
                </tr>
                <tr>
                  <td>Warnings</td>
                  {cmp.map((c) => (
                    <td key={c.id}>{c.warnings.length}</td>
                  ))}
                </tr>
                {layerIds.map((lid) => (
                  <tr key={lid}>
                    <td className="muted">{cmp[0].layers.find((l) => l.id === lid)!.name} max</td>
                    {cmp.map((c) => (
                      <td key={c.id}>{fmt(c.layers.find((l) => l.id === lid)!.T_max_C, 1)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
