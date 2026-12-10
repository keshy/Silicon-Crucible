import { ContactShadows, Edges, Environment, Html, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { DesignData, Layer, Material, RunResult } from '../api'
import { beolTexture, bondPadTexture, dieShot, lidTexture, noiseTexture, substrateTexture } from '../chipTextures'
import { LEARN, visualKind, type Visual } from '../learn'
import { colorCss, colorFor, dimension, legendStops, OVERLAYS, overlayGrid, overlayScalar, type Overlay } from '../overlay'
import { displayThickness, fmt } from '../util'

type Props = {
  paused?: boolean
  design: DesignData
  result: RunResult | null
  overlay: Overlay
  range: [number, number] | null
  selectedLayerId: string | null
  onSelectLayer: (id: string) => void
  materials: Material[]
  onAsk: (q: string) => void
}

type V3 = [number, number, number]

const NEUTRAL = '#5b616c'

function dataTexture(values: number[][], range: [number, number], o: Overlay) {
  const ny = values.length
  const nx = values[0].length
  const data = new Uint8Array(nx * ny * 4)
  const f = colorFor(o)
  const span = range[1] - range[0] || 1
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const [r, g, b] = f((values[j][i] - range[0]) / span)
      const k = (j * nx + i) * 4
      data[k] = r
      data[k + 1] = g
      data[k + 2] = b
      data[k + 3] = 255
    }
  const t = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearFilter
  t.colorSpace = THREE.SRGBColorSpace
  t.needsUpdate = true
  return t
}

function useDisposable<T extends { dispose: () => void } | null>(make: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const v = useMemo(make, deps)
  useEffect(() => () => v?.dispose(), [v])
  return v
}

function Instanced({
  items,
  geometry,
  color,
  metalness = 0.8,
  roughness = 0.35,
  clip,
  opacity = 1,
}: {
  items: V3[]
  geometry: THREE.BufferGeometry
  color: string
  metalness?: number
  roughness?: number
  clip: THREE.Plane[]
  opacity?: number
}) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    items.forEach((p, i) => ref.current!.setMatrixAt(i, m.makeTranslation(p[0], p[1], p[2])))
    ref.current!.instanceMatrix.needsUpdate = true
  }, [items])
  if (!items.length) return null
  return (
    <instancedMesh key={items.length} ref={ref} args={[geometry, undefined, items.length]} raycast={() => null}>
      <meshStandardMaterial color={color} metalness={metalness} roughness={roughness} clippingPlanes={clip} transparent={opacity < 1} opacity={opacity} />
    </instancedMesh>
  )
}

function grid2(nx: number, nz: number, x0: number, x1: number, z0: number, z1: number, y: number): V3[] {
  const out: V3[] = []
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) out.push([x0 + ((i + 0.5) * (x1 - x0)) / nx, y, z0 + ((j + 0.5) * (z1 - z0)) / nz])
  return out
}

type Ctx = {
  fx: number
  fy: number
  margin: number
  overlay: Overlay
  range: [number, number] | null
  result: RunResult | null
  clip: THREE.Plane[]
  cutX: number | null
  xray: boolean
  designName: string
  tiers: number
  onSelect: (id: string) => void
  onHover: (s: string | null) => void
}

function LayerBody({ layer, y, h, selected, ctx, hasDieNeighbor }: { layer: Layer; y: number; h: number; selected: boolean; ctx: Ctx; hasDieNeighbor: boolean }) {
  const { fx, fy, overlay, range, result, clip, xray, margin } = ctx
  const vis: Visual = visualKind(layer)
  const realistic = overlay === 'material'
  const grid = overlayGrid(result, layer.id, overlay)
  const scalar = overlayScalar(result, layer.id, overlay)
  const lr = result?.layers.find((l) => l.id === layer.id)

  const pieces = useMemo(() => (layer.material.split('@')[0] === 'mold_compound' ? (layer.regions ?? []).filter((r) => r.material.split('@')[0] !== 'mold_compound') : []), [layer])
  const pieceMode = realistic && pieces.length > 0
  const pw = pieces[0]?.rect.w_mm ?? 1
  const ph = pieces[0]?.rect.h_mm ?? 1
  const pieceTex = useDisposable(
    () => (!pieceMode ? null : vis === 'die' ? dieShot({ ...layer, sources: [] }, pw, ph) : beolTexture(layer.id + '_p', pw, ph)),
    [pieceMode, vis, layer, pw, ph],
  )

  const wide = vis === 'substrate'
  const W = wide ? fx + 2 * margin : fx
  const D = wide ? fy + 2 * margin : fy
  const cx = fx / 2
  const cz = -fy / 2

  const realTex = useDisposable(() => {
    if (!realistic) return null
    if (vis === 'die') return dieShot(layer, fx, fy)
    if (pieceMode) return null
    if (vis === 'beol' || vis === 'interposer' || vis === 'bspdn') return beolTexture(layer.id, fx, fy)
    if (vis === 'hybrid') return bondPadTexture(fx, fy)
    if (vis === 'substrate') return substrateTexture(layer.id, W, D, fx, fy)
    if (vis === 'lid') return lidTexture(fx, fy, ['FUTURE SILICON LAB', ctx.designName.slice(0, 28), ctx.tiers > 1 ? `${ctx.tiers}-tier 3D stack · eng. sample` : 'engineering sample'])
    if (vis === 'tim') return noiseTexture(layer.id, '#8e9297', 120)
    return null
  }, [realistic, vis, layer, fx, fy, W, D, ctx.designName, ctx.tiers, pieceMode])
  const dataTex = useDisposable(() => (grid && range ? dataTexture(grid, range, overlay) : null), [grid, range, overlay])

  const sideColor = realistic
    ? pieceMode
      ? '#141518'
      : ({ substrate: '#173a24', bumps: '#3b4436', hybrid: '#9a6a45', die: '#3b414d', beol: '#2a3f66', tim: '#8b8f94', lid: '#c9ccd1', diamond: '#e6f3ff', interposer: '#4a5060', bspdn: '#8a5a2b', carrier: '#5d636e', plain: '#6b7280' } as Record<Visual, string>)[vis]
    : scalar !== null && range
      ? colorCss(overlay, scalar, range)
      : NEUTRAL
  const metal = realistic ? (vis === 'lid' ? 1 : vis === 'hybrid' ? 0.7 : vis === 'die' ? 0.35 : 0.1) : 0.05
  const rough = realistic ? (vis === 'lid' ? 0.3 : vis === 'die' ? 0.32 : vis === 'tim' ? 0.9 : 0.6) : 0.7
  const seeThrough = realistic && ((xray && (vis === 'die' || vis === 'tim')) || vis === 'bumps' || vis === 'diamond')
  const opacity = vis === 'bumps' ? (xray ? 0.15 : 0.5) : vis === 'diamond' ? 0.6 : xray ? 0.2 : 1

  const hover = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    const extra =
      overlay === 'material'
        ? ''
        : grid
          ? ` · ${OVERLAYS.find((o) => o.id === overlay)!.label} up to ${fmt(Math.max(...grid.flat()), 1)} ${OVERLAYS.find((o) => o.id === overlay)!.unit}`
          : scalar !== null
            ? ` · ${fmt(scalar, 1)} ${OVERLAYS.find((o) => o.id === overlay)!.unit}`
            : ''
    ctx.onHover(`${layer.name} — ${LEARN[vis].title} · ${layer.thickness_um} µm${lr ? ` · max ${lr.T_max_C.toFixed(1)} °C` : ''}${extra}`)
  }
  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation()
      ctx.onSelect(layer.id)
    },
    onPointerOver: hover,
    onPointerOut: () => ctx.onHover(null),
  }

  const bumpItems = useMemo(() => {
    if (vis !== 'bumps') return []
    const n = Math.max(8, Math.min(26, Math.round(fx / 0.45)))
    const m = Math.max(8, Math.min(26, Math.round(fy / 0.45)))
    return grid2(n, m, 0, fx, 0, -fy, y + h / 2)
  }, [vis, fx, fy, y, h])
  const bumpPitch = fx / Math.max(8, Math.min(26, Math.round(fx / 0.45)))
  const pillarGeo = useDisposable(() => (vis === 'bumps' ? new THREE.CylinderGeometry(bumpPitch * 0.28, bumpPitch * 0.28, h * 0.95, 14) : null), [vis, bumpPitch, h])

  const tsvItems = useMemo(() => {
    if (vis !== 'die' || !hasDieNeighbor) return []
    const n = Math.max(5, Math.min(12, Math.round(fx / 1.1)))
    const m = Math.max(5, Math.min(12, Math.round(fy / 1.1)))
    const field = grid2(n, m, 0, fx, 0, -fy, y + h / 2)
    const spine = grid2(Math.round(n * 3), 2, fx * 0.1, fx * 0.9, -fy * 0.47, -fy * 0.53, y + h / 2)
    return [...field, ...spine]
  }, [vis, hasDieNeighbor, fx, fy, y, h])
  const tsvGeo = useDisposable(() => (tsvItems.length ? new THREE.CylinderGeometry(fx * 0.006, fx * 0.006, h * 1.02, 10) : null), [tsvItems.length, fx, h])

  const topMap = realistic ? realTex : dataTex
  const topColor = realistic ? '#ffffff' : dataTex ? '#ffffff' : sideColor

  const capTex = useDisposable(() => {
    if (ctx.cutX === null || !grid || !range) return null
    const nx = grid[0].length
    const i = Math.min(nx - 1, Math.max(0, Math.floor((ctx.cutX / fx) * nx)))
    return dataTexture([grid.map((row) => row[i])], range, overlay)
  }, [ctx.cutX, grid, range, overlay, fx])

  return (
    <group>
      {vis === 'lid' && realistic ? (
        <RoundedBox args={[W, h, D]} radius={Math.min(h * 0.45, 0.3)} smoothness={4} position={[cx, y + h / 2, cz]} {...handlers}>
          <meshStandardMaterial color={sideColor} metalness={1} roughness={0.28} clippingPlanes={clip} />
          {selected && <Edges color="#ffd84a" />}
        </RoundedBox>
      ) : (
        <mesh position={[cx, y + h / 2, cz]} {...handlers}>
          <boxGeometry args={[W, h, D]} />
          {!realistic ? (
            <meshLambertMaterial color={sideColor} clippingPlanes={clip} />
          ) : (
          <meshStandardMaterial
            color={sideColor}
            metalness={metal}
            roughness={rough}
            clippingPlanes={clip}
            transparent={seeThrough || (!realistic && xray)}
            opacity={seeThrough ? opacity : 1}
            depthWrite={!seeThrough}
          />
          )}
          {selected && <Edges color="#ffd84a" />}
        </mesh>
      )}
      {(topMap || !realistic) && vis !== 'bumps' && (
        <mesh position={[cx, y + h + 0.002, cz]} rotation-x={-Math.PI / 2} {...handlers}>
          <planeGeometry args={vis === 'lid' && realistic ? [W * 0.92, D * 0.92] : [W, D]} />
          {!realistic ? (
            <meshBasicMaterial map={topMap} color={topColor} toneMapped={false} clippingPlanes={clip} />
          ) : vis === 'beol' ? (
            <meshPhysicalMaterial map={topMap} iridescence={1} iridescenceIOR={1.6} metalness={0.6} roughness={0.25} clippingPlanes={clip} transparent={xray} opacity={xray ? 0.35 : 1} />
          ) : (
            <meshStandardMaterial
              map={topMap}
              color={topColor}
              metalness={realistic ? (vis === 'lid' ? 0.85 : vis === 'die' ? 0.3 : 0.1) : 0}
              roughness={realistic ? (vis === 'lid' ? 0.35 : 0.45) : 0.9}
              clippingPlanes={clip}
              transparent={xray && vis === 'die'}
              opacity={xray && vis === 'die' ? 0.35 : 1}
            />
          )}
        </mesh>
      )}
      {pieceMode &&
        pieces.map((r) => (
          <group key={r.id}>
            <mesh position={[r.rect.x_mm + r.rect.w_mm / 2, y + h / 2, -(r.rect.y_mm + r.rect.h_mm / 2)]} {...handlers}>
              <boxGeometry args={[r.rect.w_mm, h * 1.04, r.rect.h_mm]} />
              <meshStandardMaterial color={vis === 'die' ? '#3b414d' : '#2a3f66'} metalness={0.35} roughness={0.35} clippingPlanes={clip} transparent={xray} opacity={xray ? 0.3 : 1} />
            </mesh>
            <mesh position={[r.rect.x_mm + r.rect.w_mm / 2, y + h * 1.03 + 0.003, -(r.rect.y_mm + r.rect.h_mm / 2)]} rotation-x={-Math.PI / 2} {...handlers}>
              <planeGeometry args={[r.rect.w_mm, r.rect.h_mm]} />
              {vis === 'die' ? (
                <meshStandardMaterial map={pieceTex} metalness={0.3} roughness={0.45} clippingPlanes={clip} />
              ) : (
                <meshPhysicalMaterial map={pieceTex} iridescence={1} iridescenceIOR={1.6} metalness={0.6} roughness={0.25} clippingPlanes={clip} />
              )}
            </mesh>
          </group>
        ))}
      {vis === 'bumps' && pillarGeo && (
        <Instanced items={bumpItems} geometry={pillarGeo} color={realistic ? '#c98a5c' : '#8b8f96'} clip={clip} />
      )}
      {tsvGeo && tsvItems.length > 0 && <Instanced items={tsvItems} geometry={tsvGeo} color={realistic ? '#d38d5f' : '#9aa0a8'} clip={clip} />}
      {ctx.cutX !== null && (
        <mesh position={[ctx.cutX + 0.001, y + h / 2, wide ? cz : cz]} rotation-y={Math.PI / 2} raycast={() => null}>
          <planeGeometry args={[D, h]} />
          <meshBasicMaterial
            map={capTex}
            color={capTex ? '#ffffff' : realistic ? ({ die: '#6a7586', beol: '#4a6aa0', tim: '#b3b7bd', lid: '#e0bb92', hybrid: '#cf9466', substrate: '#2f6b44', bumps: '#7b6a50' } as Record<string, string>)[vis] ?? sideColor : sideColor}
            toneMapped={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  )
}

// Re-frames the camera when the package size or layer count changes (not on every knob tweak).
function Fit({ fx, fy, totalH, diag, frameKey }: { fx: number; fy: number; totalH: number; diag: number; frameKey: string }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    camera.position.set(fx * 0.5 + diag * 0.95, totalH * 0.6 + diag * 0.62, diag * 0.85)
    if (controls) {
      controls.target.set(fx / 2, totalH / 2, -fy / 2)
      controls.update()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey])
  return null
}

export function ChipView({ paused, design, result, overlay, range, selectedLayerId, onSelectLayer, materials, onAsk }: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const [explode, setExplode] = useState(0.45)
  const [cut, setCut] = useState(0)
  const [xray, setXray] = useState(false)
  const [labels, setLabels] = useState(true)
  const [learnOpen, setLearnOpen] = useState(false)
  const pick = (id: string) => {
    onSelectLayer(id)
    setLearnOpen(true)
  }

  const fx = design.footprint.x_mm
  const fy = design.footprint.y_mm
  const margin = Math.max(fx, fy) * 0.22
  const hasSubstrate = design.layers[0] && visualKind(design.layers[0]) === 'substrate'
  const ballR = hasSubstrate ? Math.max(fx, fy) * 0.018 : 0
  const gap = explode * 0.5

  const stack = useMemo(() => {
    let y = ballR * 1.6
    return design.layers.map((l) => {
      const h = displayThickness(l.thickness_um)
      const item = { layer: l, y, h }
      y += h + gap
      return item
    })
  }, [design.layers, gap, ballR])
  const totalH = stack.length ? stack[stack.length - 1].y + stack[stack.length - 1].h : 1
  const dieIdx = design.layers.map((l, i) => (visualKind(l) === 'die' ? i : -1)).filter((i) => i >= 0)
  const tiers = dieIdx.length

  const cutX = cut > 0 ? fx * (1 - cut * 0.97) : null
  const clip = useMemo(() => (cutX === null ? [] : [new THREE.Plane(new THREE.Vector3(-1, 0, 0), cutX)]), [cutX])

  const balls = useMemo(() => {
    if (!hasSubstrate) return []
    const W = fx + 2 * margin
    const D = fy + 2 * margin
    const n = Math.max(8, Math.min(20, Math.round(W / 0.9)))
    const m = Math.max(8, Math.min(20, Math.round(D / 0.9)))
    return grid2(n, m, -margin, fx + margin, margin, -fy - margin, ballR)
  }, [hasSubstrate, fx, fy, margin, ballR])
  const ballGeo = useDisposable(() => (ballR > 0 ? new THREE.SphereGeometry(ballR, 16, 12) : null), [ballR])

  const ctx: Ctx = {
    fx,
    fy,
    margin,
    overlay,
    range,
    result,
    clip,
    cutX,
    xray,
    designName: design.name,
    tiers,
    onSelect: pick,
    onHover: setHover,
  }
  const peak = result?.summary.peak_location
  const peakItem = peak ? stack.find((s) => s.layer.id === peak.layer_id) : null
  const diag = Math.max(fx + 2 * margin, fy + 2 * margin, totalH)
  const sel = design.layers.find((l) => l.id === selectedLayerId) ?? null
  const showLabels = labels && design.layers.length <= 30

  return (
    <div className="viewport">
      <Canvas
        shadows
        frameloop={paused ? 'never' : 'always'}
        camera={{ position: [fx * 0.5 + diag * 0.95, totalH * 0.6 + diag * 0.62, diag * 0.85], fov: 34 }}
        dpr={[1, 2]}
        onCreated={({ gl }) => {
          gl.localClippingEnabled = true
        }}
        onPointerMissed={() => setHover(null)}
      >
        <color attach="background" args={['#0b0f15']} />
        <ambientLight intensity={0.35} />
        <directionalLight position={[fx * 2, totalH + diag * 2, fy]} intensity={1.6} castShadow />
        <directionalLight position={[-diag, diag * 0.5, -diag]} intensity={0.35} color="#8fb4ff" />
        <Environment resolution={256} frames={1}>
          <Lightformer form="rect" intensity={2.2} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[12, 12, 1]} />
          <Lightformer form="rect" intensity={1.2} color="#bcd4ff" position={[-6, 2, 3]} rotation-y={Math.PI / 2} scale={[10, 3, 1]} />
          <Lightformer form="rect" intensity={1.5} color="#ffe2c2" position={[6, 2, -3]} rotation-y={-Math.PI / 2} scale={[10, 3, 1]} />
          <Lightformer form="ring" intensity={0.8} position={[0, 3, 8]} scale={4} />
        </Environment>

        {stack.map(({ layer, y, h }, i) => (
          <LayerBody
            key={layer.id}
            layer={layer}
            y={y}
            h={h}
            selected={layer.id === selectedLayerId}
            ctx={ctx}
            hasDieNeighbor={tiers > 1 && dieIdx.includes(i)}
          />
        ))}
        {ballGeo && <Instanced items={balls} geometry={ballGeo} color={overlay === 'material' ? '#c7cbd1' : '#7d838c'} metalness={0.9} roughness={0.25} clip={clip} />}

        {showLabels &&
          stack
            .filter(({ layer }) => layer.id === selectedLayerId || !['beol', 'hybrid', 'plain'].includes(visualKind(layer)))
            .map(({ layer, y, h }) => (
            <Html key={layer.id} position={[fx + (visualKind(layer) === 'substrate' ? margin : 0) + 0.15, y + h / 2, 0]} zIndexRange={[10, 0]}>
              <div className={`callout ${layer.id === selectedLayerId ? 'sel' : ''}`} onClick={() => pick(layer.id)}>
                <span className="callout-line" />
                {layer.name} <span className="muted">{layer.thickness_um} µm</span>
              </div>
            </Html>
          ))}

        {peak && peakItem && (
          <group position={[peak.x_mm, peakItem.y + peakItem.h + 0.06, -peak.y_mm]}>
            <mesh>
              <sphereGeometry args={[Math.max(fx, fy) * 0.012, 16, 16]} />
              <meshBasicMaterial color="#ff2d55" />
            </mesh>
            <Html distanceFactor={14} position={[0, 0.35, 0]} center zIndexRange={[20, 10]}>
              <div className="peak-label">peak {result!.summary.peak_C.toFixed(1)} °C</div>
            </Html>
          </group>
        )}
        <ContactShadows position={[fx / 2, 0, -fy / 2]} scale={diag * 2.2} opacity={0.55} blur={2.4} far={diag} resolution={512} color="#000000" />
        <OrbitControls target={[fx / 2, totalH / 2, -fy / 2]} makeDefault enableDamping />
        <Fit fx={fx} fy={fy} totalH={totalH} diag={diag} frameKey={`${fx.toFixed(1)}|${fy.toFixed(1)}|${design.layers.length}`} />
      </Canvas>

      <div className="view-controls">
        <label title="Separate the layers vertically">
          explode <input type="range" min={0} max={3} step={0.05} value={explode} onChange={(e) => setExplode(parseFloat(e.target.value))} />
        </label>
        <label title="Slice the package to see inside">
          cutaway <input type="range" min={0} max={1} step={0.01} value={cut} onChange={(e) => setCut(parseFloat(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} /> x-ray
        </label>
        <label className="check">
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> labels
        </label>
      </div>

      {sel && learnOpen && <LearnCard layer={sel} result={result} materials={materials} onClose={() => setLearnOpen(false)} onAsk={onAsk} />}
      {sel && !learnOpen && (
        <button className="learn-reopen" onClick={() => setLearnOpen(true)}>
          ⓘ What is “{sel.name}”?
        </button>
      )}
      {hover && <div className="viewport-hover">{hover}</div>}
      <div className="viewport-axes">
        {fx}×{fy} mm die · vertical scale exaggerated · bumps, balls & TSVs drawn at illustrative pitch{hasSubstrate ? ' · substrate drawn wider than modeled' : ''}
      </div>
    </div>
  )
}

function LearnCard({ layer, result, materials, onClose, onAsk }: { layer: Layer; result: RunResult | null; materials: Material[]; onClose: () => void; onAsk: (q: string) => void }) {
  const vis = visualKind(layer)
  const info = LEARN[vis]
  const m = materials.find((x) => x.id === layer.material.split('@')[0])
  const lr = result?.layers.find((l) => l.id === layer.id)
  const tier = dimension(result, 'power')?.tiers?.find((t) => t.layer_id === layer.id)
  const mech = dimension(result, 'mechanical')?.layers?.find((l) => l.layer_id === layer.id)
  const facts: [string, string][] = [
    ['Material', m ? m.name : layer.material],
    ['Thickness', `${layer.thickness_um} µm`],
  ]
  if (m) {
    facts.push(['Heat conduction', `${m.k_z_W_mK.nominal} W/m·K${m.k_xy_W_mK.nominal !== m.k_z_W_mK.nominal ? ` (sideways ${m.k_xy_W_mK.nominal})` : ''}`])
    if (m.cte_ppm_K !== undefined) facts.push(['Thermal expansion', `${m.cte_ppm_K} ppm/K`])
  }
  if (lr) facts.push(['Temperature', `${lr.T_mean_C.toFixed(1)} °C avg · ${lr.T_max_C.toFixed(1)} °C max`])
  if (lr && lr.power_W > 0) facts.push(['Power', `${lr.power_W.toFixed(1)} W`])
  if (tier) facts.push(['Supply droop', `${tier.droop_mV.toFixed(1)} mV (${tier.droop_pct.toFixed(1)}% of Vdd)`])
  if (mech) facts.push(['Stress when hot', `${mech.stress_operating_MPa > 0 ? '+' : ''}${mech.stress_operating_MPa.toFixed(0)} MPa ${mech.stress_operating_MPa > 0 ? '(stretched)' : '(squeezed)'}`])
  return (
    <div className="learn-card">
      <div className="learn-head">
        <div>
          <div className="learn-kicker">What is this?</div>
          <strong>
            {layer.name} <span className="muted">· {info.title}</span>
          </strong>
        </div>
        <button className="mini ghost" onClick={onClose} title="Hide">
          ✕
        </button>
      </div>
      <p>{info.body}</p>
      <p className="learn-why">
        <b>Why it matters:</b> {info.why}
      </p>
      {info.analogy && (
        <p className="learn-analogy">
          <b>Software analogy:</b> {info.analogy}
        </p>
      )}
      <div className="learn-facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <button className="mini" onClick={() => onAsk(`Explain the "${layer.name}" layer (${info.title}) in this design: what it does and how it affects heat, power, stress and cost here.`)}>
        ✦ Ask the assistant about this layer
      </button>
    </div>
  )
}

export function ColorLegend({ overlay, range }: { overlay: Overlay; range: [number, number] }) {
  const meta = OVERLAYS.find((o) => o.id === overlay)!
  return (
    <div className="legend" title={meta.hint}>
      <span>{range[0].toFixed(1)}</span>
      <div className="legend-bar" style={{ background: `linear-gradient(90deg, ${legendStops(overlay)})` }} />
      <span>{range[1].toFixed(1)}</span>
      <span className="legend-label">{meta.unit}</span>
    </div>
  )
}
