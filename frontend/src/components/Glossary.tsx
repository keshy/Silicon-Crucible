import { Fragment, useState, type ReactNode } from 'react'

export const GLOSSARY: Record<string, { term: string; short: string }> = {
  die: { term: 'Die', short: 'One rectangle of silicon cut from a wafer: the actual chip with the transistors. A package can hold one or many.' },
  package: { term: 'Package', short: 'Everything around the die that connects it to the motherboard and gets heat out: substrate, bumps, paste, lid.' },
  substrate: { term: 'Substrate', short: 'A small circuit board under the die that fans its thousands of tiny connections out to solder balls on the motherboard.' },
  wafer: { term: 'Wafer', short: 'A 300 mm silicon disc on which hundreds of dies are made at once, then cut apart.' },
  tim: { term: 'TIM (thermal paste)', short: 'Thermal interface material: paste or soft metal that fills microscopic air gaps between chip and lid. Often the worst hop in the heat path.' },
  spreader: { term: 'Heat spreader (lid)', short: 'A copper cap that spreads concentrated heat over a bigger area before it reaches the cooler.' },
  beol: { term: 'BEOL', short: 'Back-end-of-line: the dozen-plus layers of tiny copper wires on top of the transistors. Mostly glass, so heat crosses it poorly.' },
  tsv: { term: 'TSV', short: 'Through-silicon via: a copper pillar drilled through a thinned die so power and signals can pass vertically to the next chip.' },
  hybrid: { term: 'Hybrid bonding', short: 'Bonding two dies copper-to-copper with pads a few µm apart: ~100× denser than solder bumps. Like going from network calls to in-process calls.' },
  microbump: { term: 'Microbump', short: 'A tiny copper pillar with a solder cap (~40 µm apart) that connects two chips. Older, coarser alternative to hybrid bonding.' },
  underfill: { term: 'Underfill', short: 'Epoxy glue injected between bumps to hold everything together and share mechanical stress.' },
  hotspot: { term: 'Hotspot', short: 'A small area that burns far more power than its neighbours (e.g. CPU cores) and so runs hottest.' },
  rth: { term: 'Thermal resistance', short: 'How many °C hotter a chip gets per watt. Like latency per hop: resistances in a chain add up, and the biggest one dominates.' },
  junction: { term: 'Junction temperature', short: 'The temperature at the transistors themselves. Most chips start throttling around 95–105 °C.' },
  throttle: { term: 'Throttling', short: 'The chip deliberately slows its clock to cut power when it gets too hot: a thermal circuit breaker.' },
  vdd: { term: 'Vdd', short: 'The supply voltage the transistors run on, typically 0.7–0.9 V in modern chips.' },
  irdrop: { term: 'IR drop', short: 'Voltage lost to resistance on the way to the transistors (V = I × R). Too much and logic slows down or makes errors.' },
  em: { term: 'Electromigration', short: 'At high current density, flowing electrons slowly push metal atoms around until a wire thins and breaks. Worse when hot.' },
  cte: { term: 'Thermal expansion (CTE)', short: 'How much a material grows when heated. Silicon barely grows; circuit boards grow ~6× more. Mismatch causes bending.' },
  warpage: { term: 'Warpage', short: 'How much the package bows. Too much and it won’t solder flat to the board, or joints crack over time.' },
  yield: { term: 'Yield', short: 'The fraction of chips that work. A stack only works if every die and bond works, like availability of serial dependencies.' },
  kgd: { term: 'Known-good die (KGD)', short: 'Testing each die before stacking, so one bad die doesn’t scrap a whole stack. Like health-checking nodes before adding them to a cluster.' },
  reticle: { term: 'Reticle limit', short: 'The biggest single die a lithography machine can print, about 26 × 33 mm (858 mm²). Bigger designs must be split.' },
  chiplet: { term: 'Chiplet', short: 'A smaller die designed to be combined with others in one package instead of building one giant chip.' },
  pjbit: { term: 'pJ/bit', short: 'Picojoules per bit: the energy to move one bit of data. Data movement often costs more energy than the computation itself.' },
  coldplate: { term: 'Cold plate', short: 'A metal block with liquid flowing through it, clamped on the chip: liquid cooling.' },
  gaa: { term: 'Gate-all-around (GAA)', short: 'A transistor whose gate wraps all four sides of stacked silicon ribbons, so it leaks less than a FinFET. Used at 2 nm and below (TSMC nanosheets, Intel RibbonFET).' },
  node: { term: 'Process node', short: 'A generation of chip-making technology (3 nm, 2 nm, 1.4 nm…). The number is a marketing label now, not a real dimension; each step packs more, faster, lower-power transistors at a higher wafer price.' },
  bspdn: { term: 'Backside power', short: 'Delivering power through the back of the die instead of through the wiring on top. Shorter, fatter power wires mean less voltage drop and more room for signal wires (Intel PowerVia/PowerDirect, TSMC Super Power Rail).' },
  highna: { term: 'High-NA EUV', short: 'A newer extreme-ultraviolet lithography machine (ASML EXE) with a larger lens aperture that prints finer lines in one pass. Costs roughly $400M each.' },
  hbm: { term: 'HBM', short: 'High Bandwidth Memory: a stack of DRAM dies placed next to a processor on an interposer, giving terabytes per second of bandwidth.' },
  cpo: { term: 'Co-packaged optics', short: 'Putting optical (light-based) transceivers in the same package as the chip, so data leaves as light instead of over long copper traces.' },
  mold: { term: 'Mold compound', short: 'The black epoxy that encapsulates and fills between chiplets. It holds them together but conducts heat poorly.' },
  interposer: { term: 'Interposer', short: 'A passive silicon slab with fine wiring that connects chiplets placed side by side (“2.5D” packaging).' },
}

const ALIASES: Record<string, string> = {
  dies: 'die',
  'thermal paste': 'tim',
  'thermal interface material': 'tim',
  tsvs: 'tsv',
  'through-silicon via': 'tsv',
  'hybrid bond': 'hybrid',
  microbumps: 'microbump',
  hotspots: 'hotspot',
  'hot spot': 'hotspot',
  'hot spots': 'hotspot',
  'thermal resistance': 'rth',
  'junction temperature': 'junction',
  throttles: 'throttle',
  throttling: 'throttle',
  'ir drop': 'irdrop',
  'voltage drop': 'irdrop',
  electromigration: 'em',
  cte: 'cte',
  'backside power': 'bspdn',
  'gate-all-around': 'gaa',
  'mold compound': 'mold',
  'high-na': 'highna',
  'thermal expansion': 'cte',
  warpage: 'warpage',
  yield: 'yield',
  'known-good die': 'kgd',
  'known-good-die': 'kgd',
  'reticle limit': 'reticle',
  chiplets: 'chiplet',
  'cold plate': 'coldplate',
  interposer: 'interposer',
  beol: 'beol',
  underfill: 'underfill',
  substrate: 'substrate',
  wafer: 'wafer',
  'heat spreader': 'spreader',
}

export function Term({ id, children }: { id: string; children?: ReactNode }) {
  const g = GLOSSARY[id]
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  if (!g) return <>{children}</>
  return (
    <span
      className="term"
      onMouseEnter={(e) => {
        const r = (e.target as HTMLElement).getBoundingClientRect()
        setPos({ x: Math.min(r.left, window.innerWidth - 300), y: r.bottom + 6 })
      }}
      onMouseLeave={() => setPos(null)}
    >
      {children ?? g.term}
      {pos && (
        <span className="term-tip" style={{ left: pos.x, top: pos.y }}>
          <b>{g.term}</b>
          {g.short}
        </span>
      )}
    </span>
  )
}

// **bold**, [[id]] or [[id|shown text]]; blank lines separate paragraphs.
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n\s*\n/).map((para, pi) => (
        <p key={pi}>
          {para.split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\])/g).map((part, i) => {
            if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
            if (part.startsWith('[[')) {
              const [id, shown] = part.slice(2, -2).split('|')
              return (
                <Term key={i} id={id}>
                  {shown ?? GLOSSARY[id]?.term ?? id}
                </Term>
              )
            }
            return <Fragment key={i}>{part}</Fragment>
          })}
        </p>
      ))}
    </>
  )
}

const AUTO = Object.entries({ ...ALIASES, ...Object.fromEntries(Object.keys(GLOSSARY).map((k) => [GLOSSARY[k].term.toLowerCase().replace(/ \(.*\)/, ''), k])) })
  .filter(([w]) => w.length > 2)
  .sort((a, b) => b[0].length - a[0].length)
const AUTO_RE = new RegExp(`\\b(${AUTO.map(([w]) => w.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|')})\\b`, 'gi')
const AUTO_MAP = Object.fromEntries(AUTO)

// Wraps the first mention of each glossary term in plain text with a hover definition.
export function autoGlossary(text: string, seen: Set<string>, keyBase: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(AUTO_RE)) {
    const id = AUTO_MAP[m[0].toLowerCase()]
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(text.slice(last, m.index))
    out.push(
      <Term key={`${keyBase}-${m.index}`} id={id}>
        {m[0]}
      </Term>,
    )
    last = m.index! + m[0].length
  }
  out.push(text.slice(last))
  return out
}

export function GlossaryModal({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const rows = Object.entries(GLOSSARY)
    .filter(([, g]) => !q || (g.term + g.short).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a[1].term.localeCompare(b[1].term))
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h3>📖 Hardware glossary for software engineers</h3>
          <button className="mini ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        <input autoFocus placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="gloss-list">
          {rows.map(([id, g]) => (
            <div key={id} className="gloss-row">
              <b>{g.term}</b>
              <span>{g.short}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
