import { useEffect, useRef, useState } from 'react'
import type { DesignData, Layer, RunResult } from '../api'
import { colorFor, OVERLAYS, overlayGrid, overlayScalar, type Overlay } from '../overlay'
import { materialColor } from '../util'

type Props = {
  design: DesignData
  layer: Layer | null
  result: RunResult | null
  overlay: Overlay
  range: [number, number] | null
}

export function LayerMap({ design, layer, result, overlay, range }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [size, setSize] = useState(260)
  const fx = design.footprint.x_mm
  const fy = design.footprint.y_mm
  const grid = layer ? overlayGrid(result, layer.id, overlay) : null
  const scalar = layer && overlay === 'stress' ? overlayScalar(result, layer.id, overlay) : null
  const meta = OVERLAYS.find((o) => o.id === overlay)!

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize(Math.max(120, Math.min(el.clientWidth - 16, el.clientHeight - 40))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const W = fx >= fy ? size : (size * fx) / fy
  const H = fx >= fy ? (size * fy) / fx : size

  useEffect(() => {
    const c = ref.current
    if (!c || !layer) return
    const dpr = window.devicePixelRatio || 1
    c.width = W * dpr
    c.height = H * dpr
    const ctx = c.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const sx = W / fx
    const sy = H / fy
    const toPx = (x: number, y: number) => [x * sx, H - y * sy] as const
    if (grid && range) {
      const ny = grid.length
      const nx = grid[0].length
      const img = new ImageData(nx, ny)
      const span = range[1] - range[0] || 1
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const [r, g, b] = colorFor(overlay)((grid[j][i] - range[0]) / span)
          const o = ((ny - 1 - j) * nx + i) * 4
          img.data[o] = r
          img.data[o + 1] = g
          img.data[o + 2] = b
          img.data[o + 3] = 255
        }
      const off = document.createElement('canvas')
      off.width = nx
      off.height = ny
      off.getContext('2d')!.putImageData(img, 0, 0)
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(off, 0, 0, W, H)
    } else if (scalar !== null && range) {
      const [r, g, b] = colorFor(overlay)((scalar - range[0]) / (range[1] - range[0] || 1))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#111'
      ctx.font = '600 14px ui-sans-serif, system-ui'
      ctx.fillText(`${scalar > 0 ? '+' : ''}${scalar.toFixed(0)} MPa ${scalar > 0 ? 'tension' : 'compression'} (uniform in-plane, laminate model)`, 8, 20)
    } else {
      ctx.fillStyle = materialColor(layer.material)
      ctx.fillRect(0, 0, W, H)
      for (const r of layer.regions ?? []) {
        const [x, y] = toPx(r.rect.x_mm, r.rect.y_mm + r.rect.h_mm)
        ctx.fillStyle = materialColor(r.material)
        ctx.fillRect(x, y, r.rect.w_mm * sx, r.rect.h_mm * sy)
      }
    }
    ctx.lineWidth = 1.5
    for (const r of layer.regions ?? []) {
      const [x, y] = toPx(r.rect.x_mm, r.rect.y_mm + r.rect.h_mm)
      ctx.setLineDash([4, 3])
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'
      ctx.strokeRect(x, y, r.rect.w_mm * sx, r.rect.h_mm * sy)
    }
    ctx.setLineDash([])
    for (const s of layer.sources ?? []) {
      const [x, y] = toPx(s.rect.x_mm, s.rect.y_mm + s.rect.h_mm)
      ctx.strokeStyle = grid ? '#ffffff' : '#ff6a3d'
      ctx.strokeRect(x, y, s.rect.w_mm * sx, s.rect.h_mm * sy)
      ctx.fillStyle = grid ? '#ffffff' : '#ffd0bf'
      ctx.font = '11px ui-sans-serif, system-ui'
      ctx.fillText(`${s.name || s.id} ${s.power_W} W`, x + 3, y + 13)
    }
    const peak = result?.summary.peak_location
    if (peak && peak.layer_id === layer.id) {
      const [x, y] = toPx(peak.x_mm, peak.y_mm)
      ctx.strokeStyle = '#ff2d55'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(x, y, 7, 0, Math.PI * 2)
      ctx.stroke()
    }
  }, [layer, grid, scalar, overlay, range, W, H, fx, fy, result])

  if (!layer) return <div className="layermap empty">Select a layer</div>

  return (
    <div className="layermap" ref={wrap}>
      <div className="layermap-title">
        {layer.name} <span className="muted">· top view · {grid || scalar !== null ? meta.hint.toLowerCase() : overlay === 'material' ? 'materials & sources' : `no ${meta.label} data for this layer`}</span>
      </div>
      <canvas
        ref={ref}
        style={{ width: W, height: H }}
        onMouseMove={(e) => {
          const rect = (e.target as HTMLCanvasElement).getBoundingClientRect()
          const x = ((e.clientX - rect.left) / W) * fx
          const y = (1 - (e.clientY - rect.top) / H) * fy
          let s = `x ${x.toFixed(2)} mm, y ${y.toFixed(2)} mm`
          if (grid) {
            const i = Math.min(grid[0].length - 1, Math.floor((x / fx) * grid[0].length))
            const j = Math.min(grid.length - 1, Math.floor((y / fy) * grid.length))
            s += ` · ${grid[j][i].toFixed(overlay === 'temperature' ? 2 : 1)} ${meta.unit.split(' ')[0]}`
          }
          setHover(s)
        }}
        onMouseLeave={() => setHover(null)}
      />
      <div className="layermap-hover">{hover ?? '\u00a0'}</div>
    </div>
  )
}
