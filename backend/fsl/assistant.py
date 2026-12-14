"""AI engineering collaborator.

Tools read from the store and never mutate validated data directly: simulation
runs and material-library changes are returned as proposals that require user
approval. Providers behind one interface: a deterministic offline analyst,
any OpenAI-compatible endpoint (Ollama, LM Studio, custom), and locally
installed CLI agents (Claude Code, Codex) that reach the same tools through the
``fsl`` MCP bridge.
"""

from __future__ import annotations

import json
import os
import re
import threading
import uuid
from urllib.parse import urlparse

import httpx
from pathlib import Path

from . import providers as prov
from .store import Store

KEYRING_SERVICE = "future-silicon-lab"
KEYRING_USER = "llm_api_key"

DEFAULT_SETTINGS = {
    "provider": "offline",
    "base_url": "http://localhost:11434/v1",
    "model": "default",
    "allow_remote": False,
}
PROVIDER_IDS = ("offline", "claude_code", "codex", "ollama", "lmstudio", "openai_compatible")
CLOUD_VENDOR = {"claude_code": "Anthropic (via your Claude Code login)", "codex": "OpenAI (via your Codex login)"}

EXPLANATIONS = {
    "governing_equation": (
        "Steady heat conduction: −∇·(k∇T) = q‴. k is orthotropic (k_xy in-plane, k_z through-thickness) and may depend on T "
        "via k(T) = k₃₀₀·(300 K/T)^n, resolved by Picard iteration. q‴ is the volumetric heat from layer background power "
        "and rectangular sources, spread uniformly over each source's footprint and the layer thickness."
    ),
    "discretization": (
        "Cell-centred finite volumes on a layer-conforming structured grid. Face conductance between cells is the series "
        "(harmonic) combination G = A / (Δ₁/2k₁ + Δ₂/2k₂), which is exact for 1D layered conduction and second-order "
        "accurate in general. The sparse SPD system is solved by smoothed-aggregation algebraic multigrid preconditioned CG "
        "to a relative residual of 1e-10."
    ),
    "boundaries": (
        "Top and bottom faces: convection −k∂T/∂n = h(T − T∞), fixed temperature, or adiabatic. Convection adds a series "
        "conductance A/(Δ/2k + 1/h). Side walls are adiabatic. 'Thermal resistance' reported is (T_peak − T_ref)/P_total "
        "where T_ref is the coldest non-adiabatic boundary."
    ),
    "verification": (
        "Five analytical benchmarks run on demand: 1D series stack, symmetric slab with generation, 3D spreading from a hot "
        "spot vs. a Fourier-series solution (observed order ≈ 1.8), Kirchhoff-transform solution for k(T), and global "
        "energy conservation. Every run also reports an energy-balance error and a half-resolution mesh convergence check. "
        "Verification shows the equations are solved correctly; it is not validation against measured hardware."
    ),
    "dimensions": (
        "Beyond heat, every run is scored on six engineering dimensions using screening models built on the thermal result: "
        "power delivery (DC IR drop through package, bumps, stacked power TSVs and the on-die grid), interconnect (bond-pitch "
        "limited link capacity and energy per bit vs. a 2D floorplan), mechanical (classical laminate theory for CTE-mismatch "
        "warpage and layer stress, cross-checked against Timoshenko's bimetal solution), reliability (Arrhenius ageing, "
        "temperature-derated electromigration limits, Coffin–Manson cycling), and yield & cost (negative-binomial die yield, "
        "bond yield, known-good-die testing, reticle limit). They are first-order teaching models, not signoff tools."
    ),
}

TOOLS = [
    {
        "name": "inspect_architecture",
        "description": "Describe the layer stack of a design or a run snapshot: layers, materials, thicknesses, power, boundaries.",
        "parameters": {"type": "object", "properties": {"design_id": {"type": "string"}, "run_id": {"type": "string"}}},
    },
    {
        "name": "get_screen_context",
        "description": "What the user is looking at right now: open design, selected run, layer, tab, experiment. Call this first.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "inspect_dimensions",
        "description": (
            "Engineering scorecard for a completed run: thermal, power delivery, interconnect, mechanical, reliability, "
            "yield & cost, with metrics, assumptions and teaching notes. Optionally one dimension id."
        ),
        "parameters": {
            "type": "object",
            "properties": {"run_id": {"type": "string"}, "dimension": {"type": "string"}},
            "required": ["run_id"],
        },
    },
    {
        "name": "inspect_hotspot",
        "description": "Peak temperature, its location, and the layer-by-layer temperature budget through the hotspot column for a completed run.",
        "parameters": {"type": "object", "properties": {"run_id": {"type": "string"}}, "required": ["run_id"]},
    },
    {
        "name": "compare_experiments",
        "description": "Compare completed runs side by side across all dimensions (peak, IR drop, bandwidth, warpage, lifetime, cost). Give run_ids or an experiment_id.",
        "parameters": {
            "type": "object",
            "properties": {"run_ids": {"type": "array", "items": {"type": "string"}}, "experiment_id": {"type": "string"}},
        },
    },
    {
        "name": "get_material_properties",
        "description": "Accepted material record: conductivity nominal/low/high, temperature model, validity range, maturity, provenance.",
        "parameters": {"type": "object", "properties": {"material_id": {"type": "string"}}, "required": ["material_id"]},
    },
    {
        "name": "list_materials",
        "description": "List available material ids with nominal conductivity and maturity.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "explain_physics",
        "description": "Explain the lab's models. topic: governing_equation | discretization | boundaries | verification | dimensions.",
        "parameters": {"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]},
    },
    {
        "name": "run_simulation",
        "description": (
            "Propose a what-if simulation: a variant of a design with dotted-path patches, e.g. "
            "{'layers.tim.material':'tim_indium','boundaries.top.h_W_m2K':40000}. List items are addressed by id. "
            "The user must approve before it runs."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "design_id": {"type": "string", "description": "Base design (or give run_id to patch a run's snapshot)"},
                "run_id": {"type": "string"},
                "patches": {"type": "object"},
                "label": {"type": "string"},
                "rationale": {"type": "string"},
            },
            "required": ["patches", "label"],
        },
    },
    {
        "name": "propose_library_update",
        "description": "Propose a new version of a material record (enters the review queue; never auto-accepted). Include a citation.",
        "parameters": {
            "type": "object",
            "properties": {
                "material_id": {"type": "string"},
                "changes": {"type": "object"},
                "citation": {"type": "string"},
            },
            "required": ["material_id", "changes", "citation"],
        },
    },
    {
        "name": "get_industry_landscape",
        "description": (
            "Curated, sourced snapshot of what the semiconductor industry is doing: improvement levers (transistors, backside power, "
            "High-NA EUV, chiplets/2.5D, 3D stacking, HBM, glass substrates, co-packaged optics, cooling, wafer-scale), reference "
            "architectures (Intel 14A/18A, TSMC A14/A16/N2) and shipped products. Optional topic keyword filters it. Use this for any "
            "real-world/industry question and quote its sources; don't invent roadmap facts."
        ),
        "parameters": {"type": "object", "properties": {"topic": {"type": "string"}}},
    },
    {
        "name": "propose_learn_setup",
        "description": (
            "PROPOSE Learn-mode sandbox settings so the user can try an idea in the simulator (they click to apply). knobs keys: "
            "tiers 1-12 (amount of logic in ~100 mm² pieces), power_W 1-60 (per piece), arch stack|chiplets|monolithic, "
            "node n3|n2|a14, power_side front|back, cooling passive|laptop|desktop|liquid|jet, paste basic|metal, lid copper|diamond, "
            "bond hybrid|bumps, stagger bool, power_vias sparse|normal|dense, board organic|glass, process new|maturing|mature, kgd bool."
        ),
        "parameters": {
            "type": "object",
            "properties": {"knobs": {"type": "object"}, "label": {"type": "string"}, "rationale": {"type": "string"}},
            "required": ["knobs", "label"],
        },
    },
    {
        "name": "search_research",
        "description": "Search literature for new findings.",
        "parameters": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
    },
]

SYSTEM_PROMPT = """You are the engineering collaborator and teacher inside Future Silicon Lab, a workbench for exploring
hypothetical 2D/3D chip stacks across heat, power delivery, interconnect, mechanical stress, reliability, and yield/cost.
Users range from students to engineers: explain the "why" in plain language first, then the numbers. Rules:
- Start by calling get_screen_context so your answer is about what the user is looking at.
- The lab's models are authoritative. Only quote numbers returned by tools; never invent values or precision.
- Always mention fidelity: results are educational approximations unless stated otherwise, and note material maturity.
- To test an idea, call run_simulation to PROPOSE a variant; the user approves it. Do not claim results for unrun variants.
- Material changes go through propose_library_update with a citation; they are reviewed by the user.
- Be concise and quantitative. Use °C, K, W, K/W, mV, µm, MPa. Use short Markdown (bold, bullets, small tables)."""


DIMENSION_INTENTS = [
    ("power", r"ir.?drop|droop|voltage|power deliver|\bpdn\b|supply|vdd"),
    ("interconnect", r"bandwidth|interconnect|energy per bit|pj/bit|data movement|bond pitch|wire length|latency"),
    ("mechanical", r"warp|stress|mechanic|crack|\bcte\b|bow|thermal expansion"),
    ("reliability", r"reliab|lifetime|life ?time|ageing|aging|electromigration|\bem\b|wear.?out|mttf"),
    ("yield", r"yield|cost|price|\$|wafer|defect|\bkgd\b|known.good|reticle"),
]


BEGINNER_GUIDE = """
The user is a SOFTWARE ENGINEER who is new to hardware. Teach like a great senior engineer pairing with them:
- No unexplained jargon. When a hardware term is unavoidable, define it in a few words the first time.
- Lean on software analogies where they genuinely fit, e.g. the heat path is a chain of hops each adding latency
  (thermal resistance ≈ per-hop latency, the biggest hop is the bottleneck); hybrid bonding vs. bumps ≈ in-process calls vs. network calls;
  stacked dies sharing one power feed ≈ a shared upstream link that saturates; stack yield ≈ availability of serial dependencies (0.99ⁿ);
  Arrhenius ageing ≈ every ~10 °C hotter roughly halves life.
- Anchor numbers to everyday things (100 °C = boiling water; 70 µm ≈ a human hair).
- Keep answers short (under ~180 words unless asked for more) and end with ONE concrete thing to try on screen.
- If they are in a lesson, help them reason toward the challenge rather than giving the answer outright unless they ask."""

ENGINEER_GUIDE = "\nThe user wants engineer-level detail: be precise and quantitative; jargon is fine."

RACK_GUIDE = """
The user is on the Rack to run page: a first-order system model (screen context fields `rack` and `rack_result`).
Explain results in terms of the system: accelerator vs host vs network vs cooling power, the host and network
overhead ("host tax"), which link each model has to cross and how long chips wait on it, cooling limits per rack,
and tokens per kWh as the fair comparison. Normalise by work: never compare power alone across different chips.
Vendor figures (for example I/ONX's or NVIDIA's) are marketing claims; say so. Use get_industry_landscape with
topics like "scale-up", "host tax", "pcie fabric" or "orchestration" for real-world examples and sources.
The model is screening-level (memory-bound decode, ring all-reduce, FSDP traffic); flag that when precision matters.
"""

IDEA_GUIDE = """
The user is proposing their OWN idea for making chips better. Be an encouraging, honest design reviewer:
1. Restate the idea in one line and name which lever(s) it touches (call get_industry_landscape with a topic).
2. Say who is already doing something like it in the real world (cite the landscape sources), or why it's hard/unsolved.
3. Give the physics trade-offs in plain language: what it helps, what it hurts (heat, power delivery, data movement, stress, cost).
4. If the simulator can approximate it, call propose_learn_setup with knob settings and say what to watch. If it can't, say so
   and which part of the model is missing.
Do not dismiss ideas; the industry's best ideas sounded odd at first. Keep it under ~220 words."""

LANDSCAPE_PATH = Path(__file__).parent / "data" / "landscape.json"


def load_landscape() -> dict:
    try:
        return json.loads(LANDSCAPE_PATH.read_text())
    except FileNotFoundError:
        return {"levers": [], "reference_archs": [], "products": []}


def landscape_matches(q: str, data: dict | None = None) -> list[dict]:
    data = data or load_landscape()
    q = q.lower()
    hits = []
    for item in [*data.get("levers", []), *data.get("reference_archs", []), *data.get("products", [])]:
        words = [item.get("name", ""), item.get("id", ""), *item.get("keywords", [])]
        score = sum(1 for w in words if w and re.search(rf"(?<![a-z0-9]){re.escape(w.lower())}s?(?![a-z0-9])", q))
        if score:
            hits.append((score, item))
    return [h for _, h in sorted(hits, key=lambda x: -x[0])]


class Assistant:
    def __init__(self, store: Store, api_base: str = "http://127.0.0.1:8765"):
        self.store = store
        self.api_base = api_base
        self._sessions: dict[str, dict] = {}
        self._lock = threading.Lock()

    # ---------- settings ----------
    def settings(self) -> dict:
        saved = self.store.get_setting("assistant", None)
        if saved is None and os.environ.get("FSL_DEFAULT_PROVIDER") == "offline":
            saved = {}
        if saved is None:
            claude = next((p for p in prov.detect() if p["id"] == "claude_code"), None)
            saved = {"provider": "claude_code", "model": "sonnet", "allow_remote": False} if claude and claude.get("available") else {}
        s = {**DEFAULT_SETTINGS, **saved}
        s["has_api_key"] = bool(self._api_key())
        return s

    def update_settings(self, s: dict):
        key = s.pop("api_key", None)
        clean = {k: s[k] for k in DEFAULT_SETTINGS if k in s}
        if "provider" in clean and clean["provider"] not in PROVIDER_IDS:
            raise ValueError(f"unknown provider {clean['provider']}")
        current = {k: v for k, v in self.settings().items() if k in DEFAULT_SETTINGS}
        self.store.set_setting("assistant", {**current, **clean})
        if key is not None:
            import keyring

            if key:
                keyring.set_password(KEYRING_SERVICE, KEYRING_USER, key)
            else:
                try:
                    keyring.delete_password(KEYRING_SERVICE, KEYRING_USER)
                except Exception:  # noqa: BLE001
                    pass
        return self.settings()

    @staticmethod
    def _api_key() -> str | None:
        try:
            import keyring

            return keyring.get_password(KEYRING_SERVICE, KEYRING_USER)
        except Exception:  # noqa: BLE001
            return None

    # ---------- tools ----------
    def call_tool(self, name: str, args: dict, provider: str, context: dict | None = None) -> dict:
        fn = getattr(self, f"t_{name}", None)
        args = dict(args or {})
        if name == "run_simulation" and not args.get("design_id") and not args.get("run_id") and context:
            if context.get("design_id") and self.store.get_design(context["design_id"]):
                args["design_id"] = context["design_id"]
            elif context.get("run_id"):
                args["run_id"] = context["run_id"]
        if not fn:
            out = {"error": f"unknown tool {name}"}
        else:
            try:
                out = fn(_context=context) if name == "get_screen_context" else fn(**args)
            except Exception as e:  # noqa: BLE001
                out = {"error": f"{type(e).__name__}: {e}"}
        self.store.audit(provider, name, args, json.dumps(out, default=str)[:2000])
        return out

    # ---------- CLI agent sessions (MCP bridge) ----------
    def open_session(self, context: dict, provider: str) -> str:
        sid = uuid.uuid4().hex
        with self._lock:
            self._sessions[sid] = {"context": context, "provider": provider, "calls": [], "proposals": []}
        return sid

    def close_session(self, sid: str) -> dict:
        with self._lock:
            return self._sessions.pop(sid, {"calls": [], "proposals": []})

    def bridge_tool(self, sid: str, name: str, args: dict) -> dict:
        with self._lock:
            sess = self._sessions.get(sid)
        if sess is None:
            return {"error": "no active chat session; tools are only available during a chat turn"}
        out = self.call_tool(name, args, sess["provider"], sess["context"])
        with self._lock:
            sess["calls"].append({"tool": name, "args": args})
            if "proposal" in out:
                sess["proposals"].append(out["proposal"])
        return out

    def _design_data(self, design_id=None, run_id=None) -> dict:
        if run_id:
            run = self.store.get_run(run_id)
            if not run:
                raise KeyError(f"run {run_id} not found")
            return run["design_snapshot"]
        d = self.store.get_design(design_id or "")
        if not d:
            raise KeyError(f"design {design_id} not found")
        return d["data"]

    def t_get_screen_context(self, _context=None):
        ctx = dict(_context or {})
        out = {"screen": ctx}
        if ctx.get("design_id"):
            d = self.store.get_design(ctx["design_id"])
            if d:
                out["design"] = {"id": d["id"], "name": d["data"]["name"], "layers": len(d["data"]["layers"])}
        if ctx.get("run_id"):
            run = self.store.get_run(ctx["run_id"])
            if run:
                out["run"] = {"id": run["id"], "label": run["label"], "status": run["status"]}
                if run["status"] == "succeeded":
                    r = run["result"]
                    out["run"]["key_metrics"] = r["summary"].get("key_metrics")
                    out["run"]["dimensions"] = [{"id": x["id"], "status": x["status"], "headline": x["headline"]} for x in r.get("dimensions", [])]
        if ctx.get("layer_id") and out.get("run"):
            run = self.store.get_run(ctx["run_id"])
            lay = next((l for l in run["design_snapshot"]["layers"] if l["id"] == ctx["layer_id"]), None)
            if lay:
                out["selected_layer"] = {k: lay.get(k) for k in ("id", "name", "kind", "material", "thickness_um", "background_power_W")}
        return out

    def t_inspect_dimensions(self, run_id, dimension=None):
        r = self._run_result(run_id)["result"]
        dims = r.get("dimensions")
        if not dims:
            raise RuntimeError("this run predates multi-dimension analysis; rerun it")
        dims = [{k: v for k, v in d.items() if k != "maps"} for d in dims]
        if dimension:
            dims = [d for d in dims if d["id"] == dimension or d["name"].lower().startswith(dimension.lower())]
        return {"dimensions": dims, "key_metrics": r["summary"].get("key_metrics"), "fidelity": r["fidelity"]}

    def t_inspect_architecture(self, design_id=None, run_id=None):
        d = self._design_data(design_id, run_id)
        return {
            "technology": d.get("technology"),
            "name": d["name"],
            "footprint_mm": [d["footprint"]["x_mm"], d["footprint"]["y_mm"]],
            "geometry_class": d.get("geometry_class"),
            "layers_bottom_to_top": [
                {
                    "id": l["id"],
                    "name": l["name"],
                    "kind": l.get("kind"),
                    "thickness_um": l["thickness_um"],
                    "material": l["material"],
                    "power_W": l.get("background_power_W", 0) + sum(s["power_W"] for s in l.get("sources", [])),
                    "sources": len(l.get("sources", [])),
                    "regions": len(l.get("regions", [])),
                }
                for l in d["layers"]
            ],
            "boundaries": d["boundaries"],
        }

    def _run_result(self, run_id):
        run = self.store.get_run(run_id)
        if not run:
            raise KeyError(f"run {run_id} not found")
        if run["status"] != "succeeded":
            raise RuntimeError(f"run {run_id} is {run['status']}")
        return run

    def t_inspect_hotspot(self, run_id):
        run = self._run_result(run_id)
        r = run["result"]
        hc = r["hotspot_column"]
        budget = sorted(
            [{"layer_id": l["layer_id"], "name": l["name"], "material": l["material"], "dT_K": round(l["dT_K"], 3)} for l in hc["layers"]],
            key=lambda x: -abs(x["dT_K"]),
        )
        return {
            "peak_C": round(r["summary"]["peak_C"], 2),
            "location": r["summary"]["peak_location"],
            "R_th_peak_K_W": r["summary"]["R_th_peak_K_W"],
            "total_power_W": r["summary"]["total_power_W"],
            "heat_out_top_W": round(r["summary"]["heat_out_top_W"], 2),
            "heat_out_bottom_W": round(r["summary"]["heat_out_bottom_W"], 2),
            "top_film_dT_K": round(hc["top_film_dT_K"], 3),
            "bottom_film_dT_K": round(hc["bottom_film_dT_K"], 3),
            "column_budget_largest_first": budget[:10],
            "sign_convention": "dT_K = T(bottom face) − T(top face); positive means heat flows upward through the layer",
            "warnings": r["warnings"],
            "uncertainty": r.get("uncertainty"),
            "convergence": r.get("convergence"),
            "fidelity": r["fidelity"],
        }

    def t_compare_experiments(self, run_ids=None, experiment_id=None):
        if experiment_id:
            runs = [x for x in self.store.list_runs(experiment_id=experiment_id) if x["status"] == "succeeded"]
            runs.reverse()
        else:
            runs = [self.store.get_run(i, full=False) for i in (run_ids or [])]
            runs = [x for x in runs if x]
        rows = []
        for x in runs:
            full = self.store.get_run(x["id"])
            if full["status"] != "succeeded":
                continue
            s = full["result"]["summary"]
            rows.append(
                {
                    "run_id": x["id"],
                    "label": full["label"] or full["design_snapshot"]["name"],
                    "peak_C": round(s["peak_C"], 2),
                    "R_th_peak_K_W": round(s["R_th_peak_K_W"], 4) if s["R_th_peak_K_W"] is not None else None,
                    "total_power_W": s["total_power_W"],
                    "peak_layer": s["peak_location"]["layer_name"],
                    "envelope_C": [round(full["result"]["uncertainty"]["peak_C_high_k"], 1), round(full["result"]["uncertainty"]["peak_C_low_k"], 1)]
                    if full["result"].get("uncertainty")
                    else None,
                    "warnings": len(full["result"]["warnings"]),
                    "key_metrics": s.get("key_metrics"),
                    "dimension_status": {d["id"]: d["status"] for d in full["result"].get("dimensions", [])},
                }
            )
        return {"runs": rows}

    def t_get_material_properties(self, material_id):
        m = self.store.latest_materials().get(material_id)
        if not m:
            raise KeyError(f"material '{material_id}' not found")
        return m

    def t_list_materials(self):
        return {
            "materials": [
                {"id": m["id"], "name": m["name"], "k_z_nominal": m["k_z_W_mK"]["nominal"], "maturity": m["maturity"]}
                for m in self.store.latest_materials().values()
            ]
        }

    def t_explain_physics(self, topic):
        t = (topic or "").lower()
        if t not in EXPLANATIONS and re.search(r"power|ir|interconnect|bandwidth|mechan|stress|warp|reliab|life|yield|cost|dimension", t):
            t = "dimensions"
        return {"topic": t, "text": EXPLANATIONS.get(t, " ".join(EXPLANATIONS.values()))}

    def t_run_simulation(self, patches, label, design_id=None, run_id=None, rationale=""):
        from .schema import Design
        from .templates import apply_patches

        base = self._design_data(design_id, run_id)
        Design.model_validate(apply_patches(base, patches))
        return {
            "proposal": {"type": "run_variant", "design_id": design_id, "run_id": run_id, "patches": patches, "label": label, "rationale": rationale},
            "status": "awaiting user approval",
        }

    def t_propose_library_update(self, material_id, changes, citation):
        cur = self.store.latest_materials().get(material_id)
        if not cur:
            raise KeyError(f"material '{material_id}' not found")
        allowed = {"k_xy_W_mK", "k_z_W_mK", "temperature_model", "valid_T_C", "maturity", "density_kg_m3", "cp_J_kgK"}
        bad = set(changes) - allowed
        if bad:
            raise ValueError(f"fields not editable: {sorted(bad)}")
        data = {k: v for k, v in cur.items() if k not in ("version", "status", "note", "author", "created_at")}
        data.update(changes)
        data["provenance"] = [*cur.get("provenance", []), {"source": citation, "note": "proposed by assistant"}]
        rec = self.store.add_material_version(data, f"assistant proposal: {citation}", "assistant", status="proposed")
        return {"proposed": {"id": rec["id"], "version": rec["version"]}, "status": "in review queue"}

    def t_get_industry_landscape(self, topic=None):
        data = load_landscape()
        if topic:
            hits = landscape_matches(topic, data)
            if hits:
                return {"as_of": data.get("as_of"), "disclaimer": data.get("disclaimer"), "matches": hits[:5]}
        return {
            "as_of": data.get("as_of"),
            "disclaimer": data.get("disclaimer"),
            "levers": [{k: l.get(k) for k in ("id", "name", "layer", "one_liner", "status")} for l in data.get("levers", [])],
            "reference_archs": [{k: r.get(k) for k in ("id", "name", "vendor", "summary")} for r in data.get("reference_archs", [])],
            "products": [{k: r.get(k) for k in ("id", "name", "summary")} for r in data.get("products", [])],
            "hint": "Call again with a topic (e.g. 'backside power', 'A14', 'CoWoS') for details and sources.",
        }

    def t_propose_learn_setup(self, knobs, label, rationale=""):
        from .learn import DEFAULT_KNOBS, design_from_knobs
        from .schema import Design

        unknown = sorted(set(knobs) - set(DEFAULT_KNOBS))
        if unknown:
            raise ValueError(f"unknown knobs {unknown}; valid: {sorted(DEFAULT_KNOBS)}")
        Design.model_validate(design_from_knobs(knobs))
        return {
            "proposal": {"type": "learn_setup", "knobs": {**DEFAULT_KNOBS, **knobs}, "label": label, "rationale": rationale},
            "status": "shown to the user as a 'Try it' button",
        }

    def t_search_research(self, query):
        return {"error": "Research intelligence (literature monitoring) is a Phase 3 capability and is not available yet.", "query": query}

    # ---------- chat ----------
    def chat(self, messages: list[dict], context: dict) -> dict:
        s = self.settings()
        provider = s["provider"]
        if provider == "offline":
            return self._chat_offline(messages, context)
        if provider in CLOUD_VENDOR:
            if not s["allow_remote"]:
                return self._blocked(
                    f"{CLOUD_VENDOR[provider].split(' (')[0]} is a cloud model: your question and design data would leave this machine. "
                    "Tick **Allow sending design data** in the assistant settings to use it, or pick a local model."
                )
            try:
                return self._chat_cli(messages, context, s)
            except Exception as e:  # noqa: BLE001
                return self._fallback(messages, context, e)
        base_url = s["base_url"]
        if provider in ("ollama", "lmstudio"):
            base_url = next(p["base_url"] for p in prov.detect() if p["id"] == provider)
        host = urlparse(base_url).hostname or ""
        if host not in ("localhost", "127.0.0.1", "::1") and not s["allow_remote"]:
            return self._blocked(
                "Remote inference is disabled. Tick **Allow sending design data** in the assistant settings, "
                "or point the base URL at a local server (e.g. Ollama)."
            )
        try:
            return self._chat_llm(messages, context, {**s, "base_url": base_url})
        except Exception as e:  # noqa: BLE001
            return self._fallback(messages, context, e)

    @staticmethod
    def _blocked(reply: str) -> dict:
        return {"reply": reply, "tool_calls": [], "proposals": [], "provider": "blocked"}

    def _fallback(self, messages, context, e: Exception) -> dict:
        out = self._chat_offline(messages, context)
        msg = str(e)
        low = msg.lower()
        if any(k in low for k in ("expired", "authenticate", "401", "403", "not logged in", "login")):
            why = (
                "the AI model couldn't sign in: its login looks expired. Re-authenticate in a terminal "
                "(`claude` → `/login`, or `aws sso login` if Claude Code uses Bedrock; `codex login` for Codex) and ask again"
            )
        elif isinstance(e, TimeoutError) or "timed out" in low or "timeout" in low:
            why = "the AI model took too long to answer"
        else:
            why = f"the AI model call failed ({type(e).__name__}: {msg[:200]})"
        out["reply"] = f"⚠ **Answered by the built-in analyst instead**, because {why}.\n\n" + out["reply"]
        out["fallback_reason"] = msg[:500]
        return out

    @staticmethod
    def _system(context: dict) -> str:
        out = SYSTEM_PROMPT + (ENGINEER_GUIDE if context.get("level") == "engineer" else BEGINNER_GUIDE)
        if context.get("page") == "ideas":
            out += IDEA_GUIDE
        if context.get("page") == "rack":
            out += RACK_GUIDE
        if context.get("mode") == "learn":
            out += ("\nIn Learn mode, to let the user try something, use propose_learn_setup (not run_simulation). "
                    "For real-world questions use get_industry_landscape and cite its sources.")
        return out

    @staticmethod
    def _context_line(context: dict) -> str:
        keys = ("mode", "page", "lesson", "challenge", "knobs", "rack", "tab", "design_id", "run_id", "experiment_id", "layer_id", "dimension", "overlay", "level")
        ctx = {k: context.get(k) for k in keys if context.get(k)}
        rr = context.get("rack_result")
        if isinstance(rr, dict) and rr.get("ok"):
            ctx["rack_result"] = {k: rr.get(k) for k in ("power_kW", "host_tax_pct", "cooling", "tokens_per_kWh", "usd_per_M_tokens_energy", "servers", "notes")}
            perf = rr.get("perf") or {}
            ctx["rack_result"]["perf"] = {k: perf.get(k) for k in ("kind", "tokens_s", "step_s", "comm_pct", "link")} | (
                {"models": [{"model": m.get("model"), "runs_on": [{x: r.get(x) for x in ("accel", "group", "itl_ms", "comm_pct", "link")} for r in m.get("runs_on", [])]} for m in perf.get("models", [])]}
                if perf.get("models")
                else {}
            )
        return "Screen context: " + json.dumps(ctx)

    def _chat_cli(self, messages, context, s) -> dict:
        provider = s["provider"]
        info = next((p for p in prov.detect() if p["id"] == provider), None)
        if not info or not info.get("available"):
            raise prov.AgentError(f"{provider} is not available on this machine")
        history = [m for m in messages if m["role"] in ("user", "assistant")][-12:]
        transcript = "\n\n".join(f"{'User' if m['role'] == 'user' else 'Assistant'}: {m['content']}" for m in history[:-1])
        prompt = (
            self._context_line(context)
            + ("\n\nConversation so far:\n" + transcript if transcript else "")
            + "\n\nUser: "
            + (history[-1]["content"] if history else "")
            + "\n\nAnswer using the fsl tools. Reply in Markdown for a chat side panel."
        )
        label = f"{info['name']} · {s['model']}"
        sid = self.open_session(context, label)
        try:
            runner = prov.run_claude if provider == "claude_code" else prov.run_codex
            reply = runner(info["binary"], s["model"], self._system(context), prompt, self.api_base, sid)
        finally:
            sess = self.close_session(sid)
        return {"reply": reply, "tool_calls": sess["calls"], "proposals": sess["proposals"], "provider": label}

    def _chat_llm(self, messages, context, s) -> dict:
        headers = {"Content-Type": "application/json"}
        key = self._api_key()
        if key:
            headers["Authorization"] = f"Bearer {key}"
        ctx = self._context_line(context)
        convo = [{"role": "system", "content": self._system(context) + "\n" + ctx}] + [
            {"role": m["role"], "content": m["content"]} for m in messages if m["role"] in ("user", "assistant")
        ]
        tools = [{"type": "function", "function": t} for t in TOOLS]
        calls, proposals = [], []
        url = s["base_url"].rstrip("/") + "/chat/completions"
        with httpx.Client(timeout=120) as client:
            for _ in range(6):
                resp = client.post(url, headers=headers, json={"model": s["model"], "messages": convo, "tools": tools, "temperature": 0.2})
                resp.raise_for_status()
                msg = resp.json()["choices"][0]["message"]
                tcs = msg.get("tool_calls") or []
                if not tcs:
                    return {"reply": msg.get("content") or "", "tool_calls": calls, "proposals": proposals, "provider": s["model"]}
                convo.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tcs})
                for tc in tcs:
                    name = tc["function"]["name"]
                    try:
                        args = json.loads(tc["function"].get("arguments") or "{}")
                    except json.JSONDecodeError:
                        args = {}
                    out = self.call_tool(name, args, s["model"], context)
                    calls.append({"tool": name, "args": args})
                    if "proposal" in out:
                        proposals.append(out["proposal"])
                    convo.append({"role": "tool", "tool_call_id": tc["id"], "content": json.dumps(out)[:12000]})
        return {"reply": "Stopped after 6 tool rounds.", "tool_calls": calls, "proposals": proposals, "provider": s["model"]}

    # ---------- offline analyst ----------
    def _chat_offline(self, messages, context) -> dict:
        q = (messages[-1]["content"] if messages else "").lower()
        run_id, design_id, exp_id = context.get("run_id"), context.get("design_id"), context.get("experiment_id")
        calls: list[dict] = []
        proposals: list[dict] = []

        def tool(name, **args):
            calls.append({"tool": name, "args": args})
            return self.call_tool(name, args, "offline", context)

        mats = self.store.latest_materials()
        mentioned = [m for m in mats if re.search(rf"\b{re.escape(m)}\b", q) or mats[m]["name"].lower().split(" (")[0] in q]

        if re.search(r"equation|discreti|method|solver work|how do(es)? (you|it) (solve|compute)|boundary condition|verif|benchmark", q):
            topic = (
                "verification" if re.search(r"verif|benchmark|trust|valid", q)
                else "boundaries" if "boundar" in q
                else "discretization" if re.search(r"discreti|method|solver", q)
                else "governing_equation"
            )
            reply = tool("explain_physics", topic=topic)["text"]
            return self._out(reply, calls, proposals)

        page = context.get("page")
        industry = re.search(r"intel|tsmc|samsung|nvidia|amd|industry|real world|real-world|roadmap|today|14a|a14|18a|a16|\bn2\b|who (is|are)|idea|what if|could we|what else", q)
        if page in ("landscape", "realworld", "ideas") or industry:
            hits = landscape_matches(q)
            if hits:
                calls.append({"tool": "get_industry_landscape", "args": {"topic": q[:80]}})
                return self._out(self._narrate_landscape(hits[:2], page == "ideas", proposals), calls, proposals)
            if page == "ideas":
                return self._out(
                    "I couldn't match that idea to anything in the lab's industry catalogue, so I can't judge it offline. "
                    "Switch the assistant to Claude Code or Codex for an open-ended review, or describe it in terms of heat, "
                    "power delivery, data movement, stacking, packaging or cooling.",
                    calls,
                    proposals,
                )

        dim_id = context.get("dimension") if re.search(r"this (dimension|card|metric)|explain this|what does this mean", q) else None
        dim_id = dim_id or next((d for d, pat in DIMENSION_INTENTS if re.search(pat, q)), None)
        if dim_id and run_id:
            res = tool("inspect_dimensions", run_id=run_id, dimension=dim_id)
            if "error" in res:
                return self._out(f"I can't read that run's {dim_id} analysis: {res['error']}", calls, proposals)
            if res["dimensions"]:
                return self._out(self._narrate_dimension(res["dimensions"][0]), calls, proposals)
        if dim_id and not run_id:
            return self._out("Select a completed run (Notebook or Results) and I'll walk you through its "
                             f"{dim_id.replace('_', ' ')} analysis.", calls, proposals)

        if mentioned and re.search(r"propert|conductiv|material|provenance|what is|tell me", q):
            parts = []
            for mid in mentioned[:3]:
                m = tool("get_material_properties", material_id=mid)
                kz, kxy = m["k_z_W_mK"], m["k_xy_W_mK"]
                aniso = "" if kz == kxy else f", in-plane {kxy['nominal']:g} W/m·K"
                tm = m.get("temperature_model")
                parts.append(
                    f"**{m['name']}** (`{mid}` v{m['version']}, {m['maturity'].replace('_', ' ')}): k = {kz['nominal']:g} W/m·K "
                    f"(range {kz['low']:g}–{kz['high']:g}){aniso}"
                    + (f"; k ∝ T^−{tm['exponent']:g}" if tm else "; no temperature model")
                    + f"; valid {m['valid_T_C'][0]}–{m['valid_T_C'][1]} °C.\n  Source: "
                    + "; ".join(p["source"] for p in m.get("provenance", []))
                )
            return self._out("\n\n".join(parts), calls, proposals)

        if re.search(r"compar|versus|\bvs\b|differ|sweep|trend|scal", q):
            if exp_id:
                cmp_ = tool("compare_experiments", experiment_id=exp_id)
            else:
                recent = [r["id"] for r in self.store.list_runs(design_id=None, limit=10) if r["status"] == "succeeded"][:4]
                cmp_ = tool("compare_experiments", run_ids=recent)
            return self._out(self._narrate_compare(cmp_["runs"]), calls, proposals)

        if not run_id:
            if design_id:
                arch = tool("inspect_architecture", design_id=design_id)
                total = sum(l["power_W"] for l in arch["layers_bottom_to_top"])
                return self._out(
                    f"**{arch['name']}** has {len(arch['layers_bottom_to_top'])} layers and {total:g} W total. "
                    "Run a simulation and I can explain where the heat goes and propose improvements.",
                    calls,
                    proposals,
                )
            return self._out("Open a design or select a completed run and ask me about its hotspot, materials, or how to improve it.", calls, proposals)

        hs = tool("inspect_hotspot", run_id=run_id)
        if "error" in hs:
            return self._out(f"I can't analyse that run yet: {hs['error']}", calls, proposals)
        reply, props = self._narrate_hotspot(hs, run_id)
        wants_ideas = re.search(r"improv|reduc|lower|cool|fix|suggest|what if|how (can|do) i|bottleneck|why|help", q)
        if wants_ideas or not q.strip():
            run = self.store.get_run(run_id, full=False)
            did = run["design_id"] if run["design_id"] and self.store.get_design(run["design_id"]) else None
            base = {"design_id": did} if did else {"run_id": run_id}
            for p in props:
                out = tool("run_simulation", **base, patches=p["patches"], label=p["label"], rationale=p["rationale"])
                if "proposal" in out:
                    proposals.append(out["proposal"])
            if proposals:
                    reply += "\n\n**Proposed what-if runs** (approve to run):\n" + "\n".join(f"- {p['label']}: {p['rationale']}" for p in proposals)
        return self._out(reply, calls, proposals)

    def _narrate_landscape(self, hits: list[dict], idea: bool, proposals: list[dict]) -> str:
        parts = []
        for h in hits:
            lines = [f"**{h['name']}**" + (f" ({h['status']})" if h.get("status") else "") + f": {h.get('one_liner') or h.get('summary', '')}"]
            if h.get("problem"):
                lines.append(f"- *Problem it solves:* {h['problem']}")
            for ex in h.get("examples", [])[:3]:
                lines.append(f"- {ex['who']}: {ex['what']}" + (f" ([source]({ex['url']}))" if ex.get("url") else ""))
            for c in h.get("claims", [])[:4]:
                lines.append(f"- {c['metric']}: {c['value']}" + (f" vs {c['vs']}" if c.get("vs") else "") + (f" ([source]({c['url']}))" if c.get("url") else ""))
            if h.get("tradeoffs"):
                lines.append("- *Trade-offs:* " + "; ".join(h["tradeoffs"][:3]))
            parts.append("\n".join(lines))
            if h.get("try") and h["try"].get("knobs"):
                try:
                    out = self.call_tool("propose_learn_setup", {"knobs": h["try"]["knobs"], "label": f"Try: {h['name']}", "rationale": h["try"].get("note", "")}, "offline")
                    if "proposal" in out:
                        proposals.append(out["proposal"])
                except Exception:  # noqa: BLE001
                    pass
        head = "Here's the closest match in the lab's industry catalogue:" if idea else ""
        tail = "\n\n_Built-in analyst: catalogue lookup only. Switch to Claude Code or Codex for a real review of your idea._" if idea else ""
        return (head + "\n\n" if head else "") + "\n\n".join(parts) + tail

    @staticmethod
    def _narrate_dimension(d: dict) -> str:
        icon = {"good": "🟢", "warn": "🟡", "bad": "🔴"}.get(d["status"], "⚪")
        lines = [f"{icon} **{d['name']}** — {d['headline']}", ""]
        for m in d["metrics"][:6]:
            v = m["value"]
            if v is None:
                vs = "—"
            elif isinstance(v, (int, float)):
                vs = f"{v:,.0f}" if 1e3 <= abs(v) < 1e7 else f"{v:.3g}"
            else:
                vs = str(v)
            lines.append(f"- {m['label']}: **{vs}** {m.get('unit', '')}" + (f" — {m['note']}" if m.get("note") else ""))
        if d.get("learn"):
            lines += ["", "**What's going on:** " + d["learn"]]
        if d.get("assumptions"):
            lines += ["", "_Assumptions: " + "; ".join(d["assumptions"][:4]) + "._"]
        lines.append(f"\n_Fidelity: {d.get('fidelity', 'educational approximation').replace('_', ' ')}._")
        return "\n".join(lines)

    @staticmethod
    def _out(reply, calls, proposals):
        return {"reply": reply, "tool_calls": calls, "proposals": proposals, "provider": "offline analyst"}

    def _narrate_hotspot(self, hs: dict, run_id: str) -> tuple[str, list[dict]]:
        run = self.store.get_run(run_id)
        design = run["design_snapshot"]
        layers = {l["id"]: l for l in design["layers"]}
        loc = hs["location"]
        rise = hs["peak_C"] - run["result"]["summary"]["reference_T_C"]
        lines = [
            f"Peak **{hs['peak_C']:.1f} °C** in *{loc['layer_name']}* at ({loc['x_mm']:.2f}, {loc['y_mm']:.2f}) mm — "
            f"a {rise:.1f} K rise for {hs['total_power_W']:g} W (R_th ≈ {hs['R_th_peak_K_W']:.3f} K/W). "
            f"{hs['heat_out_top_W']:.1f} W leaves through the top, {hs['heat_out_bottom_W']:.1f} W through the bottom."
        ]
        upward = [b for b in hs["column_budget_largest_first"] if b["dT_K"] > 0]
        budget = upward + ([{"layer_id": "_film", "name": "top convection film", "material": "", "dT_K": hs["top_film_dT_K"]}] if hs["top_film_dT_K"] > 0 else [])
        budget.sort(key=lambda b: -b["dT_K"])
        if budget:
            lines.append("\nTemperature budget along the hotspot column toward the main heat sink:")
            for b in budget[:5]:
                mat = f" ({b['material']})" if b["material"] else ""
                lines.append(f"- {b['name']}{mat}: {b['dT_K']:.1f} K ({b['dT_K'] / rise * 100:.0f}% of rise)")
        if hs.get("uncertainty"):
            u = hs["uncertainty"]
            lines.append(f"\nMaterial-range envelope: {u['peak_C_high_k']:.1f}–{u['peak_C_low_k']:.1f} °C — treat the nominal value accordingly.")
        if hs.get("convergence") and not hs["convergence"]["ok"]:
            lines.append(f"\n⚠ Mesh not converged ({hs['convergence']['rel_change'] * 100:.1f}% change) — refine before trusting the peak.")
        if hs["warnings"]:
            lines.append(f"\n{len(hs['warnings'])} warning(s) on this run — see the Results panel.")
        lines.append(f"\n_Fidelity: {hs['fidelity'].replace('_', ' ')}._")

        props: list[dict] = []
        for b in budget[:3]:
            lid = b["layer_id"]
            if lid == "_film":
                h = design["boundaries"]["top"].get("h_W_m2K", 0)
                props.append({"label": f"Top cooling h {h:g} → {h * 2:g} W/m²K", "patches": {"boundaries.top.h_W_m2K": h * 2},
                              "rationale": f"The convection film carries {b['dT_K']:.1f} K; doubling h approximates a stronger cold plate."})
                if design["boundaries"]["bottom"]["type"] != "convection" or design["boundaries"]["bottom"].get("h_W_m2K", 0) < 5000:
                    props.append({"label": "Add bottom-side cooling (h=15000)", "patches": {"boundaries.bottom": {"type": "convection", "h_W_m2K": 15000, "T_C": 30}},
                                  "rationale": "Opens a second heat path through the substrate (dual-sided cooling concept)."})
                continue
            layer = layers.get(lid)
            if not layer:
                continue
            kind = layer.get("kind")
            if kind == "tim" and layer["material"] != "tim_indium":
                props.append({"label": f"{layer['name']}: indium solder TIM", "patches": {f"layers.{lid}.material": "tim_indium"},
                              "rationale": f"TIM carries {b['dT_K']:.1f} K; indium (~82 W/m·K) vs. {layer['material']}."})
            elif kind == "tim":
                props.append({"label": f"{layer['name']}: half thickness", "patches": {f"layers.{lid}.thickness_um": layer["thickness_um"] / 2},
                              "rationale": "Thinner bond line reduces the TIM drop proportionally (assembly feasibility not modeled)."})
            elif kind == "heat_spreader" and layer["material"] != "diamond_cvd":
                props.append({"label": f"{layer['name']}: CVD diamond", "patches": {f"layers.{lid}.material": "diamond_cvd"},
                              "rationale": "Higher lateral conductivity spreads the hotspot before the convection film."})
            elif kind == "bond_interface":
                bonds = [l["id"] for l in design["layers"] if l.get("kind") == "bond_interface" and l["material"] == layer["material"] and l["id"] != "bumps"]
                if layer["material"] != "hybrid_bond_eff":
                    props.append({"label": "All die bonds → hybrid bond", "patches": {f"layers.{i}.material": "hybrid_bond_eff" for i in bonds},
                                  "rationale": f"{layer['name']} carries {b['dT_K']:.1f} K."})
            elif kind == "beol":
                lines.append(f"\nNote: {layer['name']} (BEOL effective medium, k_z≈2 W/m·K) is a large drop; it is set by interconnect "
                             "density, so mitigation is design-level — stagger hotspots between tiers or reduce hotspot power density.")
            elif kind in ("logic_die", "sram", "dram", "hbm"):
                props.append({"label": f"{layer['name']}: thickness ×2", "patches": {f"layers.{lid}.thickness_um": layer["thickness_um"] * 2},
                              "rationale": "A thicker die spreads heat laterally but adds vertical resistance — worth testing."})
        seen, uniq = set(), []
        for p in props:
            if p["label"] not in seen:
                seen.add(p["label"])
                uniq.append(p)
        return "\n".join(lines), uniq[:3]

    @staticmethod
    def _narrate_compare(rows: list[dict]) -> str:
        if len(rows) < 2:
            return "I need at least two completed runs to compare. Run an experiment (Experiments tab) or select runs in the Notebook."
        lines = ["| Variant | Peak °C | R_th K/W | Power W | Envelope °C |", "|---|---|---|---|---|"]
        for r in rows:
            env = f"{r['envelope_C'][0]}–{r['envelope_C'][1]}" if r["envelope_C"] else "—"
            lines.append(f"| {r['label']} | {r['peak_C']} | {r['R_th_peak_K_W']} | {r['total_power_W']:g} | {env} |")
        best = min(rows, key=lambda r: r["peak_C"])
        worst = max(rows, key=lambda r: r["peak_C"])
        lines.append(f"\nCoolest: **{best['label']}** ({best['peak_C']} °C). Hottest: **{worst['label']}** ({worst['peak_C']} °C), "
                     f"a {worst['peak_C'] - best['peak_C']:.1f} K spread.")
        over = [r["label"] for r in rows if r["peak_C"] > 105]
        if over:
            lines.append(f"Above a 105 °C junction limit: {', '.join(over)}.")
        rth = [r["R_th_peak_K_W"] for r in rows if r["R_th_peak_K_W"]]
        if rth and max(rth) / min(rth) < 1.1 and len({r["total_power_W"] for r in rows}) > 1:
            lines.append("Thermal resistance is nearly constant, so the temperature trend is driven by total power rather than the stack becoming harder to cool.")
        return "\n".join(lines)
