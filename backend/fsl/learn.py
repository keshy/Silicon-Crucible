"""Learn mode: plain-language knobs → a real design, solved quickly.

Lessons run the same physics and dimension models as the lab, on a coarser
mesh without the convergence and uncertainty solves so sliders feel live.
"""

from __future__ import annotations

from .templates import stack_design

COOLING_H = {"passive": 1500, "laptop": 6000, "desktop": 25000, "liquid": 60000, "jet": 150000}
PASTE = {"basic": "tim_grease", "metal": "tim_indium"}
LID = {"copper": "cu", "diamond": "diamond_cvd"}
BOND = {"hybrid": "hybrid_bond_eff", "bumps": "microbump_underfill_eff"}
TSV_PITCH = {"sparse": 300, "normal": 150, "dense": 50}
BOARD = {"organic": "organic_substrate_eff", "glass": "glass"}
DEFECTS = {"new": 0.3, "maturing": 0.15, "mature": 0.07}

DEFAULT_KNOBS = {
    "tiers": 4,
    "power_W": 12.0,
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


def design_from_knobs(knobs: dict) -> dict:
    k = {**DEFAULT_KNOBS, **{key: v for key, v in (knobs or {}).items() if key in DEFAULT_KNOBS}}
    tiers = max(1, min(12, int(k["tiers"])))
    power = max(0.5, min(60.0, float(k["power_W"])))
    d = stack_design(
        tiers,
        background_W=power * 2 / 3,
        hotspot_W=power / 3,
        staggered=bool(k["stagger"]),
        spreader=LID[k["lid"]],
        tim=PASTE[k["paste"]],
        bond=BOND[k["bond"]],
        name=f"Lesson chip: {tiers} tier{'s' if tiers > 1 else ''}",
    )
    d["boundaries"]["top"]["h_W_m2K"] = COOLING_H[k["cooling"]]
    for layer in d["layers"]:
        if layer["id"] == "substrate":
            layer["material"] = BOARD[k["board"]]
        if layer["id"].startswith("bond") and k["bond"] == "bumps":
            layer["thickness_um"] = 30
            layer["name"] = layer["name"].replace("Hybrid bond", "Microbumps")
    d["mesh"] = {"cells_x": 24, "cells_y": 24, "convergence_check": False}
    d["technology"] = {
        "power_tsv_pitch_um": TSV_PITCH[k["power_vias"]],
        "defect_density_per_cm2": DEFECTS[k["process"]],
        "known_good_die": bool(k["kgd"]),
    }
    return d
