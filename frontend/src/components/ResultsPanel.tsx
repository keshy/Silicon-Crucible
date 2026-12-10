import { useEffect, useState } from 'react'
import type { RunFull, RunLight } from '../api'
import { api } from '../api'
import type { Overlay } from '../overlay'
import { ago, fmt, fmtSig, materialColor } from '../util'
import { DimensionCards } from './Dimensions'
import { FriendlyMetrics, HeatPath } from './FriendlyMetrics'

type Props = {
  run: RunFull | null
  live: RunLight | null
  onReproduce: (id: string) => void
  onRerunLatest: (id: string) => void
  onOpenAsDesign: (id: string) => void
  onCancel: (id: string) => void
  focusedDimension: string | null
  onFocusDimension: (id: string | null) => void
  onShowOverlay: (o: Overlay) => void
  onAsk: (q: string) => void
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className={`metric ${tone ?? ''}`}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {sub && <div className="metric-sub">{sub}</div>}
    </div>
  )
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge st-${status}`}>{status}</span>
}

export function ResultsPanel({ run, live, onReproduce, onRerunLatest, onOpenAsDesign, onCancel, focusedDimension, onFocusDimension, onShowOverlay, onAsk }: Props) {
  const [notes, setNotes] = useState('')
  const [showLogs, setShowLogs] = useState(false)
  const [showLims, setShowLims] = useState(false)
  useEffect(() => {
    setNotes(run?.notes ?? '')
  }, [run?.id, run?.notes])

  if (live && (live.status === 'queued' || live.status === 'running')) {
    return (
      <div className="panel-body">
        <div className="run-head">
          <strong>{live.label || live.design_name || 'Run'}</strong> <StatusBadge status={live.status} />
          <button className="danger mini" onClick={() => onCancel(live.id)}>
            Cancel
          </button>
        </div>
        <div className="spinner-row">
          <div className="spinner" /> Solving…
        </div>
        <pre className="logs">{live.logs || 'waiting for worker…'}</pre>
      </div>
    )
  }
  if (!run) return <div className="panel-body empty">No run selected. Press <b>Run simulation</b> or pick a run in the Notebook.</div>

  if (run.status !== 'succeeded' || !run.result) {
    return (
      <div className="panel-body">
        <div className="run-head">
          <strong>{run.label || run.design_snapshot.name}</strong> <StatusBadge status={run.status} />
        </div>
        {run.error && <pre className="error-box">{run.error}</pre>}
        <pre className="logs">{run.logs}</pre>
      </div>
    )
  }

  const r = run.result
  const s = r.summary
  const rise = s.peak_C - s.reference_T_C
  const peakTone = s.peak_C > 125 ? 'bad' : s.peak_C > 105 ? 'warn' : 'good'
  const hc = r.hotspot_column
  const budget = [
    ...hc.layers.filter((l) => Math.abs(l.dT_K) > 0.005).map((l) => ({ name: l.name, material: l.material, dT: l.dT_K })),
    ...(run.design_snapshot.boundaries.top.type === 'convection' ? [{ name: 'Top convection film', material: '', dT: hc.top_film_dT_K }] : []),
    ...(run.design_snapshot.boundaries.bottom.type === 'convection' ? [{ name: 'Bottom convection film', material: '', dT: -hc.bottom_film_dT_K }] : []),
  ]
  const maxAbs = Math.max(...budget.map((b) => Math.abs(b.dT)), 1e-9)

  return (
    <div className="panel-body">
      <div className="run-head">
        <strong>{run.label || run.design_snapshot.name}</strong> <StatusBadge status={run.status} />
        <span className="muted">{ago(run.created_at)} · {fmt(r.elapsed_s, 1)} s</span>
      </div>
      {run.question && <div className="question">Q: {run.question}</div>}
      <div className="badges">
        <span className="badge fid">fidelity: {r.fidelity.replace(/_/g, ' ')}</span>
        <span className="badge">{run.design_snapshot.geometry_class} geometry</span>
        <span className="badge">solver verified ✓ analytical benchmarks</span>
      </div>
      {run.reproduction && (
        <div className={`banner ${run.reproduction.fingerprint_match ? 'ok' : 'bad'}`}>
          {run.reproduction.fingerprint_match ? '✓ Reproduced exactly' : '✗ Reproduction mismatch'} — run {run.reproduction.original_run}, Δpeak{' '}
          {fmtSig(run.reproduction.peak_abs_diff_K)} K, inputs {run.reproduction.input_hash_match ? 'identical' : 'differ'}
        </div>
      )}

      {r.dimensions && (
        <>
          <h4>At a glance</h4>
          <FriendlyMetrics result={r} keys={['peak_C', 'ir_drop_pct', 'energy_pJ_bit', 'warpage_um', 'lifetime_pct', 'cost_usd']} compact />
        </>
      )}

      {r.dimensions ? (
        <>
          <h4>Engineering scorecard</h4>
          <div className="hint">Six ways a 3D chip can succeed or fail. Click a card to see the numbers, what's behind them, and the model's assumptions.</div>
          <DimensionCards dims={r.dimensions} focused={focusedDimension} onFocus={onFocusDimension} onShowOverlay={onShowOverlay} onAsk={onAsk} />
        </>
      ) : (
        <div className="banner">This run predates the multi-dimension analysis. Use “Reproduce” or “Re-run w/ latest materials” to score power, interconnect, stress, reliability and cost.</div>
      )}

      <h4>Where the heat gets stuck</h4>
      <HeatPath result={r} names={Object.fromEntries(run.design_snapshot.layers.map((l) => [l.id, l.name]))} />

      <details className="advanced">
      <summary>Engineering detail: thermal numbers, per-layer table, limitations</summary>
      <h4>🌡 Thermal detail</h4>
      <div className="metrics">
        <Metric
          label="Peak temperature"
          value={`${fmt(s.peak_C, 1)} °C`}
          sub={r.uncertainty ? `material range ${fmt(r.uncertainty.peak_C_high_k, 1)}–${fmt(r.uncertainty.peak_C_low_k, 1)} °C` : `in ${s.peak_location.layer_name}`}
          tone={peakTone}
        />
        <Metric label="Rise over coolant" value={`${fmt(rise, 1)} K`} sub={`ref ${s.reference_T_C} °C`} />
        <Metric label="R_th (peak)" value={`${s.R_th_peak_K_W !== null ? s.R_th_peak_K_W.toFixed(3) : '—'} K/W`} sub={`${fmt(s.total_power_W, 1)} W total`} />
        <Metric label="Heat out top / bottom" value={`${fmt(s.heat_out_top_W, 1)} / ${fmt(s.heat_out_bottom_W, 1)} W`} />
        <Metric
          label="Energy balance"
          value={fmtSig(Math.abs(s.energy_balance_rel_error), 2)}
          sub={`residual ${fmtSig(s.rel_residual, 2)}`}
          tone={Math.abs(s.energy_balance_rel_error) < 1e-6 ? 'good' : 'bad'}
        />
        <Metric
          label="Mesh convergence"
          value={r.convergence ? `${(r.convergence.rel_change * 100).toFixed(2)}%` : 'off'}
          sub={r.convergence ? `±${fmt(r.convergence.richardson_error_est_K, 2)} K est. · ${s.grid.join('×')}` : `${s.grid.join('×')} cells`}
          tone={r.convergence ? (r.convergence.ok ? 'good' : 'warn') : undefined}
        />
      </div>
      {r.uncertainty && <div className="hint">{r.uncertainty.note}</div>}
      {s.nonlinear_history_K.length > 0 && <div className="hint">k(T) converged in {s.nonlinear_history_K.length} Picard iterations.</div>}

      {r.warnings.length > 0 && (
        <div className="warnings">
          {r.warnings.map((w, i) => (
            <div key={i}>⚠ {w}</div>
          ))}
        </div>
      )}

      <h4>Temperature budget through the hotspot column</h4>
      <div className="hint">
        At ({fmt(hc.x_mm, 2)}, {fmt(hc.y_mm, 2)}) mm. Bar = temperature drop across each layer from bottom face to top face (positive: heat flowing up toward the top sink).
      </div>
      <div className="budget">
        {budget.map((b, i) => (
          <div className="budget-row" key={i}>
            <span className="budget-name" title={b.material}>
              {b.name}
            </span>
            <span className="budget-bar-wrap">
              <span
                className={`budget-bar ${b.dT < 0 ? 'neg' : ''}`}
                style={{ width: `${(Math.abs(b.dT) / maxAbs) * 100}%`, background: b.material ? materialColor(b.material) : '#5ab0ff' }}
              />
            </span>
            <span className="budget-val">{b.dT.toFixed(2)} K</span>
          </div>
        ))}
      </div>

      <h4>Layers</h4>
      <table className="tbl">
        <thead>
          <tr>
            <th>Layer</th>
            <th>Material</th>
            <th>T max</th>
            <th>T mean</th>
            <th>Power</th>
          </tr>
        </thead>
        <tbody>
          {[...r.layers].reverse().map((l) => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td>
                <span className="swatch" style={{ background: materialColor(l.material) }} /> {l.material}
              </td>
              <td>{l.T_max_C.toFixed(1)}</td>
              <td>{l.T_mean_C.toFixed(1)}</td>
              <td>{l.power_W > 0 ? l.power_W.toFixed(1) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4 className="clickable" onClick={() => setShowLims(!showLims)}>
        {showLims ? '▾' : '▸'} Applicability & limitations ({r.limitations.length})
      </h4>
      {showLims && (
        <ul className="lims">
          {r.limitations.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      </details>

      <h4>Notebook entry</h4>
      <textarea
        className="notes"
        rows={2}
        placeholder="Observations, conclusions…"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => notes !== (run.notes ?? '') && api.annotate(run.id, notes)}
      />
      <div className="actions">
        <button onClick={() => onReproduce(run.id)} title="Re-run from the immutable snapshot and verify the result fingerprint">
          Reproduce
        </button>
        <button onClick={() => onRerunLatest(run.id)} title="Same design against the current accepted material library">
          Re-run w/ latest materials
        </button>
        <button onClick={() => onOpenAsDesign(run.id)}>Open as design</button>
        <a className="btn" href={`/api/runs/${run.id}/export?format=json`}>
          JSON
        </a>
        <a className="btn" href={`/api/runs/${run.id}/export?format=csv`}>
          CSV
        </a>
      </div>
      <details className="advanced">
      <summary>Provenance &amp; solver log</summary>
      <div className="provenance">
        <div>
          run <code>{run.id}</code> · input <code>{run.input_hash.slice(0, 12)}</code> · result <code>{run.result_fingerprint?.slice(0, 12)}</code>
        </div>
        <div>
          materials:{' '}
          {Object.values(run.materials_snapshot)
            .map((m) => `${m.id}@v${m.version}`)
            .join(', ')}
        </div>
        <div>
          {String((run.environment.solver as { id: string; version: string })?.id)} v{String((run.environment.solver as { version: string })?.version)} · numpy{' '}
          {String(run.environment.numpy)} · scipy {String(run.environment.scipy)} · pyamg {String(run.environment.pyamg)}
        </div>
      </div>
      <h4 className="clickable" onClick={() => setShowLogs(!showLogs)}>
        {showLogs ? '▾' : '▸'} Solver log
      </h4>
      {showLogs && <pre className="logs">{run.logs}</pre>}
      </details>
    </div>
  )
}
