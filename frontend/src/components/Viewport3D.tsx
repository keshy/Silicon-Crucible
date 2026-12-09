import { Edges, Html, Line, OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useMemo, useState } from 'react'
import * as THREE from 'three'
import type { DesignData, Layer, RunResult } from '../api'
import { displayThickness, materialColor, turbo, turboCss } from '../util'

export type Overlay = 'material' | 'temperature' | 'flux'

type Props = {
  design: DesignData
  result: RunResult | null
  overlay: Overlay
  explode: number
  selectedLayerId: string | null
  onSelectLayer: (id: string) => void
  range: [number, number] | null
}

function mapTexture(map: number[][], range: [number, number]) {
  const ny = map.length
  const nx = map[0].length
  const data = new Uint8Array(nx * ny * 4)
  const [lo, hi] = range
  const span = hi - lo || 1
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const [r, g, b] = turbo((map[j][i] - lo) / span)
      const o = (j * nx + i) * 4
      data[o] = r
      data[o + 1] = g
      data[o + 2] = b
      data[o + 3] = 255
    }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat)
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function rectLine(r: { x_mm: number; y_mm: number; w_mm: number; h_mm: number }, y: number): [number, number, number][] {
  const x0 = r.x_mm
  const x1 = r.x_mm + r.w_mm
  const z0 = -r.y_mm
  const z1 = -(r.y_mm + r.h_mm)
  return [
    [x0, y, z0],
    [x1, y, z0],
    [x1, y, z1],
    [x0, y, z1],
    [x0, y, z0],
  ]
}

function LayerMesh({
  layer,
  y,
  h,
  fx,
  fy,
  overlay,
  result,
  range,
  selected,
  onSelect,
  onHover,
}: {
  layer: Layer
  y: number
  h: number
  fx: number
  fy: number
  overlay: Overlay
  result: RunResult | null
  range: [number, number] | null
  selected: boolean
  onSelect: () => void
  onHover: (s: string | null) => void
}) {
  const maps = result?.maps.layers[layer.id]
  const lr = result?.layers.find((l) => l.id === layer.id)
  const tex = useMemo(() => {
    if (!maps || !range || overlay === 'material') return null
    return mapTexture(overlay === 'temperature' ? maps.T_max_C : maps.qz_top_W_cm2, range)
  }, [maps, range, overlay])
  let side = materialColor(layer.material)
  if (overlay === 'temperature' && lr && range) side = turboCss((lr.T_mean_C - range[0]) / (range[1] - range[0] || 1))
  const top = y + h
  return (
    <group>
      <mesh
        position={[fx / 2, y + h / 2, -fy / 2]}
        onClick={(e) => {
          e.stopPropagation()
          onSelect()
        }}
        onPointerOver={(e) => {
          e.stopPropagation()
          onHover(
            `${layer.name} · ${layer.material} · ${layer.thickness_um} µm` +
              (lr ? ` · max ${lr.T_max_C.toFixed(1)} °C` : ''),
          )
        }}
        onPointerOut={() => onHover(null)}
      >
        <boxGeometry args={[fx, h, fy]} />
        <meshStandardMaterial color={side} roughness={0.6} metalness={layer.material.startsWith('cu') ? 0.5 : 0.1} />
        {selected && <Edges color="#ffd84a" lineWidth={2} />}
      </mesh>
      {tex && (
        <mesh position={[fx / 2, top + 0.002, -fy / 2]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[fx, fy]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      )}
      {overlay === 'material' &&
        (layer.regions ?? []).map((r) => (
          <mesh key={r.id} position={[r.rect.x_mm + r.rect.w_mm / 2, top + 0.003, -(r.rect.y_mm + r.rect.h_mm / 2)]} rotation-x={-Math.PI / 2}>
            <planeGeometry args={[r.rect.w_mm, r.rect.h_mm]} />
            <meshStandardMaterial color={materialColor(r.material)} />
          </mesh>
        ))}
      {(layer.sources ?? []).map((s) => (
        <Line key={s.id} points={rectLine(s.rect, top + 0.006)} color={overlay === 'material' ? '#ff6a3d' : '#ffffff'} lineWidth={1.5} />
      ))}
    </group>
  )
}

export function Viewport3D({ design, result, overlay, explode, selectedLayerId, onSelectLayer, range }: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const fx = design.footprint.x_mm
  const fy = design.footprint.y_mm
  const gap = explode * 0.5
  const stack = useMemo(() => {
    let y = 0
    return design.layers.map((l) => {
      const h = displayThickness(l.thickness_um)
      const item = { layer: l, y, h }
      y += h + gap
      return item
    })
  }, [design.layers, gap])
  const totalH = stack.length ? stack[stack.length - 1].y + stack[stack.length - 1].h : 1
  const peak = result?.summary.peak_location
  const peakLayer = peak ? stack.find((s) => s.layer.id === peak.layer_id) : null
  const diag = Math.max(fx, fy, totalH)

  return (
    <div className="viewport">
      <Canvas camera={{ position: [fx * 1.35 + diag * 0.4, totalH * 0.9 + diag * 0.55, fy * 0.9 + diag * 0.5], fov: 40 }} dpr={[1, 2]}>
        <color attach="background" args={['#0d1117']} />
        <ambientLight intensity={0.55} />
        <directionalLight position={[20, 40, 20]} intensity={1.2} />
        <directionalLight position={[-20, 10, -10]} intensity={0.4} />
        {stack.map(({ layer, y, h }) => (
          <LayerMesh
            key={layer.id}
            layer={layer}
            y={y}
            h={h}
            fx={fx}
            fy={fy}
            overlay={overlay}
            result={result}
            range={range}
            selected={layer.id === selectedLayerId}
            onSelect={() => onSelectLayer(layer.id)}
            onHover={setHover}
          />
        ))}
        {peak && peakLayer && (
          <group position={[peak.x_mm, peakLayer.y + peakLayer.h + 0.05, -peak.y_mm]}>
            <mesh>
              <sphereGeometry args={[0.12, 16, 16]} />
              <meshBasicMaterial color="#ff2d55" />
            </mesh>
            <Html distanceFactor={14} position={[0, 0.35, 0]} center>
              <div className="peak-label">peak {result!.summary.peak_C.toFixed(1)} °C</div>
            </Html>
          </group>
        )}
        <gridHelper args={[Math.max(fx, fy) * 2, 20, '#30363d', '#1c2128']} position={[fx / 2, -0.01, -fy / 2]} />
        <OrbitControls target={[fx / 2, totalH / 2, -fy / 2]} makeDefault />
      </Canvas>
      {hover && <div className="viewport-hover">{hover}</div>}
      <div className="viewport-axes">
        footprint {fx}×{fy} mm · vertical scale schematic (log-compressed)
      </div>
    </div>
  )
}

export function ColorLegend({ range, label }: { range: [number, number]; label: string }) {
  const stops = Array.from({ length: 11 }, (_, i) => `${turboCss(i / 10)} ${i * 10}%`).join(',')
  return (
    <div className="legend">
      <span>{range[0].toFixed(1)}</span>
      <div className="legend-bar" style={{ background: `linear-gradient(90deg, ${stops})` }} />
      <span>{range[1].toFixed(1)}</span>
      <span className="legend-label">{label}</span>
    </div>
  )
}
