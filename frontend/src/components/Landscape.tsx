import { useState } from 'react'
import type { Landscape as LandscapeData, LandscapeExample, Lever, RefArch } from '../api'
import { knobSummary, LESSONS } from '../lessons'
import { Rich } from './Glossary'

export type Page = 'landscape' | 'realworld' | 'ideas'

type Props = {
  page: Page
  data: LandscapeData | null
  onTry: (knobs: Record<string, unknown>, label: string) => void
  onLesson: (id: string) => void
  onAsk: (q: string) => void
  onIdea: (text: string) => void
  onOpenRack?: () => void
}

const STATUS: Record<Lever['status'], string> = { shipping: 'Shipping', ramping: 'Ramping up', pilot: 'Pilot / qualifying', research: 'Research' }

function Source({ url, flag }: { url: string; flag?: string }) {
  let host = ''
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    host = 'source'
  }
  return (
    <a className="src" href={url} target="_blank" rel="noreferrer" title={url}>
      {host}
      {flag ? ` · ${flag}` : ''} ↗
    </a>
  )
}

function Example({ e }: { e: LandscapeExample }) {
  return (
    <li>
      <b>{e.who}:</b> {e.what} <Source url={e.url} flag={e.flag} />
    </li>
  )
}

function LeverCard({ lever, open, onToggle, onTry, onLesson, onAsk, onOpenRack }: { lever: Lever; open: boolean; onToggle: () => void } & Pick<Props, 'onTry' | 'onLesson' | 'onAsk' | 'onOpenRack'>) {
  const lesson = LESSONS.find((l) => l.id === lever.lesson)
  const simulated = lever.in_lab.startsWith('simulated')
  return (
    <div className={`lever ${open ? 'open' : ''}`}>
      <button className="lever-head" onClick={onToggle}>
        <span className={`status st-${lever.status}`}>{STATUS[lever.status]}</span>
        <span className="lever-name">{lever.name}</span>
        <span className="lever-one">{lever.one_liner}</span>
        <span className={`in-lab ${simulated ? 'yes' : ''}`}>{simulated ? '🧪 in the simulator' : 'explained only'}</span>
      </button>
      {open && (
        <div className="lever-body">
          <p>
            <b>Problem it solves:</b> {lever.problem}
          </p>
          <p>
            <b>How it works:</b> {lever.how}
          </p>
          <div className="lever-cols">
            <div>
              <div className="lbl-sm">Who’s doing it</div>
              <ul className="examples">
                {lever.examples.map((e, i) => (
                  <Example key={i} e={e} />
                ))}
              </ul>
            </div>
            <div>
              <div className="lbl-sm">Trade-offs</div>
              <ul className="tradeoffs">
                {lever.tradeoffs.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className="actions left">
            {lever.try && (
              <button className="primary mini" onClick={() => onTry(lever.try!.knobs, `Try: ${lever.name}`)} title={knobSummary(lever.try.knobs)}>
                ▶ Try it in the sandbox
              </button>
            )}
            {lever.page === 'rack' && onOpenRack && (
              <button className="primary mini" onClick={onOpenRack}>
                🏢 Explore it in Rack to run
              </button>
            )}
            {lesson && (
              <button className="mini" onClick={() => onLesson(lesson.id)}>
                🎓 {lesson.kicker}: {lesson.title}
              </button>
            )}
            <button className="mini ghost" onClick={() => onAsk(`Explain ${lever.name} to me like I'm a software engineer. Who uses it and what's the catch?`)}>
              ✦ Ask the tutor
            </button>
          </div>
          {lever.try && <div className="muted small">{lever.try.note}</div>}
          {!simulated && <div className="muted small">Not modeled in this lab ({lever.in_lab}); the tutor can still explain it.</div>}
        </div>
      )}
    </div>
  )
}

function Big({ data, onTry, onLesson, onAsk, onOpenRack }: { data: LandscapeData } & Pick<Props, 'onTry' | 'onLesson' | 'onAsk' | 'onOpenRack'>) {
  const [open, setOpen] = useState<string | null>('bspdn')
  return (
    <>
      <div className="page-head">
        <span className="lesson-kicker">The big picture</span>
        <h2>There’s no single trick: the industry pulls every lever at once</h2>
        <div className="lesson-story">
          <Rich
            text={
              'Stacking chips vertically is just one lever. To get more compute per watt and per dollar, chipmakers are improving **every layer at once**: the transistor itself, how power reaches it, how it’s printed, how dies are combined, how data gets in and out, how heat gets away, and how chips are assembled into racks.\n\n' +
              'Each card below is a real lever with real examples and sources. The ones marked 🧪 are in the simulator, so you can feel the trade-off yourself.'
            }
          />
        </div>
      </div>
      {data.layers.map((layer) => {
        const levers = data.levers.filter((l) => l.layer === layer.id)
        if (!levers.length) return null
        return (
          <section key={layer.id} className="layer-row">
            <div className="layer-title">
              <b>{layer.name}</b>
              <span className="muted"> · {layer.question}</span>
            </div>
            {levers.map((l) => (
              <LeverCard key={l.id} lever={l} open={open === l.id} onToggle={() => setOpen(open === l.id ? null : l.id)} onTry={onTry} onLesson={onLesson} onAsk={onAsk} onOpenRack={onOpenRack} />
            ))}
          </section>
        )
      })}
      <section className="layer-row">
        <div className="layer-title">
          <b>How shipped chips combine these levers</b>
        </div>
        <div className="products">
          {data.products.map((p) => (
            <div key={p.id} className="product">
              <b>{p.name}</b>
              <div className="small">{p.summary}</div>
              <div className="chips-row">
                {p.levers.map((id) => (
                  <button key={id} className="chip" onClick={() => setOpen(id)}>
                    {data.levers.find((l) => l.id === id)?.name.split(' (')[0] ?? id}
                  </button>
                ))}
              </div>
              <Source url={p.url} />
            </div>
          ))}
        </div>
      </section>
    </>
  )
}

function RefColumn({ r, onTry, onAsk }: { r: RefArch } & Pick<Props, 'onTry' | 'onAsk'>) {
  return (
    <div className={`ref ref-${r.vendor.toLowerCase()}`}>
      <div className="ref-head">
        <span className="lesson-kicker">{r.vendor}</span>
        <h3>{r.name}</h3>
        <div className="small">{r.summary}</div>
        <div className="ref-bet">
          <b>The bet:</b> {r.philosophy}
        </div>
        <div className="muted small">{r.status}</div>
      </div>
      <div className="lbl-sm">The recipe, from transistor up</div>
      <div className="recipe">
        {[...r.recipe].reverse().map((x) => (
          <div key={x.level} className={`band band-${x.level.toLowerCase().replace(/[^a-z]/g, '')}`}>
            <span className="band-level">{x.level}</span>
            <span className="band-name">{x.name}</span>
            <span className="band-detail">
              {x.detail} <Source url={x.url} />
            </span>
          </div>
        ))}
      </div>
      <div className="lbl-sm">What they claim</div>
      <table className="tbl claims">
        <tbody>
          {r.claims.map((c) => (
            <tr key={c.metric}>
              <td>{c.metric}</td>
              <td>
                <b>{c.value}</b>
                {c.vs ? ` vs ${c.vs}` : ''}
              </td>
              <td>
                <Source url={c.url} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="lbl-sm">Timeline</div>
      <ul className="timeline">
        {r.timeline.map((t) => (
          <li key={t.date + t.event}>
            <b>{t.date}</b> {t.event} <Source url={t.url} />
          </li>
        ))}
      </ul>
      <div className="lbl-sm">Where it comes from: {r.predecessor.name}</div>
      <ul className="examples">
        {r.predecessor.points.map((e, i) => (
          <Example key={i} e={e} />
        ))}
      </ul>
      <div className="lbl-sm">Variants and risks</div>
      <ul className="examples">
        {[...r.variants, ...r.risks].map((e, i) => (
          <Example key={i} e={e} />
        ))}
      </ul>
      <div className="actions left">
        <button className="primary mini" onClick={() => onTry(r.try.knobs, `${r.name}-style recipe (illustrative)`)} title={knobSummary(r.try.knobs)}>
          ▶ Try an illustrative {r.vendor}-style design
        </button>
        <button className="mini ghost" onClick={() => onAsk(`What is ${r.name} betting on, and what could go wrong?`)}>
          ✦ Ask the tutor
        </button>
      </div>
      <div className="muted small">{r.try.note} Not a model of the real process: public numbers only.</div>
    </div>
  )
}

function RealWorld({ data, onTry, onAsk }: { data: LandscapeData } & Pick<Props, 'onTry' | 'onAsk'>) {
  const intel = data.reference_archs.find((r) => r.id === 'intel_14a')
  const tsmc = data.reference_archs.find((r) => r.id === 'tsmc_a14')
  return (
    <>
      <div className="page-head">
        <span className="lesson-kicker">Real world · 1.4 nm class, ~2028</span>
        <h2>Intel 14A vs TSMC A14: two bets on the next node</h2>
        <div className="lesson-story">
          <Rich
            text={
              'The two leading-edge foundries are both heading to the 1.4 nm class around 2028 with second-generation [[gaa|gate-all-around]] transistors, but they’re making **different bets**. Intel adds backside power and High-NA lithography in the same step; TSMC holds both back to keep cost and yield predictable, and leans on packaging scale instead.\n\n' +
              'Every number below links to its source. Read the claims as marketing figures at a chosen operating point, not apples-to-apples measurements.'
            }
          />
        </div>
      </div>
      <table className="tbl compare">
        <thead>
          <tr>
            <th />
            <th>Intel 14A</th>
            <th>TSMC A14</th>
          </tr>
        </thead>
        <tbody>
          {data.compare.map((c) => (
            <tr key={c.row}>
              <td>{c.row}</td>
              <td>{c.intel_14a}</td>
              <td>{c.tsmc_a14}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="refs">
        {intel && <RefColumn r={intel} onTry={onTry} onAsk={onAsk} />}
        {tsmc && <RefColumn r={tsmc} onTry={onTry} onAsk={onAsk} />}
      </div>
    </>
  )
}

const IDEA_STARTERS = [
  'Cool the chip from both the top and the bottom',
  'Put the memory directly under the compute cores',
  'Use light instead of copper wires between chiplets',
  'Make the hot parts out of diamond instead of silicon',
  'Run the chip at a lower voltage but with many more cores',
  'Interleave thin cooling layers between stacked chips',
]

function Ideas({ onIdea }: Pick<Props, 'onIdea'>) {
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<{ text: string; at: number }[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('fsl.ideas') || '[]')
    } catch {
      return []
    }
  })
  const submit = (t: string) => {
    if (!t.trim()) return
    const next = [{ text: t.trim(), at: Date.now() }, ...saved.filter((s) => s.text !== t.trim())].slice(0, 30)
    setSaved(next)
    localStorage.setItem('fsl.ideas', JSON.stringify(next))
    onIdea(t.trim())
    setText('')
  }
  return (
    <>
      <div className="page-head">
        <span className="lesson-kicker">Your ideas</span>
        <h2>What would you try?</h2>
        <div className="lesson-story">
          <Rich
            text={
              'You’ve heard about stacking chips. What else could work? Describe any idea, however wild. The tutor reviews it like a friendly senior engineer: which lever it pulls, **who in industry is already trying something similar** (with sources), what it would help and hurt, and, when the simulator can approximate it, a **“Try it”** setup you can load into the sandbox.\n\n' +
              'Every idea gets judged on the same reviews you’ve learned: heat, power delivery, data movement, mechanics, reliability and cost.'
            }
          />
        </div>
      </div>
      <div className="idea-box">
        <textarea
          rows={3}
          value={text}
          placeholder="e.g. What if we put a thin layer of liquid cooling between every stacked chip?"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(text)
          }}
        />
        <div className="actions left">
          <button className="primary" disabled={!text.trim()} onClick={() => submit(text)}>
            ✦ Review my idea
          </button>
          <span className="muted small">⌘↵ to send · answers appear in the tutor panel</span>
        </div>
        <div className="lbl-sm">Need a spark?</div>
        <div className="chips-row">
          {IDEA_STARTERS.map((s) => (
            <button key={s} className="chip" onClick={() => setText(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      {saved.length > 0 && (
        <div className="idea-list">
          <div className="lbl-sm">Your idea notebook</div>
          {saved.map((s) => (
            <div key={s.at} className="idea-row">
              <span>💡 {s.text}</span>
              <span className="muted small">{new Date(s.at).toLocaleDateString()}</span>
              <button className="mini ghost" onClick={() => onIdea(s.text)}>
                Review again
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export function LandscapePage({ page, data, onTry, onLesson, onAsk, onIdea, onOpenRack }: Props) {
  return (
    <div className="landscape">
      <div className="landscape-inner">
        {page === 'ideas' ? (
          <Ideas onIdea={onIdea} />
        ) : !data ? (
          <div className="muted">Loading the industry catalogue…</div>
        ) : page === 'realworld' ? (
          <RealWorld data={data} onTry={onTry} onAsk={onAsk} />
        ) : (
          <Big data={data} onTry={onTry} onLesson={onLesson} onAsk={onAsk} onOpenRack={onOpenRack} />
        )}
        {data && (
          <div className="disclaimer">
            Industry catalogue as of {data.as_of}. {data.disclaimer}
          </div>
        )}
      </div>
    </div>
  )
}
