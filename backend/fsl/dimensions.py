"""Non-thermal engineering dimensions evaluated on top of a thermal solution.

Each analysis is first-order and deliberately transparent: closed-form or
small numerical models with every assumption listed, intended for exploring
trade-offs and teaching, not sign-off.
"""

from __future__ import annotations

import math
from functools import lru_cache

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from .schema import Design
from .solver.thermal_fv import SolveOutput

ACTIVE_KINDS = {"logic_die", "sram", "dram", "hbm"}
K_B_EV = 8.617e-5
EA_EM_EV = 0.9
T_REF_C = 105.0
RETICLE_MM2 = 858.0
CU_RHO = 1.9e-8
SOLDER_RHO = 1.3e-7
J_LIMIT_CU_A_CM2 = 1e6
J_LIMIT_SOLDER_A_CM2 = 1e4
E_WIRE_PJ_BIT_MM = 0.15
E_HYBRID_PJ_BIT = 0.05
E_MICROBUMP_PJ_BIT = 0.4


def _status(value, warn, bad, higher_is_worse=True):
    if higher_is_worse:
        return "bad" if value > bad else "warn" if value > warn else "good"
    return "bad" if value < bad else "warn" if value < warn else "good"


def _tiers(design: Design) -> list[int]:
    return [i for i, l in enumerate(design.layers) if l.kind.value in ACTIVE_KINDS]


def _layer_power(layer) -> float:
    return layer.background_power_W + sum(s.power_W for s in layer.sources)


@lru_cache(maxsize=64)
def lattice_factor(r_over_p: float, n: int = 81) -> float:
    """Max IR drop in a uniformly loaded resistive sheet fed by a square lattice
    of pads (radius r, pitch p), normalized by J·R_s·p². Solved numerically on
    one symmetric unit cell (pad at centre, zero-flux cell walls)."""
    h = 1.0 / n
    idx = np.arange(n * n).reshape(n, n)
    c = (np.arange(n) + 0.5) * h - 0.5
    X, Y = np.meshgrid(c, c)
    pad = np.hypot(X, Y) <= max(r_over_p, 0.5 * h)
    rows, cols, vals = [], [], []
    diag = np.zeros(n * n)
    for (a, b) in ((idx[:, :-1], idx[:, 1:]), (idx[:-1, :], idx[1:, :])):
        a, b = a.ravel(), b.ravel()
        rows += [a, b]
        cols += [b, a]
        vals += [-np.ones_like(a, float), -np.ones_like(a, float)]
        np.add.at(diag, a, 1)
        np.add.at(diag, b, 1)
    rhs = np.full(n * n, h * h)
    pm = pad.ravel()
    diag[pm] = 1.0
    rhs[pm] = 0.0
    r = np.concatenate(rows)
    cc = np.concatenate(cols)
    v = np.concatenate(vals)
    keep = ~pm[r]
    A = sp.coo_matrix((v[keep], (r[keep], cc[keep])), shape=(n * n, n * n)).tocsr() + sp.diags(diag)
    V = spla.spsolve(A.tocsc(), rhs)
    return float(V.max())


def power_delivery(design: Design, out: SolveOutput) -> dict:
    t = design.technology
    tiers = _tiers(design)
    A = design.footprint.x_mm * design.footprint.y_mm * 1e-6
    g = out.grid
    cell_area = g.dx * g.dy
    if not tiers:
        return _na("power", "Power delivery", "No active dies (logic/SRAM/DRAM/HBM) in this design.")
    currents = [_layer_power(design.layers[i]) / t.vdd_V for i in tiers]
    I_total = sum(currents)
    pkg_mV = I_total * t.package_res_mohm

    bump_layers = [l for l in design.layers[: tiers[0]] if l.kind.value == "bond_interface"]
    bump_mV = 0.0
    bump_J = None
    if bump_layers:
        bl = bump_layers[-1]
        pitch = t.microbump_pitch_um * 1e-6
        d = 0.5 * pitch
        n_rail = A * (1 - t.signal_fraction) / pitch**2 / 2
        r_bump = SOLDER_RHO * bl.thickness_um * 1e-6 / (math.pi * (d / 2) ** 2)
        bump_mV = 2 * I_total * r_bump / n_rail * 1e3
        bump_J = I_total / n_rail / (math.pi * (d / 2) ** 2) / 1e4

    p = t.power_tsv_pitch_um * 1e-6
    d_tsv = t.tsv_diameter_um * 1e-6
    a_tsv = math.pi * (d_tsv / 2) ** 2
    n_tsv_rail = A / p**2 / 2
    f_lat = lattice_factor(round((d_tsv / 2) / p, 4))
    Rs = t.pdn_sheet_res_mohm_sq * 1e-3 * (t.backside_grid_factor if t.backside_power else 1.0)

    tiers_out, maps = [], {}
    tsv_cum = 0.0
    tsv_J_max = 0.0
    for n, (li, I_k) in enumerate(zip(tiers, currents)):
        layer = design.layers[li]
        if n > 0:
            below = design.layers[tiers[n - 1]]
            I_above = sum(currents[n:])
            r_tsv = CU_RHO * below.thickness_um * 1e-6 / a_tsv
            tsv_cum += 2 * I_above * r_tsv / n_tsv_rail * 1e3
            tsv_J_max = max(tsv_J_max, I_above / n_tsv_rail / a_tsv / 1e4)
        z0, z1 = g.layer_ranges[li]
        J_map = out.q[z0:z1].sum(axis=0) / cell_area / t.vdd_V
        lat = 2 * f_lat * J_map * Rs * p**2 * 1e3
        total = pkg_mV + bump_mV + tsv_cum + lat
        maps[layer.id] = np.round(total, 3).tolist()
        worst = float(total.max())
        tiers_out.append(
            {
                "layer_id": layer.id,
                "name": layer.name,
                "current_A": I_k,
                "droop_mV": worst,
                "droop_pct": worst / (t.vdd_V * 1e3) * 100,
                "breakdown_mV": {"package": pkg_mV, "bumps": bump_mV, "tsv_stack": tsv_cum, "on_die_grid": float(lat.max())},
            }
        )
    worst = max(tiers_out, key=lambda x: x["droop_pct"])
    status = _status(worst["droop_pct"], 5, 10)
    util_tsv = tsv_J_max / J_LIMIT_CU_A_CM2
    util_bump = (bump_J or 0) / J_LIMIT_SOLDER_A_CM2
    if max(util_tsv, util_bump) > 1:
        status = "bad"
    b = worst["breakdown_mV"]
    dominant = max(b, key=b.get).replace("_", " ")
    return {
        "id": "power",
        "name": "Power delivery",
        "status": status,
        "headline": f"Worst droop {worst['droop_pct']:.1f}% of Vdd in {worst['name']} (mostly {dominant})",
        "metrics": [
            {"label": "Total supply current", "value": I_total, "unit": "A"},
            {"label": "Worst IR drop", "value": worst["droop_mV"], "unit": "mV"},
            {"label": "Worst IR drop (share of Vdd)", "value": worst["droop_pct"], "unit": "%"},
            {"label": "Power TSVs per tier", "value": n_tsv_rail * 2, "unit": ""},
            {"label": "Peak TSV current density", "value": tsv_J_max, "unit": "A/cm²", "note": f"{util_tsv * 100:.1f}% of Cu EM guideline"},
            *([{"label": "Bump current density", "value": bump_J, "unit": "A/cm²", "note": f"{util_bump * 100:.1f}% of solder EM guideline"}] if bump_J else []),
        ],
        "tiers": tiers_out,
        "maps": maps,
        "em": {"tsv_J_A_cm2": tsv_J_max, "bump_J_A_cm2": bump_J, "tsv_utilization": util_tsv, "bump_utilization": util_bump},
        "assumptions": [
            f"DC (IR) drop only; inductive di/dt noise and decoupling are not modeled. Vdd {t.vdd_V} V.",
            f"Supply enters from the bottom: board+package loop {t.package_res_mohm} mΩ → microbumps → power TSVs through each die below a tier.",
            f"Power TSVs: {t.tsv_diameter_um} µm Cu on a {t.power_tsv_pitch_um} µm lattice, half Vdd / half ground; current shared equally.",
            f"On-die grid: {t.pdn_sheet_res_mohm_sq} mΩ/sq effective sheet fed at each TSV (unit-cell lattice model, factor {f_lat:.3f}).",
            *(
                [f"Backside power delivery: thick dedicated metal on the back of the die feeds the transistors directly, modeled as "
                 f"{t.backside_grid_factor:.0%} of the front-side grid resistance. Frees front-side wiring for signals (not modeled)."]
                if t.backside_power
                else []
            ),
            "EM guidelines: Cu 1 MA/cm², solder 10 kA/cm² at 105 °C (order-of-magnitude design rules).",
        ],
        "learn": (
            "Every transistor needs a stable supply voltage. Current flows from the board through the package, bumps and TSVs, "
            "and each resistance in that path steals voltage (V = I·R). In a 3D stack, the upper dies' current must pass through every "
            "die below, so droop accumulates with stack height. Designs usually budget ~5% of Vdd for static IR drop; beyond that, "
            "transistors slow down and timing fails."
        ),
        "fidelity": "first-order analytical",
    }


def _active_area_mm2(design: Design, li: int) -> list[float]:
    """Areas of the silicon pieces in an active layer (regions of 'si' over a non-silicon base), or the full footprint."""
    layer = design.layers[li]
    pieces = [r.rect.w_mm * r.rect.h_mm for r in layer.regions if r.material == "si"]
    if pieces and layer.material != "si":
        return pieces
    return [design.footprint.x_mm * design.footprint.y_mm]


def interconnect_side_by_side(design: Design, tiers: list[int]) -> dict:
    t = design.technology
    pieces = _active_area_mm2(design, tiers[0])
    n = len(pieces)
    A_total = sum(pieces)
    edge = math.sqrt(pieces[0])
    L = math.sqrt(A_total)
    d = 2 / 3 * L
    cross = (n - 1) / n
    E1 = E_WIRE_PJ_BIT_MM * d
    E = E1 + cross * t.d2d_energy_pj_bit
    bw = edge * t.d2d_TBps_per_mm
    penalty = (E / E1 - 1) * 100
    return {
        "id": "interconnect",
        "name": "Interconnect & data movement",
        "status": "warn" if penalty > 100 else "good",
        "headline": (
            f"{n} chiplets side by side: {bw:.1f} TB/s per chiplet edge; moving a bit costs {E:.2f} pJ vs {E1:.2f} pJ "
            f"on one big die ({penalty:.0f}% more)"
        ),
        "metrics": [
            {"label": "Chiplets", "value": n, "unit": ""},
            {"label": "Die-to-die link capacity per interface", "value": bw, "unit": "TB/s"},
            {"label": "Avg on-chip distance", "value": d, "unit": "mm"},
            {"label": "Share of traffic crossing between chiplets", "value": cross * 100, "unit": "%"},
            {"label": "Energy per bit moved", "value": E, "unit": "pJ"},
            {"label": "Energy per bit moved (one big die)", "value": E1, "unit": "pJ"},
        ],
        "energy_pJ_bit": E,
        "energy_2d_pJ_bit": E1,
        "bandwidth_TBps": bw,
        "interfaces": [],
        "assumptions": [
            f"Chiplets talk across a silicon interposer or bridge at {t.d2d_energy_pj_bit} pJ/bit (UCIe/CoWoS/EMIB-class links).",
            f"Link bandwidth is limited by chiplet edge length (shoreline): {t.d2d_TBps_per_mm} TB/s per mm of edge.",
            "Traffic between uniformly random locations; a bit crosses a chiplet boundary with probability (n−1)/n. "
            "Real designs place blocks to keep most traffic local.",
        ],
        "learn": (
            "Splitting a big chip into chiplets side by side (2.5D) helps yield, cost and reuse, but data crossing between chiplets "
            "pays extra energy for the off-die link, and bandwidth is limited by how much chiplet edge (shoreline) is available. "
            "Stacking in 3D connects across the whole face instead of just the edge."
        ),
        "fidelity": "first-order analytical",
    }


def interconnect(design: Design, out: SolveOutput) -> dict:
    t = design.technology
    tiers = _tiers(design)
    N = len(tiers)
    A_mm2 = design.footprint.x_mm * design.footprint.y_mm
    if N == 0:
        return _na("interconnect", "Interconnect & data movement", "No active dies in this design.")
    if t.layout == "side_by_side" and len(_active_area_mm2(design, tiers[0])) > 1:
        return interconnect_side_by_side(design, tiers)
    interfaces = []
    for a, b in zip(tiers, tiers[1:]):
        bonds = [l for l in design.layers[a + 1 : b] if l.kind.value == "bond_interface"]
        mat = bonds[0].material if bonds else "hybrid_bond_eff"
        hybrid = "microbump" not in mat
        pitch = t.hybrid_bond_pitch_um if hybrid else t.microbump_pitch_um
        signals = A_mm2 * 1e6 * t.signal_fraction / pitch**2
        interfaces.append(
            {
                "between": [design.layers[a].name, design.layers[b].name],
                "type": "hybrid bond" if hybrid else "microbump",
                "pitch_um": pitch,
                "signals": signals,
                "bandwidth_TBps": signals * t.gbps_per_signal / 8 / 1000,
                "energy_pJ_bit": E_HYBRID_PJ_BIT if hybrid else E_MICROBUMP_PJ_BIT,
            }
        )
    L3 = math.sqrt(A_mm2)
    L2 = math.sqrt(N * A_mm2)
    d2 = 2 / 3 * L2
    d3 = 2 / 3 * L3
    hops = (N * N - 1) / (3 * N) if N > 1 else 0.0
    e_v = np.mean([i["energy_pJ_bit"] for i in interfaces]) if interfaces else 0.0
    E2 = E_WIRE_PJ_BIT_MM * d2
    E3 = E_WIRE_PJ_BIT_MM * d3 + e_v * hops
    saving = (1 - E3 / E2) * 100 if E2 > 0 else 0.0
    bw = min((i["bandwidth_TBps"] for i in interfaces), default=0.0)
    metrics = [
        {"label": "Active tiers", "value": N, "unit": ""},
        {"label": "Avg on-chip distance (3D)", "value": d3, "unit": "mm"},
        {"label": "Avg on-chip distance (same logic in 2D)", "value": d2, "unit": "mm"},
        {"label": "Energy per bit moved (3D)", "value": E3, "unit": "pJ"},
        {"label": "Energy per bit moved (2D)", "value": E2, "unit": "pJ"},
    ]
    if interfaces:
        metrics.insert(1, {"label": "Die-to-die link capacity per interface", "value": bw, "unit": "TB/s"})
        metrics.insert(2, {"label": "Vertical signal density", "value": t.signal_fraction / (interfaces[0]["pitch_um"] * 1e-3) ** 2, "unit": "per mm²"})
    return {
        "id": "interconnect",
        "name": "Interconnect & data movement",
        "status": "good",
        "headline": (
            f"{bw:.1f} TB/s link capacity between tiers; moving a bit costs {E3:.2f} pJ vs {E2:.2f} pJ in 2D ({saving:.0f}% less)"
            if N > 1
            else f"Single die: average wire distance {d3:.1f} mm, {E3:.2f} pJ per bit moved"
        ),
        "metrics": metrics,
        "energy_pJ_bit": E3,
        "energy_2d_pJ_bit": E2,
        "bandwidth_TBps": bw if interfaces else None,
        "interfaces": interfaces,
        "assumptions": [
            f"Signal fraction {t.signal_fraction:.0%} of bond sites; {t.gbps_per_signal} Gb/s per vertical signal (wide, slow parallel links).",
            f"Hybrid bond pitch {t.hybrid_bond_pitch_um} µm (~{E_HYBRID_PJ_BIT} pJ/bit); microbump pitch {t.microbump_pitch_um} µm (~{E_MICROBUMP_PJ_BIT} pJ/bit).",
            f"On-chip wire energy {E_WIRE_PJ_BIT_MM} pJ/bit/mm; traffic between uniformly random locations (average Manhattan distance 2L/3).",
            "Energy and pitch values are order-of-magnitude literature ranges, not a specific process.",
        ],
        "learn": (
            "Moving data often costs more energy than computing on it. Stacking dies shortens the average distance between blocks "
            "(roughly by √N for N tiers) and replaces long wires with micron-scale vertical links. Bond pitch sets how many vertical "
            "wires fit per mm² — hybrid bonding at a few µm gives orders of magnitude more bandwidth than microbumps."
        ),
        "fidelity": "first-order analytical",
    }


def laminate(layers: list[dict], dT: list[float]) -> tuple[float, float, list[dict]]:
    """Classical laminate theory for an isotropic multilayer plate under
    per-layer uniform temperature change. Returns (ε0, κ [1/m], stresses)."""
    z = 0.0
    zc, Ep = [], []
    for l in layers:
        zc.append(z + l["t"] / 2)
        z += l["t"]
        Ep.append(l["E"] / (1 - l["nu"]))
    A = sum(e * l["t"] for e, l in zip(Ep, layers))
    B = sum(e * l["t"] * c for e, l, c in zip(Ep, layers, zc))
    D = sum(e * (l["t"] ** 3 / 12 + l["t"] * c**2) for e, l, c in zip(Ep, layers, zc))
    NT = sum(e * l["a"] * d * l["t"] for e, l, d in zip(Ep, layers, dT))
    MT = sum(e * l["a"] * d * l["t"] * c for e, l, d, c in zip(Ep, layers, dT, zc))
    det = A * D - B * B
    eps0 = (D * NT - B * MT) / det
    kappa = (A * MT - B * NT) / det
    stresses = []
    for e, l, d, c in zip(Ep, layers, dT, zc):
        s_bot = e * (eps0 + kappa * (c - l["t"] / 2) - l["a"] * d)
        s_top = e * (eps0 + kappa * (c + l["t"] / 2) - l["a"] * d)
        stresses.append({"mid_MPa": e * (eps0 + kappa * c - l["a"] * d) / 1e6, "max_abs_MPa": max(abs(s_bot), abs(s_top)) / 1e6})
    return eps0, kappa, stresses


def mechanical(design: Design, out: SolveOutput, materials: dict, layer_results: list[dict]) -> dict:
    t = design.technology
    tiers = _tiers(design)
    if not tiers:
        return _na("mechanical", "Mechanical stress & warpage", "No active dies in this design.")
    missing = sorted({l.material for l in design.layers if "E_GPa" not in materials[l.material]})
    if missing:
        return _na("mechanical", "Mechanical stress & warpage", f"Materials lack mechanical properties: {', '.join(missing)}.")
    compliant = [materials[l.material]["E_GPa"] < 0.1 for l in design.layers]
    lo = tiers[0]
    while lo > 0 and not compliant[lo - 1]:
        lo -= 1
    hi = tiers[0]
    while hi + 1 < len(design.layers) and not compliant[hi + 1]:
        hi += 1
    seg = list(range(lo, hi + 1))
    props = [
        {
            "t": design.layers[i].thickness_um * 1e-6,
            "E": materials[design.layers[i].material]["E_GPa"] * 1e9,
            "nu": materials[design.layers[i].material]["poisson"],
            "a": materials[design.layers[i].material]["cte_ppm_K"] * 1e-6,
        }
        for i in seg
    ]
    diag_m = math.hypot(design.footprint.x_mm, design.footprint.y_mm) * 1e-3
    room = [25.0 - t.assembly_T_C] * len(seg)
    oper = [layer_results[i]["T_mean_C"] - t.assembly_T_C for i in seg]
    _, k_room, s_room = laminate(props, room)
    _, k_oper, s_oper = laminate(props, oper)
    w_room = k_room * diag_m**2 / 8 * 1e6
    w_oper = k_oper * diag_m**2 / 8 * 1e6

    rows = []
    over = []
    for i, sr, so in zip(seg, s_room, s_oper):
        layer = design.layers[i]
        m = materials[layer.material]
        peak = max(sr["max_abs_MPa"], so["max_abs_MPa"])
        strength = m.get("strength_MPa")
        if strength and peak > strength:
            over.append(f"{layer.name} ({peak:.0f} > {strength} MPa)")
        rows.append(
            {
                "layer_id": layer.id,
                "name": layer.name,
                "material": layer.material,
                "cte_ppm_K": m["cte_ppm_K"],
                "stress_room_MPa": sr["mid_MPa"],
                "stress_operating_MPa": so["mid_MPa"],
                "max_abs_MPa": peak,
                "strength_MPa": strength,
            }
        )
    worst_w = max(abs(w_room), abs(w_oper))
    status = _status(worst_w, 75, 150)
    if over:
        status = "bad"
    die_rows = [r for r in rows if design.layers[[l.id for l in design.layers].index(r["layer_id"])].kind.value in ACTIVE_KINDS]
    max_die = max(die_rows, key=lambda r: r["max_abs_MPa"])
    excluded = [design.layers[i].name for i in range(len(design.layers)) if i not in seg]
    return {
        "id": "mechanical",
        "name": "Mechanical stress & warpage",
        "status": status,
        "headline": f"Warpage {w_room:+.1f} µm at room temperature, {w_oper:+.1f} µm when hot; peak die stress {max_die['max_abs_MPa']:.0f} MPa",
        "metrics": [
            {"label": "Warpage after assembly (25 °C)", "value": w_room, "unit": "µm", "note": "positive = edges curl up (smile)"},
            {"label": "Warpage at operating temperature", "value": w_oper, "unit": "µm"},
            {"label": "Warpage swing per power cycle", "value": abs(w_oper - w_room), "unit": "µm"},
            {"label": "Peak die stress", "value": max_die["max_abs_MPa"], "unit": "MPa", "note": max_die["name"]},
        ],
        "layers": rows,
        "maps": {r["layer_id"]: r["stress_operating_MPa"] for r in rows},
        "overstressed": over,
        "assumptions": [
            "Classical laminate theory: thin isotropic layers, perfectly bonded, linear elastic, uniform temperature per layer.",
            f"Stress-free at {t.assembly_T_C} °C (bonding / underfill cure); evaluated at 25 °C and at each layer's mean operating temperature.",
            "Compliant layers (E < 0.1 GPa, e.g. grease TIM) decouple the stack; analyzed segment excludes: " + (", ".join(excluded) or "none") + ".",
            "Edge stresses (free-edge peeling/shear at interfaces), plasticity and creep are not captured — these often control real failures.",
        ],
        "learn": (
            "Materials expand by different amounts when heated (CTE: Si ~2.6, Cu ~17, organic substrate ~15 ppm/K). Bonded together at "
            "high temperature, they fight each other as they cool, building stress and bending the stack like a bimetal strip. Warpage "
            "breaks bonds and makes assembly fail; cyclic stress from power on/off fatigues solder bumps."
        ),
        "fidelity": "first-order analytical",
    }


def reliability(design: Design, out: SolveOutput, layer_results: list[dict], power: dict, T_ref_cool: float) -> dict:
    tiers = _tiers(design)
    if not tiers:
        return _na("reliability", "Reliability & lifetime", "No active dies in this design.")
    T_ref_K = T_REF_C + 273.15
    rows = []
    for i in tiers:
        T = layer_results[i]["T_max_C"]
        af = math.exp(EA_EM_EV / K_B_EV * (1 / T_ref_K - 1 / (T + 273.15)))
        rows.append({"layer_id": design.layers[i].id, "name": design.layers[i].name, "T_max_C": T, "acceleration": af, "relative_lifetime": 1 / af})
    worst = min(rows, key=lambda r: r["relative_lifetime"])
    T_hot = max(r["T_max_C"] for r in rows) + 273.15
    derate = math.exp(EA_EM_EV / (2 * K_B_EV) * (1 / T_hot - 1 / T_ref_K))
    em = power.get("em", {}) if power.get("status") != "n/a" else {}
    util_tsv = em.get("tsv_utilization", 0.0) / derate if em else 0.0
    util_bump = em.get("bump_utilization", 0.0) / derate if em else 0.0
    swing = max(r["T_max_C"] for r in rows) - T_ref_cool
    cycles_rel = (60.0 / swing) ** 2 if swing > 0 else float("inf")
    status = _status(worst["relative_lifetime"], 0.5, 0.25, higher_is_worse=False)
    if max(util_tsv, util_bump) > 1:
        status = "bad"
    if cycles_rel < 0.5 and status == "good":
        status = "warn"
    return {
        "id": "reliability",
        "name": "Reliability & lifetime",
        "status": status,
        "headline": (
            f"{worst['name']} ages {worst['acceleration']:.1f}× faster than at the 105 °C design point (≈{worst['relative_lifetime']:.0%} of design life)"
            if worst["acceleration"] > 1
            else f"All tiers run cooler than the 105 °C design point (≥{min(worst['relative_lifetime'], 99):.1f}× design life)"
        ),
        "metrics": [
            {"label": "Worst-tier lifetime vs 105 °C design point", "value": worst["relative_lifetime"] * 100, "unit": "%"},
            {"label": "Hottest tier", "value": worst["T_max_C"], "unit": "°C"},
            {"label": "TSV EM utilization at temperature", "value": util_tsv * 100, "unit": "%"},
            {"label": "Bump EM utilization at temperature", "value": util_bump * 100, "unit": "%"},
            {"label": "Power-cycle temperature swing", "value": swing, "unit": "K"},
            {"label": "Bump fatigue life vs 60 K swing", "value": cycles_rel * 100, "unit": "%"},
        ],
        "tiers": rows,
        "assumptions": [
            f"Electromigration/aging follows Arrhenius with Ea = {EA_EM_EV} eV, normalized to {T_REF_C:.0f} °C (Black's equation, current term via utilization).",
            "EM current limits derated to the hottest tier's temperature at constant lifetime (J ∝ exp(Ea/2kT)).",
            "Bump fatigue: Coffin–Manson with exponent 2 on the off→on temperature swing, relative to a 60 K reference cycle.",
            "Relative indices only — absolute lifetimes need calibrated failure data.",
        ],
        "learn": (
            "Heat accelerates the atomic processes that wear chips out — metal atoms drift under current (electromigration) and oxides "
            "break down. A rough rule: every ~10 °C hotter halves lifetime. Turning a chip on and off also flexes its joints; bigger "
            "temperature swings mean fewer cycles before solder bumps crack."
        ),
        "fidelity": "relative index",
    }


def yield_cost(design: Design) -> dict:
    t = design.technology
    tiers = _tiers(design)
    N = len(tiers)
    if N == 0:
        return _na("yield", "Yield & cost", "No active dies in this design.")
    A = design.footprint.x_mm * design.footprint.y_mm
    d = t.wafer_diameter_mm

    def dpw(area):
        return max(0.0, math.pi * (d / 2) ** 2 / area - math.pi * d / math.sqrt(2 * area))

    def die_yield(area):
        alpha = 3.0
        return (1 + t.defect_density_per_cm2 * area / 100 / alpha) ** -alpha

    if t.layout == "side_by_side" and len(_active_area_mm2(design, tiers[0])) > 1:
        return yield_cost_side_by_side(design, tiers, dpw, die_yield)
    if N == 1 and A > RETICLE_MM2:
        return {
            "id": "yield",
            "name": "Yield & cost",
            "status": "bad",
            "headline": f"Can't be made: one {A:.0f} mm² die is bigger than the lithography reticle ({RETICLE_MM2:.0f} mm²)",
            "metrics": [
                {"label": "Die area", "value": A, "unit": "mm²"},
                {"label": "Reticle limit", "value": RETICLE_MM2, "unit": "mm²"},
                {"label": "Die yield", "value": 0.0, "unit": "%"},
                {"label": "Stack yield", "value": 0.0, "unit": "%"},
                {"label": "Silicon cost per good stack", "value": 0.0, "unit": "USD"},
            ],
            "cost_usd": None,
            "yield_pct": 0.0,
            "exceeds_reticle": True,
            "assumptions": [f"Scanners expose at most ~26×33 mm ({RETICLE_MM2:.0f} mm²) per shot; larger logic must be split into chiplets or stacked."],
            "learn": "The lithography scanner can only print a field of about 26×33 mm. Anything bigger has to be split into several dies.",
            "fidelity": "first-order analytical",
        }
    y_die = die_yield(A)
    cost_die = t.wafer_cost_usd / dpw(A)
    y_bonds = t.bond_yield_per_interface ** (N - 1)
    if t.known_good_die:
        stack_yield = y_bonds
        cost_stack = (N * cost_die / y_die + (N - 1) * t.bonding_cost_usd_per_interface) / y_bonds
    else:
        stack_yield = y_die**N * y_bonds
        cost_stack = (N * cost_die + (N - 1) * t.bonding_cost_usd_per_interface) / stack_yield
    A2 = N * A
    planar = {"area_mm2": A2, "exceeds_reticle": A2 > RETICLE_MM2}
    if not planar["exceeds_reticle"] and dpw(A2) > 0:
        planar.update({"yield": die_yield(A2), "cost_per_good_usd": t.wafer_cost_usd / dpw(A2) / die_yield(A2), "dies_per_wafer": dpw(A2)})
    status = _status(stack_yield if not t.known_good_die else stack_yield * y_die, 0.5, 0.2, higher_is_worse=False)
    if N == 1:
        head = f"Die yield {y_die:.0%}, ≈${cost_stack:,.0f} per good die"
    elif planar["exceeds_reticle"]:
        head = f"≈${cost_stack:,.0f} per good stack; the same logic as one 2D die ({A2:.0f} mm²) exceeds the reticle limit"
    else:
        head = f"≈${cost_stack:,.0f} per good stack vs ≈${planar['cost_per_good_usd']:,.0f} as one {A2:.0f} mm² 2D die"
    return {
        "id": "yield",
        "name": "Yield & cost",
        "status": status,
        "headline": head,
        "metrics": [
            {"label": "Die area", "value": A, "unit": "mm²"},
            {"label": "Dies per wafer", "value": dpw(A), "unit": ""},
            {"label": "Die yield", "value": y_die * 100, "unit": "%"},
            {"label": "Stack assembly yield" if t.known_good_die else "Stack yield", "value": stack_yield * 100, "unit": "%"},
            {"label": "Silicon cost per good stack", "value": cost_stack, "unit": "USD"},
            *(
                [{"label": "2D equivalent die yield", "value": planar["yield"] * 100, "unit": "%"},
                 {"label": "2D equivalent cost per good die", "value": planar["cost_per_good_usd"], "unit": "USD"}]
                if "yield" in planar and N > 1
                else []
            ),
        ],
        "planar_equivalent": planar,
        "cost_usd": cost_stack,
        "yield_pct": (y_die if N == 1 else stack_yield) * 100,
        "assumptions": [
            f"Negative-binomial yield, D₀ = {t.defect_density_per_cm2}/cm², clustering α = 3.",
            f"${t.wafer_cost_usd:,.0f} per {d:.0f} mm wafer; gross dies per wafer with edge loss.",
            f"Bond yield {t.bond_yield_per_interface:.1%} per interface, ${t.bonding_cost_usd_per_interface} bonding cost each; "
            + ("dies tested before stacking (known-good-die)." if t.known_good_die else "no pre-bond test (wafer-to-wafer)."),
            f"2D comparison: one die with the combined active area; reticle limit {RETICLE_MM2:.0f} mm². Packaging, test and NRE excluded.",
        ],
        "learn": (
            "Random defects kill dies, and the chance a die is defect-free falls exponentially with its area — so one huge chip yields "
            "poorly and can't exceed the lithography reticle (~858 mm²). Splitting logic into smaller stacked dies improves yield, but "
            "every bonding step can fail too, and without testing dies before stacking one bad die scraps the whole stack."
        ),
        "fidelity": "first-order analytical",
    }


def yield_cost_side_by_side(design: Design, tiers: list[int], dpw, die_yield) -> dict:
    t = design.technology
    pieces = _active_area_mm2(design, tiers[0])
    n = len(pieces)
    Ac = pieces[0]
    A_int = design.footprint.x_mm * design.footprint.y_mm
    y_die = die_yield(Ac)
    cost_die = t.wafer_cost_usd / dpw(Ac)
    y_attach = t.bond_yield_per_interface**n
    interposer = A_int * t.interposer_cost_usd_per_mm2
    if t.known_good_die:
        pkg_yield = y_attach
        cost = (n * cost_die / y_die + interposer + n * t.bonding_cost_usd_per_interface) / y_attach
    else:
        pkg_yield = y_die**n * y_attach
        cost = (n * cost_die + interposer + n * t.bonding_cost_usd_per_interface) / pkg_yield
    A2 = sum(pieces)
    planar = {"area_mm2": A2, "exceeds_reticle": A2 > RETICLE_MM2}
    if not planar["exceeds_reticle"] and dpw(A2) > 0:
        planar.update({"yield": die_yield(A2), "cost_per_good_usd": t.wafer_cost_usd / dpw(A2) / die_yield(A2), "dies_per_wafer": dpw(A2)})
    over = A_int > 3.3 * RETICLE_MM2
    status = "bad" if over else _status(pkg_yield if not t.known_good_die else pkg_yield * y_die, 0.5, 0.2, higher_is_worse=False)
    vs = (
        f"one {A2:.0f} mm² die would exceed the reticle"
        if planar["exceeds_reticle"]
        else f"vs ≈${planar['cost_per_good_usd']:,.0f} as one {A2:.0f} mm² die"
    )
    return {
        "id": "yield",
        "name": "Yield & cost",
        "status": status,
        "headline": f"{n} chiplets of {Ac:.0f} mm² on a {A_int:.0f} mm² interposer: ≈${cost:,.0f} per good package; {vs}",
        "metrics": [
            {"label": "Chiplet area", "value": Ac, "unit": "mm²"},
            {"label": "Chiplet yield", "value": y_die * 100, "unit": "%"},
            {"label": "Interposer area", "value": A_int, "unit": "mm²"},
            {"label": "Stack assembly yield" if t.known_good_die else "Stack yield", "value": pkg_yield * 100, "unit": "%"},
            {"label": "Silicon cost per good stack", "value": cost, "unit": "USD"},
            *(
                [{"label": "2D equivalent die yield", "value": planar["yield"] * 100, "unit": "%"},
                 {"label": "2D equivalent cost per good die", "value": planar["cost_per_good_usd"], "unit": "USD"}]
                if "yield" in planar
                else []
            ),
        ],
        "planar_equivalent": planar,
        "cost_usd": cost,
        "yield_pct": pkg_yield * 100,
        "assumptions": [
            f"Negative-binomial yield, D₀ = {t.defect_density_per_cm2}/cm², α = 3, per chiplet.",
            f"Interposer ${t.interposer_cost_usd_per_mm2}/mm² (older-node silicon); attach yield {t.bond_yield_per_interface:.1%} per chiplet.",
            f"Interposers beyond ~3.3× reticle ({3.3 * RETICLE_MM2:.0f} mm²) need stitching or organic/RDL alternatives (CoWoS-L/R class).",
            "Packaging, test and NRE excluded.",
        ],
        "learn": (
            "Small chiplets yield far better than one huge die because a single defect only scraps a small piece. You pay for an "
            "interposer and assembly instead, and the package can be bigger than any single die could ever be."
        ),
        "fidelity": "first-order analytical",
    }


def thermal_dimension(result: dict) -> dict:
    s = result["summary"]
    status = "bad" if s["peak_C"] > 105 else "warn" if s["peak_C"] > 90 else "good"
    budget = sorted(result["hotspot_column"]["layers"], key=lambda l: -l["dT_K"])
    top = budget[0] if budget else None
    film = result["hotspot_column"]["top_film_dT_K"]
    biggest = ("top convection film", film) if top is None or film > top["dT_K"] else (top["name"], top["dT_K"])
    return {
        "id": "thermal",
        "name": "Thermal",
        "status": status,
        "headline": f"Peak {s['peak_C']:.1f} °C in {s['peak_location']['layer_name']}; biggest single drop: {biggest[0]} ({biggest[1]:.1f} K)",
        "metrics": [
            {"label": "Peak temperature", "value": s["peak_C"], "unit": "°C"},
            {"label": "Thermal resistance", "value": s["R_th_peak_K_W"] or 0, "unit": "K/W"},
            {"label": "Total power", "value": s["total_power_W"], "unit": "W"},
            {"label": "Rise over coolant", "value": s["peak_C"] - s["reference_T_C"], "unit": "K"},
        ],
        "assumptions": ["Verified steady-state conduction solver; see Results for full limitations."],
        "learn": (
            "Every watt a chip consumes becomes heat that must flow out through each layer to the cooler. Each layer adds resistance "
            "like a bottleneck in a pipe; the hotspot temperature is the sum of all the drops along the way. Silicon is typically "
            "limited to ~105 °C, and stacking dies puts heat sources on top of each other with more layers in the way."
        ),
        "fidelity": "verified numerical",
    }


def _na(id_, name, reason) -> dict:
    return {"id": id_, "name": name, "status": "n/a", "headline": reason, "metrics": [], "assumptions": [], "learn": "", "fidelity": "n/a"}


def evaluate(design: Design, out: SolveOutput, materials: dict, result: dict, T_ref_cool: float) -> dict:
    layers = result["layers"]
    power = power_delivery(design, out)
    dims = [
        thermal_dimension(result),
        power,
        interconnect(design, out),
        mechanical(design, out, materials, layers),
        reliability(design, out, layers, power, T_ref_cool),
        yield_cost(design),
    ]
    key = {"peak_C": result["summary"]["peak_C"]}
    for d in dims:
        if d["status"] == "n/a":
            continue
        if d["id"] == "power":
            key["ir_drop_pct"] = max(t["droop_pct"] for t in d["tiers"])
        elif d["id"] == "interconnect":
            key["energy_pJ_bit"] = d["energy_pJ_bit"]
            key["energy_2d_pJ_bit"] = d["energy_2d_pJ_bit"]
            if d.get("bandwidth_TBps"):
                key["bandwidth_TBps"] = d["bandwidth_TBps"]
        elif d["id"] == "mechanical":
            key["warpage_um"] = max(abs(d["metrics"][0]["value"]), abs(d["metrics"][1]["value"]))
            key["die_stress_MPa"] = d["metrics"][3]["value"]
        elif d["id"] == "reliability":
            key["lifetime_pct"] = d["metrics"][0]["value"]
        elif d["id"] == "yield":
            key["cost_usd"] = d["cost_usd"]
            key["stack_yield_pct"] = d["yield_pct"]
            if d.get("exceeds_reticle"):
                key["exceeds_reticle"] = True
    return _plain({"dimensions": dims, "key_metrics": key})


def _plain(obj):
    if isinstance(obj, dict):
        return {k: _plain(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_plain(v) for v in obj]
    if isinstance(obj, np.generic):
        return obj.item()
    return obj
