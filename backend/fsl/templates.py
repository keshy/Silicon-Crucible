"""Starter designs and experiment generators for the spec's initial experiments."""

from __future__ import annotations

import copy

FOOTPRINT = {"x_mm": 10, "y_mm": 10}


def _cooling(top_h=25000, top_T=30, bottom_h=None, bottom_T=40):
    return {
        "top": {"type": "convection", "h_W_m2K": top_h, "T_C": top_T},
        "bottom": {"type": "convection", "h_W_m2K": bottom_h, "T_C": bottom_T}
        if bottom_h
        else {"type": "convection", "h_W_m2K": 800, "T_C": bottom_T},
        "sides": "adiabatic",
    }


def _hotspots(i: int, power_W: float, staggered: bool):
    pos = [(2.0, 2.0), (6.0, 6.0), (6.0, 2.0), (2.0, 6.0)]
    x, y = pos[i % 4] if staggered else pos[0]
    return [{"id": f"core{i}", "name": f"core cluster {i}", "rect": {"x_mm": x, "y_mm": y, "w_mm": 2, "h_mm": 2}, "power_W": power_W}]


def stack_design(
    n_active: int = 4,
    background_W: float = 8.0,
    hotspot_W: float = 4.0,
    die_um: float = 50.0,
    staggered: bool = False,
    spreader: str = "cu",
    tim: str = "tim_grease",
    bond: str = "hybrid_bond_eff",
    cooling: dict | None = None,
    name: str | None = None,
) -> dict:
    layers = [
        {"id": "substrate", "name": "Package substrate", "kind": "substrate", "thickness_um": 400, "material": "organic_substrate_eff"},
        {"id": "bumps", "name": "Microbumps + underfill", "kind": "bond_interface", "thickness_um": 30, "material": "microbump_underfill_eff"},
    ]
    for i in range(1, n_active + 1):
        layers.append(
            {
                "id": f"die{i}",
                "name": f"Logic die {i}",
                "kind": "logic_die",
                "thickness_um": die_um if i > 1 else max(die_um, 100),
                "material": "si",
                "background_power_W": background_W,
                "sources": _hotspots(i, hotspot_W, staggered),
            }
        )
        layers.append({"id": f"beol{i}", "name": f"BEOL {i}", "kind": "beol", "thickness_um": 6, "material": "beol_eff"})
        if i < n_active:
            layers.append({"id": f"bond{i}", "name": f"Hybrid bond {i}/{i + 1}", "kind": "bond_interface", "thickness_um": 2, "material": bond})
    layers += [
        {"id": "tim", "name": "TIM1", "kind": "tim", "thickness_um": 40, "material": tim},
        {"id": "spreader", "name": "Heat spreader (lid)", "kind": "heat_spreader", "thickness_um": 1500, "material": spreader},
    ]
    return {
        "schema_version": "fsl.design/1",
        "name": name or f"{n_active}-layer logic stack",
        "description": f"{n_active} face-to-back bonded logic dies, {background_W + hotspot_W:g} W per layer, heat sink on top.",
        "geometry_class": "conceptual",
        "footprint": dict(FOOTPRINT),
        "layers": layers,
        "boundaries": cooling or _cooling(),
        "mesh": {"cells_x": 40, "cells_y": 40, "convergence_check": True},
        "solver": {"temperature_dependent_k": True},
    }


def planar_baseline() -> dict:
    d = stack_design(1, background_W=32, hotspot_W=16, die_um=200, name="2D baseline (single die)")
    d["description"] = "Single planar logic die, 48 W, same package — reference for 3D comparisons."
    return d


def logic_sram() -> dict:
    d = stack_design(2, name="Logic + stacked SRAM cache")
    die2 = next(l for l in d["layers"] if l["id"] == "die2")
    die2.update({"name": "SRAM cache die", "kind": "sram", "background_power_W": 3.0, "sources": []})
    die1 = next(l for l in d["layers"] if l["id"] == "die1")
    die1["background_power_W"] = 25.0
    die1["sources"] = [
        {"id": "core_a", "name": "CPU cores", "rect": {"x_mm": 1, "y_mm": 1, "w_mm": 3, "h_mm": 4}, "power_W": 12},
        {"id": "core_b", "name": "Vector unit", "rect": {"x_mm": 6, "y_mm": 5, "w_mm": 3, "h_mm": 3}, "power_W": 8},
    ]
    d["description"] = "Logic base die (45 W) with a 3 W SRAM die bonded on top (between logic and heat sink)."
    return d


def dual_sided() -> dict:
    d = stack_design(4, cooling=_cooling(bottom_h=15000, bottom_T=30), name="4-layer stack, dual-sided cooling")
    d["description"] = "Same 4-layer stack with a second cold plate through the substrate side (e.g. backside power-delivery cooling concept)."
    return d


TEMPLATES = {
    "stack4": {"name": "4-layer 3D logic stack", "build": lambda: stack_design(4)},
    "planar": {"name": "2D baseline (single die)", "build": planar_baseline},
    "logic_sram": {"name": "Logic + stacked SRAM", "build": logic_sram},
    "dual_sided": {"name": "4-layer stack, dual-sided cooling", "build": dual_sided},
    "stack8_diamond": {"name": "8-layer stack, diamond spreader", "build": lambda: stack_design(8, spreader="diamond_cvd", name="8-layer stack, diamond spreader")},
}


def _set_path(design: dict, path: str, value):
    """Dotted path; list items are addressed by their 'id' (e.g. layers.spreader.material)."""
    parts = path.split(".")
    node = design
    for i, p in enumerate(parts):
        last = i == len(parts) - 1
        if isinstance(node, list):
            match = [x for x in node if x.get("id") == p]
            if not match:
                raise KeyError(f"no item with id '{p}' in path '{path}'")
            node = match[0]
            if last:
                raise KeyError(f"path '{path}' must end in a field name")
            continue
        if last:
            node[p] = value
        else:
            if p not in node:
                raise KeyError(f"'{p}' not found in path '{path}'")
            node = node[p]


def apply_patches(design: dict, patches: dict) -> dict:
    d = copy.deepcopy(design)
    for path, value in patches.items():
        _set_path(d, path, value)
    return d


EXPERIMENTS = {
    "stack_height": {
        "name": "Stack-height feasibility",
        "question": "How do peak temperature and thermal resistance scale with 2, 4, 8, 12 active layers at fixed footprint and fixed per-layer power?",
        "params": {"layer_counts": [2, 4, 8, 12], "background_W": 8.0, "hotspot_W": 4.0, "staggered": False},
    },
    "material_substitution": {
        "name": "Heat-spreader material substitution",
        "question": "How much does the lid material change peak temperature for a 4-layer stack, given measured property ranges?",
        "params": {"materials": ["cu", "aln", "sic_4h", "diamond_cvd", "bas_cubic"]},
    },
    "bond_interface": {
        "name": "Bonding-interface variations",
        "question": "How sensitive is an 8-layer stack to the effective conductivity of the die-to-die bond?",
        "params": {"materials": ["hybrid_bond_eff", "microbump_underfill_eff", "sio2"]},
    },
    "cooling": {
        "name": "Cooling configurations",
        "question": "Single-sided air vs. cold plate vs. dual-sided cooling for a 4-layer stack.",
        "params": {},
    },
}


def experiment_variants(kind: str, params: dict) -> list[tuple[str, dict]]:
    p = {**EXPERIMENTS[kind]["params"], **(params or {})}
    if kind == "stack_height":
        return [
            (
                f"{n} layers",
                stack_design(n, background_W=p["background_W"], hotspot_W=p["hotspot_W"], staggered=p["staggered"]),
            )
            for n in p["layer_counts"]
        ]
    if kind == "material_substitution":
        base = stack_design(4)
        return [(m, apply_patches(base, {"layers.spreader.material": m, "name": f"4-layer, {m} spreader"})) for m in p["materials"]]
    if kind == "bond_interface":
        base = stack_design(8)
        out = []
        for m in p["materials"]:
            patches = {f"layers.bond{i}.material": m for i in range(1, 8)}
            patches["name"] = f"8-layer, {m} bonds"
            out.append((m, apply_patches(base, patches)))
        return out
    if kind == "cooling":
        base = stack_design(4)
        return [
            ("air heatsink (h=3k)", apply_patches(base, {"boundaries": _cooling(top_h=3000, top_T=35), "name": "4-layer, air"})),
            ("cold plate (h=25k)", apply_patches(base, {"boundaries": _cooling(), "name": "4-layer, cold plate"})),
            ("dual-sided (25k + 15k)", apply_patches(base, {"boundaries": _cooling(bottom_h=15000, bottom_T=30), "name": "4-layer, dual-sided"})),
        ]
    raise KeyError(kind)
