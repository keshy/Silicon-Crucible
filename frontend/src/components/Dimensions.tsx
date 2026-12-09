import { useState } from 'react'
import type { Dimension } from '../api'
import { DIMENSION_ICON } from '../learn'
import type { Overlay } from '../overlay'

const OVERLAY_FOR: Partial<Record<Dimension['id'], Overlay>> = { thermal: 'temperature', power: 'ir', mechanical: 'stress' }
const STATUS_LABEL = { good: 'healthy', warn: 'watch', bad: 'problem', 'n/a': 'n/a' }

function fmtVal(v: number | string | null) {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'string') return v
  const a = Math.abs(v)
  if (a === 0) return '0'
  if (a >= 1e5) return v.toExponential(2)
  if (a >= 100) return v.toLocaleString(undefined, { maximumFractionDigits: 0 })
  if (a >= 10) return v.toFixed(1)
  if (a >= 0.01) return v.toFixed(2)
  return v.toExponential(2)
}

export function DimensionCards({
  dims,
  focused,
  onFocus,
  onShowOverlay,
  onAsk,
}: {
  dims: Dimension[]
  focused: string | null
  onFocus: (id: string | null) => void
  onShowOverlay: (o: Overlay) => void
  onAsk: (q: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="dims">
      <div className="dim-grid">
        {dims.map((d) => (
          <button
            key={d.id}
            className={`dim-card st-${d.status.replace('/', '')} ${open === d.id ? 'open' : ''} ${focused === d.id ? 'focus' : ''}`}
            onClick={() => {
              const next = open === d.id ? null : d.id
              setOpen(next)
              onFocus(next)
            }}
          >
            <div className="dim-top">
              <span className="dim-icon">{DIMENSION_ICON[d.id]}</span>
              <span className="dim-name">{d.name}</span>
              <span className={`dim-status st-${d.status.replace('/', '')}`}>{STATUS_LABEL[d.status]}</span>
            </div>
            <div className="dim-headline">{d.headline}</div>
          </button>
        ))}
      </div>
      {dims
        .filter((d) => d.id === open)
        .map((d) => (
          <div key={d.id} className="dim-detail">
            <div className="row between">
              <h4>
                {DIMENSION_ICON[d.id]} {d.name}
              </h4>
              <div className="actions">
                {OVERLAY_FOR[d.id] && (
                  <button className="mini" onClick={() => onShowOverlay(OVERLAY_FOR[d.id]!)}>
                    Show on chip
                  </button>
                )}
                <button className="mini" onClick={() => onAsk(`Walk me through the ${d.name.toLowerCase()} result for this run: what drives it and what I could change.`)}>
                  ✦ Ask assistant
                </button>
              </div>
            </div>
            <table className="tbl">
              <tbody>
                {d.metrics.map((m, i) => (
                  <tr key={i}>
                    <td>{m.label}</td>
                    <td className="num-cell">
                      <b>{fmtVal(m.value)}</b> {m.unit}
                    </td>
                    <td className="muted small">{m.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="learn-block">
              <b>What’s going on</b>
              <p>{d.learn}</p>
            </div>
            <details>
              <summary className="muted small">Model assumptions ({d.assumptions.length})</summary>
              <ul className="lims">
                {d.assumptions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </details>
          </div>
        ))}
    </div>
  )
}
