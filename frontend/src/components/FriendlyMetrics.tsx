import type { KeyMetrics, RunResult } from '../api'
import { dimension } from '../overlay'
import { Term } from './Glossary'

export type FriendlyKey = Exclude<keyof KeyMetrics, 'energy_2d_pJ_bit' | 'exceeds_reticle'>

type Tone = 'good' | 'warn' | 'bad'
type Friendly = { label: React.ReactNode; value: string; tone: Tone; compare: string }

export function metricValue(r: RunResult | null, dim: string, label: string): number | null {
  const v = r?.dimensions?.find((d) => d.id === dim)?.metrics.find((m) => m.label === label)?.value
  return typeof v === 'number' ? v : null
}

const HAIR_UM = 70

export function friendly(key: FriendlyKey, r: RunResult): Friendly | null {
  const km = r.summary.key_metrics
  if (key === 'cost_usd' && km?.exceeds_reticle)
    return { label: 'Silicon cost per working chip', value: 'can’t be made', tone: 'bad', compare: 'one die can’t be bigger than the scanner’s field (~858 mm²)' }
  if (key === 'stack_yield_pct' && km?.exceeds_reticle)
    return { label: 'Working out of 100 (yield)', value: '—', tone: 'bad', compare: 'too big to manufacture as one die' }
  const v = km?.[key]
  if (v === null || v === undefined) return null
  switch (key) {
    case 'peak_C':
      return {
        label: (
          <>
            Hottest spot (<Term id="junction">junction</Term>)
          </>
        ),
        value: `${v.toFixed(0)} °C`,
        tone: v < 85 ? 'good' : v < 105 ? 'warn' : 'bad',
        compare:
          v < 45 ? 'warm to the touch' : v < 70 ? 'like a hot cup of tea' : v < 95 ? 'getting close to boiling water' : v < 125 ? 'past the point where chips throttle' : 'would damage the chip',
      }
    case 'ir_drop_pct':
      return {
        label: (
          <>
            Voltage lost on the way (<Term id="irdrop">IR drop</Term>)
          </>
        ),
        value: `${v.toFixed(1)} %`,
        tone: v < 3 ? 'good' : v < 5 ? 'warn' : 'bad',
        compare: v < 5 ? 'within the usual 5% budget' : 'over budget: logic slows down or errs',
      }
    case 'energy_pJ_bit': {
      const e2 = km?.energy_2d_pJ_bit ?? metricValue(r, 'interconnect', 'Energy per bit moved (2D)')
      const save = e2 ? 1 - v / e2 : 0
      if (save < -0.005)
        return {
          label: (
            <>
              Energy to move a bit (<Term id="pjbit">pJ/bit</Term>)
            </>
          ),
          value: `${v.toFixed(2)} pJ`,
          tone: save < -0.25 ? 'bad' : 'warn',
          compare: `${(-save * 100).toFixed(0)}% MORE than one big die: data has to hop between chiplets`,
        }
      return {
        label: (
          <>
            Energy to move a bit (<Term id="pjbit">pJ/bit</Term>)
          </>
        ),
        value: `${v.toFixed(2)} pJ`,
        tone: save >= 0.4 ? 'good' : save > 0.1 ? 'warn' : 'bad',
        compare: e2 && save > 0.005 ? `${(save * 100).toFixed(0)}% less than the same logic laid out flat` : 'a single flat chip: no saving yet',
      }
    }
    case 'bandwidth_TBps':
      return {
        label: 'Chip-to-chip bandwidth',
        value: `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} TB/s`,
        tone: v >= 5 ? 'good' : v >= 1 ? 'warn' : 'bad',
        compare: `≈ ${Math.round((v * 1000) / 64).toLocaleString()}× a PCIe 5.0 x16 slot`,
      }
    case 'warpage_um':
      return {
        label: (
          <>
            How much it bends (<Term id="warpage">warpage</Term>)
          </>
        ),
        value: `${Math.abs(v).toFixed(0)} µm`,
        tone: Math.abs(v) < 75 ? 'good' : Math.abs(v) < 150 ? 'warn' : 'bad',
        compare: `≈ ${(Math.abs(v) / HAIR_UM).toFixed(1)} human hairs of bow`,
      }
    case 'die_stress_MPa':
      return {
        label: 'Stress inside the silicon',
        value: `${v.toFixed(0)} MPa`,
        tone: v < 150 ? 'good' : v < 250 ? 'warn' : 'bad',
        compare: `${((v / 300) * 100).toFixed(0)}% of what cracks thin silicon`,
      }
    case 'lifetime_pct': {
      const years = (v / 100) * 10
      return {
        label: 'Expected lifetime',
        value: years >= 100 ? '100+ yrs' : years >= 1 ? `${years.toFixed(years < 10 ? 1 : 0)} yrs` : `${Math.max(1, Math.round(years * 12))} months`,
        tone: v >= 100 ? 'good' : v >= 50 ? 'warn' : 'bad',
        compare: 'if designed to last 10 years at 105 °C',
      }
    }
    case 'stack_yield_pct':
    {
      const labels = dimension(r, 'yield')?.metrics.map((m) => m.label) ?? []
      const tiers = dimension(r, 'interconnect')?.metrics.find((m) => m.label === 'Active tiers')?.value
      const what = labels.includes('Chiplet area') ? 'Packages' : tiers === 1 ? 'Dies' : 'Stacks'
      return {
        label: (
          <>
            {what} that work (<Term id="yield">yield</Term>)
          </>
        ),
        value: `${v.toFixed(0)} / 100`,
        tone: v >= 90 ? 'good' : v >= 70 ? 'warn' : 'bad',
        compare: what === 'Dies' ? 'one defect anywhere kills the whole die' : what === 'Packages' ? 'tested chiplets, assembled on the interposer' : 'assembled stacks that pass test',
      }
    }
    case 'cost_usd': {
      const flat = metricValue(r, 'yield', '2D equivalent cost per good die')
      return {
        label: 'Silicon cost per working chip',
        value: `$${v >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(0)}`,
        tone: flat === null || v <= flat ? 'good' : v <= flat * 1.3 ? 'warn' : 'bad',
        compare: flat !== null ? `vs $${flat.toFixed(0)} as one big flat chip` : dimension(r, 'yield')?.headline.includes('reticle') ? 'too big to build flat at all' : 'single die',
      }
    }
  }
  return null
}

export function FriendlyMetrics({ result, keys, compact }: { result: RunResult; keys: FriendlyKey[]; compact?: boolean }) {
  const items = keys.map((k) => [k, friendly(k, result)] as const).filter(([, f]) => f)
  return (
    <div className={`gauges ${compact ? 'compact' : ''}`}>
      {items.map(([k, f]) => (
        <div key={k} className={`gauge ${f!.tone}`}>
          <div className="gauge-label">{f!.label}</div>
          <div className="gauge-value">{f!.value}</div>
          <div className="gauge-compare">{f!.compare}</div>
        </div>
      ))}
    </div>
  )
}

export function HeatPath({ result, names }: { result: RunResult; names: Record<string, string> }) {
  const hc = result.hotspot_column
  const hops = [
    ...hc.layers.filter((l) => l.dT_K > 0.05).map((l) => ({ id: l.layer_id, name: names[l.layer_id] ?? l.name, dT: l.dT_K })),
    ...(hc.top_film_dT_K > 0.05 ? [{ id: '_film', name: 'Into the cooler (air / liquid)', dT: hc.top_film_dT_K }] : []),
  ]
  const merged = Object.values(
    hops.reduce<Record<string, { name: string; dT: number }>>((acc, h) => {
      acc[h.name] = { name: h.name, dT: (acc[h.name]?.dT ?? 0) + h.dT }
      return acc
    }, {}),
  ).sort((a, b) => b.dT - a.dT)
  const total = merged.reduce((a, h) => a + h.dT, 0) || 1
  return (
    <div className="heatpath">
      <div className="heatpath-title">
        Where the temperature is lost on the way to the cooler <span className="muted">(like latency per hop)</span>
      </div>
      {merged.slice(0, 6).map((h, i) => (
        <div key={h.name} className={`hop ${i === 0 ? 'worst' : ''}`}>
          <span className="hop-name">{h.name}</span>
          <span className="hop-bar">
            <span style={{ width: `${(h.dT / merged[0].dT) * 100}%` }} />
          </span>
          <span className="hop-val">
            {h.dT.toFixed(0)} °C · {((h.dT / total) * 100).toFixed(0)}%
          </span>
        </div>
      ))}
    </div>
  )
}
