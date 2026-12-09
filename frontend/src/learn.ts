import type { Layer } from './api'

export type Visual = 'substrate' | 'bumps' | 'hybrid' | 'die' | 'beol' | 'tim' | 'lid' | 'diamond' | 'interposer' | 'plain'

export function visualKind(l: Layer): Visual {
  const m = l.material.split('@')[0]
  if (l.kind === 'substrate' || m === 'organic_substrate_eff') return 'substrate'
  if (l.kind === 'bond_interface') return m === 'microbump_underfill_eff' ? 'bumps' : 'hybrid'
  if (['logic_die', 'sram', 'dram', 'hbm'].includes(l.kind)) return 'die'
  if (l.kind === 'beol') return 'beol'
  if (l.kind === 'tim') return 'tim'
  if (l.kind === 'heat_spreader') return m === 'diamond_cvd' ? 'diamond' : 'lid'
  if (l.kind === 'interposer') return 'interposer'
  if (m === 'si') return 'die'
  return 'plain'
}

export const LEARN: Record<Visual, { title: string; body: string; why: string }> = {
  substrate: {
    title: 'Package substrate',
    body:
      'A small multilayer circuit board (glass-fibre/resin core with copper wiring) that fans thousands of tiny chip connections out to the ' +
      'millimetre-pitch solder balls (BGA) that sit on the motherboard. The capacitors around the die smooth out the supply voltage.',
    why: 'Its thermal expansion (~15 ppm/K) is about 6× silicon’s, so it is the main driver of package warpage. It conducts heat poorly.',
  },
  bumps: {
    title: 'Microbumps + underfill',
    body:
      'Copper pillars capped with solder (tens of µm apart) carry power and signals between the die and the layer below. The gaps are ' +
      'filled with an epoxy “underfill” that glues everything together and shares the mechanical load.',
    why: 'Heat crosses this layer mostly through the metal pillars, so it acts as a thermal bottleneck. Each power cycle flexes the solder: the source of fatigue failures.',
  },
  hybrid: {
    title: 'Hybrid bond',
    body:
      'Two wafers or dies are polished flat and pressed together so copper pads fuse directly to copper and oxide to oxide, with no solder. Pads sit only a few µm apart, ' +
      'giving 100× more vertical connections per mm² than microbumps.',
    why: 'This density is what makes true 3D chips worthwhile: short, dense, low-energy die-to-die links. It is also thinner and conducts heat better than bumps.',
  },
  die: {
    title: 'Silicon die',
    body:
      'The chip itself: billions of transistors in a thin layer at one face of a silicon slab. We draw the transistor side on top so you can see the floorplan: ' +
      'hot logic blocks (orange outlines = the heat sources you defined), regular SRAM cache arrays, and the I/O ring at the edge. Copper TSVs (through-silicon vias) ' +
      'pierce thinned dies to pass power and signals vertically; use x-ray or cutaway to see them.',
    why: 'Silicon conducts heat well (~150 W/m·K), so a die spreads heat sideways, but every tier you stack adds power that must escape through the tiers above it.',
  },
  beol: {
    title: 'Back-end-of-line (BEOL) wiring',
    body:
      'Over a dozen layers of copper wires embedded in low-k insulating glass, built on top of the transistors to connect them. Thin wires at the bottom, thick power rails at the top.',
    why: 'Mostly insulator by volume, so heat crosses it poorly (~2 W/m·K vertically). Its sheet resistance sets the on-die voltage drop.',
  },
  tim: {
    title: 'Thermal interface material (TIM)',
    body:
      'A thin paste, gel or soft metal that fills microscopic air gaps between the chip and the lid. Air is a terrible conductor, so without TIM the chip would overheat in seconds.',
    why: 'Even good grease is ~4 W/m·K, so the TIM is often the single biggest temperature drop in the package. Indium solder (~80 W/m·K) is a premium fix.',
  },
  lid: {
    title: 'Integrated heat spreader (lid)',
    body: 'A nickel-plated copper cap that protects the die and spreads concentrated heat over a larger area before it reaches the heatsink or cold plate.',
    why: 'Copper’s high conductivity (~390 W/m·K) widens the heat path. The cooling solution (the convection film) sits on top of it.',
  },
  diamond: {
    title: 'Diamond heat spreader',
    body: 'Lab-grown (CVD) polycrystalline diamond, the best bulk heat conductor known (1000–2000 W/m·K), used experimentally to spread hotspots.',
    why: 'Spreads heat sideways 3–5× better than copper, flattening hotspots. Cost, bonding and flatness are the open problems.',
  },
  interposer: {
    title: 'Interposer',
    body: 'A passive silicon (or glass) slab with fine wiring that sits under several chiplets side by side and connects them: “2.5D” packaging.',
    why: 'Enables chiplets to talk with high bandwidth without stacking them, which keeps heat paths short.',
  },
  plain: {
    title: 'Layer',
    body: 'A generic material layer in the stack.',
    why: 'Its thickness and conductivity set its share of the temperature drop.',
  },
}

export const DIMENSION_ICON: Record<string, string> = {
  thermal: '🌡',
  power: '⚡',
  interconnect: '🔗',
  mechanical: '🧱',
  reliability: '⏳',
  yield: '💲',
}
