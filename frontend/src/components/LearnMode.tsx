import { useEffect, useMemo, useRef, useState } from 'react'
import type { Material, RunFull } from '../api'
import { api } from '../api'
import { LEARN, visualKind } from '../learn'
import { DEFAULT_KNOBS, KNOB_UI, LESSONS, type KnobId, type Knobs } from '../lessons'
import { OVERLAYS, overlayRange, type Overlay } from '../overlay'
import { ChipView, ColorLegend } from './ChipView'
import { FriendlyMetrics, HeatPath } from './FriendlyMetrics'
import { Rich } from './Glossary'

export type LearnContext = {
  mode: 'learn'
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
}

const loadDone = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem('fsl.learn.done') || '[]')
  } catch {
    return []
  }
}

export function LearnMode({ active, materials, onAsk, onContext, onGraduate }: Props) {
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
  const reqId = useRef(0)

  const goto = (i: number) => {
    const l = LESSONS[i]
    setIdx(i)
    localStorage.setItem('fsl.learn.idx', String(i))
    setKnobs({ ...DEFAULT_KNOBS, ...l.start })
    setOverlay(l.overlay)
    setShowHint(false)
    setVisited(new Set())
    setLayerId(null)
  }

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
    onContext({
      mode: 'learn',
      lesson: `${lesson.kicker}: ${lesson.title}`,
      challenge: lesson.challenge,
      knobs,
      run_id: run?.id ?? null,
      layer_id: layerId,
      overlay: effOverlay,
      suggestions: [...(selLayer ? [`What does the “${selLayer.name}” do?`] : []), ...lesson.ask, 'Give me a hint for this challenge'],
      label: ['Learn', `${lesson.kicker}`, `${knobs.tiers} chip${knobs.tiers > 1 ? 's' : ''}`, selLayer ? `“${selLayer.name}”` : '', effOverlay !== 'material' ? `${OVERLAYS.find((o) => o.id === effOverlay)!.label} view` : ''],
    })
  }, [lesson, knobs, run?.id, layerId, effOverlay, selLayer, onContext])

  const set = <K extends KnobId>(k: K, v: Knobs[K]) => setKnobs((s) => ({ ...s, [k]: v }))
  const overlays = OVERLAYS.filter((o) => o.id !== 'flux')

  return (
    <div className="learn" hidden={!active}>
      <nav className="lesson-nav">
        <div className="lesson-progress">
          <div className="muted small">
            Your progress · {done.length}/{LESSONS.length}
          </div>
          <div className="pbar">
            <span style={{ width: `${(done.length / LESSONS.length) * 100}%` }} />
          </div>
        </div>
        {LESSONS.map((l, i) => (
          <button key={l.id} className={`lesson-item ${i === idx ? 'on' : ''} ${done.includes(l.id) ? 'done' : ''}`} onClick={() => goto(i)}>
            <span className="lesson-dot">{done.includes(l.id) ? '✓' : i === 0 ? '★' : i}</span>
            <span>
              <span className="lesson-kicker">{l.kicker}</span>
              <span className="lesson-title">{l.title}</span>
            </span>
          </button>
        ))}
        <div className="muted small nav-foot">Physics, power, stress and cost come from the same models as the Lab, on a faster, coarser grid.</div>
      </nav>

      <section className="learn-stage">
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

      <aside className="lesson-card">
        <div className="lesson-head">
          <span className="lesson-kicker">{lesson.kicker}</span>
          <h2>{lesson.title}</h2>
        </div>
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
                    {ui.label}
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
          {idx < LESSONS.length - 1 ? (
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
