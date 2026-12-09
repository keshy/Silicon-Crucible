from __future__ import annotations

import numpy as np

from ..schema import Design
from .thermal_fv import SolveOutput


def _r(a, nd=3):
    return np.round(np.asarray(a, dtype=float), nd).tolist()


def reference_temperature(design: Design) -> float:
    temps = [b.T_C for b in (design.boundaries.top, design.boundaries.bottom) if b.type != "adiabatic"]
    return min(temps)


def boundary_heat(design: Design, out: SolveOutput) -> tuple[float, float]:
    T, s = out.T, out.system
    top = float((s.G_top * (T[-1] - design.boundaries.top.T_C)).sum()) if s.G_top is not None else 0.0
    bot = float((s.G_bot * (T[0] - design.boundaries.bottom.T_C)).sum()) if s.G_bot is not None else 0.0
    return top, bot


def column_faces(design: Design, out: SolveOutput, j: int, i: int) -> np.ndarray:
    """Temperatures at every z-face (nz+1 values) along column (j, i)."""
    g = out.grid
    T = out.T[:, j, i]
    gc = 2 * out.kz[:, j, i] / g.dz
    faces = np.empty(g.nz + 1)
    faces[1:-1] = (gc[:-1] * T[:-1] + gc[1:] * T[1:]) / (gc[:-1] + gc[1:])

    def bface(b, Tc, gcell):
        if b.type == "adiabatic":
            return Tc
        if b.type == "fixed_temperature":
            return b.T_C
        return (gcell * Tc + b.h_W_m2K * b.T_C) / (gcell + b.h_W_m2K)

    faces[0] = bface(design.boundaries.bottom, T[0], gc[0])
    faces[-1] = bface(design.boundaries.top, T[-1], gc[-1])
    return faces


def summarize(design: Design, out: SolveOutput) -> dict:
    g, T = out.grid, out.T
    total_P = design.total_power_W()
    T_ref = reference_temperature(design)
    top_W, bot_W = boundary_heat(design, out)
    balance = (total_P - top_W - bot_W) / total_P if total_P > 0 else 0.0

    k, j, i = np.unravel_index(int(np.argmax(T)), T.shape)
    peak_layer = next(n for n, (a, b) in enumerate(g.layer_ranges) if a <= k < b)
    xc = 0.5 * (g.x_edges_mm[i] + g.x_edges_mm[i + 1])
    yc = 0.5 * (g.y_edges_mm[j] + g.y_edges_mm[j + 1])
    zc = 0.5 * (g.z_edges_um[k] + g.z_edges_um[k + 1])
    peak = float(T.max())

    vol = (g.dx * g.dy * g.dz)[:, None, None] * np.ones_like(T)
    area_cm2 = g.dx * g.dy * 1e4
    layers, maps = [], {}
    faces = column_faces(design, out, j, i)
    column = []
    for layer, (z0, z1) in zip(design.layers, g.layer_ranges):
        Tl = T[z0:z1]
        if z1 < g.nz:
            qz = out.system.Gz[z1 - 1] * (T[z1 - 1] - T[z1]) / area_cm2
        elif out.system.G_top is not None:
            qz = out.system.G_top * (T[-1] - design.boundaries.top.T_C) / area_cm2
        else:
            qz = np.zeros(T.shape[1:])
        P = float(out.q[z0:z1].sum())
        layers.append(
            {
                "id": layer.id,
                "name": layer.name,
                "kind": layer.kind.value,
                "material": layer.material,
                "z0_um": float(g.z_edges_um[z0]),
                "z1_um": float(g.z_edges_um[z1]),
                "cells_z": z1 - z0,
                "T_max_C": float(Tl.max()),
                "T_mean_C": float((Tl * vol[z0:z1]).sum() / vol[z0:z1].sum()),
                "T_min_C": float(Tl.min()),
                "power_W": P,
                "avg_power_density_W_cm2": P / (design.footprint.x_mm * design.footprint.y_mm / 100),
                "qz_top_max_W_cm2": float(np.abs(qz).max()),
            }
        )
        maps[layer.id] = {"T_max_C": _r(Tl.max(axis=0), 2), "qz_top_W_cm2": _r(qz, 2)}
        column.append(
            {
                "layer_id": layer.id,
                "name": layer.name,
                "material": layer.material,
                "T_bottom_C": float(faces[z0]),
                "T_top_C": float(faces[z1]),
                "T_max_C": float(T[z0:z1, j, i].max()),
                "dT_K": float(faces[z0] - faces[z1]),
            }
        )
    b = design.boundaries
    hotspot = {
        "x_mm": xc,
        "y_mm": yc,
        "layers": column,
        "top_film_dT_K": float(faces[-1] - b.top.T_C) if b.top.type == "convection" else 0.0,
        "bottom_film_dT_K": float(faces[0] - b.bottom.T_C) if b.bottom.type == "convection" else 0.0,
    }
    return {
        "summary": {
            "peak_C": peak,
            "peak_location": {
                "x_mm": xc,
                "y_mm": yc,
                "z_um": zc,
                "layer_id": design.layers[peak_layer].id,
                "layer_name": design.layers[peak_layer].name,
            },
            "reference_T_C": T_ref,
            "total_power_W": total_P,
            "R_th_peak_K_W": (peak - T_ref) / total_P if total_P > 0 else None,
            "heat_out_top_W": top_W,
            "heat_out_bottom_W": bot_W,
            "energy_balance_rel_error": balance,
            "rel_residual": out.rel_residual,
            "linear_iterations": out.linear_iterations,
            "nonlinear_history_K": out.nonlinear_history_K,
            "cells": int(T.size),
            "grid": [g.nx, g.ny, g.nz],
        },
        "layers": layers,
        "maps": {"nx": g.nx, "ny": g.ny, "layers": maps},
        "hotspot_column": hotspot,
    }


def limitations(design: Design, materials: dict[str, dict], grid) -> list[str]:
    used = {l.material for l in design.layers} | {r.material for l in design.layers for r in l.regions}
    lims = [
        "Steady-state heat conduction only: no transients, electrothermal coupling, convection inside the stack, or radiation.",
        "Side walls are adiabatic; top/bottom cooling is a uniform heat-transfer coefficient, not a resolved cooler.",
        f"Geometry is rectilinear and rasterized at {grid.dx * 1e3:.3f} × {grid.dy * 1e3:.3f} mm in-plane; "
        "all layers share the same footprint.",
        "Interfaces have no contact resistance unless modeled as an explicit thin layer.",
        "Heat sources are uniform over their rectangle and through the layer thickness.",
    ]
    if design.geometry_class == "conceptual":
        lims.append("Geometry is labeled CONCEPTUAL — not derived from a manufacturable layout.")
    sim_only = sorted(m for m in used if materials[m]["maturity"] != "commercial")
    if sim_only:
        lims.append(
            "Uses non-commercial or estimated material data: "
            + ", ".join(f"{m} ({materials[m]['maturity'].replace('_', ' ')})" for m in sim_only)
            + "."
        )
    if not design.solver.temperature_dependent_k:
        lims.append("Conductivity is evaluated at 300 K (temperature dependence disabled).")
    return lims
