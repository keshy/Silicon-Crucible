import { useEffect, useState } from 'react'
import { api } from '../api'
import { ago, fmtSig } from '../util'

type V = Awaited<ReturnType<typeof api.validation>>

export function ValidationPanel() {
  const [v, setV] = useState<V | null>(null)
  const [busy, setBusy] = useState(false)
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof api.audit>>>([])
  const [caps, setCaps] = useState<Awaited<ReturnType<typeof api.solvers>>>([])
  const load = async (refresh: boolean) => {
    setBusy(true)
    try {
      setV(await api.validation(refresh))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    load(false)
    api.audit().then(setAudit)
    api.solvers().then(setCaps)
  }, [])
  const passed = v?.results.filter((r) => r.passed).length ?? 0
  return (
    <div className="panel-body">
      <div className="row between">
        <h4>Solver verification</h4>
        <button className="mini" disabled={busy} onClick={() => load(true)}>
          {busy ? 'running…' : 'Re-run benchmarks'}
        </button>
      </div>
      {v && (
        <>
          <div className={`banner ${passed === v.results.length ? 'ok' : 'bad'}`}>
            {passed}/{v.results.length} analytical benchmarks pass · {v.solver.id} v{v.solver.version} · {ago(v.ran_at)} ({v.elapsed_s.toFixed(1)} s)
          </div>
          {v.results.map((r) => (
            <div key={r.id} className={`bench ${r.passed ? 'ok' : 'bad'}`}>
              <div className="row between">
                <strong>
                  {r.passed ? '✓' : '✗'} {r.name}
                </strong>
                <span className="small">
                  err {fmtSig(r.rel_error, 2)} / tol {fmtSig(r.tolerance, 1)}
                </span>
              </div>
              <div className="muted small">{r.description}</div>
              <div className="small">
                {r.quantity}: expected {fmtSig(r.expected, 6)} · computed {fmtSig(r.computed, 6)}
              </div>
            </div>
          ))}
          <div className="hint">
            Verification checks that the equations are solved correctly. It is not validation against measured hardware; all results carry the "educational approximation" fidelity
            label until calibrated against published experiments.
          </div>
        </>
      )}
      <h4>Solver registry</h4>
      {caps.map((c) => (
        <div key={c.id} className="small">
          <code>{c.id}</code> v{c.version}
          {Object.entries(c.capabilities).map(([k, vals]) => (
            <div key={k} className="muted">
              {k}: {vals.join(', ')}
            </div>
          ))}
        </div>
      ))}
      <h4>Agent audit log</h4>
      <div className="audit">
        {audit.slice(0, 40).map((a) => (
          <div key={a.id} className="small">
            <span className="muted">{ago(a.at)}</span> · {a.provider} · <code>{a.tool}</code> {JSON.stringify(a.args).slice(0, 80)}
          </div>
        ))}
        {!audit.length && <div className="muted small">No agent actions yet.</div>}
      </div>
    </div>
  )
}
