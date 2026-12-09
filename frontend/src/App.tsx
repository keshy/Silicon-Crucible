import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DesignData, Material, RunFull, RunLight } from './api'
import { api } from './api'
import { AssistantPanel } from './components/AssistantPanel'
import { Experiments } from './components/Experiments'
import { LayerMap } from './components/LayerMap'
import { MaterialsPanel } from './components/MaterialsPanel'
import { Notebook } from './components/Notebook'
import { ResultsPanel } from './components/ResultsPanel'
import { StackEditor } from './components/StackEditor'
import { ValidationPanel } from './components/ValidationPanel'
import { ColorLegend, type Overlay, Viewport3D } from './components/Viewport3D'
import './App.css'

type Tab = 'results' | 'notebook' | 'experiments' | 'materials' | 'assistant' | 'verification'
type Validation = Awaited<ReturnType<typeof api.validate>>

export default function App() {
  const [designs, setDesigns] = useState<{ id: string; name: string }[]>([])
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([])
  const [designId, setDesignId] = useState<string | null>(null)
  const [design, setDesign] = useState<DesignData | null>(null)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'invalid' | 'dirty'>('saved')
  const [validation, setValidation] = useState<Validation | null>(null)
  const [materials, setMaterials] = useState<Material[]>([])
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [runs, setRuns] = useState<RunLight[]>([])
  const [activeRun, setActiveRun] = useState<RunFull | null>(null)
  const [liveRun, setLiveRun] = useState<RunLight | null>(null)
  const [showResult, setShowResult] = useState(true)
  const [overlay, setOverlay] = useState<Overlay>('temperature')
  const [explode, setExplode] = useState(0.6)
  const [tab, setTab] = useState<Tab>('results')
  const [question, setQuestion] = useState('')
  const [uncertainty, setUncertainty] = useState(true)
  const [experimentId, setExperimentId] = useState<string | null>(null)
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const pollRef = useRef<number | null>(null)
  const saveTimer = useRef<number | null>(null)

  const refreshRuns = useCallback(() => api.runs().then(setRuns), [])
  const refreshMaterials = useCallback(() => api.materials().then(setMaterials), [])
  const refreshDesigns = useCallback(() => api.designs().then(setDesigns), [])

  useEffect(() => {
    Promise.all([api.designs(), api.templates(), api.materials(), api.runs()])
      .then(([ds, ts, ms, rs]) => {
        setDesigns(ds)
        setTemplates(ts)
        setMaterials(ms)
        setRuns(rs)
        if (ds.length) loadDesign(ds[0].id, rs)
      })
      .catch((e) => setError(`Backend not reachable: ${e.message}`))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadDesign = async (id: string, runList = runs) => {
    const d = await api.design(id)
    setDesignId(id)
    setDesign(d.data)
    setSaveState('saved')
    setSelectedLayerId(d.data.layers.find((l) => (l.sources?.length ?? 0) > 0)?.id ?? d.data.layers[0]?.id ?? null)
    api.validate(d.data).then(setValidation)
    const last = runList.find((r) => r.design_id === id && r.status === 'succeeded')
    if (last) openRun(last.id, false)
    else {
      setActiveRun(null)
      setOverlay('material')
    }
  }

  const onDesignChange = (d: DesignData) => {
    setDesign(d)
    setShowResult(false)
    if (overlay !== 'material') setOverlay('material')
    setSaveState('dirty')
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(async () => {
      const v = await api.validate(d)
      setValidation(v)
      if (!v.ok || !designId) {
        setSaveState('invalid')
        return
      }
      setSaveState('saving')
      await api.saveDesign(designId, d)
      setSaveState('saved')
      setDesigns((ds) => ds.map((x) => (x.id === designId ? { ...x, name: d.name } : x)))
    }, 500)
  }

  const stopPoll = () => {
    if (pollRef.current) clearTimeout(pollRef.current)
    pollRef.current = null
  }

  const trackRun = useCallback(
    (id: string, switchTab = true) => {
      stopPoll()
      if (switchTab) setTab('results')
      const tick = async () => {
        const st = await api.runStatus(id)
        if (st.status === 'queued' || st.status === 'running') {
          setLiveRun(st)
          pollRef.current = window.setTimeout(tick, 600)
          return
        }
        setLiveRun(null)
        const full = await api.run(id)
        setActiveRun(full)
        setShowResult(true)
        if (full.status === 'succeeded') setOverlay((o) => (o === 'material' ? 'temperature' : o))
        refreshRuns()
        setRefreshKey((k) => k + 1)
      }
      tick()
      refreshRuns()
    },
    [refreshRuns],
  )

  const openRun = async (id: string, switchTab = true) => {
    const st = await api.runStatus(id)
    if (st.status === 'queued' || st.status === 'running') {
      trackRun(id)
      return
    }
    stopPoll()
    setLiveRun(null)
    const full = await api.run(id)
    setActiveRun(full)
    setShowResult(true)
    if (full.status === 'succeeded') setOverlay((o) => (o === 'material' ? 'temperature' : o))
    if (switchTab) setTab('results')
  }

  const runSimulation = async () => {
    if (!designId || !design) return
    setError(null)
    try {
      if (saveState !== 'saved') {
        const v = await api.validate(design)
        setValidation(v)
        if (!v.ok) {
          setError('Fix validation errors before running.')
          return
        }
        await api.saveDesign(designId, design)
        setSaveState('saved')
      }
      const r = await api.startRun({ design_id: designId, question, options: { uncertainty } })
      setQuestion('')
      trackRun(r.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const newFromTemplate = async (tid: string) => {
    const d = await api.fromTemplate(tid)
    await refreshDesigns()
    loadDesign(d.id)
  }

  const viewDesign = showResult && activeRun?.result ? activeRun.design_snapshot : design
  const result = showResult && activeRun?.status === 'succeeded' ? activeRun.result : null
  const effOverlay: Overlay = result ? overlay : 'material'

  const range = useMemo<[number, number] | null>(() => {
    if (!result || effOverlay === 'material') return null
    let lo = Infinity
    let hi = -Infinity
    for (const m of Object.values(result.maps.layers)) {
      const g = effOverlay === 'temperature' ? m.T_max_C : m.qz_top_W_cm2
      for (const row of g)
        for (const v of row) {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
    }
    return [lo, hi]
  }, [result, effOverlay])

  const selLayer = viewDesign?.layers.find((l) => l.id === selectedLayerId) ?? null
  const staleResult = activeRun?.result && !showResult

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">◆</span> Future Silicon Lab <span className="ver">phase 1</span>
        </div>
        <select value={designId ?? ''} onChange={(e) => loadDesign(e.target.value)}>
          {designs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) newFromTemplate(e.target.value)
          }}
        >
          <option value="">+ New from template…</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <span className={`save-state ${saveState}`}>{saveState === 'saved' ? 'saved' : saveState === 'saving' ? 'saving…' : saveState === 'invalid' ? 'invalid — not saved' : 'editing…'}</span>
        <div className="spacer" />
        <input className="question-input" placeholder="Research question / note for this run (optional)" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <label className="check" title="Also solve with all conductivities at their low and high bounds">
          <input type="checkbox" checked={uncertainty} onChange={(e) => setUncertainty(e.target.checked)} /> envelope
        </label>
        <button className="primary run-btn" disabled={!!liveRun || !design} onClick={runSimulation}>
          {liveRun ? 'Running…' : '▶ Run simulation'}
        </button>
      </header>
      {error && (
        <div className="global-error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      <main>
        <aside className="left">
          {design && (
            <StackEditor
              design={design}
              onChange={onDesignChange}
              materials={materials}
              selectedLayerId={selectedLayerId}
              onSelectLayer={setSelectedLayerId}
              validation={validation}
            />
          )}
        </aside>
        <section className="center">
          <div className="view-toolbar">
            <div className="seg">
              {(['material', 'temperature', 'flux'] as Overlay[]).map((o) => (
                <button key={o} className={effOverlay === o ? 'on' : ''} disabled={o !== 'material' && !result} onClick={() => setOverlay(o)}>
                  {o === 'flux' ? 'heat flux' : o}
                </button>
              ))}
            </div>
            <label className="slider">
              explode <input type="range" min={0} max={3} step={0.05} value={explode} onChange={(e) => setExplode(parseFloat(e.target.value))} />
            </label>
            {staleResult && (
              <button className="mini" onClick={() => setShowResult(true)}>
                show last result (pre-edit)
              </button>
            )}
            {showResult && activeRun?.result && activeRun.design_id !== designId && <span className="badge">viewing run snapshot: {activeRun.design_snapshot.name}</span>}
            {showResult && activeRun?.result && (
              <button className="mini" onClick={() => setShowResult(false)}>
                edit view
              </button>
            )}
            <div className="spacer" />
            {range && <ColorLegend range={range} label={effOverlay === 'temperature' ? '°C' : 'W/cm² (up +)'} />}
          </div>
          {viewDesign && (
            <Viewport3D
              design={viewDesign}
              result={result}
              overlay={effOverlay}
              explode={explode}
              selectedLayerId={selectedLayerId}
              onSelectLayer={setSelectedLayerId}
              range={range}
            />
          )}
          <div className="bottom-strip">
            {viewDesign && <LayerMap design={viewDesign} layer={selLayer} result={result} overlay={effOverlay} range={range} />}
          </div>
        </section>
        <aside className="right">
          <nav className="tabs">
            {(
              [
                ['results', 'Results'],
                ['notebook', 'Notebook'],
                ['experiments', 'Experiments'],
                ['materials', 'Materials'],
                ['assistant', 'Assistant'],
                ['verification', 'Verification'],
              ] as [Tab, string][]
            ).map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {l}
                {k === 'results' && liveRun ? ' ●' : ''}
              </button>
            ))}
          </nav>
          <div className="tab-content">
            {tab === 'results' && (
              <ResultsPanel
                run={activeRun}
                live={liveRun}
                onReproduce={async (id) => trackRun((await api.reproduce(id)).id)}
                onRerunLatest={async (id) => trackRun((await api.rerunLatest(id)).id)}
                onOpenAsDesign={async (id) => {
                  const d = await api.runToDesign(id)
                  await refreshDesigns()
                  loadDesign(d.id)
                }}
                onCancel={(id) => api.cancelRun(id)}
              />
            )}
            {tab === 'notebook' && <Notebook runs={runs} currentDesignId={designId} activeRunId={activeRun?.id ?? null} onOpenRun={(id) => openRun(id)} />}
            {tab === 'experiments' && (
              <Experiments
                materials={materials}
                activeExperimentId={experimentId}
                onSelectExperiment={setExperimentId}
                onOpenRun={(id) => openRun(id)}
                onAsk={(q) => {
                  setPendingQuestion(q)
                  setTab('assistant')
                }}
                refreshKey={refreshKey}
              />
            )}
            {tab === 'materials' && <MaterialsPanel materials={materials} onChanged={refreshMaterials} onRerun={async (id) => trackRun((await api.rerunLatest(id)).id)} />}
            <div style={{ display: tab === 'assistant' ? 'contents' : 'none' }}>
              <AssistantPanel
                context={{ design_id: designId, run_id: activeRun?.status === 'succeeded' ? activeRun.id : null, experiment_id: experimentId }}
                pendingQuestion={pendingQuestion}
                onConsumedQuestion={() => setPendingQuestion(null)}
                onRunStarted={(id) => trackRun(id, false)}
              />
            </div>
            {tab === 'verification' && <ValidationPanel />}
          </div>
        </aside>
      </main>
    </div>
  )
}
