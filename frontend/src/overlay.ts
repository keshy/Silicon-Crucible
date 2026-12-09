import type { Dimension, RunResult } from './api'
import { turbo } from './util'

export type Overlay = 'material' | 'temperature' | 'flux' | 'ir' | 'stress'

export const OVERLAYS: { id: Overlay; label: string; unit: string; hint: string }[] = [
  { id: 'material', label: 'realistic', unit: '', hint: 'What the package physically looks like' },
  { id: 'temperature', label: 'temperature', unit: '°C', hint: 'Hottest temperature through each layer' },
  { id: 'flux', label: 'heat flow', unit: 'W/cm² (up +)', hint: 'Vertical heat flux crossing each layer’s top face' },
  { id: 'ir', label: 'voltage drop', unit: 'mV IR drop', hint: 'How much supply voltage is lost before reaching each tier' },
  { id: 'stress', label: 'stress', unit: 'MPa (− squeeze, + stretch)', hint: 'In-plane stress from thermal-expansion mismatch at operating temperature' },
]

export const dimension = (r: RunResult | null, id: Dimension['id']) => r?.dimensions?.find((d) => d.id === id) ?? null

export function overlayGrid(r: RunResult | null, layerId: string, o: Overlay): number[][] | null {
  if (!r) return null
  if (o === 'temperature') return r.maps.layers[layerId]?.T_max_C ?? null
  if (o === 'flux') return r.maps.layers[layerId]?.qz_top_W_cm2 ?? null
  if (o === 'ir') {
    const m = dimension(r, 'power')?.maps?.[layerId]
    return Array.isArray(m) ? m : null
  }
  return null
}

export function overlayScalar(r: RunResult | null, layerId: string, o: Overlay): number | null {
  if (!r) return null
  if (o === 'stress') {
    const v = dimension(r, 'mechanical')?.maps?.[layerId]
    return typeof v === 'number' ? v : null
  }
  if (o === 'temperature') return r.layers.find((l) => l.id === layerId)?.T_mean_C ?? null
  return null
}

export function overlayRange(r: RunResult | null, o: Overlay): [number, number] | null {
  if (!r || o === 'material') return null
  let lo = Infinity
  let hi = -Infinity
  if (o === 'stress') {
    const maps = dimension(r, 'mechanical')?.maps ?? {}
    const m = Math.max(1, ...Object.values(maps).map((v) => (typeof v === 'number' ? Math.abs(v) : 0)))
    return [-m, m]
  }
  for (const l of r.layers) {
    const g = overlayGrid(r, l.id, o)
    if (!g) continue
    for (const row of g)
      for (const v of row) {
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
  }
  return isFinite(lo) ? [lo, hi === lo ? lo + 1e-6 : hi] : null
}

// Blue (compressive) → white → red (tensile)
export function diverging(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * 2 - 1
  const a = Math.abs(x)
  const base: [number, number, number] = x < 0 ? [44, 110, 230] : [225, 60, 50]
  return base.map((c) => Math.round(245 + (c - 245) * a)) as [number, number, number]
}

export const colorFor = (o: Overlay) => (o === 'stress' ? diverging : turbo)

export function colorCss(o: Overlay, v: number, range: [number, number]) {
  const [r, g, b] = colorFor(o)((v - range[0]) / (range[1] - range[0] || 1))
  return `rgb(${r},${g},${b})`
}

export function legendStops(o: Overlay) {
  const f = colorFor(o)
  return Array.from({ length: 11 }, (_, i) => {
    const [r, g, b] = f(i / 10)
    return `rgb(${r},${g},${b}) ${i * 10}%`
  }).join(',')
}
