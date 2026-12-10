"""Learn mode: plain-language knobs → a real design, solved quickly.

Lessons run the same physics and dimension models as the lab, on a coarser
mesh without the convergence and uncertainty solves so sliders feel live.

`tiers` is the amount of logic in ~100 mm² pieces (at the baseline node).
`arch` decides how those pieces are built: one big die, chiplets side by side
on an interposer (2.5D), or a vertical stack (3D).
"""

from __future__ import annotations

import math

from .templates import stack_design

COOLING_H = {"passive": 1500, "laptop": 6000, "desktop": 25000, "liquid": 60000, "jet": 150000}
PASTE = {"basic": "tim_grease", "metal": "tim_indium"}
LID = {"copper": "cu", "diamond": "diamond_cvd"}
BOND = {"hybrid": "hybrid_bond_eff", "bumps": "microbump_underfill_eff"}
TSV_PITCH = {"sparse": 300, "normal": 150, "dense": 50}
BOARD = {"organic": "organic_substrate_eff", "glass": "glass"}
DEFECTS = {"new": 0.3, "maturing": 0.15, "mature": 0.07}

# Same work at each node: relative power and area, and wafer price.
# Power/density ratios follow foundry claims (N2 vs N3E, A14 vs N2) at iso-speed;
# wafer prices are press estimates. Educational, not a specific product.
NODES = {
    "n3": {"label": "3 nm-class FinFET", "power": 1.0, "area": 1.0, "wafer_usd": 18000},
    "n2": {"label": "2 nm-class GAA nanosheet", "power": 0.72, "area": 0.87, "wafer_usd": 30000},
    "a14": {"label": "1.4 nm-class GAA, 2nd gen (A14 / 14A)", "power": 0.54, "area": 0.72, "wafer_usd": 45000},
}

PIECE_MM = 10.0
CHIPLET_GAP_MM = 1.0
EDGE_MM = 1.0

DEFAULT_KNOBS = {
    "tiers": 4,
    "power_W": 12.0,
    "arch": "stack",
    "node": "n3",
    "power_side": "front",
    "cooling": "desktop",
    "paste": "basic",
    "lid": "copper",
    "bond": "hybrid",
    "stagger": False,
    "power_vias": "normal",
    "board": "organic",
    "process": "mature",
    "kgd": True,
}


def _rect(x, y, w, h):
    return {"x_mm": round(x, 4), "y_mm": round(y, 4), "w_mm": round(w, 4), "h_mm": round(h, 4)}


def _package_top(paste: str, lid: str) -> list[dict]:
    return [
        {"id": "tim", "name": "TIM1", "kind": "tim", "thickness_um": 40, "material": PASTE[paste]},
        {"id": "spreader", "name": "Heat spreader (lid)", "kind": "heat_spreader", "thickness_um": 1500, "material": LID[lid]},
    ]


def _monolithic(k: dict, n: int, power_each: float, side: float) -> dict:
    """All the logic on one die: area n × piece, one hotspot per piece."""
    L = side * math.sqrt(n)
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    total = power_each * n
    hs = 0.2 * side
    sources = []
    for i in range(n):
        cx = (i % cols + 0.5) * L / cols
        cy = (i // cols + 0.5) * L / rows
        sources.append({"id": f"core{i + 1}", "name": f"core cluster {i + 1}", "rect": _rect(cx - hs / 2, cy - hs / 2, hs, hs), "power_W": total / 3 / n})
    layers = [
        {"id": "substrate", "name": "Package substrate", "kind": "substrate", "thickness_um": 400, "material": BOARD[k["board"]]},
        {"id": "bumps", "name": "Microbumps + underfill", "kind": "bond_interface", "thickness_um": 30, "material": "microbump_underfill_eff"},
        {"id": "die1", "name": "Logic die", "kind": "logic_die", "thickness_um": 100, "material": "si", "background_power_W": total * 2 / 3, "sources": sources},
        {"id": "beol1", "name": "BEOL", "kind": "beol", "thickness_um": 6, "material": "beol_eff"},
        *_package_top(k["paste"], k["lid"]),
    ]
    return {
        "schema_version": "fsl.design/1",
        "name": f"Lesson chip: one {n * side * side:.0f} mm² die",
        "description": "All logic on a single monolithic die.",
        "footprint": {"x_mm": round(L, 4), "y_mm": round(L, 4)},
        "layers": layers,
        "mesh": {"cells_x": 32, "cells_y": 32, "convergence_check": False},
    }


def _chiplets(k: dict, n: int, power_each: float, side: float) -> dict:
    """n chiplets side by side on a silicon interposer (2.5D), molded and lidded."""
    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)
    X = 2 * EDGE_MM + cols * side + (cols - 1) * CHIPLET_GAP_MM
    Y = 2 * EDGE_MM + rows * side + (rows - 1) * CHIPLET_GAP_MM
    si_regions, beol_regions, sources = [], [], []
    hs = 0.2 * side
    for i in range(n):
        x = EDGE_MM + (i % cols) * (side + CHIPLET_GAP_MM)
        y = EDGE_MM + (i // cols) * (side + CHIPLET_GAP_MM)
        si_regions.append({"id": f"chiplet{i + 1}", "name": f"Chiplet {i + 1}", "rect": _rect(x, y, side, side), "material": "si"})
        beol_regions.append({"id": f"beol{i + 1}", "name": f"Chiplet {i + 1} wiring", "rect": _rect(x, y, side, side), "material": "beol_eff"})
        sources.append({"id": f"chiplet{i + 1}_bg", "name": f"chiplet {i + 1}", "rect": _rect(x, y, side, side), "power_W": power_each * 2 / 3})
        off = 0.2 * side
        sources.append({"id": f"core{i + 1}", "name": f"core cluster {i + 1}", "rect": _rect(x + off, y + off, hs, hs), "power_W": power_each / 3})
    layers = [
        {"id": "substrate", "name": "Package substrate", "kind": "substrate", "thickness_um": 400, "material": BOARD[k["board"]]},
        {"id": "c4", "name": "C4 bumps + underfill", "kind": "bond_interface", "thickness_um": 60, "material": "microbump_underfill_eff"},
        {"id": "interposer", "name": "Silicon interposer", "kind": "interposer", "thickness_um": 100, "material": "si"},
        {"id": "bumps", "name": "Microbumps + underfill", "kind": "bond_interface", "thickness_um": 30, "material": "microbump_underfill_eff"},
        {"id": "die1", "name": "Chiplets (in mold)", "kind": "logic_die", "thickness_um": 100, "material": "mold_compound", "regions": si_regions, "sources": sources},
        {"id": "beol1", "name": "Chiplet wiring (BEOL)", "kind": "beol", "thickness_um": 6, "material": "mold_compound", "regions": beol_regions},
        *_package_top(k["paste"], k["lid"]),
    ]
    return {
        "schema_version": "fsl.design/1",
        "name": f"Lesson chip: {n} chiplets side by side",
        "description": f"{n} chiplets on a silicon interposer (2.5D), {CHIPLET_GAP_MM} mm apart.",
        "footprint": {"x_mm": round(X, 4), "y_mm": round(Y, 4)},
        "layers": layers,
        "mesh": {"cells_x": 36, "cells_y": 36, "convergence_check": False},
    }


def _stack(k: dict, n: int, power_each: float, side: float) -> dict:
    d = stack_design(
        n,
        background_W=power_each * 2 / 3,
        hotspot_W=power_each / 3,
        staggered=bool(k["stagger"]),
        spreader=LID[k["lid"]],
        tim=PASTE[k["paste"]],
        bond=BOND[k["bond"]],
        name=f"Lesson chip: {n} tier{'s' if n > 1 else ''}",
    )
    for layer in d["layers"]:
        if layer["id"] == "substrate":
            layer["material"] = BOARD[k["board"]]
        if layer["id"].startswith("bond") and k["bond"] == "bumps":
            layer["thickness_um"] = 30
            layer["name"] = layer["name"].replace("Hybrid bond", "Microbumps")
    f = side / PIECE_MM
    if abs(f - 1) > 1e-9:
        d["footprint"] = {"x_mm": round(d["footprint"]["x_mm"] * f, 4), "y_mm": round(d["footprint"]["y_mm"] * f, 4)}
        for layer in d["layers"]:
            for s in layer.get("sources", []):
                s["rect"] = {key: round(v * f, 4) for key, v in s["rect"].items()}
    d["mesh"] = {"cells_x": 24, "cells_y": 24, "convergence_check": False}
    return d


def _backside(d: dict) -> None:
    """Move power delivery to the back: thin each die, add a backside power network
    under it, and bond a carrier wafer on top of the front-side wiring."""
    out = []
    dies = [l for l in d["layers"] if l["kind"] == "logic_die"]
    top_die = dies[-1]["id"] if dies else None
    for layer in d["layers"]:
        if layer["kind"] == "logic_die":
            out.append({"id": f"bspdn_{layer['id']}", "name": f"Backside power network ({layer['name']})", "kind": "power_network", "thickness_um": 2,
                        "material": layer["material"] if layer["material"] != "si" else "beol_eff",
                        **({"regions": [{**r, "id": f"bs_{r['id']}", "material": "beol_eff"} for r in layer.get("regions", [])]} if layer.get("regions") else {})})
            layer = {**layer, "thickness_um": 20}
        out.append(layer)
        if top_die and layer["id"] == f"beol{top_die[3:]}":
            out.append({"id": "carrier_bond", "name": "Carrier wafer bond", "kind": "bond_interface", "thickness_um": 1, "material": "sio2"})
            out.append({"id": "carrier", "name": "Carrier wafer (silicon)", "kind": "other", "thickness_um": 100, "material": "si"})
    d["layers"] = out


def design_from_knobs(knobs: dict) -> dict:
    k = {**DEFAULT_KNOBS, **{key: v for key, v in (knobs or {}).items() if key in DEFAULT_KNOBS}}
    for key, table in (("arch", ("stack", "chiplets", "monolithic")), ("node", NODES), ("power_side", ("front", "back"))):
        if k[key] not in table:
            k[key] = DEFAULT_KNOBS[key]
    n = max(1, min(12, int(k["tiers"])))
    node = NODES[k["node"]]
    power_each = max(0.5, min(60.0, float(k["power_W"]))) * node["power"]
    side = PIECE_MM * math.sqrt(node["area"])
    arch = "monolithic" if n == 1 else k["arch"]

    if arch == "monolithic":
        d = _monolithic(k, n, power_each, side)
    elif arch == "chiplets":
        d = _chiplets(k, n, power_each, side)
    else:
        d = _stack(k, n, power_each, side)
    if k["power_side"] == "back":
        _backside(d)
    big = max(d["footprint"]["x_mm"], d["footprint"]["y_mm"]) > 15
    for layer in d["layers"]:
        if layer["id"] == "substrate" and big:
            layer["thickness_um"] = 1200
            layer["name"] = "Package substrate (large-body)"

    d["geometry_class"] = "conceptual"
    d["boundaries"] = {
        "top": {"type": "convection", "h_W_m2K": COOLING_H[k["cooling"]], "T_C": 30},
        "bottom": {"type": "convection", "h_W_m2K": 800, "T_C": 40},
        "sides": "adiabatic",
    }
    d["solver"] = {"temperature_dependent_k": True}
    d["technology"] = {
        "power_tsv_pitch_um": TSV_PITCH[k["power_vias"]],
        "defect_density_per_cm2": DEFECTS[k["process"]],
        "known_good_die": bool(k["kgd"]),
        "wafer_cost_usd": node["wafer_usd"],
        "node": node["label"],
        "layout": "side_by_side" if arch == "chiplets" else "stack",
        "chiplet_count": n if arch == "chiplets" else 1,
        "backside_power": k["power_side"] == "back",
    }
    return d
