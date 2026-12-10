# Future Silicon Lab

A local-first, educational workbench for exploring hypothetical 2D and 3D chip stacks: heat, power delivery, interconnect, mechanical stress, reliability, and yield & cost. This is the Phase 1 slice of `future_silicon_lab_spec.md`. The critique, sizing and build decisions are in [docs/SPEC_REVIEW.md](docs/SPEC_REVIEW.md).

```bash
./lab          # builds the UI if needed and serves everything at http://127.0.0.1:8765
./lab dev      # backend + Vite hot reload at http://localhost:5173
./lab test     # analytical benchmarks + API tests
```

Requires `uv` and Node 20+. Data is stored in `~/.future-silicon-lab/lab.sqlite`; set `FSL_DATA_DIR` to use a different location.

## New here? Start in Learn mode

The app opens in **🎓 Learn** mode, a guided course written for software engineers who are curious about hardware. It has eight short lessons, each with a story, a few plain-language controls, a live 3D chip and a challenge that the real simulator checks:

1. **What's actually inside a chip?** Click around the 3D package.
2. **Where does the heat go?** Heat flow explained as latency through a chain of hops.
3. **Why stack chips at all?** Hybrid bonding versus solder bumps, measured as energy per bit.
4. **The catch: heat piles up.** Eight chips sharing one exit.
5. **Power has to climb the stack.** IR drop and power vias.
6. **Things bend when they heat up.** Warpage, stress and glass-core boards.
7. **Can we afford it?** Yield, known-good-die testing and cost.
8. **Final challenge.** Design a 6-chip stack that passes thermal, power, mechanical, reliability and cost reviews, then open it in the Lab.

The controls (chips, cooler, paste, lid, bonding, power vias, board, process maturity, testing) are translated into a full design and solved with the same physics as the Lab, on a coarser, faster grid. Results are shown as everyday comparisons such as boiling water, human hairs and years of life, plus a "where the heat gets stuck" chart. Underlined terms show a definition on hover, and **📖 Glossary** lists them all. The assistant becomes a **tutor**: it knows the lesson, the challenge and your settings, and can explain things for someone *new to hardware* (software analogies) or *an engineer*. Progress is saved in the browser.

Switch to **🔬 Lab** for the full workbench. Its results now open with an *At a glance* strip, with engineering detail folded away.

## What you can do in the Lab

- **Design** a layer stack in the left panel: dies, BEOL, bonds, TIM, lid, substrate. Each layer has a material, thickness, uniform power, rectangular heat sources and material regions. Cooling boundaries, mesh and solver settings are on the second tab. The design is validated and autosaved as you edit.
- **See the chip** in a realistic 3D package view:
  - an engraved nickel lid, grey TIM paste and solder-mask substrate with BGA balls and decoupling capacitors
  - microbumps in translucent underfill, copper hybrid-bond pad fields and iridescent BEOL wiring
  - silicon dies with procedural die-shot floorplans, where your heat sources appear as named functional blocks
  - copper TSVs, visible with x-ray or the cutaway slice
  - click any part for a **"What is this?"** card that explains what it does, why it matters and its live numbers
  - overlays: temperature, heat flow, supply-voltage drop and stress
- **Run** a simulation. It runs in its own process, so you can cancel it and a crash can't take down the server.
- **Process** tab: technology assumptions such as Vdd, PDN resistance, TSV and bond pitch, stress-free temperature, defect density, wafer cost and known-good-die testing.
- **Results** open with a six-card **engineering scorecard**. Each card has a status, a plain-language headline and expandable metrics, a "what's going on" explanation and the model's assumptions:
  - 🌡 thermal
  - ⚡ power delivery: IR drop through package, bumps, stacked power TSVs and the on-die grid, plus electromigration limits
  - 🔗 interconnect: link capacity from bond pitch, and energy per bit versus the same logic in 2D
  - 🧱 mechanical: laminate-theory warpage and per-layer stress from CTE mismatch
  - ⏳ reliability: Arrhenius ageing, temperature-derated electromigration, Coffin–Manson bump fatigue
  - 💲 yield & cost: negative-binomial die yield, bond yield, known-good-die testing and the reticle limit
- **Thermal detail** follows:
  - peak temperature, rise and thermal resistance
  - a material-range envelope
  - energy balance and linear-solver residual
  - a mesh-convergence estimate
  - the layer-by-layer temperature budget through the hotspot column
  - warnings and applicability limits
  - provenance: input hash, result fingerprint, material versions and environment
- **Notebook** keeps every run as an immutable snapshot. Select 2–6 runs to compare side by side. *Reproduce* re-runs from the snapshot and verifies the fingerprint; *Re-run w/ latest materials* shows the effect of library updates. Export to JSON or CSV.
- **Experiments** are one-click sweeps covering the spec's experiments 1–3: stack height (2/4/8/12 layers), heat-spreader material substitution, bond-interface variations and cooling configurations. Each charts peak temperature with an uncertainty envelope, plus any other dimension you pick: droop, energy per bit, warpage, stress, lifetime, yield or cost.
- **Materials** is a versioned library with nominal/low/high conductivity (anisotropic), temperature models, validity ranges, maturity labels and provenance. Edits create new versions and never overwrite. Agent proposals land in a review queue. An impact view lists the runs that used older versions and offers re-runs.
- **Assistant** (the ✦ Ask button, on every screen, or ⌘J) opens a side chat that knows what you are looking at: tab, design, run, selected layer, scorecard card and overlay. It explains, compares and *proposes* what-if runs, which you approve before they execute. Click the model pill to choose who answers. If Claude Code is installed it is the default (Sonnet); the first time you ask, the drawer asks once for consent to send design data to Anthropic, or lets you use the offline analyst instead. If a model can't sign in (for example an expired login), the answer falls back to the built-in analyst and says how to re-authenticate. The lab detects these on your machine:
  - **Claude Code**: your default model, Sonnet, Opus or Haiku
  - **Codex**: models from `codex debug models`
  - **Ollama** and **LM Studio**, if running
  - a custom OpenAI-compatible endpoint
  - the built-in offline analyst (the default)

  CLI agents run headless with every built-in tool disabled (no shell, no file access; Codex in a read-only sandbox). They reach the lab only through a stdio MCP server (`fsl/mcp_server.py`) that forwards to the same audited tools. Cloud providers require explicit consent. Every tool call is audit-logged.
- **Verification** re-runs the six analytical benchmarks (five thermal, plus laminate curvature versus Timoshenko's bimetal solution) and shows the solver capability manifest and the agent audit log.

## Architecture

```
frontend/  React + TypeScript + Three.js (Vite)
backend/fsl/
  schema.py        canonical design schema fsl.design/1 (pydantic, units in names)
  solver/          finite-volume steady conduction, AMG-preconditioned CG, Picard for k(T)
  runner.py        nominal + convergence + uncertainty solves → result, fingerprint
  dimensions.py    power delivery, interconnect, mechanical, reliability, yield & cost
  validation.py    analytical benchmarks (verification, not validation)
  jobs.py          one process per run: cancel, isolate failures, stream logs
  store.py         SQLite: versioned materials, designs, immutable runs, audit log
  templates.py     starter designs and experiment generators
  assistant.py     tools + offline analyst + OpenAI-compatible adapter + CLI-agent sessions
  providers.py     detect Claude Code / Codex / Ollama / LM Studio; run CLI agents headless
  mcp_server.py    stdio MCP bridge exposing the lab tools to CLI agents
  api.py           FastAPI; also serves the built UI
```

## Physics and limits

The solver handles steady heat conduction, \(-\nabla\cdot(k\nabla T) = q'''\), with orthotropic k(T) and convection, fixed-temperature or adiabatic top and bottom faces. Side walls are adiabatic. All layers share one footprint, and geometry is rectilinear. Interfaces have no contact resistance unless you model them as thin layers. All results are labelled *educational approximation*. The solver is verified against analytical solutions, but neither it nor the effective-medium material data is validated against hardware. Every result shows its applicable limitations.

The non-thermal dimensions are first-order screening models built on the thermal result. They cover DC IR drop only (no di/dt), classical laminate theory (no edge effects or plasticity), Arrhenius/Black/Coffin–Manson scaling relative to a reference, and simple yield and cost arithmetic. They are meant to show the *direction and size* of trade-offs, not to sign off a design. Every dimension lists its assumptions.

OpenWorker is not used. Its API and licence were unconfirmed (see the spec review), so the assistant sits behind its own small provider interface.
