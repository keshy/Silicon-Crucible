"""Executes one experiment run: nominal solve plus optional convergence and
uncertainty-envelope solves. Pure function of (design, material snapshot,
options) so a run can be reproduced exactly from its stored snapshot."""

from __future__ import annotations

import hashlib
import json
import platform
import sys
import time

import numpy as np
import pyamg
import scipy

from . import dimensions
from .schema import Design
from .solver import thermal_fv
from .solver.postprocess import limitations, reference_temperature, summarize

FIDELITY = "educational_approximation"


def canonical_json(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256(obj) -> str:
    return hashlib.sha256(canonical_json(obj).encode()).hexdigest()


def environment() -> dict:
    return {
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "pyamg": pyamg.__version__,
        "platform": platform.platform(),
        "solver": {"id": thermal_fv.SOLVER_ID, "version": thermal_fv.SOLVER_VERSION},
    }


def input_hash(design_json: dict, materials: dict, options: dict) -> str:
    return sha256(
        {
            "design": design_json,
            "materials": materials,
            "options": options,
            "solver": [thermal_fv.SOLVER_ID, thermal_fv.SOLVER_VERSION],
        }
    )


def result_fingerprint(result: dict) -> str:
    """Hash of key outputs rounded to 1 µK, used to verify reproduction."""
    s = result["summary"]
    key = {
        "peak": round(s["peak_C"], 6),
        "layers": [[round(l["T_max_C"], 6), round(l["T_mean_C"], 6)] for l in result["layers"]],
    }
    return sha256(key)


def execute(design_json: dict, materials: dict, options: dict, log=print) -> dict:
    t0 = time.time()
    design = Design.model_validate(design_json)
    used = {l.material for l in design.layers} | {r.material for l in design.layers for r in l.regions}
    mats = {m: materials[m] for m in used if m in materials}

    out = thermal_fv.solve(design, mats, "nominal", 1.0, log)
    result = summarize(design, out)
    warnings = list(dict.fromkeys(out.warnings))
    s = result["summary"]
    T_ref = reference_temperature(design)

    if abs(s["energy_balance_rel_error"]) > 1e-6:
        warnings.append(f"Energy balance error {s['energy_balance_rel_error']:.2e} exceeds 1e-6.")
    out_of_range: dict[str, list] = {}
    for layer, info in zip(design.layers, result["layers"]):
        lo, hi = mats[layer.material].get("valid_T_C", [-273, 1e6])
        if info["T_max_C"] > hi or info["T_min_C"] < lo:
            out_of_range.setdefault(layer.material, [lo, hi, 0, -1e9])
            out_of_range[layer.material][2] += 1
            out_of_range[layer.material][3] = max(out_of_range[layer.material][3], info["T_max_C"])
    for mid, (lo, hi, n, tmax) in out_of_range.items():
        warnings.append(
            f"Material '{mid}' exceeds its validity range {lo}–{hi} °C in {n} layer(s) (up to {tmax:.0f} °C); "
            "properties were clamped, not extrapolated."
        )
    if s["peak_C"] > 125:
        warnings.append(
            f"Peak {s['peak_C']:.1f} °C exceeds a typical 105–125 °C silicon junction limit."
        )

    convergence = None
    if design.mesh.convergence_check:
        log("mesh convergence check (half resolution)…")
        coarse = thermal_fv.solve(design, mats, "nominal", 0.5, lambda m: log("  " + m))
        rise_f = s["peak_C"] - T_ref
        rise_c = float(coarse.T.max()) - T_ref
        rel = abs(rise_f - rise_c) / rise_f if rise_f > 0 else 0.0
        convergence = {
            "coarse_grid": [coarse.grid.nx, coarse.grid.ny, coarse.grid.nz],
            "peak_rise_fine_K": rise_f,
            "peak_rise_coarse_K": rise_c,
            "rel_change": rel,
            "richardson_error_est_K": abs(rise_f - rise_c) / 3,
            "ok": rel < 0.02,
        }
        if not convergence["ok"]:
            warnings.append(
                f"Peak temperature rise changed {rel * 100:.1f}% between half and full resolution; "
                "the mesh is not converged — increase cells_x/cells_y."
            )

    uncertainty = None
    if options.get("uncertainty"):
        env = {}
        for scen in ("low", "high"):
            log(f"material-range solve: all k at {scen} bound…")
            o = thermal_fv.solve(design, mats, scen, 1.0, lambda m: log("  " + m))
            env[scen] = float(o.T.max())
        uncertainty = {
            "peak_C_low_k": env["low"],
            "peak_C_high_k": env["high"],
            "note": "Envelope from setting every material to its low/high conductivity bound simultaneously. "
            "Indicative spread, not a statistical confidence interval.",
        }

    dims = dimensions.evaluate(design, out, mats, result, T_ref)
    result["dimensions"] = dims["dimensions"]
    s["key_metrics"] = dims["key_metrics"]
    log("dimensions: " + ", ".join(f"{d['name']}={d['status']}" for d in dims["dimensions"]))

    result.update(
        {
            "warnings": warnings,
            "limitations": limitations(design, mats, out.grid),
            "fidelity": FIDELITY,
            "convergence": convergence,
            "uncertainty": uncertainty,
            "elapsed_s": time.time() - t0,
        }
    )
    result["result_fingerprint"] = result_fingerprint(result)
    log(f"done in {result['elapsed_s']:.2f} s — peak {s['peak_C']:.2f} °C")
    return result
