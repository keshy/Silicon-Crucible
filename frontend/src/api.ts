export type Rect = { x_mm: number; y_mm: number; w_mm: number; h_mm: number }
export type HeatSource = { id: string; name: string; rect: Rect; power_W: number }
export type MaterialRegion = { id: string; name: string; rect: Rect; material: string }
export type Layer = {
  id: string
  name: string
  kind: string
  thickness_um: number
  material: string
  background_power_W?: number
  sources?: HeatSource[]
  regions?: MaterialRegion[]
  cells_z?: number | null
}
export type Boundary = { type: 'convection' | 'adiabatic' | 'fixed_temperature'; h_W_m2K?: number; T_C?: number }
export type Technology = {
  vdd_V: number
  package_res_mohm: number
  pdn_sheet_res_mohm_sq: number
  power_tsv_pitch_um: number
  tsv_diameter_um: number
  hybrid_bond_pitch_um: number
  microbump_pitch_um: number
  signal_fraction: number
  gbps_per_signal: number
  assembly_T_C: number
  defect_density_per_cm2: number
  wafer_cost_usd: number
  wafer_diameter_mm: number
  bond_yield_per_interface: number
  bonding_cost_usd_per_interface: number
  known_good_die: boolean
}
export type DesignData = {
  schema_version: string
  name: string
  description?: string
  geometry_class: 'conceptual' | 'manufacturing_accurate'
  footprint: { x_mm: number; y_mm: number }
  layers: Layer[]
  boundaries: { top: Boundary; bottom: Boundary; sides: 'adiabatic' }
  mesh: { cells_x: number; cells_y: number; convergence_check: boolean }
  solver: { temperature_dependent_k: boolean; [k: string]: unknown }
  technology?: Technology
}
export type DesignRecord = { id: string; name: string; data: DesignData; updated_at: number }
export type Range = { nominal: number; low: number; high: number }
export type Material = {
  id: string
  version: number
  name: string
  category: string
  k_xy_W_mK: Range
  k_z_W_mK: Range
  temperature_model: { type: string; T_ref_K: number; exponent: number } | null
  valid_T_C: [number, number]
  density_kg_m3?: number
  cp_J_kgK?: number
  E_GPa?: number
  poisson?: number
  cte_ppm_K?: number
  strength_MPa?: number
  electrical_resistivity_ohm_m?: number
  mech_note?: string
  maturity: string
  provenance: { source: string; note: string }[]
  status?: string
  note?: string
  author?: string
  created_at?: number
}
export type Summary = {
  peak_C: number
  peak_location: { x_mm: number; y_mm: number; z_um: number; layer_id: string; layer_name: string }
  reference_T_C: number
  total_power_W: number
  R_th_peak_K_W: number | null
  heat_out_top_W: number
  heat_out_bottom_W: number
  energy_balance_rel_error: number
  rel_residual: number
  linear_iterations: number[]
  nonlinear_history_K: number[]
  cells: number
  grid: [number, number, number]
  key_metrics?: KeyMetrics
}
export type KeyMetrics = {
  peak_C: number
  ir_drop_pct: number | null
  energy_pJ_bit: number | null
  bandwidth_TBps: number | null
  warpage_um: number | null
  die_stress_MPa: number | null
  lifetime_pct: number | null
  cost_usd: number | null
  stack_yield_pct: number | null
  energy_2d_pJ_bit?: number | null
  exceeds_reticle?: boolean
}
export type DimStatus = 'good' | 'warn' | 'bad' | 'n/a'
export type Dimension = {
  id: 'thermal' | 'power' | 'interconnect' | 'mechanical' | 'reliability' | 'yield'
  name: string
  status: DimStatus
  headline: string
  metrics: { label: string; value: number | string | null; unit: string; note?: string }[]
  assumptions: string[]
  learn: string
  fidelity?: string
  maps?: Record<string, number[][] | number>
  layers?: { layer_id: string; name: string; material: string; cte_ppm_K: number; stress_room_MPa: number; stress_operating_MPa: number; max_abs_MPa: number; strength_MPa?: number | null }[]
  tiers?: { layer_id: string; name: string; current_A: number; droop_mV: number; droop_pct: number; [k: string]: unknown }[]
}
export type LayerResult = {
  id: string
  name: string
  kind: string
  material: string
  z0_um: number
  z1_um: number
  cells_z: number
  T_max_C: number
  T_mean_C: number
  T_min_C: number
  power_W: number
  avg_power_density_W_cm2: number
  qz_top_max_W_cm2: number
}
export type RunResult = {
  summary: Summary
  layers: LayerResult[]
  maps: { nx: number; ny: number; layers: Record<string, { T_max_C: number[][]; qz_top_W_cm2: number[][] }> }
  hotspot_column: {
    x_mm: number
    y_mm: number
    layers: { layer_id: string; name: string; material: string; T_bottom_C: number; T_top_C: number; T_max_C: number; dT_K: number }[]
    top_film_dT_K: number
    bottom_film_dT_K: number
  }
  warnings: string[]
  limitations: string[]
  fidelity: string
  convergence: null | {
    coarse_grid: number[]
    peak_rise_fine_K: number
    peak_rise_coarse_K: number
    rel_change: number
    richardson_error_est_K: number
    ok: boolean
  }
  uncertainty: null | { peak_C_low_k: number; peak_C_high_k: number; note: string }
  elapsed_s: number
  result_fingerprint: string
  dimensions?: Dimension[]
}
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
export type RunLight = {
  id: string
  design_id: string | null
  experiment_id: string | null
  label: string | null
  question: string | null
  status: RunStatus
  created_at: number
  started_at: number | null
  finished_at: number | null
  input_hash: string
  result_fingerprint: string | null
  error: string | null
  reproduces: string | null
  notes: string
  logs?: string
  summary?: Summary | null
  design_name?: string
}
export type RunFull = RunLight & {
  design_snapshot: DesignData
  materials_snapshot: Record<string, Material>
  options: { uncertainty: boolean }
  environment: Record<string, unknown>
  result: RunResult | null
  reproduction?: { original_run: string; fingerprint_match: boolean; input_hash_match: boolean; peak_abs_diff_K: number }
}
export type Experiment = {
  id: string
  kind: string
  name: string
  question: string
  params: Record<string, unknown>
  created_at: number
  runs?: RunLight[]
}
export type ProviderModel = { id: string; label: string; description?: string }
export type ProviderInfo = {
  id: string
  name: string
  kind: 'offline' | 'cli' | 'openai_compatible'
  available: boolean
  local?: boolean | null
  detail?: string
  version?: string
  base_url?: string
  models: ProviderModel[]
}
export type AssistantSettings = { provider: string; base_url: string; model: string; allow_remote: boolean; has_api_key: boolean }
export type RunProposal = { type: 'run_variant'; design_id?: string | null; run_id?: string | null; patches: Record<string, unknown>; label: string; rationale: string }
export type LearnProposal = { type: 'learn_setup'; knobs: Record<string, unknown>; label: string; rationale: string }
export type Proposal = RunProposal | LearnProposal
export type ChatReply = { reply: string; tool_calls: { tool: string; args: unknown }[]; proposals: Proposal[]; provider: string }
export type Benchmark = {
  id: string
  name: string
  description: string
  quantity: string
  expected: number
  computed: number
  rel_error: number
  tolerance: number
  passed: boolean
}

export class ApiError extends Error {
  detail: unknown
  constructor(message: string, detail: unknown) {
    super(message)
    this.detail = detail
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    let detail: unknown = res.statusText
    try {
      detail = (await res.json()).detail
    } catch {
      /* non-JSON error body */
    }
    const msg = Array.isArray(detail)
      ? detail.map((d: { loc?: string; msg?: string }) => `${d.loc ?? ''}: ${d.msg ?? ''}`).join('\n')
      : String(detail)
    throw new ApiError(msg, detail)
  }
  return res.json() as Promise<T>
}

export const api = {
  designs: () => req<{ id: string; name: string; updated_at: number }[]>('GET', '/api/designs'),
  design: (id: string) => req<DesignRecord>('GET', `/api/designs/${id}`),
  createDesign: (d: DesignData) => req<DesignRecord>('POST', '/api/designs', d),
  saveDesign: (id: string, d: DesignData) => req<DesignRecord>('PUT', `/api/designs/${id}`, d),
  deleteDesign: (id: string) => req<{ ok: boolean }>('DELETE', `/api/designs/${id}`),
  validate: (d: DesignData) =>
    req<{ ok: boolean; errors: { loc: string; msg: string }[]; cells?: number; total_power_W?: number }>('POST', '/api/designs/validate', d),
  templates: () => req<{ id: string; name: string }[]>('GET', '/api/templates'),
  fromTemplate: (id: string) => req<DesignRecord>('POST', `/api/templates/${id}`),
  materials: () => req<Material[]>('GET', '/api/materials'),
  materialVersions: (id: string) => req<Material[]>('GET', `/api/materials/${id}/versions`),
  materialImpact: (id: string) =>
    req<{ latest_version: number; impacted_runs: { run_id: string; label: string; used_version: number }[] }>('GET', `/api/materials/${id}/impact`),
  newMaterialVersion: (m: Partial<Material> & { note: string }) => req<Material>('POST', '/api/materials', m),
  proposals: () => req<Material[]>('GET', '/api/materials/proposals'),
  reviewMaterial: (id: string, v: number, action: 'accept' | 'reject') => req<Material>('POST', `/api/materials/${id}/${v}/${action}`),
  runs: (q: { design_id?: string; experiment_id?: string } = {}) =>
    req<RunLight[]>('GET', `/api/runs?${new URLSearchParams(q as Record<string, string>)}`),
  run: (id: string) => req<RunFull>('GET', `/api/runs/${id}`),
  runStatus: (id: string) => req<RunLight>('GET', `/api/runs/${id}/status`),
  startRun: (body: { design_id?: string; design?: DesignData; question?: string; label?: string; options?: { uncertainty: boolean } }) =>
    req<RunLight>('POST', '/api/runs', body),
  cancelRun: (id: string) => req<RunLight>('POST', `/api/runs/${id}/cancel`),
  reproduce: (id: string) => req<RunLight>('POST', `/api/runs/${id}/reproduce`),
  rerunLatest: (id: string) => req<RunLight>('POST', `/api/runs/${id}/rerun-latest`),
  runToDesign: (id: string) => req<DesignRecord>('POST', `/api/runs/${id}/to-design`),
  annotate: (id: string, notes: string) => req<RunLight>('PATCH', `/api/runs/${id}`, { notes }),
  compare: (ids: string[]) =>
    req<
      {
        id: string
        label: string
        summary: Summary
        layers: LayerResult[]
        uncertainty: RunResult['uncertainty']
        convergence: RunResult['convergence']
        warnings: string[]
        materials: Record<string, number>
      }[]
    >('GET', `/api/compare?ids=${ids.join(',')}`),
  experimentCatalog: () => req<{ kind: string; name: string; question: string; params: Record<string, unknown> }[]>('GET', '/api/experiments/catalog'),
  experiments: () => req<Experiment[]>('GET', '/api/experiments'),
  experiment: (id: string) => req<Experiment>('GET', `/api/experiments/${id}`),
  startExperiment: (body: { kind: string; params?: Record<string, unknown>; uncertainty?: boolean; question?: string }) =>
    req<Experiment>('POST', '/api/experiments', body),
  validation: (refresh = false) =>
    req<{ results: Benchmark[]; ran_at: number; elapsed_s: number; solver: { id: string; version: string } }>('GET', `/api/validation?refresh=${refresh}`),
  assistantSettings: () => req<AssistantSettings>('GET', '/api/assistant/settings'),
  providers: (refresh = false) => req<{ providers: ProviderInfo[]; settings: AssistantSettings }>('GET', `/api/assistant/providers?refresh=${refresh}`),
  saveAssistantSettings: (s: Record<string, unknown>) => req<Record<string, unknown>>('PUT', '/api/assistant/settings', s),
  chat: (messages: { role: string; content: string }[], context: Record<string, unknown>) =>
    req<ChatReply>('POST', '/api/assistant/chat', { messages, context }),
  approve: (proposal: Proposal) => req<RunLight>('POST', '/api/assistant/approve', { proposal }),
  audit: () => req<{ id: number; at: number; provider: string; tool: string; args: unknown; summary: string }[]>('GET', '/api/audit'),
  learnSimulate: (knobs: Record<string, unknown>) => req<{ run: RunFull; knobs: Record<string, unknown> }>('POST', '/api/learn/simulate', { knobs }),
  landscape: () => req<Landscape>('GET', '/api/learn/landscape'),
  rackCatalogue: () => req<RackCatalogue>('GET', '/api/learn/rack'),
  rack: (config: RackConfig, chip_knobs?: Record<string, unknown>) => req<RackResult>('POST', '/api/learn/rack', { config, chip_knobs }),
  learnToDesign: (knobs: Record<string, unknown>, name: string) => req<DesignRecord>('POST', '/api/learn/to-design', { knobs, name }),
  solvers: () => req<{ id: string; version: string; capabilities: Record<string, string[]> }[]>('GET', '/api/solvers'),
}

export type LandscapeExample = { who: string; what: string; url: string; flag?: string }
export type Lever = {
  id: string
  layer: string
  name: string
  status: 'shipping' | 'ramping' | 'pilot' | 'research'
  one_liner: string
  problem: string
  how: string
  examples: LandscapeExample[]
  tradeoffs: string[]
  in_lab: string
  lesson?: string
  page?: string
  try?: { knobs: Record<string, unknown>; note: string }
}
export type RefArch = {
  id: string
  vendor: string
  name: string
  summary: string
  philosophy: string
  status: string
  recipe: { level: string; name: string; detail: string; url: string }[]
  claims: { metric: string; value: string; vs: string; url: string }[]
  timeline: { date: string; event: string; url: string }[]
  predecessor: { name: string; points: LandscapeExample[] }
  variants: LandscapeExample[]
  risks: LandscapeExample[]
  try: { knobs: Record<string, unknown>; note: string }
}
export type Landscape = {
  as_of: string
  disclaimer: string
  layers: { id: string; name: string; question: string }[]
  levers: Lever[]
  reference_archs: RefArch[]
  compare: { row: string; intel_14a: string; tsmc_a14: string }[]
  products: { id: string; name: string; summary: string; levers: string[]; url: string }[]
}

export type RackSlot = { accel: string; count: number }
export type RackConfig = {
  topology: 'scaleout' | 'scaleup' | 'pcie'
  primary: RackSlot
  secondary?: RackSlot
  workload: 'agentic' | 'big' | 'finetune'
  small_share?: number
  routing?: boolean
}
export type RackAccel = { label: string; vendor: string; family: string; tdp_W: number; mem_GB: number; bw_TBps: number; fp8_TFLOPS: number; src?: string }
export type RackReference = {
  id: string
  name: string
  topology: RackConfig['topology']
  example: string
  one_liner: string
  strengths: string[]
  catch: string[]
  claims?: { what: string; url: string; flag?: string }[]
  config: RackConfig
}
export type RackCatalogue = {
  as_of: string
  accelerators: Record<string, RackAccel>
  topologies: Record<string, { label: string; short: string; max_accels?: number; per_server: number }>
  workloads: Record<string, { label?: string } & Record<string, unknown>>
  references?: RackReference[]
  ladder?: { what: string; pJ_bit: number; range?: string; url?: string; flag?: string }[]
  compare?: { row: string; scaleout: string; scaleup: string; pcie: string }[]
  disclaimer?: string
}
export type RackRun = { accel: string; group: number; itl_ms: number; tok_s_per_card: number; comm_pct: number; link: string; bound: string }
export type RackResult =
  | { ok: false; errors: string[] }
  | {
      ok: true
      topology: string
      accelerators: { label: string; count: number; tdp_W: number }[]
      servers: number
      power_kW: { accelerators: number; host: number; network: number; cooling: number; it: number; facility: number }
      host_tax_pct: number
      cooling: { type: 'air' | 'liquid'; pue: number; racks: number; kW_per_rack: number }
      perf:
        | { kind: 'inference'; tokens_s: number; models: { model: string; share: number; runs_on: RackRun[] }[]; small_share_by_type: Record<string, number> | null }
        | { kind: 'finetune'; tokens_s: number; step_s: number; comm_pct: number; link: string; idle: string[] }
      tokens_per_kWh: number
      usd_per_M_tokens_energy: number
      notes: string[]
      custom_chip?: { label: string; tdp_W: number; fp8_TFLOPS: number; mem_GB: number; bw_TBps: number; throttled: boolean; note: string }
    }
