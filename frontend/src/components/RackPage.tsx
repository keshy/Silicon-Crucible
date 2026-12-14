import { useEffect, useMemo, useRef, useState } from 'react'
import type { RackCatalogue, RackConfig, RackResult } from '../api'
import { api } from '../api'
import { Rich } from './Glossary'

type Props = {
  chipKnobs: Record<string, unknown>
  onAsk: (q: string) => void
  onContext: (summary: string, result: RackResult | null) => void
}

const COLORS: Record<string, string> = { h100: '#76b900', gb200: '#9be15d', mi300x: '#ed1c24', rngd: '#4fa3ff', custom: '#c39bff' }
const WORKLOADS: { id: RackConfig['workload']; label: string; hint: string }[] = [
  { id: 'agentic', label: 'Agentic inference mix', hint: 'Many small-model calls plus some big-model calls' },
  { id: 'big', label: 'One huge model (405B)', hint: 'The model has to be split across many chips' },
  { id: 'finetune', label: 'Fine-tune a 70B model', hint: 'Every step syncs gradients across all chips' },
]
const TOPOS: RackConfig['topology'][] = ['scaleout', 'scaleup', 'pcie']
const DEFAULT: RackConfig = { topology: 'scaleout', primary: { accel: 'h100', count: 64 }, secondary: { accel: 'rngd', count: 0 }, workload: 'agentic', small_share: 0.7, routing: true }

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : n.toFixed(0))

function Source({ url, flag }: { url?: string; flag?: string }) {
  if (!url) return flag ? <span className="muted small"> · {flag}</span> : null
  let host = 'source'
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    /* keep default */
  }
  return (
    <a className="src" href={url} target="_blank" rel="noreferrer">
      {host}
      {flag ? ` · ${flag}` : ''} ↗
    </a>
  )
}

function RackDiagram({ cfg, res }: { cfg: RackConfig; res: Extract<RackResult, { ok: true }> | null }) {
  const slots = [cfg.primary, ...(cfg.secondary && cfg.secondary.count > 0 ? [cfg.secondary] : [])]
  const chips = slots.flatMap((s) => Array.from({ length: s.count }, () => s.accel))
  const W = 560
  const H = 300
  const cool = res?.cooling.type ?? 'air'
  const rackW = 120
  const rackH = 240
  const rackY = 46
  const rack = (x: number, label: string, children: React.ReactNode, key: string) => (
    <g key={key}>
      <rect x={x} y={rackY} width={rackW} height={rackH} rx={4} fill="#11161e" stroke={cool === 'liquid' ? '#4fa3ff' : '#3a4352'} strokeWidth={cool === 'liquid' ? 2 : 1} />
      <text x={x + rackW / 2} y={rackY + rackH + 13} textAnchor="middle" className="rk-label">
        {label}
      </text>
      {children}
    </g>
  )
  const chip = (x: number, y: number, a: string, s = 9, key?: string | number) => <rect key={key} x={x} y={y} width={s} height={s} rx={1.5} fill={COLORS[a] ?? '#999'} />

  let body: React.ReactNode
  if (cfg.topology === 'scaleout') {
    const servers: string[][] = []
    for (const s of slots) for (let i = 0; i < s.count; i += 8) servers.push(Array.from({ length: Math.min(8, s.count - i) }, () => s.accel))
    const racks = Math.min(4, Math.max(1, Math.ceil(servers.length / 8), res?.cooling.racks ?? 1))
    const perRack = Math.ceil(servers.length / racks)
    const gap = racks > 1 ? Math.min(30, (W - racks * rackW) / (racks - 1)) : 0
    const x0 = (W - (racks * rackW + (racks - 1) * gap)) / 2
    body = (
      <>
        <rect x={W / 2 - 70} y={4} width={140} height={18} rx={3} fill="#2b3442" />
        <text x={W / 2} y={16.5} textAnchor="middle" className="rk-tag">
          network switches (spine)
        </text>
        {Array.from({ length: racks }, (_, r) => {
          const x = x0 + r * (rackW + gap)
          const mine = servers.slice(r * perRack, (r + 1) * perRack)
          return rack(
            x,
            `rack ${r + 1}`,
            <>
              <line x1={x + rackW / 2} y1={rackY} x2={W / 2} y2={22} stroke="#4fa3ff" strokeDasharray="3 3" />
              <rect x={x + 6} y={rackY + 5} width={rackW - 12} height={9} rx={2} fill="#2b3442" />
              {mine.map((srv, i) => {
                const y = rackY + 20 + i * 27
                return (
                  <g key={i}>
                    <rect x={x + 6} y={y} width={rackW - 12} height={23} rx={2} fill="#1b222d" stroke="#2f3846" />
                    <rect x={x + 9} y={y + 3} width={16} height={17} rx={2} fill="#5b6575" />
                    {srv.map((a, j) => chip(x + 29 + (j % 8) * 10.5, y + 7, a, 9, j))}
                  </g>
                )
              })}
            </>,
            `r${r}`,
          )
        })}
      </>
    )
  } else if (cfg.topology === 'scaleup') {
    const x = (W - rackW) / 2
    body = rack(
      x,
      'one NVL72-style rack',
      <>
        {Array.from({ length: 18 }, (_, t) => {
          const y = rackY + 6 + t * 11.8 + (t >= 9 ? 20 : 0)
          return (
            <g key={t}>
              <rect x={x + 6} y={y} width={rackW - 12} height={10.5} rx={1.5} fill="#1b222d" />
              <rect x={x + 9} y={y + 2} width={14} height={6.5} rx={1} fill="#5b6575" />
              {chips.slice(t * 4, t * 4 + 4).map((a, j) => chip(x + 30 + j * 20, y + 1.5, a, 7.5, j))}
            </g>
          )
        })}
        <rect x={x + 6} y={rackY + 7 + 9 * 11.8} width={rackW - 12} height={17} rx={2} fill="#2b3442" />
        <text x={x + rackW / 2} y={rackY + 19 + 9 * 11.8} textAnchor="middle" className="rk-tag">
          NVLink switch trays
        </text>
      </>,
      'r0',
    )
  } else {
    const x = (W - rackW) / 2
    body = rack(
      x,
      'one node, one OS',
      <>
        <rect x={x + 6} y={rackY + 6} width={rackW - 12} height={18} rx={2} fill="#5b6575" />
        <text x={x + rackW / 2} y={rackY + 18} textAnchor="middle" className="rk-tag">
          1 host (CPU)
        </text>
        <rect x={x + 6} y={rackY + 28} width={rackW - 12} height={10} rx={2} fill="#2b3442" />
        <text x={x + rackW / 2} y={rackY + 36} textAnchor="middle" className="rk-tag small">
          PCIe fabric
        </text>
        {chips.map((a, i) => chip(x + 12 + (i % 8) * 12.5, rackY + 46 + Math.floor(i / 8) * 23 + (Math.floor(i / 8) % 2 ? 0 : 0), a, 10, i))}
      </>,
      'r0',
    )
  }
  return (
    <svg viewBox={`0 0 ${W} ${H + 8}`} className="rack-svg">
      {body}
      <g transform={`translate(${W - 92}, ${H - 6})`}>
        <text className="rk-tag" textAnchor="end" x={88}>
          {cool === 'liquid' ? '💧 liquid cooled' : '🌬 air cooled'}
        </text>
      </g>
    </svg>
  )
}

function Bar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1
  return (
    <div className="pbar-stack">
      <div className="pbar-track">
        {parts.map((p) => (
          <span key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.value} kW`} />
        ))}
      </div>
      <div className="pbar-legend">
        {parts.map((p) => (
          <span key={p.label}>
            <i style={{ background: p.color }} /> {p.label} {p.value} kW
          </span>
        ))}
      </div>
    </div>
  )
}

export function RackPage({ chipKnobs, onAsk, onContext }: Props) {
  const [cat, setCat] = useState<RackCatalogue | null>(null)
  const [cfg, setCfg] = useState<RackConfig>(DEFAULT)
  const [res, setRes] = useState<RackResult | null>(null)
  const [busy, setBusy] = useState(false)
  const req = useRef(0)

  useEffect(() => {
    api.rackCatalogue().then(setCat, () => {})
  }, [])

  useEffect(() => {
    const id = ++req.current
    setBusy(true)
    const t = window.setTimeout(() => {
      api
        .rack(cfg, chipKnobs)
        .then((r) => id === req.current && setRes(r))
        .catch((e) => id === req.current && setRes({ ok: false, errors: [(e as Error).message] }))
        .finally(() => id === req.current && setBusy(false))
    }, 200)
    return () => clearTimeout(t)
  }, [cfg, chipKnobs])

  const ok = res && res.ok ? res : null
  const accelOptions = useMemo(() => [...Object.entries(cat?.accelerators ?? {}).map(([id, a]) => ({ id, label: a.label })), { id: 'custom', label: 'Your chip from Learn mode' }], [cat])

  useEffect(() => {
    const parts = [cfg.primary, cfg.secondary].filter((s) => s && s.count > 0).map((s) => `${s!.count}× ${accelOptions.find((a) => a.id === s!.accel)?.label ?? s!.accel}`)
    onContext(`${cat?.topologies[cfg.topology]?.label ?? cfg.topology}: ${parts.join(' + ')}; workload ${cfg.workload}${cfg.workload === 'agentic' ? ` (${Math.round((cfg.small_share ?? 0.7) * 100)}% small-model tokens, routing ${cfg.routing ? 'on' : 'off'})` : ''}`, res)
  }, [cfg, res, cat, accelOptions, onContext])

  const set = (patch: Partial<RackConfig>) => setCfg((c) => ({ ...c, ...patch }))
  const maxCount = cfg.topology === 'scaleup' ? 72 : cfg.topology === 'pcie' ? 64 : 128
  const total = cfg.primary.count + (cfg.secondary?.count ?? 0)

  const challenge = [
    { label: 'Serve ≥ 300k tokens/s of the agentic mix', ok: !!ok && cfg.workload === 'agentic' && ok.perf.tokens_s >= 300000 },
    { label: 'Stay within 40 kW of IT power', ok: !!ok && ok.power_kW.it <= 40 },
    { label: 'Air cooling only', ok: !!ok && ok.cooling.type === 'air' },
  ]
  const passed = challenge.every((c) => c.ok)

  return (
    <div className="landscape">
      <div className="landscape-inner rackpage">
        <div className="page-head">
          <span className="lesson-kicker">Rack to run</span>
          <h2>Your chip is one part. The system decides the result.</h2>
          <div className="lesson-story">
            <Rich
              text={
                'A great chip can still disappoint once it’s deployed. What you actually get depends on the whole system: how many host computers you have to power and manage, how far data travels between chips, how heat leaves the room, and whether each job lands on the right chip.\n\n' +
                'Pick a way to build the system, choose accelerators (including **the chip you designed**), and pick a workload. The model estimates power, cooling, how long the chips wait on each other, and the number that matters most: **tokens per kilowatt-hour**.'
              }
            />
          </div>
        </div>

        {cat?.references && (
          <>
            <div className="lbl-sm">Three ways to build an AI system</div>
            <div className="refs three">
              {cat.references.map((r) => (
                <div key={r.id} className={`ref rk-ref ${cfg.topology === r.topology ? 'on' : ''}`}>
                  <span className="lesson-kicker">{r.example}</span>
                  <h3>{r.name}</h3>
                  <div className="small">{r.one_liner}</div>
                  <div className="lbl-sm">Good at</div>
                  <ul className="tradeoffs">
                    {r.strengths.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  <div className="lbl-sm">The catch</div>
                  <ul className="tradeoffs">
                    {r.catch.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  {r.claims && r.claims.length > 0 && (
                    <>
                      <div className="lbl-sm">What the vendor says</div>
                      <ul className="examples">
                        {r.claims.map((c) => (
                          <li key={c.what}>
                            {c.what} <Source url={c.url} flag={c.flag} />
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <div className="actions left">
                    <button className="primary mini" onClick={() => setCfg({ ...DEFAULT, ...r.config, secondary: r.config.secondary ?? { accel: 'rngd', count: 0 } })}>
                      ▶ Load this design
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="rack-lab">
          <div className="rack-controls knobs">
            <div className="knobs-title">Build your system</div>
            <div className="knob">
              <div className="knob-label">How it’s built</div>
              <div className="chips">
                {TOPOS.map((t) => (
                  <button key={t} className={cfg.topology === t ? 'on' : ''} onClick={() => set({ topology: t })} title={cat?.topologies[t]?.short}>
                    {cat?.topologies[t]?.label ?? t}
                  </button>
                ))}
              </div>
              <div className="knob-hint">{cat?.topologies[cfg.topology]?.short}</div>
            </div>
            {(['primary', 'secondary'] as const).map((slot) => {
              const s = cfg[slot] ?? { accel: 'rngd', count: 0 }
              return (
                <div key={slot} className="knob">
                  <div className="knob-label">
                    {slot === 'primary' ? 'Accelerators' : 'Add a second type (optional)'}
                    <b>{s.count}</b>
                  </div>
                  <select value={s.accel} onChange={(e) => set({ [slot]: { ...s, accel: e.target.value } })}>
                    {accelOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  <input type="range" min={slot === 'primary' ? 1 : 0} max={maxCount} step={1} value={s.count} onChange={(e) => set({ [slot]: { ...s, count: parseInt(e.target.value) } })} />
                </div>
              )
            })}
            <div className="knob">
              <div className="knob-label">Workload</div>
              <div className="chips">
                {WORKLOADS.map((w) => (
                  <button key={w.id} className={cfg.workload === w.id ? 'on' : ''} onClick={() => set({ workload: w.id })} title={w.hint}>
                    {w.label}
                  </button>
                ))}
              </div>
              <div className="knob-hint">{WORKLOADS.find((w) => w.id === cfg.workload)?.hint}</div>
            </div>
            {cfg.workload === 'agentic' && (
              <>
                <div className="knob">
                  <div className="knob-label">
                    Tokens from small (8B) models <b>{Math.round((cfg.small_share ?? 0.7) * 100)}%</b>
                  </div>
                  <input type="range" min={0.05} max={0.95} step={0.05} value={cfg.small_share ?? 0.7} onChange={(e) => set({ small_share: parseFloat(e.target.value) })} />
                  <div className="knob-hint">The rest comes from a 70B model.</div>
                </div>
                <label className="row check">
                  <input type="checkbox" checked={!!cfg.routing} onChange={(e) => set({ routing: e.target.checked })} /> Route each request to the best-fit chip (orchestration)
                </label>
              </>
            )}
            <div className={`challenge ${passed ? 'passed' : ''}`}>
              <div className="challenge-title">{passed ? '🎉 Challenge complete' : '🎯 Challenge'}</div>
              <div>Serve the agentic mix at 300,000 tokens per second inside one air-cooled 40 kW power budget.</div>
              <ul className="checks">
                {challenge.map((c) => (
                  <li key={c.label} className={c.ok ? 'ok' : ''}>
                    {c.ok ? '✓' : '○'} {c.label}
                  </li>
                ))}
              </ul>
              {passed && (
                <div className="takeaway">
                  <b>Takeaway:</b> the same chips can pass or fail depending on how many hosts, network ports and fans surround them. System overhead is a design choice.
                </div>
              )}
            </div>
          </div>

          <div className="rack-out">
            <div className="rack-diagram">
              <RackDiagram cfg={cfg} res={ok} />
              {busy && <span className="sim-busy">modeling…</span>}
            </div>
            {res && !res.ok && (
              <div className="hint-box">
                {res.errors.map((e) => (
                  <div key={e}>⚠ {e}</div>
                ))}
              </div>
            )}
            {ok && (
              <>
                <div className="gauges">
                  <div className="gauge good">
                    <div className="gauge-label">Tokens per kWh</div>
                    <div className="gauge-value">{fmt(ok.tokens_per_kWh)}</div>
                    <div className="gauge-compare">electricity ≈ ${ok.usd_per_M_tokens_energy.toFixed(3)} per million tokens</div>
                  </div>
                  <div className="gauge">
                    <div className="gauge-label">{ok.perf.kind === 'finetune' ? 'Training tokens / s' : 'Tokens / s served'}</div>
                    <div className="gauge-value">{fmt(ok.perf.tokens_s)}</div>
                    <div className="gauge-compare">
                      {total} accelerators · {ok.servers} {ok.servers === 1 ? 'host' : 'hosts'}
                    </div>
                  </div>
                  <div className={`gauge ${ok.host_tax_pct > 25 ? 'warn' : 'good'}`}>
                    <div className="gauge-label">Host and network overhead</div>
                    <div className="gauge-value">{ok.host_tax_pct}%</div>
                    <div className="gauge-compare">of IT power spent not on accelerators</div>
                  </div>
                  <div className={`gauge ${ok.cooling.type === 'liquid' ? 'warn' : 'good'}`}>
                    <div className="gauge-label">Facility power</div>
                    <div className="gauge-value">{ok.power_kW.facility} kW</div>
                    <div className="gauge-compare">
                      {ok.cooling.type} cooled · {ok.cooling.racks} rack{ok.cooling.racks > 1 ? 's' : ''} · {ok.cooling.kW_per_rack} kW each
                    </div>
                  </div>
                </div>
                <Bar
                  parts={[
                    { label: 'Accelerators', value: ok.power_kW.accelerators, color: '#4fa3ff' },
                    { label: 'Host CPUs, memory, fans', value: ok.power_kW.host, color: '#8592a6' },
                    { label: 'Network', value: ok.power_kW.network, color: '#d29922' },
                    { label: 'Cooling', value: ok.power_kW.cooling, color: '#f85149' },
                  ]}
                />
                <div className="lbl-sm">Where the time goes</div>
                {ok.perf.kind === 'finetune' ? (
                  <div className="small">
                    Each training step takes {ok.perf.step_s} s; <b>{ok.perf.comm_pct}%</b> of it is spent waiting on the {ok.perf.link}.
                    {ok.perf.idle.length > 0 && <> Idle during training: {ok.perf.idle.join(', ')}.</>}
                  </div>
                ) : (
                  <table className="tbl rk-runs">
                    <thead>
                      <tr>
                        <th>Model</th>
                        <th>Runs on</th>
                        <th>Chips per copy</th>
                        <th>Time per token</th>
                        <th>Waiting on links</th>
                        <th>Slowest link crossed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ok.perf.models.flatMap((m) =>
                        m.runs_on.map((r, i) => (
                          <tr key={m.model + r.accel}>
                            <td>{i === 0 ? `${m.model} · ${Math.round(m.share * 100)}%` : ''}</td>
                            <td>{r.accel}</td>
                            <td>{r.group}</td>
                            <td>{r.itl_ms} ms</td>
                            <td>{r.comm_pct}%</td>
                            <td>{r.link}</td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                )}
                {ok.custom_chip && (
                  <div className="muted small">
                    <b>{ok.custom_chip.label}:</b> {ok.custom_chip.tdp_W} W, {fmt(ok.custom_chip.fp8_TFLOPS)} FP8 TFLOPS, {ok.custom_chip.mem_GB} GB at {ok.custom_chip.bw_TBps} TB/s. {ok.custom_chip.note}
                  </div>
                )}
                {ok.notes.map((n) => (
                  <div key={n} className="muted small">
                    • {n}
                  </div>
                ))}
                <div className="actions left">
                  <button className="mini ghost" onClick={() => onAsk('Explain these rack results: where is the power going, and what would you change first?')}>
                    ✦ Ask the tutor about these results
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {cat?.ladder && (
          <>
            <div className="lbl-sm">The price of moving one bit (energy per bit, log scale)</div>
            <div className="ladder">
              {cat.ladder.map((l) => (
                <div key={l.what} className="ladder-row">
                  <span className="ladder-what">{l.what}</span>
                  <span className="ladder-bar">
                    <span style={{ width: `${Math.max(3, ((Math.log10(l.pJ_bit) + 2) / 4) * 100)}%` }} />
                  </span>
                  <span className="ladder-val">
                    {l.range ?? l.pJ_bit} pJ/bit <Source url={l.url} flag={l.flag} />
                  </span>
                </div>
              ))}
            </div>
            <div className="muted small">Every step outward, from chiplet to package to board to rack to building, costs roughly ten times more energy per bit. That’s why designers fight to keep data close.</div>
          </>
        )}

        {cat?.compare && (
          <>
            <div className="lbl-sm">Side by side</div>
            <table className="tbl compare">
              <thead>
                <tr>
                  <th />
                  <th>Scale-out cluster</th>
                  <th>Rack-scale domain</th>
                  <th>Single-node heterogeneous</th>
                </tr>
              </thead>
              <tbody>
                {cat.compare.map((c) => (
                  <tr key={c.row}>
                    <td>{c.row}</td>
                    <td>{c.scaleout}</td>
                    <td>{c.scaleup}</td>
                    <td>{c.pcie}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <div className="disclaimer">
          System model as of {cat?.as_of}. {cat?.disclaimer}
        </div>
      </div>
    </div>
  )
}
