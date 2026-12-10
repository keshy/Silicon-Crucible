import type { KeyMetrics, RunResult } from './api'
import { metricValue, type FriendlyKey } from './components/FriendlyMetrics'
import type { Overlay } from './overlay'

export type Knobs = {
  tiers: number
  power_W: number
  arch: 'stack' | 'chiplets' | 'monolithic'
  node: 'n3' | 'n2' | 'a14'
  power_side: 'front' | 'back'
  cooling: 'passive' | 'laptop' | 'desktop' | 'liquid' | 'jet'
  paste: 'basic' | 'metal'
  lid: 'copper' | 'diamond'
  bond: 'hybrid' | 'bumps'
  stagger: boolean
  power_vias: 'sparse' | 'normal' | 'dense'
  board: 'organic' | 'glass'
  process: 'new' | 'maturing' | 'mature'
  kgd: boolean
}
export type KnobId = keyof Knobs

export const DEFAULT_KNOBS: Knobs = {
  tiers: 4,
  power_W: 12,
  arch: 'stack',
  node: 'n3',
  power_side: 'front',
  cooling: 'desktop',
  paste: 'basic',
  lid: 'copper',
  bond: 'hybrid',
  stagger: false,
  power_vias: 'normal',
  board: 'organic',
  process: 'mature',
  kgd: true,
}

type Choice = { value: string; label: string }
export const KNOB_UI: Record<KnobId, { label: string; hint?: string; slider?: { min: number; max: number; step: number; fmt: (v: number) => string }; choices?: Choice[]; toggle?: string }> = {
  tiers: { label: 'Chips stacked', slider: { min: 1, max: 12, step: 1, fmt: (v) => `${v} chip${v > 1 ? 's' : ''}` } },
  arch: {
    label: 'How to build it',
    choices: [
      { value: 'monolithic', label: 'One big die' },
      { value: 'chiplets', label: 'Chiplets side by side (2.5D)' },
      { value: 'stack', label: 'Stacked (3D)' },
    ],
  },
  node: {
    label: 'Transistor generation',
    hint: 'Same work at each node: newer = less power and area, pricier wafers',
    choices: [
      { value: 'n3', label: '3 nm FinFET' },
      { value: 'n2', label: '2 nm GAA (N2 / 18A)' },
      { value: 'a14', label: '1.4 nm GAA 2 (A14 / 14A)' },
    ],
  },
  power_side: {
    label: 'Power delivery',
    choices: [
      { value: 'front', label: 'Front side (classic)' },
      { value: 'back', label: 'Backside (PowerVia / Super Power Rail)' },
    ],
  },
  power_W: {
    label: 'Power per chip',
    hint: 'phone ≈ 5 W · laptop CPU ≈ 15–45 W · desktop CPU ≈ 65–125 W',
    slider: { min: 4, max: 80, step: 2, fmt: (v) => `${v} W` },
  },
  cooling: {
    label: 'Cooling',
    choices: [
      { value: 'passive', label: 'No fan' },
      { value: 'laptop', label: 'Laptop fan' },
      { value: 'desktop', label: 'Tower cooler' },
      { value: 'liquid', label: 'Liquid' },
      { value: 'jet', label: 'Exotic jets' },
    ],
  },
  paste: {
    label: 'Thermal paste',
    choices: [
      { value: 'basic', label: 'Standard paste' },
      { value: 'metal', label: 'Liquid metal / indium' },
    ],
  },
  lid: {
    label: 'Lid',
    choices: [
      { value: 'copper', label: 'Copper' },
      { value: 'diamond', label: 'Lab-grown diamond' },
    ],
  },
  bond: {
    label: 'How chips connect',
    choices: [
      { value: 'bumps', label: 'Solder bumps (40 µm)' },
      { value: 'hybrid', label: 'Hybrid bonding (9 µm)' },
    ],
  },
  stagger: { label: 'Hot spots', toggle: 'Stagger them so they don’t sit on top of each other' },
  power_vias: {
    label: 'Power vias through each chip',
    choices: [
      { value: 'sparse', label: 'Few' },
      { value: 'normal', label: 'Standard' },
      { value: 'dense', label: 'Dense' },
    ],
  },
  board: {
    label: 'Package board',
    choices: [
      { value: 'organic', label: 'Standard (resin)' },
      { value: 'glass', label: 'Glass core (new)' },
    ],
  },
  process: {
    label: 'Factory process',
    choices: [
      { value: 'new', label: 'Brand new' },
      { value: 'maturing', label: 'Maturing' },
      { value: 'mature', label: 'Mature' },
    ],
  },
  kgd: { label: 'Testing', toggle: 'Test every chip before stacking (known-good die)' },
}

export type Check = { label: string; ok: boolean }
export type Ctx = { km: KeyMetrics; knobs: Knobs; result: RunResult; visited: Set<string> }

export type Lesson = {
  id: string
  title: string
  kicker: string
  labels?: Partial<Record<KnobId, string>>
  sandbox?: boolean
  story: string
  start: Partial<Knobs>
  knobs: KnobId[]
  overlay: Overlay
  metrics: FriendlyKey[]
  heatPath?: boolean
  challenge: string
  checks: (c: Ctx) => Check[]
  hint: string
  takeaway: string
  ask: string[]
}

const e3over2 = (r: RunResult) => {
  const km = r.summary.key_metrics
  const e3 = km?.energy_pJ_bit ?? metricValue(r, 'interconnect', 'Energy per bit moved (3D)')
  const e2 = km?.energy_2d_pJ_bit ?? metricValue(r, 'interconnect', 'Energy per bit moved (2D)')
  return e3 !== null && e3 !== undefined && e2 ? e3 / e2 : 1
}
const LOGIC = { tiers: 'Amount of logic (≈100 mm² pieces)' } as const
const mm2 = (n: number) => `${(n * 100).toLocaleString()} mm²`

export const LESSONS: Lesson[] = [
  {
    id: 'tour',
    kicker: 'Start here',
    title: 'What’s actually inside a chip?',
    story:
      'You’ve spent your career above the hardware. Let’s open the box. A modern processor isn’t one thing: it’s a tiny sandwich called a [[package]].\n\n' +
      'The part that computes, the [[die]], is a sliver of silicon thinner than a credit card. Almost everything else exists to solve three plumbing problems: getting **power** in, getting **data** in and out, and getting **heat** away.\n\n' +
      'This one has two dies stacked on top of each other, one of several ways the industry is fighting for more compute (see **🗺 The big picture** in the sidebar). Drag to rotate, scroll to zoom, and click the parts.',
    start: { tiers: 2 },
    knobs: [],
    overlay: 'material',
    metrics: [],
    challenge: 'Click 4 different kinds of parts in the 3D view and read what each one does.',
    checks: ({ visited }) => [{ label: `Parts explored: ${Math.min(visited.size, 4)} / 4`, ok: visited.size >= 4 }],
    hint: 'Try the green board at the bottom, the shiny lid on top, and the dark silicon layers in between. Use the cutaway slider to look inside.',
    takeaway: 'The silicon is a tiny part of the package. Most of the engineering is plumbing for heat, power and signals, and in 3D all three get harder.',
    ask: ['What does each layer do, in software terms?', 'Why is the transistor layer drawn on top?'],
  },
  {
    id: 'heat',
    kicker: 'Lesson 1 · Heat',
    title: 'Where does the heat go?',
    story:
      'Every joule a chip uses ends up as heat, which has to travel from the transistors out to the cooler. Think of it as a request travelling through a chain of hops: each material adds a bit of “latency” (a temperature drop). Engineers call this [[rth|thermal resistance]].\n\n' +
      'Like any latency chain, the **slowest hop dominates**. This is a single, flat chip burning 48 W, about a desktop CPU. Use the controls and watch the [[hotspot]] and the hop chart below.',
    start: { tiers: 1, power_W: 48, cooling: 'desktop', paste: 'basic' },
    knobs: ['power_W', 'cooling', 'paste'],
    overlay: 'temperature',
    metrics: ['peak_C', 'lifetime_pct'],
    heatPath: true,
    challenge: 'Keep a chip working at 48 W or more below 85 °C.',
    checks: ({ km, knobs }) => [
      { label: `Power ≥ 48 W (now ${knobs.power_W} W)`, ok: knobs.power_W >= 48 },
      { label: `Hottest spot < 85 °C (now ${km.peak_C.toFixed(0)} °C)`, ok: km.peak_C < 85 },
    ],
    hint: 'Look at the hop chart: the biggest drop isn’t the silicon. Fix the worst hop first.',
    takeaway: 'Profile before you optimise: the [[tim|thermal paste]], a few hairs thick, can matter more than the whole cooler. Hot chips also age fast; check the lifetime.',
    ask: ['Why is the thermal paste such a big deal?', 'What happens to a chip when it gets too hot?'],
  },
  {
    id: 'node',
    kicker: 'Lesson 2 · Transistors',
    title: 'The classic fix: better transistors',
    story:
      'For fifty years the answer to “faster and cooler” was simple: shrink the transistors. Today’s step is from FinFETs to [[gaa|gate-all-around]] nanosheets (TSMC N2, Intel 18A, shipping now), and next to second-generation GAA at the 1.4 nm class (TSMC A14, Intel 14A, around 2028).\n\n' +
      'Each step does the **same work** with roughly 25–30% less power and 15–30% less area. But wafers get dramatically more expensive, and the gains shrink every generation. Same 48 W chip, same cooler: pick a node.',
    start: { tiers: 1, power_W: 48, cooling: 'desktop', paste: 'basic', node: 'n3' },
    knobs: ['node'],
    labels: { power_W: 'Work (in 3 nm watts)' },
    overlay: 'temperature',
    metrics: ['peak_C', 'cost_usd', 'ir_drop_pct'],
    heatPath: true,
    challenge: 'Without touching the cooler or paste, get the same chip under 95 °C while keeping silicon under $50.',
    checks: ({ km }) => [
      { label: `Hottest spot < 95 °C (now ${km.peak_C.toFixed(0)} °C)`, ok: km.peak_C < 95 },
      { label: `Silicon < $50 per chip (now $${(km.cost_usd ?? 0).toFixed(0)})`, ok: (km.cost_usd ?? 1e9) < 50 },
    ],
    hint: 'Newest isn’t automatically best. Compare the cost of each generation against how much cooler it runs.',
    takeaway: 'Newer transistors still help, but each step costs more per wafer and gives less. That’s why the industry now also attacks the problem in power delivery, packaging and cooling: the rest of this course.',
    ask: ['What is a gate-all-around transistor, in software terms?', 'Why do newer wafers cost so much more?'],
  },
  {
    id: 'arch',
    kicker: 'Lesson 3 · Architecture',
    title: 'One big chip, chiplets, or a stack?',
    labels: LOGIC,
    story:
      'AI chips want more logic than fits on one die. A die can’t be bigger than the scanner can print in one shot, the [[reticle]] (~858 mm²), and big dies yield badly: one defect anywhere kills the whole thing.\n\n' +
      'There are three ways to build lots of logic: **one big die**, [[chiplet|chiplets]] side by side on an [[interposer]] (2.5D, like NVIDIA Blackwell or AMD MI300), or **stacked** in 3D. Same logic, same power: compare how each one does on heat, cost and data movement.',
    start: { tiers: 8, power_W: 12, arch: 'monolithic', board: 'organic', node: 'n3' },
    knobs: ['tiers', 'arch'],
    overlay: 'temperature',
    metrics: ['peak_C', 'cost_usd', 'stack_yield_pct', 'energy_pJ_bit'],
    challenge: 'Build 1,200 mm² of logic (12 pieces) that can actually be manufactured, for under $600 of silicon, below 95 °C.',
    checks: ({ km, knobs }) => [
      { label: `12 pieces of logic (now ${knobs.tiers} = ${mm2(knobs.tiers)})`, ok: knobs.tiers >= 12 },
      { label: 'Can actually be manufactured', ok: !km.exceeds_reticle && km.cost_usd !== null },
      { label: `Silicon < $600 (now ${km.cost_usd ? `$${km.cost_usd.toFixed(0)}` : '—'})`, ok: (km.cost_usd ?? 1e9) < 600 },
      { label: `Hottest spot < 95 °C (now ${km.peak_C.toFixed(0)} °C)`, ok: km.peak_C < 95 },
    ],
    hint: 'Try all three ways at 12 pieces. One can’t be printed, one cooks itself. Then look at what the winner costs in energy per bit.',
    takeaway: 'Chiplets win on size, yield and heat (power spreads over a big area), which is why most AI accelerators use them. The price is data movement: bits crossing between chiplets cost extra energy. Stacking fixes that, as the next lesson shows, if you can handle the heat.',
    ask: ['Why does one big die yield so badly?', 'How does NVIDIA Blackwell use chiplets?'],
  },
  {
    id: 'why3d',
    kicker: 'Lesson 4 · When stacking wins',
    title: 'Why stack chips at all?',
    labels: LOGIC,
    story:
      'Here’s the dirty secret of modern computing: **moving data costs more energy than computing on it**. On a big flat chip, data travels millimetres between cache and cores, like a cross-region network call. Between chiplets it’s worse.\n\n' +
      'Stack the same logic in layers and the distance becomes tens of microns, straight up. That’s like turning network calls into in-process calls. It’s how AMD’s 3D V-Cache puts extra cache right on the cores.\n\n' +
      'Switch between chiplets and a stack, add logic, and compare the energy per bit. Then try the coarser connection style.',
    start: { tiers: 4, bond: 'hybrid', power_W: 12, arch: 'chiplets' },
    knobs: ['arch', 'tiers', 'bond'],
    overlay: 'material',
    metrics: ['energy_pJ_bit', 'bandwidth_TBps', 'cost_usd'],
    challenge: 'Find a stack that moves data at least 40% cheaper than the same logic laid out flat.',
    checks: ({ knobs, result }) => [
      { label: `At least 2 chips (now ${knobs.tiers})`, ok: knobs.tiers >= 2 },
      { label: `Energy per bit ≥ 40% lower than flat (now ${((1 - e3over2(result)) * 100).toFixed(0)}%)`, ok: knobs.tiers >= 2 && e3over2(result) <= 0.6 },
    ],
    hint: 'More layers means shorter average distance. Also compare [[microbump|solder bumps]] with [[hybrid|hybrid bonding]].',
    takeaway: 'Stacking wins on data movement and on size. Connection density ([[hybrid]]) decides how much bandwidth you get between layers.',
    ask: ['Why does moving data cost so much energy?', 'Is this what AMD’s 3D V-Cache does?'],
  },
  {
    id: 'stackheat',
    kicker: 'Lesson 5 · The catch',
    title: 'The catch: heat piles up',
    story:
      'Every chip you add brings its own power, but they all share **one exit** for heat at the top. The bottom chip’s heat must pass through every chip above it: a shared bottleneck, like many services behind one load balancer.\n\n' +
      'Stack more chips and watch the temperature. Then use every tool you have: cooling, paste, lid, and spreading the [[hotspot|hot spots]] around like spreading load across shards.',
    start: { tiers: 4, power_W: 12, cooling: 'desktop', paste: 'basic', lid: 'copper', stagger: false, arch: 'stack' },
    knobs: ['tiers', 'cooling', 'paste', 'lid', 'stagger'],
    overlay: 'temperature',
    metrics: ['peak_C', 'lifetime_pct'],
    heatPath: true,
    challenge: 'Stack 8 chips and keep the hottest spot under 105 °C.',
    checks: ({ km, knobs }) => [
      { label: `8 or more chips (now ${knobs.tiers})`, ok: knobs.tiers >= 8 },
      { label: `Hottest spot < 105 °C (now ${km.peak_C.toFixed(0)} °C)`, ok: km.peak_C < 105 },
    ],
    hint: 'No single fix is enough at 8 chips. Combine them, and don’t forget the hot spots are stacked directly on top of each other by default.',
    takeaway: 'Heat is the first wall for 3D. Real designs use exotic cooling, better materials and careful placement, or keep hot logic at the bottom near the cooler.',
    ask: ['Why does the bottom chip get hottest?', 'How do real 3D chips deal with this?'],
  },
  {
    id: 'power',
    kicker: 'Lesson 6 · Power',
    title: 'Power has to climb the stack',
    story:
      'Chips run on less than one volt ([[vdd|Vdd]]), and all the current enters from the **bottom**. The top chip’s current has to flow up through every chip below it, through copper pillars called [[tsv|TSVs]].\n\n' +
      'Every bit of resistance on the way loses voltage (V = I × R): that’s [[irdrop|IR drop]]. It’s like a shared upstream link: the more consumers you put behind it, the less each one gets. Switch on the **voltage drop** view to see it.',
    start: { tiers: 8, power_vias: 'normal', power_W: 12, arch: 'stack', power_side: 'front' },
    knobs: ['tiers', 'power_vias', 'power_W'],
    overlay: 'ir',
    metrics: ['ir_drop_pct', 'lifetime_pct'],
    challenge: 'Stack 12 chips while losing less than 5% of the supply voltage.',
    checks: ({ km, knobs }) => [
      { label: `12 chips (now ${knobs.tiers})`, ok: knobs.tiers >= 12 },
      { label: `Voltage lost < 5% (now ${(km.ir_drop_pct ?? 0).toFixed(1)}%)`, ok: (km.ir_drop_pct ?? 99) < 5 },
    ],
    hint: 'You can’t remove the current, but you can give it more parallel paths. Parallel wires are like adding replicas.',
    takeaway: 'Power delivery scales badly with height. More vias cost silicon area that could have been logic, which is why the industry is moving to backside power delivery: next lesson.',
    ask: ['What actually happens when the voltage drops too much?', 'What is backside power delivery?'],
  },
  {
    id: 'backside',
    kicker: 'Lesson 7 · Backside power',
    title: 'The newest trick: power from the back',
    story:
      'Normally power and signals share the wiring on top of the transistors, like data and control traffic sharing one congested network. Your routing team can’t spare more power vias on this 60 W chip, and the [[irdrop|voltage drop]] is out of budget.\n\n' +
      '**Backside power** moves the power wiring under the transistors: the wafer is thinned to almost nothing, flipped onto a carrier, and thick power lines are built on the back. Intel ships it as PowerVia (18A), TSMC as Super Power Rail (A16, then A12). Nothing is free, though. Watch the temperature.',
    start: { tiers: 1, power_W: 60, power_vias: 'sparse', power_side: 'front', cooling: 'desktop', paste: 'basic' },
    knobs: ['power_side', 'paste', 'cooling'],
    overlay: 'ir',
    metrics: ['ir_drop_pct', 'peak_C', 'lifetime_pct'],
    heatPath: true,
    challenge: 'Get the voltage drop under 5% AND keep the hottest spot under 100 °C.',
    checks: ({ km }) => [
      { label: `Voltage lost < 5% (now ${(km.ir_drop_pct ?? 0).toFixed(1)}%)`, ok: (km.ir_drop_pct ?? 99) < 5 },
      { label: `Hottest spot < 100 °C (now ${km.peak_C.toFixed(0)} °C)`, ok: km.peak_C < 100 },
    ],
    hint: 'Only one control fixes the voltage. Then something else has to pay for the extra heat; check the hop chart.',
    takeaway: 'Backside power fixes voltage and frees wiring, but thinned silicon spreads heat worse, so cooling has to improve too. Intel shipped it first (18A, 2026); TSMC’s A14 launches without it and adds it later as A12. That’s two different bets on the same trade-off.',
    ask: ['Why does backside power make the chip hotter?', 'Why did TSMC launch A14 without backside power?'],
  },
  {
    id: 'bend',
    kicker: 'Lesson 8 · Stress',
    title: 'Things bend when they heat up',
    story:
      'Materials grow when heated, by different amounts ([[cte|thermal expansion]]). The package is glued together hot, around 150 °C, then cools down. The board wants to shrink about six times more than the silicon, but they’re bonded, so the whole thing **curls like a bimetal strip** in an old thermostat.\n\n' +
      'Too much [[warpage]] and the package won’t solder flat, or its joints crack after enough power cycles. Use the **stress** view: blue is squeezed, red is stretched.',
    start: { tiers: 2, board: 'organic', paste: 'basic', arch: 'stack' },
    knobs: ['tiers', 'board', 'paste'],
    overlay: 'stress',
    metrics: ['warpage_um', 'die_stress_MPa'],
    challenge: 'Get the warpage of a 2-chip stack under 30 µm without cracking risk (silicon stress under 250 MPa).',
    checks: ({ km, knobs }) => [
      { label: `2 or more chips (now ${knobs.tiers})`, ok: knobs.tiers >= 2 },
      { label: `Warpage < 30 µm (now ${Math.abs(km.warpage_um ?? 0).toFixed(0)} µm)`, ok: Math.abs(km.warpage_um ?? 999) < 30 },
      { label: `Silicon stress < 250 MPa (now ${(km.die_stress_MPa ?? 0).toFixed(0)})`, ok: (km.die_stress_MPa ?? 999) < 250 },
    ],
    hint: 'The biggest mismatch is between the board and the silicon. Is there a board material that expands more like silicon? Watch the stress when you change the paste, too.',
    takeaway: 'Mechanics is a hidden constraint: fixing heat (stiff metal paste) can raise stress. This is why glass-core substrates are a hot research topic.',
    ask: ['Why does metal paste raise the stress?', 'Why do huge AI packages warp so much?'],
  },
  {
    id: 'cost',
    kicker: 'Lesson 9 · Cost',
    title: 'Can we afford it?',
    story:
      'Factories make tiny defects. Each die works with some probability, around 93% here. A stack works only if **every** die and **every** bond works: exactly like the availability of serial dependencies. 0.93⁸ ≈ 56%.\n\n' +
      'When a stack fails, all the good dies in it are thrown away too. The fix is [[kgd|known-good-die]] testing: health-check each node before you add it to the cluster.',
    start: { tiers: 8, kgd: false, process: 'mature', arch: 'stack' },
    knobs: ['tiers', 'kgd', 'process'],
    overlay: 'material',
    metrics: ['stack_yield_pct', 'cost_usd'],
    challenge: 'Get an 8-chip stack to 90+ working out of 100, for under $300 of silicon.',
    checks: ({ km, knobs }) => [
      { label: `8 or more chips (now ${knobs.tiers})`, ok: knobs.tiers >= 8 },
      { label: `Yield ≥ 90 / 100 (now ${(km.stack_yield_pct ?? 0).toFixed(0)})`, ok: (km.stack_yield_pct ?? 0) >= 90 },
      { label: `Cost < $300 (now $${(km.cost_usd ?? 0).toFixed(0)})`, ok: (km.cost_usd ?? 1e9) < 300 },
    ],
    hint: 'Test before you build. Then see what a brand-new factory process does to the numbers.',
    takeaway: 'Stacking multiplies risk. Testing each die (and small dies with high yield) is what makes 3D chips economical, and why chiplets took over.',
    ask: ['Why are small chips cheaper per working chip?', 'What is a chiplet?'],
  },
  {
    id: 'final',
    kicker: 'Final challenge',
    title: 'Design an AI accelerator',
    labels: LOGIC,
    story:
      'You’re the architect. The product needs **800 mm² of logic** (8 pieces, at 3 nm-equivalent work) burning at least 12 W per piece, and it has to pass every review: thermal, power, mechanical, reliability, finance, and data movement.\n\n' +
      'Every control is unlocked: the transistor node, one die vs chiplets vs a stack, backside power, cooling, materials. **There’s more than one right answer**, just as NVIDIA, AMD and Intel ship very different designs. Ask the tutor if you get stuck.',
    start: { tiers: 8, power_W: 12, arch: 'monolithic', node: 'n3', power_side: 'front', cooling: 'desktop', paste: 'basic', lid: 'copper', bond: 'hybrid', stagger: false, power_vias: 'normal', board: 'organic', process: 'mature', kgd: true },
    knobs: ['tiers', 'power_W', 'arch', 'node', 'power_side', 'cooling', 'paste', 'lid', 'stagger', 'bond', 'power_vias', 'board', 'process', 'kgd'],
    overlay: 'temperature',
    metrics: ['peak_C', 'ir_drop_pct', 'energy_pJ_bit', 'warpage_um', 'lifetime_pct', 'cost_usd'],
    heatPath: true,
    challenge: '≥ 800 mm² of logic at ≥ 12 W per piece, tower or liquid cooling, passing every review.',
    checks: ({ km, knobs }) => [
      { label: `≥ 8 pieces at ≥ 12 W (now ${knobs.tiers} × ${knobs.power_W} W)`, ok: knobs.tiers >= 8 && knobs.power_W >= 12 },
      { label: 'Tower or liquid cooling (no exotic jets)', ok: knobs.cooling === 'desktop' || knobs.cooling === 'liquid' },
      { label: `Thermal: < 90 °C (now ${km.peak_C.toFixed(0)})`, ok: km.peak_C < 90 },
      { label: `Power: < 5% voltage lost (now ${(km.ir_drop_pct ?? 0).toFixed(1)}%)`, ok: (km.ir_drop_pct ?? 99) < 5 },
      { label: `Data: ≤ 3.2 pJ per bit moved (now ${(km.energy_pJ_bit ?? 0).toFixed(2)})`, ok: (km.energy_pJ_bit ?? 99) <= 3.2 },
      { label: `Mechanical: < 100 µm warpage (now ${Math.abs(km.warpage_um ?? 0).toFixed(0)})`, ok: Math.abs(km.warpage_um ?? 999) < 100 },
      { label: `Reliability: lasts ≥ 10 years (now ${Math.min(100, ((km.lifetime_pct ?? 0) / 100) * 10).toFixed(0)}${(km.lifetime_pct ?? 0) >= 1000 ? '+' : ''} yrs)`, ok: (km.lifetime_pct ?? 0) >= 100 },
      { label: `Finance: < $450 silicon (now ${km.cost_usd ? `$${km.cost_usd.toFixed(0)}` : 'can’t be made'})`, ok: (km.cost_usd ?? 1e9) < 450 },
    ],
    hint: 'One big die is too expensive and warps. Chiplets need help on data movement (a newer node shortens wires) and on warpage. A stack needs serious cooling and power vias. Pick one path and commit.',
    takeaway: 'That’s the job: every architecture is a negotiation between heat, power, data movement, mechanics and cost, and different companies pick different winners. Compare yours with the real-world reference designs, or open it in the Lab.',
    ask: ['Which review am I failing and why?', 'Which real chip is closest to my design?'],
  },
  {
    id: 'sandbox',
    kicker: 'Free build',
    title: 'Sandbox: try your own ideas',
    sandbox: true,
    labels: LOGIC,
    story:
      'No challenge here. Every control is unlocked. Use it to test ideas from **💡 Your ideas** or the tutor’s “Try this” suggestions, or to recreate a real-world design from **🏭 Real world**.',
    start: { tiers: 4 },
    knobs: ['tiers', 'power_W', 'arch', 'node', 'power_side', 'cooling', 'paste', 'lid', 'stagger', 'bond', 'power_vias', 'board', 'process', 'kgd'],
    overlay: 'temperature',
    metrics: ['peak_C', 'ir_drop_pct', 'energy_pJ_bit', 'warpage_um', 'lifetime_pct', 'cost_usd'],
    heatPath: true,
    challenge: '',
    checks: () => [],
    hint: '',
    takeaway: '',
    ask: ['What is the weakest part of this design?', 'Which real chip is closest to this?'],
  },
]

export function knobSummary(k: Record<string, unknown>): string {
  const parts: string[] = []
  for (const id of Object.keys(KNOB_UI) as KnobId[]) {
    const v = k[id]
    if (v === undefined) continue
    const ui = KNOB_UI[id]
    if (id === 'tiers') parts.push(`${v} × 100 mm² of logic`)
    else if (id === 'power_W') parts.push(`${v} W each`)
    else if (v === DEFAULT_KNOBS[id] && id !== 'arch') continue
    else if (ui.choices) parts.push(ui.choices.find((c) => c.value === v)?.label ?? String(v))
    else if (ui.toggle) parts.push(`${ui.label}: ${v ? 'on' : 'off'}`)
  }
  return parts.join(' · ')
}
