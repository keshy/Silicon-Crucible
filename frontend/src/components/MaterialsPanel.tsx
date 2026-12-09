import { useEffect, useState } from 'react'
import type { Material, Range } from '../api'
import { api } from '../api'
import { NumField } from './StackEditor'
import { MATURITY_LABEL, ago, materialColor } from '../util'

type Props = { materials: Material[]; onChanged: () => void; onRerun: (runId: string) => void }

function RangeEdit({ label, r, onChange }: { label: string; r: Range; onChange: (r: Range) => void }) {
  return (
    <div className="row">
      <span className="lbl">{label}</span>
      low <NumField value={r.low} width={56} onChange={(v) => onChange({ ...r, low: v })} />
      nom <NumField value={r.nominal} width={56} onChange={(v) => onChange({ ...r, nominal: v })} />
      high <NumField value={r.high} width={56} onChange={(v) => onChange({ ...r, high: v })} />
    </div>
  )
}

export function MaterialsPanel({ materials, onChanged, onRerun }: Props) {
  const [sel, setSel] = useState<string | null>(null)
  const [versions, setVersions] = useState<Material[]>([])
  const [edit, setEdit] = useState<(Material & { note: string }) | null>(null)
  const [proposals, setProposals] = useState<Material[]>([])
  const [impact, setImpact] = useState<Awaited<ReturnType<typeof api.materialImpact>> | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const m = materials.find((x) => x.id === sel)

  const refreshProposals = () => api.proposals().then(setProposals)
  useEffect(() => {
    refreshProposals()
  }, [materials])
  useEffect(() => {
    if (!sel) return
    api.materialVersions(sel).then(setVersions)
    api.materialImpact(sel).then(setImpact)
    setEdit(null)
  }, [sel, materials])

  const save = async () => {
    if (!edit) return
    setErr(null)
    try {
      await api.newMaterialVersion({ ...edit, provenance: [...edit.provenance, { source: edit.note, note: 'user edit' }] })
      setEdit(null)
      onChanged()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  return (
    <div className="panel-body">
      {proposals.length > 0 && (
        <div className="review-queue">
          <h4>Review queue ({proposals.length})</h4>
          {proposals.map((p) => (
            <div key={`${p.id}@${p.version}`} className="proposal">
              <div>
                <strong>{p.name}</strong> v{p.version} proposed by {p.author} — k_z {p.k_z_W_mK.nominal} ({p.k_z_W_mK.low}–{p.k_z_W_mK.high})
              </div>
              <div className="muted small">{p.note}</div>
              <div className="actions">
                <button
                  className="primary mini"
                  onClick={async () => {
                    await api.reviewMaterial(p.id, p.version, 'accept')
                    refreshProposals()
                    onChanged()
                  }}
                >
                  Accept
                </button>
                <button
                  className="mini"
                  onClick={async () => {
                    await api.reviewMaterial(p.id, p.version, 'reject')
                    refreshProposals()
                  }}
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <table className="tbl mats">
        <thead>
          <tr>
            <th>Material</th>
            <th>k_z W/m·K</th>
            <th>k_xy</th>
            <th>maturity</th>
            <th>v</th>
          </tr>
        </thead>
        <tbody>
          {materials.map((x) => (
            <tr key={x.id} className={`clickable ${x.id === sel ? 'sel' : ''}`} onClick={() => setSel(x.id)}>
              <td>
                <span className="swatch" style={{ background: materialColor(x.id) }} /> {x.name}
              </td>
              <td>
                {x.k_z_W_mK.nominal} <span className="muted small">({x.k_z_W_mK.low}–{x.k_z_W_mK.high})</span>
              </td>
              <td>{x.k_xy_W_mK.nominal}</td>
              <td>
                <span className={`badge mat-${x.maturity}`}>{MATURITY_LABEL[x.maturity] ?? x.maturity}</span>
              </td>
              <td>{x.version}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {m && (
        <div className="section">
          <div className="row between">
            <h4>
              {m.name} <code>{m.id}</code>
            </h4>
            {!edit && (
              <button className="mini" onClick={() => setEdit({ ...structuredClone(m), note: '' })}>
                New version…
              </button>
            )}
          </div>
          {!edit && (
            <>
              <div className="kv">
                <span>Temperature model</span>
                <span>{m.temperature_model ? `k ∝ (300 K/T)^${m.temperature_model.exponent}` : 'none (constant)'}</span>
                <span>Validity</span>
                <span>
                  {m.valid_T_C[0]} – {m.valid_T_C[1]} °C
                </span>
                <span>ρ, cp</span>
                <span>
                  {m.density_kg_m3} kg/m³, {m.cp_J_kgK} J/kg·K
                </span>
              </div>
              <h4>Provenance</h4>
              <ul className="lims">
                {m.provenance.map((p, i) => (
                  <li key={i}>
                    <strong>{p.source}</strong>
                    {p.note ? ` — ${p.note}` : ''}
                  </li>
                ))}
              </ul>
              <h4>Version history</h4>
              {versions.map((v) => (
                <div key={v.version} className="small">
                  v{v.version} · <span className={`badge st-${v.status}`}>{v.status}</span> · {v.author} · {v.created_at ? ago(v.created_at) : ''} · k_z {v.k_z_W_mK.nominal} — {v.note}
                </div>
              ))}
              {impact && impact.impacted_runs.length > 0 && (
                <div className="banner warn">
                  {impact.impacted_runs.length} run(s) used an older version of this material.
                  {impact.impacted_runs.slice(0, 6).map((r) => (
                    <div key={r.run_id} className="row between small">
                      <span>
                        {r.label} (v{r.used_version})
                      </span>
                      <button className="mini" onClick={() => onRerun(r.run_id)}>
                        re-run with v{impact.latest_version}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {edit && (
            <div className="section">
              <RangeEdit label="k_z" r={edit.k_z_W_mK} onChange={(r) => setEdit({ ...edit, k_z_W_mK: r })} />
              <RangeEdit label="k_xy" r={edit.k_xy_W_mK} onChange={(r) => setEdit({ ...edit, k_xy_W_mK: r })} />
              <div className="row">
                <span className="lbl">T exponent</span>
                <NumField
                  value={edit.temperature_model?.exponent ?? 0}
                  width={56}
                  onChange={(v) => setEdit({ ...edit, temperature_model: v === 0 ? null : { type: 'power_law', T_ref_K: 300, exponent: v } })}
                />
                <span className="unit">0 = constant</span>
              </div>
              <div className="row">
                <span className="lbl">Maturity</span>
                <select value={edit.maturity} onChange={(e) => setEdit({ ...edit, maturity: e.target.value })}>
                  {Object.keys(MATURITY_LABEL).map((k) => (
                    <option key={k} value={k}>
                      {MATURITY_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row">
                <span className="lbl">Source / note</span>
                <input value={edit.note} placeholder="citation or reason (required)" onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
              </div>
              {err && <div className="error-box">{err}</div>}
              <div className="actions">
                <button
                  className="primary"
                  disabled={!edit.note.trim()}
                  onClick={save}
                >
                  Save as v{(versions[0]?.version ?? m.version) + 1}
                </button>
                <button onClick={() => setEdit(null)}>Cancel</button>
              </div>
              <div className="hint">Existing versions are never modified. Past runs keep the version they were run with.</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
