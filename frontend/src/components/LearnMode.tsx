import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Landscape, Material, RunFull } from '../api'
import { api } from '../api'
import { LEARN, visualKind } from '../learn'
import { DEFAULT_KNOBS, KNOB_UI, LESSONS, type KnobId, type Knobs } from '../lessons'
import { OVERLAYS, overlayRange, type Overlay } from '../overlay'
import { ChipView, ColorLegend } from './ChipView'
import { FriendlyMetrics, HeatPath } from './FriendlyMetrics'
import { Rich } from './Glossary'
import { LandscapePage, type Page as InfoPage } from './Landscape'
import { RackPage } from './RackPage'

type Page = InfoPage | 'rack'

export type LearnContext = {
  mode: 'learn'
  page: string
  rack?: string
  rack_result?: unknown
  lesson: string
  challenge: string
  knobs: Knobs
  run_id: string | null
  layer_id: string | null
  overlay: Overlay
  suggestions: string[]
  label: string[]
}

type Props = {
  active: boolean
  materials: Material[]
  onAsk: (q: string) => void
  onContext: (c: LearnContext) => void
  onGraduate: (knobs: Knobs) => void
  tryRequest: { knobs: Record<string, unknown>; label: string; n: number } | null
}

const PAGES: { id: Page; icon: string; title: string; sub: string }[] = [
  { id: 'landscape', icon: '🗺', title: 'The big picture', sub: 'Every lever chipmakers pull' },
  { id: 'realworld', icon: '🏭', title: 'Real world: 14A vs A14', sub: 'Intel and TSMC’s next node' },
  { id: 'rack', icon: '🏢', title: 'Rack to run', sub: 'From your chip to a system' },
  { id: 'ideas', icon: '💡', title: 'Your ideas', sub: 'Pitch one, get a review' },
]
const SANDBOX = LESSONS.findIndex((l) => l.sandbox)
const GRADED = LESSONS.filter((l) => !l.sandbox)
const FINAL = LESSONS.indexOf(GRADED[GRADED.length - 1])

const loadDone = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem('fsl.learn.done') || '[]')
  } catch {
    return []
  }
}

export function LearnMode({ active, materials, onAsk, onContext, onGraduate, tryRequest }: Props) {
  const [idx, setIdx] = useState(() => Math.min(LESSONS.length - 1, parseInt(localStorage.getItem('fsl.learn.idx') || '0') || 0))
  const lesson = LESSONS[idx]
  const [knobs, setKnobs] = useState<Knobs>({ ...DEFAULT_KNOBS, ...lesson.start })
  const [run, setRun] = useState<RunFull | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(lesson.overlay)
  const [layerId, setLayerId] = useState<string | null>(null)
  const [visited, setVisited] = useState<Set<string>>(new Set())
  const [showHint, setShowHint] = useState(false)
  const [done, setDone] = useState<string[]>(loadDone)
  const [page, setPage] = useState<Page | null>(null)
  const [landscape, setLandscape] = useState<Landscape | null>(null)
  const [tryLabel, setTryLabel] = useState<string | null>(null)
  const [chipKnobs, setChipKnobs] = useState<Knobs>({ ...DEFAULT_KNOBS, ...lesson.start })
  const [rackCtx, setRackCtx] = useState<{ summary: string; result: unknown } | null>(null)
  const onRackContext = useCallback((summary: string, result: unknown) => setRackCtx({ summary, result }), [])
  const reqId = useRef(0)

  useEffect(() => {
    if (page && page !== 'ideas' && page !== 'rack' && !landscape) api.landscape().then(setLandscape, (e) => setErr((e as Error).message))
  }, [page, landscape])

  const goto = (i: number) => {
    const l = LESSONS[i]
    setPage(null)
    setTryLabel(null)
    setIdx(i)
    localStorage.setItem('fsl.learn.idx', String(i))
    setKnobs({ ...DEFAULT_KNOBS, ...l.start })
    setOverlay(l.overlay)
    setShowHint(false)
    setVisited(new Set())
    setLayerId(null)
  }

  const tryKnobs = (k: Record<string, unknown>, label: string) => {
    goto(SANDBOX)
    setKnobs({ ...DEFAULT_KNOBS, ...(k as Partial<Knobs>) })
    setTryLabel(label)
  }

  const lastTry = useRef(0)
  useEffect(() => {
    if (tryRequest && tryRequest.n !== lastTry.current) {
      lastTry.current = tryRequest.n
      tryKnobs(tryRequest.knobs, tryRequest.label)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tryRequest])

  useEffect(() => {
    const id = ++reqId.current
    setBusy(true)
    const t = window.setTimeout(async () => {
      try {
        const r = await api.learnSimulate(knobs)
        if (id !== reqId.current) return
        setRun(r.run)
        setErr(null)
      } catch (e) {
        if (id === reqId.current) setErr((e as Error).message)
      } finally {
        if (id === reqId.current) setBusy(false)
      }
    }, 280)
    return () => clearTimeout(t)
  }, [knobs])

  const openPage = (id: Page) => {
    if (!page) setChipKnobs(knobs)
    setPage(id)
  }

  const result = run?.result ?? null
  const design = run?.design_snapshot ?? null
  const checks = useMemo(
    () => (result?.summary.key_metrics ? lesson.checks({ km: result.summary.key_metrics, knobs, result, visited }) : []),
    [result, knobs, visited, lesson],
  )
  const passed = !busy && checks.length > 0 && checks.every((c) => c.ok)

  useEffect(() => {
    if (passed && !done.includes(lesson.id)) {
      const next = [...done, lesson.id]
      setDone(next)
      localStorage.setItem('fsl.learn.done', JSON.stringify(next))
    }
  }, [passed, done, lesson.id])

  const names = useMemo(() => {
    const m: Record<string, string> = {}
    for (const l of design?.layers ?? []) {
      const v = visualKind(l)
      m[l.id] = v === 'die' ? 'Through the silicon' : LEARN[v].title
    }
    return m
  }, [design])

  const effOverlay: Overlay = result ? overlay : 'material'
  const range = useMemo(() => overlayRange(result, effOverlay), [result, effOverlay])
  const selLayer = design?.layers.find((l) => l.id === layerId)

  useEffect(() => {
    const pg = PAGES.find((x) => x.id === page)
    if (pg) {
      onContext({
        mode: 'learn',
        page: pg.id,
        lesson: pg.title,
        challenge: '',
        knobs,
        run_id: null,
        layer_id: null,
        overlay: effOverlay,
        ...(pg.id === 'rack' && rackCtx ? { rack: rackCtx.summary, rack_result: rackCtx.result } : {}),
        suggestions:
          pg.id === 'rack'
            ? ['What is the “host tax” and why does it matter?', 'When does a rack-scale NVLink domain beat a PCIe fabric?', 'Why does heterogeneous orchestration help agentic workloads?']
            : pg.id === 'realworld'
            ? ['What’s the difference between Intel 14A and TSMC A14?', 'Why is TSMC skipping High-NA EUV for A14?', 'What does backside power actually buy you?']
            : pg.id === 'ideas'
              ? ['What could replace copper wires between chips?', 'Is liquid cooling inside the chip a real thing?', 'What are the wildest ideas being researched right now?']
              : ['Besides stacking, what’s improving chips the most right now?', 'Why is everyone moving to chiplets?', 'What is co-packaged optics?'],
        label: ['Learn', pg.title],
      })
      return
    }
    onContext({
      mode: 'learn',
      page: lesson.sandbox ? 'sandbox' : 'lesson',
      lesson: `${lesson.kicker}: ${lesson.title}`,
      challenge: lesson.challenge,
      knobs,
      run_id: run?.id ?? null,
      layer_id: layerId,
      overlay: effOverlay,
      suggestions: [...(selLayer ? [`What does the “${selLayer.name}” do?`] : []), ...lesson.ask, 'Give me a hint for this challenge'],
      label: ['Learn', `${lesson.kicker}`, `${knobs.tiers} chip${knobs.tiers > 1 ? 's' : ''}`, selLayer ? `“${selLayer.name}”` : '', effOverlay !== 'material' ? `${OVERLAYS.find((o) => o.id === effOverlay)!.label} view` : ''],
    })
  }, [lesson, knobs, run?.id, layerId, effOverlay, selLayer, onContext, page, rackCtx])

  const doneCount = done.filter((id) => GRADED.some((l) => l.id === id)).length
  const set = <K extends KnobId>(k: K, v: Knobs[K]) => setKnobs((s) => ({ ...s, [k]: v }))
  const overlays = OVERLAYS.filter((o) => o.id !== 'flux')

  return (
    <div className="learn" hidden={!active}>
      <nav className="lesson-nav">
        <div className="lesson-progress">
          <div className="muted small">
            Your progress · {doneCount}/{GRADED.length}
          </div>
          <div className="pbar">
            <span style={{ width: `${(doneCount / GRADED.length) * 100}%` }} />
          </div>
        </div>
        <div className="nav-group">Lessons</div>
        {LESSONS.map((l, i) =>
          l.sandbox ? null : (
            <button key={l.id} className={`lesson-item ${i === idx && !page ? 'on' : ''} ${done.includes(l.id) ? 'done' : ''}`} onClick={() => goto(i)}>
              <span className="lesson-dot">{done.includes(l.id) ? '✓' : i === 0 ? '★' : i}</span>
              <span>
                <span className="lesson-kicker">{l.kicker}</span>
                <span className="lesson-title">{l.title}</span>
              </span>
            </button>
          ),
        )}
        <div className="nav-group">Explore</div>
        {PAGES.map((pg) => (
          <button key={pg.id} className={`lesson-item ${page === pg.id ? 'on' : ''}`} onClick={() => openPage(pg.id)}>
            <span className="lesson-dot">{pg.icon}</span>
            <span>
              <span className="lesson-kicker">{pg.sub}</span>
              <span className="lesson-title">{pg.title}</span>
            </span>
          </button>
        ))}
        <button className={`lesson-item ${idx === SANDBOX && !page ? 'on' : ''}`} onClick={() => goto(SANDBOX)}>
          <span className="lesson-dot">🧪</span>
          <span>
            <span className="lesson-kicker">Every knob unlocked</span>
            <span className="lesson-title">Free build</span>
          </span>
        </button>
        <div className="muted small nav-foot">Physics, power, stress and cost come from the same models as the Lab, on a faster, coarser grid.</div>
      </nav>

      {page === 'rack' && <RackPage chipKnobs={chipKnobs} onAsk={onAsk} onContext={onRackContext} />}
      {page && page !== 'rack' && (
        <LandscapePage
          key={page}
          page={page}
          data={landscape}
          onTry={tryKnobs}
          onLesson={(id) => goto(Math.max(0, LESSONS.findIndex((l) => l.id === id)))}
          onAsk={onAsk}
          onOpenRack={() => openPage('rack')}
          onIdea={(t) => onAsk(`My idea: ${t}\n\nPlease review it: which lever does it pull, who in industry is already trying something similar, what it helps and what it hurts, and whether I can approximate it in the sandbox.`)}
        />
      )}
      <section className="learn-stage" hidden={!!page}>
        <div className="view-toolbar">
          <div className="seg">
            {overlays.map((o) => (
              <button key={o.id} title={o.hint} className={effOverlay === o.id ? 'on' : ''} disabled={o.id !== 'material' && !result} onClick={() => setOverlay(o.id)}>
                {o.label}
              </button>
            ))}
          </div>
          {busy && <span className="sim-busy">simulating…</span>}
          <div className="spacer" />
          {range && <ColorLegend overlay={effOverlay} range={range} />}
        </div>
        {design ? (
          <ChipView
            paused={!active}
            design={design}
            result={result}
            overlay={effOverlay}
            range={range}
            selectedLayerId={layerId}
            onSelectLayer={(id) => {
              setLayerId(id)
              const l = design.layers.find((x) => x.id === id)
              if (l) setVisited((s) => new Set(s).add(visualKind(l)))
            }}
            materials={materials}
            onAsk={onAsk}
          />
        ) : (
          <div className="viewport empty">{err ?? 'Building your chip…'}</div>
        )}
        {result && (lesson.metrics.length > 0 || lesson.heatPath) && (
          <div className="learn-strip">
            {lesson.metrics.length > 0 && <FriendlyMetrics result={result} keys={lesson.metrics} />}
            {lesson.heatPath && <HeatPath result={result} names={names} />}
          </div>
        )}
      </section>

      <aside className="lesson-card" hidden={!!page}>
        <div className="lesson-head">
          <span className="lesson-kicker">{lesson.kicker}</span>
          <h2>{lesson.title}</h2>
        </div>
        {lesson.sandbox && tryLabel && (
          <div className="try-banner">
            Loaded: <b>{tryLabel}</b>. Change anything and watch every review update.
          </div>
        )}
        <div className="lesson-story">
          <Rich text={lesson.story} />
        </div>

        {lesson.knobs.length > 0 && (
          <div className="knobs">
            <div className="knobs-title">Try it</div>
            {lesson.knobs.map((k) => {
              const ui = KNOB_UI[k]
              return (
                <div key={k} className="knob">
                  <div className="knob-label">
                    {lesson.labels?.[k] ?? ui.label}
                    {ui.slider && <b>{ui.slider.fmt(knobs[k] as number)}</b>}
                  </div>
                  {ui.slider && (
                    <input
                      type="range"
                      min={ui.slider.min}
                      max={ui.slider.max}
                      step={ui.slider.step}
                      value={knobs[k] as number}
                      onChange={(e) => set(k, parseFloat(e.target.value) as Knobs[typeof k])}
                    />
                  )}
                  {ui.choices && (
                    <div className="chips">
                      {ui.choices.map((c) => (
                        <button key={c.value} className={knobs[k] === c.value ? 'on' : ''} onClick={() => set(k, c.value as Knobs[typeof k])}>
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {ui.toggle && (
                    <label className="row check">
                      <input type="checkbox" checked={knobs[k] as boolean} onChange={(e) => set(k, e.target.checked as Knobs[typeof k])} /> {ui.toggle}
                    </label>
                  )}
                  {ui.hint && <div className="knob-hint">{ui.hint}</div>}
                </div>
              )
            })}
          </div>
        )}

        {!lesson.sandbox && (
        <div className={`challenge ${passed ? 'passed' : ''}`}>
          <div className="challenge-title">{passed ? '🎉 Challenge complete' : '🎯 Challenge'}</div>
          <div>{lesson.challenge}</div>
          <ul className="checks">
            {checks.map((c, i) => (
              <li key={i} className={c.ok ? 'ok' : ''}>
                {c.ok ? '✓' : '○'} {c.label}
              </li>
            ))}
          </ul>
          {!passed &&
            (showHint ? (
              <div className="hint-box">
                💡 <Rich text={lesson.hint} />
              </div>
            ) : (
              <button className="mini" onClick={() => setShowHint(true)}>
                Show a hint
              </button>
            ))}
          {passed && (
            <div className="takeaway">
              <b>Takeaway:</b> <Rich text={lesson.takeaway} />
            </div>
          )}
        </div>
        )}

        <div className="tutor-prompts">
          <div className="muted small">Ask the tutor</div>
          {lesson.ask.map((q) => (
            <button key={q} className="suggestion" onClick={() => onAsk(q)}>
              ✦ {q}
            </button>
          ))}
        </div>

        <div className="lesson-actions">
          <button disabled={idx === 0} onClick={() => goto(idx - 1)}>
            ← Back
          </button>
          {lesson.sandbox ? (
            <button className="primary" onClick={() => onGraduate(knobs)}>
              Open this design in the Lab →
            </button>
          ) : idx !== FINAL ? (
            <button className={passed ? 'primary' : ''} onClick={() => goto(idx + 1)}>
              {passed ? 'Next lesson →' : 'Skip →'}
            </button>
          ) : (
            <button className="primary" disabled={!passed} onClick={() => onGraduate(knobs)} title={passed ? '' : 'Pass the final challenge first, or switch to Lab in the header'}>
              Open my design in the Lab →
            </button>
          )}
        </div>
      </aside>
    </div>
  )
}
