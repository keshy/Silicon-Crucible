# Future Silicon Lab — spec review, sizing, and build decisions

Review of `future_silicon_lab_spec.md` v0.1 (Dec 9, 2026).

## Verdict

The vision and the architectural principles are sound. The separation of solver, scientific data and AI; immutable, version-pinned runs; and research treated as a proposal rather than truth are all the right calls, and they are cheap to get right on day one but expensive to retrofit later.

As a *functional spec*, though, it is really a multi-year roadmap. Only Phase 1 is concrete enough to build. Phases 3 and 4 are each larger than Phase 1, and the spec has no quantitative acceptance criteria anywhere. I built Phase 1 as a verified vertical slice and pulled forward the cheap, high-leverage pieces of Phases 2 and 3 (material versioning, the review queue, impact analysis, a solver capability manifest, and parameter sweeps).

## Critique

### 1. "Validated" conflates verification with validation
Section 4's "required checks" (analytical benchmarks, energy conservation, mesh convergence, regression tests) are **verification**: they show the code solves the equations correctly. **Validation** — showing the model matches real hardware — needs measured data that a personal lab won't have for hypothetical stacks. If Phase 1's acceptance criterion says "validated steady-state solver", it is either unattainable or will be quietly redefined.
**Decision:** the solver is *verified* (5 analytical benchmarks, observed 2nd-order convergence, energy balance on every run). Every result carries the fidelity label "educational approximation" until it is calibrated against published measurements.

### 2. Input uncertainty dominates numerical precision — the spec under-weights this
The first stack-height runs make this concrete. For a 4-layer, 48 W stack:
- The nominal peak is 103 °C. Setting every material to its low or high literature bound gives **84–167 °C**.
- The TIM accounts for 36% of the temperature rise, the convection film 31% and the BEOL effective medium about 18%. These are the least-characterized inputs; they're effective-medium estimates, not measurements.
- The solver's own discretization error is about 0.1 K.

So the solver is roughly 1000× more precise than its inputs. The highest-value investment is therefore material provenance, uncertainty envelopes and sensitivity analysis, not fancier physics. The spec lists these items, but the roadmap prioritizes multiphysics.
**Decision:** every run can report a material-range envelope. Material maturity labels are visible everywhere. The assistant reports the temperature budget layer by layer so you can see which assumption drives the answer.

### 3. Geometry model is under-specified and implies a huge leap
"Create, arrange, stack, **rotate**… TSVs, **cooling channels**" implies arbitrary 3D CAD plus unstructured meshing (the FEniCSx path). That is a different product. A layer stack with rectangular material regions and heat sources covers 3D-IC thermal exploration very well and solves in about 1 s.
**Decision:** the canonical schema (`fsl.design/1`) is a layer stack with rectangular regions and sources, explicit units and validation. Known gaps to close in Phase 2:
- per-layer extents (lids larger than dies)
- multiple dies per layer (2.5D side-by-side; partially possible today with regions)
- non-adiabatic sides

### 4. Solver technology choice
FiPy adds a dependency with no advantage for structured, layered conduction. A purpose-built finite-volume scheme with algebraic multigrid (AMG) preconditioned CG solves 120k–250k cells in 1–2 s. A direct sparse solve took 38 s at 140k cells and 165 s at 245k. FEniCSx is heavy on macOS (conda only) and should live in an out-of-process adapter if and when unstructured geometry arrives.

### 5. Plugin framework is premature as specified, and its sandboxing is underestimated
Building a registry, rollback and sandboxing before a second solver or physics model exists produces an abstraction fitted to a sample of one. Sandboxing untrusted *in-process Python* on macOS is not practically achievable.
**Recommendation:**
- Materials plugins are versioned **data** (done).
- Solver plugins are **out-of-process executables** that consume the canonical JSON schema and declare a capability manifest (the manifest exists now at `/api/solvers`). This gives OS-level isolation for free.
- Build the registry when the second solver lands.

### 6. OpenWorker is an unverified dependency
The spec names OpenWorker as preferred but notes that its API and licensing are unconfirmed. I did not take a dependency on it.
**Decision:** the assistant sits behind an adapter that speaks the OpenAI-compatible chat-completions and tool-calling protocol. That covers Ollama, LM Studio, llama.cpp, OpenAI and most hosted models. There is also a deterministic offline analyst that needs no model. OpenWorker can be added behind the same interface after due diligence.

### 7. Research intelligence (section 3.6) is the highest-risk subsystem
- Publisher terms of service and paywalls make "monitoring conference publications and vendor disclosures" mostly a legal and scraping problem.
- LLM extraction of numeric properties with units, test conditions and uncertainty from PDFs is unreliable enough that everything needs human review.

The valuable and cheap part is what happens *after* extraction: the review queue, immutable versions and impact analysis. That part is built now.
**Recommendation for Phase 3:** scope sources to arXiv, OpenAlex and Semantic Scholar APIs, plus manual PDF drop with LLM-assisted extraction into the existing review queue.

### 8. Two of the four initial experiments need physics that isn't in Phase 1
- **Microfluidic or interlayer cooling** (experiment 3) needs conjugate heat transfer (Phase 4). Phase 1 can only approximate it with a heat-transfer coefficient (h) boundary, and the app flags this.
- **Compute-memory integration** (experiment 4: data-movement energy, bandwidth) needs an architecture and performance model — energy per bit per mm, link and memory models. That is not continuum physics and needs its own spec.

Experiments 1 and 2 are fully supported; experiment 3 is supported with caveats.

### 9. Missing quantitative requirements
The spec has no target accuracy, solve time, model size or UI latency. These are the targets I adopted:

| Requirement | Target used |
|---|---|
| Solver verification | 1D cases < 1e-3 relative error; 3D spreading < 1% with observed order > 1.5 |
| Energy balance per run | < 1e-6 (achieved ~1e-13) |
| Mesh convergence flag | > 2% change in peak rise between half and full resolution |
| Solve time | ≤ 5 s for a 12-layer stack (≈120k cells, k(T) nonlinear) |
| Reproduction | identical input hash; result fingerprint equal at 1 µK rounding |

### 10. Smaller points
- **Tauri packaging** of a Python backend means bundling a signed, notarized Python sidecar (PyInstaller or similar). That takes weeks, not days. A local browser app is enough for Phase 1.
- **Reproducibility across machines:** floating-point results can differ in the last bits across BLAS builds and CPUs. The spec should define a reproduction tolerance (I fingerprint at 1 µK).
- **"Understand bottlenecks with an AI collaborator"** needs a concrete artifact. I added the layer-by-layer temperature budget through the hotspot column, which both the UI and the assistant use.
- **Agent safety:** in addition to "require approval", the agent's tools should be read-only, with mutations returned as proposals. That's how it's implemented.

## Sizing

Estimates assume one senior engineer comfortable with both scientific computing and full-stack work. Ranges reflect uncertainty, not padding.

| Phase | Scope | Estimate | Key risk |
|---|---|---|---|
| 1 — Working prototype | As built here, hardened: UX polish, more templates, docs, sample datasets | **built today as a working slice; 3–5 more weeks to production quality** | material data quality |
| 2 — Extensible core | Out-of-process solver plugins and registry, transient thermal, power delivery and IR drop (electrical conduction on the same grid), per-layer extents and 2.5D, sweep/sensitivity engine, Tauri + signed Python sidecar, validation dashboard | **3–4 months** | packaging and signing; plugin contract design |
| 3 — Living research lab | Literature connectors, PDF extraction into the review queue, scheduler, agent memory, OpenWorker evaluation | **3–5 months** | extraction accuracy; licensing |
| 4 — Multiphysics | Electrothermal coupling, stress (FEM), conjugate fluid cooling, interconnect RC, optimization | **6–12+ months** | needs FEM/CFD expertise and validation data |

**Total to the north star:** about 12–24 engineer-months. The marginal value per month is highest in Phase 1, Phase 2's sensitivity analysis and per-layer extents, and Phase 3's review queue, all of which make answers more trustworthy. It is lowest in Phase 4.

## What was built (Phase 1 slice)

See [README](../README.md). In short:
- canonical schema
- verified finite-volume thermal solver with temperature-dependent k
- convergence and uncertainty checks
- immutable, reproducible run notebook with export
- the spec's experiments 1–3 as one-click sweeps
- versioned materials with provenance, maturity labels, review queue and impact re-runs
- 3D and 2D visualization
- an assistant with tools, approvals and an audit log, running either offline or on your own model
- 18 backend tests


## Update: beyond thermal

Feedback was that Phase 1 was too heat-only and too abstract. The changes, pulled forward from Phases 2–4 as screening-level models:

- **Five more engineering dimensions**, computed on every run from the thermal result plus a per-design `technology` block:
  - power delivery
  - interconnect / data movement
  - mechanical stress & warpage
  - reliability
  - yield & cost

  The laminate model is verified against Timoshenko's bimaterial-strip solution (benchmark 6). Default technology values were calibrated against public figures. For example, link capacity uses a 9 µm hybrid-bond pitch with 5% of sites carrying signals, because a raw pad count overstates shipped bandwidth by about 100×.
- **Realistic, educational 3D view.** It replaces the schematic boxes, with click-to-learn cards per component and the data overlays painted on the realistic geometry.
- **Local agent providers.** Claude Code and Codex are detected and driven headless through an MCP bridge, alongside Ollama, LM Studio and custom OpenAI-compatible endpoints. The assistant is now a global drawer that is aware of the current screen. OpenWorker remains out of scope for the reasons above.

Revised sizing: these additions bring part of Phase 2 (multiphysics screening) forward. Making the non-thermal models production-grade still needs coupled FE mechanics, a PDN grid solver with transient noise, and calibrated reliability data, about 3–5 engineer-months on top of the earlier estimate.

## Update: a beginner on-ramp

Feedback was that the Lab was too complex for a newcomer. The spec targets "end users" but assumes they can read a layer table and a temperature budget. The fix keeps the Lab intact and adds a guided path in front of it.

- **Learn mode** (`fsl/learn.py`, `/api/learn/*`, `LearnMode.tsx`, `lessons.ts`): eight lessons move from vocabulary through heat, stacking, power, mechanics and cost to a final multi-review challenge. Eleven plain-language controls map to a full `DesignInput`. Runs are ephemeral, cached by input hash, and use a 24×24 mesh with the convergence and uncertainty solves skipped, so they return in about a second. They still get real run ids, so the tutor's tools and what-if proposals work on them. Each challenge was calibrated against the solver; `tests/test_learn.py` checks that the final challenge is solvable and that every control moves its metric in the taught direction.
- **Plain-language results:** gauges with everyday comparisons and a heat-path chart replace raw tables in Learn mode, and lead the Lab's results.
- **Glossary:** 27 terms written for software engineers, with hover definitions in lessons and tutor replies.
- **Tutor:** the system prompt switches between a beginner guide (software analogies, short, one thing to try, nudges toward the challenge) and the engineer guide.
- **Default model:** Claude Code (Sonnet) when detected, with one-time inline consent for cloud providers.

## Update: beyond stacking, and real-world references

Feedback was that the course leaned too heavily on vertical stacking. It should show where the industry actually is, let the learner propose ideas, and include Intel 14A and TSMC A14 as reference architectures.

- **Architecture is now a choice, not an assumption.** `technology.layout` (`stack` or `side_by_side`) and `chiplet_count` add a 2.5D model. Chiplets sit as silicon regions in a mold-compound layer on a silicon interposer. Die-to-die energy is `E_2D + (n−1)/n × 0.5 pJ/bit`, bandwidth scales with chiplet edge length, and yield is per chiplet plus interposer cost and attach yield. A single die larger than the 858 mm² reticle is reported as "can't be made".
- **Transistor generation** (`n3`, `n2`, `a14`) scales power and area and raises wafer price. The scale factors follow public vendor claims, and wafer prices are press estimates.
- **Backside power** cuts the grid's sheet resistance to 0.3× and changes the geometry: dies thinned to 20 µm, a power network under each die, and a bonded carrier wafer on top. The physics reproduces the real trade-off: less IR drop, hotter hot spots.
- **Industry catalogue** (`data/landscape.json`, as of December 2026): 12 levers across 8 layers, the Intel 14A and TSMC A14 reference architectures, a comparison table and 6 shipped products. Every example carries a source URL; items from secondary sources are flagged. The assistant gains `get_industry_landscape` and `propose_learn_setup`, which produces a "Try it in the sandbox" proposal. An "ideas" page context makes the tutor review a user's idea against the catalogue.
- **Course changes:** three new lessons (transistors, architecture, backside power), an open-ended final challenge that more than one architecture can pass, a free-build sandbox, and Explore pages (big picture, 14A vs A14, your ideas). Tests check that every new control moves its metrics in the taught direction and that the final challenge has more than one valid answer.

Limits: CFET, High-NA lithography, HBM, 3D DRAM, co-packaged optics and panel-level packaging are explained but not simulated. The 14A and A14 presets are illustrative approximations built from public numbers, not process models.

## Update: rack to run

Feedback on the LinkedIn launch post pointed out that results depend on the whole system, not just the chip: people need to understand "rack to run" capabilities. The suggested example was I/ONX's Symphony SixtyFour, which puts heterogeneous accelerators behind one host with system-level orchestration.

What was added:

- **Rack to run page** (Explore). It compares three reference architectures as peers: a scale-out cluster, a GB200 NVL72 rack-scale domain, and I/ONX Symphony SixtyFour. Each has strengths, catches and vendor-labelled claims, and "Load this design" fills in the builder.
- **System model** (`backend/fsl/rack.py`, `POST /api/learn/rack`). Inputs are a topology, up to two accelerator types (including the Learn-mode chip, converted using its power, node, area and temperature), a workload, and on/off routing. Outputs are tokens/s, tokens per kWh, energy cost per million tokens, power split into accelerators, hosts, network and cooling, host-tax %, cooling type and racks, and per-model time per token with link-wait share.
- **Calibration.** Host, network, link and cooling numbers come from a sourced fact sheet: DGX H100 at 10.2 kW maximum, NVL72 at 120–132 kW, PCIe Gen5 switches at about 49 W, ConnectX-7 at about 25 W, Uptime 2025 PUE, and Llama 3.1 shapes. The model lands at about 62 kW for 8 × DGX H100, about 100 kW average for NVL72, and about 12 kW for 64 RNGD in one node, all within published ranges.
- **Honest limits.** I/ONX does not publish fabric bandwidth, topology or latency, so the PCIe fabric is a Gen5 assumption. Its benchmark reports no power and no traffic between vendors. Routing between chips gives only a small gain for the chips modelled, and the page says so rather than overselling it.
- **Catalogue.** A new "System & rack" layer covers scale-up domains, scale-out networks, cutting the host tax, and heterogeneous orchestration. Each links to the rack page.
- **Tutor.** The rack configuration and a trimmed result are sent as screen context, with guidance to normalise by work (tokens per kWh) and to label vendor claims.

