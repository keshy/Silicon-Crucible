// Turbo colormap (Mikhailov, 2019) polynomial approximation, t in [0,1] → [r,g,b] 0..255
export function turbo(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t))
  const r = 0.13572138 + x * (4.6153926 + x * (-42.66032258 + x * (132.13108234 + x * (-152.94239396 + x * 59.28637943))))
  const g = 0.09140261 + x * (2.19418839 + x * (4.84296658 + x * (-14.18503333 + x * (4.27729857 + x * 2.82956604))))
  const b = 0.1066733 + x * (12.64194608 + x * (-60.58204836 + x * (110.36276771 + x * (-89.90310912 + x * 27.34824973))))
  return [r, g, b].map((v) => Math.round(255 * Math.min(1, Math.max(0, v)))) as [number, number, number]
}

export const turboCss = (t: number) => {
  const [r, g, b] = turbo(t)
  return `rgb(${r},${g},${b})`
}

const MATERIAL_COLORS: Record<string, string> = {
  si: '#6b7f99',
  cu: '#c8794a',
  sio2: '#b9d3e0',
  diamond_cvd: '#e8f4ff',
  aln: '#d8d2b8',
  sic_4h: '#5c8a6a',
  bas_cubic: '#9b7fc2',
  tim_grease: '#8c8c8c',
  tim_indium: '#a7b0b8',
  hybrid_bond_eff: '#e0b44c',
  microbump_underfill_eff: '#4f5d4c',
  beol_eff: '#3f6fb0',
  organic_substrate_eff: '#3c6e47',
  glass: '#8fc7c4',
}

export function materialColor(id: string): string {
  const base = id.split('@')[0]
  if (MATERIAL_COLORS[base]) return MATERIAL_COLORS[base]
  let h = 0
  for (const c of base) h = (h * 31 + c.charCodeAt(0)) % 360
  return `hsl(${h} 45% 55%)`
}

export const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !isFinite(v) ? '—' : v.toFixed(d))
export const fmtSig = (v: number, s = 3) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(s - 1) : Number(v.toPrecision(s)).toString())
export const ago = (t: number) => {
  const s = Date.now() / 1000 - t
  if (s < 60) return `${Math.round(s)}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return new Date(t * 1000).toLocaleDateString()
}
export const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 7)}`

export const MATURITY_LABEL: Record<string, string> = {
  commercial: 'commercial',
  lab_demonstrated: 'lab-demonstrated',
  simulation_only: 'simulation-only',
  theoretical: 'theoretical',
  unverified: 'unverified',
}

export const LAYER_KINDS = [
  'logic_die',
  'sram',
  'dram',
  'hbm',
  'interposer',
  'substrate',
  'heat_spreader',
  'tim',
  'bond_interface',
  'beol',
  'tsv_layer',
  'power_network',
  'other',
]

// Schematic vertical scale: thin layers stay visible, thick ones don't dominate.
export const displayThickness = (um: number) => 0.12 + 0.28 * Math.log10(1 + um / 5)
