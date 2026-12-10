import { useEffect, useState } from 'react'
import type { Boundary, DesignData, Layer, Material, Rect, Technology } from '../api'
import { LAYER_KINDS, MATURITY_LABEL, materialColor, uid } from '../util'

export function NumField({
  value,
  onChange,
  step,
  min,
  width = 64,
  title,
}: {
  value: number | null | undefined
  onChange: (v: number) => void
  step?: number
  min?: number
  width?: number
  title?: string
}) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value))
  useEffect(() => {
    if (value === null || value === undefined) return
    if (parseFloat(text) !== value) setText(String(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return (
    <input
      className="num"
      style={{ width }}
      type="number"
      title={title}
      step={step ?? 'any'}
      min={min}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        const v = parseFloat(e.target.value)
        if (!isNaN(v)) onChange(v)
      }}
    />
  )
}

function MaterialSelect({ value, materials, onChange }: { value: string; materials: Material[]; onChange: (v: string) => void }) {
  const known = materials.some((m) => m.id === value)
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && <option value={value}>{value} (pinned/unknown)</option>}
      {materials.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name} — k {m.k_z_W_mK.nominal} ({MATURITY_LABEL[m.maturity] ?? m.maturity})
        </option>
      ))}
    </select>
  )
}

function RectFields({ rect, onChange }: { rect: Rect; onChange: (r: Rect) => void }) {
  const f = (k: keyof Rect) => <NumField width={48} value={rect[k]} min={0} step={0.1} onChange={(v) => onChange({ ...rect, [k]: v })} title={k} />
  return (
    <span className="rect-fields">
      x{f('x_mm')} y{f('y_mm')} w{f('w_mm')} h{f('h_mm')}
    </span>
  )
}

function BoundaryEditor({ label, b, onChange }: { label: string; b: Boundary; onChange: (b: Boundary) => void }) {
  return (
    <div className="row">
      <span className="lbl">{label}</span>
      <select className="btype" value={b.type} onChange={(e) => onChange({ ...b, type: e.target.value as Boundary['type'], h_W_m2K: b.h_W_m2K || 10000, T_C: b.T_C ?? 25 })}>
        <option value="convection">convection</option>
        <option value="fixed_temperature">fixed T</option>
        <option value="adiabatic">adiabatic</option>
      </select>
      {b.type === 'convection' && (
        <>
          h <NumField value={b.h_W_m2K} min={0} onChange={(v) => onChange({ ...b, h_W_m2K: v })} width={70} />
          <span className="unit">W/m²K</span>
        </>
      )}
      {b.type !== 'adiabatic' && (
        <>
          T <NumField value={b.T_C} onChange={(v) => onChange({ ...b, T_C: v })} width={50} />
          <span className="unit">°C</span>
        </>
      )}
    </div>
  )
}

const TECH_DEFAULTS: Technology = {
  vdd_V: 0.75,
  package_res_mohm: 0.15,
  pdn_sheet_res_mohm_sq: 50,
  power_tsv_pitch_um: 150,
  tsv_diameter_um: 5,
  hybrid_bond_pitch_um: 9,
  microbump_pitch_um: 40,
  signal_fraction: 0.05,
  gbps_per_signal: 2,
  assembly_T_C: 150,
  defect_density_per_cm2: 0.1,
  wafer_cost_usd: 17000,
  wafer_diameter_mm: 300,
  bond_yield_per_interface: 0.99,
  bonding_cost_usd_per_interface: 2,
  known_good_die: true,
}

const TECH_FIELDS: { group: string; fields: [keyof Technology, string, string, string][] }[] = [
  {
    group: '⚡ Power delivery',
    fields: [
      ['vdd_V', 'Supply voltage', 'V', 'Lower Vdd saves power but every mV of droop becomes a bigger share'],
      ['package_res_mohm', 'Package resistance', 'mΩ', 'Board → bumps loop resistance'],
      ['pdn_sheet_res_mohm_sq', 'On-die grid sheet R', 'mΩ/□', 'Top-metal power grid; sets lateral droop'],
      ['power_tsv_pitch_um', 'Power TSV pitch', 'µm', 'Denser TSVs = less droop in upper tiers, less area for logic'],
      ['tsv_diameter_um', 'TSV diameter', 'µm', ''],
    ],
  },
  {
    group: '🔗 Interconnect',
    fields: [
      ['hybrid_bond_pitch_um', 'Hybrid-bond pitch', 'µm', 'Industry today ≈ 3–10 µm'],
      ['microbump_pitch_um', 'Microbump pitch', 'µm', 'Industry today ≈ 25–55 µm'],
      ['signal_fraction', 'Signal share of bonds', '0–1', 'Rest are power, ground, dummy'],
      ['gbps_per_signal', 'Data rate per signal', 'Gb/s', ''],
    ],
  },
  {
    group: '🧱 Mechanical',
    fields: [['assembly_T_C', 'Stress-free temperature', '°C', 'Bonding / underfill cure temperature; stress builds as it cools']],
  },
  {
    group: '💲 Yield & cost',
    fields: [
      ['defect_density_per_cm2', 'Defect density', '/cm²', 'Mature node ≈ 0.05–0.1, new node 0.2+'],
      ['wafer_cost_usd', 'Wafer cost', 'USD', 'Leading-edge 300 mm ≈ $17–25k'],
      ['bond_yield_per_interface', 'Bond yield per interface', '0–1', ''],
      ['bonding_cost_usd_per_interface', 'Bonding cost per interface', 'USD', ''],
    ],
  },
]

type Props = {
  design: DesignData
  onChange: (d: DesignData) => void
  materials: Material[]
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  validation: { ok: boolean; errors: { loc: string; msg: string }[]; cells?: number; total_power_W?: number } | null
}

export function StackEditor({ design, onChange, materials, selectedLayerId, onSelectLayer, validation }: Props) {
  const [section, setSection] = useState<'stack' | 'env' | 'tech'>('stack')
  const layers = design.layers
  const selIdx = layers.findIndex((l) => l.id === selectedLayerId)
  const sel = selIdx >= 0 ? layers[selIdx] : null

  const setLayers = (ls: Layer[]) => onChange({ ...design, layers: ls })
  const updateLayer = (id: string, patch: Partial<Layer>) => setLayers(layers.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= layers.length) return
    const ls = [...layers]
    ;[ls[i], ls[j]] = [ls[j], ls[i]]
    setLayers(ls)
  }
  const addLayer = () => {
    const l: Layer = { id: uid('layer_'), name: 'New layer', kind: 'other', thickness_um: 50, material: 'si', background_power_W: 0, sources: [], regions: [] }
    const ls = [...layers]
    ls.splice(selIdx >= 0 ? selIdx + 1 : ls.length, 0, l)
    setLayers(ls)
    onSelectLayer(l.id)
  }
  const dupLayer = (i: number) => {
    const src = layers[i]
    const l: Layer = {
      ...structuredClone(src),
      id: uid(`${src.id}_`),
      name: `${src.name} copy`,
    }
    const ls = [...layers]
    ls.splice(i + 1, 0, l)
    setLayers(ls)
    onSelectLayer(l.id)
  }
  const power = (l: Layer) => (l.background_power_W ?? 0) + (l.sources ?? []).reduce((a, s) => a + s.power_W, 0)

  return (
    <div className="editor">
      <div className="tabs small">
        <button className={section === 'stack' ? 'on' : ''} onClick={() => setSection('stack')}>
          Stack
        </button>
        <button className={section === 'env' ? 'on' : ''} onClick={() => setSection('env')}>
          Cooling · mesh
        </button>
        <button className={section === 'tech' ? 'on' : ''} onClick={() => setSection('tech')}>
          Process
        </button>
      </div>

      {validation && (
        <div className={`validation ${validation.ok ? 'ok' : 'bad'}`}>
          {validation.ok ? (
            <>
              ✓ valid · {validation.total_power_W?.toFixed(1)} W · {validation.cells?.toLocaleString()} cells
            </>
          ) : (
            validation.errors.map((e, i) => (
              <div key={i}>
                ✗ {e.loc}: {e.msg}
              </div>
            ))
          )}
        </div>
      )}

      {section === 'env' && (
        <div className="section">
          <div className="row">
            <span className="lbl">Name</span>
            <input value={design.name} onChange={(e) => onChange({ ...design, name: e.target.value })} />
          </div>
          <div className="row">
            <span className="lbl">Notes</span>
            <textarea rows={2} value={design.description ?? ''} onChange={(e) => onChange({ ...design, description: e.target.value })} />
          </div>
          <div className="row">
            <span className="lbl">Geometry</span>
            <select value={design.geometry_class} onChange={(e) => onChange({ ...design, geometry_class: e.target.value as DesignData['geometry_class'] })}>
              <option value="conceptual">conceptual</option>
              <option value="manufacturing_accurate">manufacturing-accurate</option>
            </select>
          </div>
          <div className="row">
            <span className="lbl">Footprint</span>
            <NumField value={design.footprint.x_mm} min={0.1} onChange={(v) => onChange({ ...design, footprint: { ...design.footprint, x_mm: v } })} width={56} />×
            <NumField value={design.footprint.y_mm} min={0.1} onChange={(v) => onChange({ ...design, footprint: { ...design.footprint, y_mm: v } })} width={56} />
            <span className="unit">mm</span>
          </div>
          <h4>Cooling boundaries</h4>
          <BoundaryEditor label="Top" b={design.boundaries.top} onChange={(b) => onChange({ ...design, boundaries: { ...design.boundaries, top: b } })} />
          <BoundaryEditor label="Bottom" b={design.boundaries.bottom} onChange={(b) => onChange({ ...design, boundaries: { ...design.boundaries, bottom: b } })} />
          <div className="hint">Sides are adiabatic. h ≈ 1–5k W/m²K air heatsink, 10–50k cold plate, &gt;100k jet/microchannel (per die area).</div>
          <details className="advanced">
          <summary>Advanced: mesh &amp; solver</summary>
          <div className="row">
            <span className="lbl">In-plane cells</span>
            <NumField value={design.mesh.cells_x} min={2} step={1} onChange={(v) => onChange({ ...design, mesh: { ...design.mesh, cells_x: Math.round(v) } })} width={52} />×
            <NumField value={design.mesh.cells_y} min={2} step={1} onChange={(v) => onChange({ ...design, mesh: { ...design.mesh, cells_y: Math.round(v) } })} width={52} />
          </div>
          <label className="row check">
            <input type="checkbox" checked={design.mesh.convergence_check} onChange={(e) => onChange({ ...design, mesh: { ...design.mesh, convergence_check: e.target.checked } })} />
            Mesh convergence check (extra half-resolution solve)
          </label>
          <label className="row check">
            <input
              type="checkbox"
              checked={design.solver.temperature_dependent_k}
              onChange={(e) => onChange({ ...design, solver: { ...design.solver, temperature_dependent_k: e.target.checked } })}
            />
            Temperature-dependent conductivity k(T)
          </label>
          </details>
        </div>
      )}

      {section === 'tech' && (
        <div className="section tech">
          <div className="hint">
            Technology assumptions behind the power, interconnect, mechanical, reliability and cost dimensions. Hover a field for context. Changes apply on the next run.
          </div>
          {TECH_FIELDS.map((g) => (
            <div key={g.group}>
              <h4>{g.group}</h4>
              {g.fields.map(([k, label, unit, tip]) => {
                const t = { ...TECH_DEFAULTS, ...(design.technology ?? {}) }
                return (
                  <div className="row" key={k} title={tip}>
                    <span className="lbl wide">{label}</span>
                    <NumField value={t[k] as number} onChange={(v) => onChange({ ...design, technology: { ...t, [k]: v } })} width={74} />
                    <span className="unit">{unit}</span>
                  </div>
                )
              })}
            </div>
          ))}
          <label className="row check" title="Test each die before stacking so one bad die doesn't scrap the stack">
            <input
              type="checkbox"
              checked={(design.technology ?? TECH_DEFAULTS).known_good_die}
              onChange={(e) => onChange({ ...design, technology: { ...TECH_DEFAULTS, ...(design.technology ?? {}), known_good_die: e.target.checked } })}
            />
            Known-good-die testing before stacking
          </label>
          <button className="mini" onClick={() => onChange({ ...design, technology: TECH_DEFAULTS })}>
            Reset to defaults
          </button>
        </div>
      )}

      {section === 'stack' && (
        <>
          <div className="stack-list">
            <div className="stack-head">
              <span>Top (heat sink side)</span>
              <button onClick={addLayer}>+ layer</button>
            </div>
            {[...layers].reverse().map((l) => {
              const i = layers.indexOf(l)
              const p = power(l)
              return (
                <div key={l.id} className={`stack-row ${l.id === selectedLayerId ? 'sel' : ''}`} onClick={() => onSelectLayer(l.id)}>
                  <span className="swatch" style={{ background: materialColor(l.material) }} />
                  <span className="name">{l.name}</span>
                  <span className="meta">{l.thickness_um} µm</span>
                  <span className={`meta pw ${p > 0 ? 'hot' : ''}`}>{p > 0 ? `${p.toFixed(1)} W` : ''}</span>
                  <span className="row-btns" onClick={(e) => e.stopPropagation()}>
                    <button title="move up" onClick={() => move(i, 1)}>↑</button>
                    <button title="move down" onClick={() => move(i, -1)}>↓</button>
                    <button title="duplicate" onClick={() => dupLayer(i)}>⧉</button>
                    <button
                      title="delete"
                      disabled={layers.length <= 1}
                      onClick={() => {
                        setLayers(layers.filter((x) => x.id !== l.id))
                        if (l.id === selectedLayerId) onSelectLayer(null)
                      }}
                    >
                      ✕
                    </button>
                  </span>
                </div>
              )
            })}
            <div className="stack-head">
              <span>Bottom</span>
            </div>
          </div>

          {sel && (
            <div className="section layer-props">
              <h4>Layer properties</h4>
              <div className="row">
                <span className="lbl">Name</span>
                <input value={sel.name} onChange={(e) => updateLayer(sel.id, { name: e.target.value })} />
              </div>
              <div className="row">
                <span className="lbl">Kind</span>
                <select value={sel.kind} onChange={(e) => updateLayer(sel.id, { kind: e.target.value })}>
                  {LAYER_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row">
                <span className="lbl">Thickness</span>
                <NumField value={sel.thickness_um} min={0.01} onChange={(v) => updateLayer(sel.id, { thickness_um: v })} />
                <span className="unit">µm</span>
                <span className="lbl" style={{ marginLeft: 8 }}>z-cells</span>
                <NumField
                  value={sel.cells_z ?? null}
                  min={1}
                  step={1}
                  width={44}
                  onChange={(v) => updateLayer(sel.id, { cells_z: v >= 1 ? Math.round(v) : null })}
                  title="blank = auto"
                />
              </div>
              <div className="row">
                <span className="lbl">Material</span>
                <MaterialSelect value={sel.material} materials={materials} onChange={(v) => updateLayer(sel.id, { material: v })} />
              </div>
              <div className="row">
                <span className="lbl">Uniform power</span>
                <NumField value={sel.background_power_W ?? 0} min={0} onChange={(v) => updateLayer(sel.id, { background_power_W: v })} />
                <span className="unit">W</span>
              </div>

              <h4>
                Heat sources <span className="muted">(mm, W)</span>
                <button
                  className="mini"
                  onClick={() =>
                    updateLayer(sel.id, {
                      sources: [
                        ...(sel.sources ?? []),
                        { id: uid('src_'), name: 'hotspot', rect: { x_mm: design.footprint.x_mm / 2 - 1, y_mm: design.footprint.y_mm / 2 - 1, w_mm: 2, h_mm: 2 }, power_W: 5 },
                      ],
                    })
                  }
                >
                  + add
                </button>
              </h4>
              {(sel.sources ?? []).map((s) => (
                <div key={s.id} className="sub-card">
                  <div className="sub-row">
                    <input className="sname wide" value={s.name} onChange={(e) => updateLayer(sel.id, { sources: sel.sources!.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)) })} />
                    <NumField width={56} value={s.power_W} min={0} onChange={(v) => updateLayer(sel.id, { sources: sel.sources!.map((x) => (x.id === s.id ? { ...x, power_W: v } : x)) })} />W
                    <button className="mini" onClick={() => updateLayer(sel.id, { sources: sel.sources!.filter((x) => x.id !== s.id) })}>
                      ✕
                    </button>
                  </div>
                  <RectFields rect={s.rect} onChange={(r) => updateLayer(sel.id, { sources: sel.sources!.map((x) => (x.id === s.id ? { ...x, rect: r } : x)) })} />
                </div>
              ))}

              <h4>
                Material regions
                <button
                  className="mini"
                  onClick={() =>
                    updateLayer(sel.id, {
                      regions: [...(sel.regions ?? []), { id: uid('reg_'), name: 'Cu insert', material: 'cu', rect: { x_mm: 0, y_mm: 0, w_mm: 2, h_mm: 2 } }],
                    })
                  }
                >
                  + add
                </button>
              </h4>
              {(sel.regions ?? []).map((r) => (
                <div key={r.id} className="sub-card">
                  <div className="sub-row">
                    <input className="sname" value={r.name} onChange={(e) => updateLayer(sel.id, { regions: sel.regions!.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x)) })} />
                    <MaterialSelect value={r.material} materials={materials} onChange={(v) => updateLayer(sel.id, { regions: sel.regions!.map((x) => (x.id === r.id ? { ...x, material: v } : x)) })} />
                    <button className="mini" onClick={() => updateLayer(sel.id, { regions: sel.regions!.filter((x) => x.id !== r.id) })}>
                      ✕
                    </button>
                  </div>
                  <RectFields rect={r.rect} onChange={(rc) => updateLayer(sel.id, { regions: sel.regions!.map((x) => (x.id === r.id ? { ...x, rect: rc } : x)) })} />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
