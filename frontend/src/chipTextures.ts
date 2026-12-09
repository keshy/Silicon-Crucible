import * as THREE from 'three'
import type { Layer } from './api'

// Procedural canvas textures for the realistic chip view. They are illustrative:
// block placement follows the layer's heat sources, everything else is generated.

function rng(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function canvas(fx: number, fy: number, base = 1024) {
  const c = document.createElement('canvas')
  c.width = fx >= fy ? base : Math.round((base * fx) / fy)
  c.height = fx >= fy ? Math.round((base * fy) / fx) : base
  return [c, c.getContext('2d')!] as const
}

function toTexture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

type Box = { x: number; y: number; w: number; h: number }

function split(b: Box, r: () => number, depth: number, out: Box[]) {
  if (depth === 0 || b.w * b.h < 9000) {
    out.push(b)
    return
  }
  const vertical = b.w > b.h ? r() < 0.75 : r() < 0.25
  const f = 0.3 + r() * 0.4
  if (vertical) {
    const w1 = Math.round(b.w * f)
    split({ x: b.x, y: b.y, w: w1, h: b.h }, r, depth - 1, out)
    split({ x: b.x + w1, y: b.y, w: b.w - w1, h: b.h }, r, depth - 1, out)
  } else {
    const h1 = Math.round(b.h * f)
    split({ x: b.x, y: b.y, w: b.w, h: h1 }, r, depth - 1, out)
    split({ x: b.x, y: b.y + h1, w: b.w, h: b.h - h1 }, r, depth - 1, out)
  }
}

function sramArray(ctx: CanvasRenderingContext2D, b: Box, r: () => number, hue: number) {
  ctx.fillStyle = `hsl(${hue} 35% 22%)`
  ctx.fillRect(b.x, b.y, b.w, b.h)
  const cell = 3 + Math.floor(r() * 2)
  ctx.fillStyle = `hsla(${hue} 55% 52% / 0.5)`
  for (let y = b.y + 2; y < b.y + b.h - 2; y += cell)
    for (let x = b.x + 2; x < b.x + b.w - 2; x += cell) ctx.fillRect(x, y, cell - 1, cell - 1)
  // row decoder + sense amps
  ctx.fillStyle = `hsla(${hue + 30} 40% 60% / 0.55)`
  ctx.fillRect(b.x + b.w / 2 - 2, b.y, 4, b.h)
  ctx.fillRect(b.x, b.y + b.h / 2 - 2, b.w, 4)
}

function cellSea(ctx: CanvasRenderingContext2D, b: Box, r: () => number, hue: number, bright = 1) {
  ctx.fillStyle = `hsl(${hue} 25% ${14 * bright}%)`
  ctx.fillRect(b.x, b.y, b.w, b.h)
  for (let y = b.y; y < b.y + b.h; y += 3) {
    let x = b.x
    while (x < b.x + b.w) {
      const len = 2 + r() * 14
      ctx.fillStyle = `hsla(${hue + (r() - 0.5) * 50} ${30 + r() * 40}% ${(30 + r() * 30) * bright}% / ${0.35 + r() * 0.4})`
      ctx.fillRect(x, y, Math.min(len, b.x + b.w - x), 2)
      x += len + r() * 3
    }
  }
}

function label(ctx: CanvasRenderingContext2D, text: string, b: Box, color = 'rgba(255,255,255,0.85)') {
  const size = Math.max(11, Math.min(26, b.w / Math.max(6, text.length) * 1.4, b.h / 3))
  ctx.font = `600 ${size}px ui-sans-serif, system-ui`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(0,0,0,0.55)'
  const w = ctx.measureText(text).width
  ctx.fillRect(b.x + b.w / 2 - w / 2 - 5, b.y + b.h / 2 - size * 0.7, w + 10, size * 1.4)
  ctx.fillStyle = color
  ctx.fillText(text, b.x + b.w / 2, b.y + b.h / 2)
}

export function dieShot(layer: Layer, fx: number, fy: number) {
  const [c, ctx] = canvas(fx, fy)
  const W = c.width
  const H = c.height
  const r = rng(layer.id + layer.kind)
  const kind = layer.kind
  const hue = kind === 'sram' ? 265 : kind === 'dram' || kind === 'hbm' ? 165 : 215
  ctx.fillStyle = '#141923'
  ctx.fillRect(0, 0, W, H)

  // Seal ring and I/O pad ring
  const ring = Math.round(Math.min(W, H) * 0.035)
  ctx.fillStyle = '#5a5f66'
  ctx.fillRect(0, 0, W, ring / 3)
  ctx.fillRect(0, H - ring / 3, W, ring / 3)
  ctx.fillRect(0, 0, ring / 3, H)
  ctx.fillRect(W - ring / 3, 0, ring / 3, H)
  ctx.fillStyle = '#b89a55'
  const padStep = ring * 0.9
  for (let x = ring; x < W - ring; x += padStep) {
    ctx.fillRect(x, ring * 0.4, padStep * 0.6, ring * 0.45)
    ctx.fillRect(x, H - ring * 0.85, padStep * 0.6, ring * 0.45)
  }
  for (let y = ring; y < H - ring; y += padStep) {
    ctx.fillRect(ring * 0.4, y, ring * 0.45, padStep * 0.6)
    ctx.fillRect(W - ring * 0.85, y, ring * 0.45, padStep * 0.6)
  }

  const core: Box = { x: ring * 1.3, y: ring * 1.3, w: W - ring * 2.6, h: H - ring * 2.6 }
  const blocks: Box[] = []
  if (kind === 'dram' || kind === 'hbm') {
    const nx = 4
    const ny = 4
    const spine = core.h * 0.08
    const bw = core.w / nx
    const bh = (core.h - spine) / ny
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const y = core.y + j * bh + (j >= ny / 2 ? spine : 0)
        sramArray(ctx, { x: core.x + i * bw + 3, y: y + 3, w: bw - 6, h: bh - 6 }, r, hue)
      }
    ctx.fillStyle = '#20262f'
    ctx.fillRect(core.x, core.y + core.h / 2 - spine / 2, core.w, spine)
    ctx.fillStyle = '#c48a5a'
    for (let x = core.x + 8; x < core.x + core.w - 8; x += 10)
      for (let k = 0; k < 3; k++) {
        ctx.beginPath()
        ctx.arc(x, core.y + core.h / 2 - spine / 3 + (k * spine) / 3, 2.4, 0, Math.PI * 2)
        ctx.fill()
      }
    label(ctx, 'TSV spine · shared I/O', { x: core.x, y: core.y + core.h / 2 - spine / 2, w: core.w, h: spine })
  } else {
    split(core, r, kind === 'sram' ? 4 : 5, blocks)
    for (const b of blocks) {
      const inner = { x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6 }
      const p = r()
      if (kind === 'sram' ? p < 0.85 : p < 0.38) sramArray(ctx, inner, r, hue + (r() - 0.5) * 30)
      else if (p < 0.9) cellSea(ctx, inner, r, hue + (r() - 0.5) * 40)
      else {
        ctx.fillStyle = '#2a2433'
        ctx.fillRect(inner.x, inner.y, inner.w, inner.h)
        ctx.strokeStyle = 'rgba(200,170,120,0.5)'
        for (let k = 0; k < 6; k++) ctx.strokeRect(inner.x + r() * inner.w * 0.6, inner.y + r() * inner.h * 0.6, inner.w * 0.3, inner.h * 0.3)
      }
    }
    // Global routing channels
    ctx.fillStyle = 'rgba(120,140,170,0.18)'
    for (const b of blocks) {
      ctx.fillRect(b.x, b.y, b.w, 2)
      ctx.fillRect(b.x, b.y, 2, b.h)
    }
  }

  // Heat sources become named functional blocks (cores, accelerators)
  const sx = W / fx
  const sy = H / fy
  for (const s of layer.sources ?? []) {
    const b = { x: s.rect.x_mm * sx, y: H - (s.rect.y_mm + s.rect.h_mm) * sy, w: s.rect.w_mm * sx, h: s.rect.h_mm * sy }
    cellSea(ctx, b, r, 20, 1.5)
    ctx.strokeStyle = 'rgba(255,170,90,0.9)'
    ctx.lineWidth = 3
    ctx.strokeRect(b.x, b.y, b.w, b.h)
    label(ctx, `${s.name} · ${s.power_W} W`, b, '#ffe2c4')
  }
  for (const g of layer.regions ?? []) {
    const b = { x: g.rect.x_mm * sx, y: H - (g.rect.y_mm + g.rect.h_mm) * sy, w: g.rect.w_mm * sx, h: g.rect.h_mm * sy }
    ctx.fillStyle = 'rgba(200,120,70,0.55)'
    ctx.fillRect(b.x, b.y, b.w, b.h)
    label(ctx, g.name, b)
  }
  return toTexture(c)
}

export function beolTexture(seed: string, fx: number, fy: number) {
  const [c, ctx] = canvas(fx, fy, 512)
  const r = rng(seed)
  ctx.fillStyle = '#1b2a44'
  ctx.fillRect(0, 0, c.width, c.height)
  for (let layer = 0; layer < 5; layer++) {
    const horiz = layer % 2 === 0
    const pitch = 3 + layer * 3
    ctx.fillStyle = `rgba(${200 - layer * 10},${130 + layer * 15},${80 + layer * 25},${0.18 + layer * 0.06})`
    for (let p = 0; p < (horiz ? c.height : c.width); p += pitch) {
      let q = 0
      while (q < (horiz ? c.width : c.height)) {
        const len = 10 + r() * 80 * (layer + 1)
        if (r() < 0.6) {
          if (horiz) ctx.fillRect(q, p, len, Math.max(1, layer))
          else ctx.fillRect(p, q, Math.max(1, layer), len)
        }
        q += len + r() * 20
      }
    }
  }
  return toTexture(c)
}

export function bondPadTexture(fx: number, fy: number, pitchPx = 12) {
  const [c, ctx] = canvas(fx, fy, 768)
  ctx.fillStyle = '#2c3340'
  ctx.fillRect(0, 0, c.width, c.height)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, pitchPx * 0.35)
  g.addColorStop(0, '#f2b27a')
  g.addColorStop(1, '#a8603a')
  for (let y = pitchPx / 2; y < c.height; y += pitchPx)
    for (let x = pitchPx / 2; x < c.width; x += pitchPx) {
      ctx.save()
      ctx.translate(x, y)
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(0, 0, pitchPx * 0.32, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  return toTexture(c)
}

export function substrateTexture(seed: string, W: number, D: number, dieW: number, dieD: number) {
  const [c, ctx] = canvas(W, D)
  const r = rng(seed)
  ctx.fillStyle = '#1d4d2f'
  ctx.fillRect(0, 0, c.width, c.height)
  const sx = c.width / W
  const cx = c.width / 2
  const cy = c.height / 2
  ctx.strokeStyle = 'rgba(214,180,90,0.55)'
  ctx.lineWidth = 1.5
  for (let k = 0; k < 220; k++) {
    const a = r() * Math.PI * 2
    const r0 = (Math.max(dieW, dieD) / 2) * sx * 0.95
    const r1 = r0 + (20 + r() * 220)
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
    const mid = r0 + (r1 - r0) * 0.5
    ctx.lineTo(cx + Math.cos(a) * mid, cy + Math.sin(a) * mid)
    ctx.lineTo(cx + Math.cos(a + 0.08) * r1, cy + Math.sin(a + 0.08) * r1)
    ctx.stroke()
  }
  // passives (decoupling capacitors) around the die
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2
    const rr = (Math.max(dieW, dieD) / 2) * sx + 60 + r() * 40
    ctx.save()
    ctx.translate(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)
    ctx.rotate(a)
    ctx.fillStyle = '#8a6a48'
    ctx.fillRect(-9, -5, 18, 10)
    ctx.fillStyle = '#d9d9d9'
    ctx.fillRect(-9, -5, 4, 10)
    ctx.fillRect(5, -5, 4, 10)
    ctx.restore()
  }
  ctx.fillStyle = '#d9c37a'
  ctx.beginPath()
  ctx.arc(30, 30, 10, 0, Math.PI * 2)
  ctx.fill()
  ctx.font = '600 22px ui-monospace, monospace'
  ctx.fillStyle = 'rgba(240,240,220,0.75)'
  ctx.textAlign = 'right'
  ctx.fillText('FSL-PKG  REV A', c.width - 24, c.height - 24)
  return toTexture(c)
}

export function lidTexture(fx: number, fy: number, lines: string[]) {
  const [c, ctx] = canvas(fx, fy)
  ctx.fillStyle = '#b9bdc3'
  ctx.fillRect(0, 0, c.width, c.height)
  const r = rng('lid')
  for (let y = 0; y < c.height; y++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? 255 : 0},${r() < 0.5 ? 255 : 0},255,${0.02 + r() * 0.05})`
    ctx.fillRect(0, y, c.width, 1)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const size = Math.min(c.width, c.height) / 14
  lines.forEach((t, i) => {
    ctx.font = `${i === 0 ? 700 : 500} ${i === 0 ? size : size * 0.62}px ui-sans-serif, system-ui`
    const y = c.height / 2 + (i - (lines.length - 1) / 2) * size * 1.25
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    ctx.fillText(t, c.width / 2 + 1.5, y + 1.5)
    ctx.fillStyle = 'rgba(60,64,72,0.85)'
    ctx.fillText(t, c.width / 2, y)
  })
  return toTexture(c)
}

export function noiseTexture(seed: string, base: string, spread: number) {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = base
  ctx.fillRect(0, 0, 256, 256)
  const r = rng(seed)
  for (let k = 0; k < 9000; k++) {
    const v = Math.round(128 + (r() - 0.5) * spread)
    ctx.fillStyle = `rgba(${v},${v},${v},0.18)`
    ctx.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2)
  }
  const t = toTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}
