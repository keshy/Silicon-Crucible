type Bar = { label: string; value: number | null; lo?: number | null; hi?: number | null; pending?: boolean }

export function BarChart({
  bars,
  unit,
  title,
  refLine,
  height = 190,
}: {
  bars: Bar[]
  unit: string
  title: string
  refLine?: { value: number; label: string }
  height?: number
}) {
  const W = 380
  const H = height
  const pad = { l: 44, r: 10, t: 22, b: 40 }
  const vals = bars.flatMap((b) => [b.value, b.hi, b.lo]).filter((v): v is number => v !== null && v !== undefined)
  if (refLine) vals.push(refLine.value)
  const min = Math.min(0, ...vals)
  const max = Math.max(1, ...vals) * 1.08
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - (v - min) / (max - min))
  const bw = (W - pad.l - pad.r) / Math.max(1, bars.length)
  const ticks = 4
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%">
      <text x={pad.l} y={14} className="chart-title">
        {title}
      </text>
      {Array.from({ length: ticks + 1 }, (_, i) => {
        const v = min + ((max - min) * i) / ticks
        return (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" className="tick">
              {v.toFixed(v > 10 ? 0 : 2)}
            </text>
          </g>
        )
      })}
      {bars.map((b, i) => {
        const x = pad.l + i * bw + bw * 0.18
        const w = bw * 0.64
        return (
          <g key={i}>
            {b.value !== null && (
              <rect x={x} y={y(b.value)} width={w} height={Math.max(0, y(min) - y(b.value))} className={`bar ${refLine && b.value > refLine.value ? 'over' : ''}`} />
            )}
            {b.pending && (
              <text x={x + w / 2} y={y(min) - 6} textAnchor="middle" className="tick">
                …
              </text>
            )}
            {b.lo != null && b.hi != null && (
              <g className="err">
                <line x1={x + w / 2} x2={x + w / 2} y1={y(b.lo)} y2={y(b.hi)} />
                <line x1={x + w * 0.3} x2={x + w * 0.7} y1={y(b.lo)} y2={y(b.lo)} />
                <line x1={x + w * 0.3} x2={x + w * 0.7} y1={y(b.hi)} y2={y(b.hi)} />
              </g>
            )}
            {b.value !== null && (
              <text x={x + w / 2} y={y(b.value) - 4} textAnchor="middle" className="val">
                {b.value.toFixed(b.value > 10 ? 0 : 3)}
              </text>
            )}
            <text x={x + w / 2} y={H - pad.b + 14} textAnchor="middle" className="tick">
              {b.label.length > 16 ? b.label.slice(0, 15) + '…' : b.label}
            </text>
          </g>
        )
      })}
      {refLine && (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={y(refLine.value)} y2={y(refLine.value)} className="ref" />
          <text x={W - pad.r} y={y(refLine.value) - 4} textAnchor="end" className="ref-label">
            {refLine.label}
          </text>
        </g>
      )}
      <text x={10} y={pad.t + (H - pad.t - pad.b) / 2} className="tick" transform={`rotate(-90 10 ${pad.t + (H - pad.t - pad.b) / 2})`} textAnchor="middle">
        {unit}
      </text>
    </svg>
  )
}
