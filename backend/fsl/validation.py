"""Analytical verification benchmarks for the thermal solver.

These verify the numerics (does the code solve the equations correctly). They
do not validate the physical model against measurements.
"""

from __future__ import annotations

import math

import numpy as np

from .schema import Design
from .solver import thermal_fv
from .solver.postprocess import boundary_heat, column_faces


def _mat(id_, k, exponent=None, valid=(-273, 1e6)):
    return {
        "id": id_,
        "k_xy_W_mK": {"nominal": k, "low": k, "high": k},
        "k_z_W_mK": {"nominal": k, "low": k, "high": k},
        "temperature_model": None if exponent is None else {"type": "power_law", "T_ref_K": 300, "exponent": exponent},
        "valid_T_C": list(valid),
        "maturity": "commercial",
    }


def _design(**kw) -> Design:
    base = dict(
        name="benchmark",
        footprint={"x_mm": 10, "y_mm": 10},
        mesh={"cells_x": 4, "cells_y": 4, "convergence_check": False},
        solver={"temperature_dependent_k": False, "rel_tolerance": 1e-12},
    )
    base.update(kw)
    return Design.model_validate(base)


def _result(id_, name, description, expected, computed, tol, quantity="temperature rise (K)"):
    err = abs(computed - expected) / abs(expected) if expected else abs(computed)
    return {
        "id": id_,
        "name": name,
        "description": description,
        "quantity": quantity,
        "expected": expected,
        "computed": computed,
        "rel_error": err,
        "tolerance": tol,
        "passed": bool(err <= tol),
    }


def bench_series_stack():
    """Uniform generation in a bottom die, adiabatic bottom, convective top through TIM and Cu."""
    mats = {"a": _mat("a", 148), "b": _mat("b", 4), "c": _mat("c", 398)}
    P, h, Tamb = 50.0, 15000.0, 25.0
    L = [500e-6, 50e-6, 2000e-6]
    k = [148, 4, 398]
    d = _design(
        layers=[
            {"id": "die", "name": "die", "thickness_um": 500, "material": "a", "background_power_W": P, "cells_z": 10},
            {"id": "tim", "name": "tim", "thickness_um": 50, "material": "b", "cells_z": 4},
            {"id": "cu", "name": "cu", "thickness_um": 2000, "material": "c", "cells_z": 8},
        ],
        boundaries={"top": {"type": "convection", "h_W_m2K": h, "T_C": Tamb}, "bottom": {"type": "adiabatic"}},
    )
    out = thermal_fv.solve(d, mats)
    A = 1e-4
    q2 = P / A
    T_top_die = Tamb + q2 / h + q2 * (L[1] / k[1] + L[2] / k[2])
    z = 0.5 * L[0] / 10
    expected = T_top_die + (q2 / L[0]) * (L[0] ** 2 - z**2) / (2 * k[0])
    return _result(
        "series_stack_1d",
        "1D series stack with internal generation",
        "Die (uniform heat) → grease TIM → Cu spreader → convection, vs. exact piecewise-quadratic solution.",
        expected - Tamb,
        float(out.T[0].mean()) - Tamb,
        1e-3,
    )


def bench_symmetric_slab():
    """Uniform generation, both faces fixed at T0: Tmax = T0 + q'''L²/(8k)."""
    mats = {"a": _mat("a", 148)}
    P, L, k, T0 = 200.0, 1e-3, 148.0, 40.0
    d = _design(
        layers=[{"id": "s", "name": "slab", "thickness_um": 1000, "material": "a", "background_power_W": P, "cells_z": 61}],
        boundaries={"top": {"type": "fixed_temperature", "T_C": T0}, "bottom": {"type": "fixed_temperature", "T_C": T0}},
    )
    out = thermal_fv.solve(d, mats)
    expected = T0 + (P / 1e-4 / L) * L**2 / (8 * k)
    return _result(
        "symmetric_slab",
        "Symmetric slab, dual-sided isothermal",
        "Peak at mid-plane: T0 + q'''L²/8k.",
        expected - T0,
        float(out.T.max()) - T0,
        1e-3,
    )


def _spreading_analytic(Lx, Ly, t, k, Q, x1, x2, y1, y2, terms=1500):
    """Mean top-surface temperature rise over a rectangular flux source on a
    plate with adiabatic sides/top and isothermal bottom (Fourier series)."""
    a, b = x2 - x1, y2 - y1
    m = np.arange(terms)
    al, be = m * math.pi / Lx, m * math.pi / Ly
    with np.errstate(divide="ignore", invalid="ignore"):
        Ix = np.where(m == 0, a, (np.sin(al * x2) - np.sin(al * x1)) / np.where(m == 0, 1, al))
        Iy = np.where(m == 0, b, (np.sin(be * y2) - np.sin(be * y1)) / np.where(m == 0, 1, be))
    eps = np.where(m == 0, 1.0, 2.0)
    lam = np.hypot(al[None, :], be[:, None])
    lam[0, 0] = 1.0
    coef = np.outer(eps * Iy**2, eps * Ix**2) * Q / (Lx * Ly * (a * b) ** 2)
    terms_ = coef * np.tanh(lam * t) / (k * lam)
    terms_[0, 0] = Q / (Lx * Ly) * t / k
    return float(terms_.sum())


def _spreading_numeric(cells: int, Q: float, T0: float) -> float:
    mats = {"a": _mat("a", 148)}
    d = _design(
        mesh={"cells_x": cells, "cells_y": cells, "convergence_check": False},
        layers=[
            {"id": "sub", "name": "substrate", "thickness_um": 500, "material": "a", "cells_z": 20},
            {
                "id": "src",
                "name": "source film",
                "thickness_um": 1,
                "material": "a",
                "cells_z": 1,
                "sources": [{"id": "h", "rect": {"x_mm": 4, "y_mm": 4, "w_mm": 2, "h_mm": 2}, "power_W": Q}],
            },
        ],
        boundaries={"top": {"type": "adiabatic"}, "bottom": {"type": "fixed_temperature", "T_C": T0}},
    )
    out = thermal_fv.solve(d, mats)
    g = out.grid
    xc = 0.5 * (g.x_edges_mm[:-1] + g.x_edges_mm[1:])
    mask = np.outer((xc > 4) & (xc < 6), (xc > 4) & (xc < 6))
    return float(out.T[-1][mask].mean() - T0)


def bench_spreading():
    Q, T0 = 10.0, 25.0
    expected = _spreading_analytic(10e-3, 10e-3, 501e-6, 148, Q, 4e-3, 6e-3, 4e-3, 6e-3)
    e50 = abs(_spreading_numeric(50, Q, T0) - expected) / expected
    fine = _spreading_numeric(100, Q, T0)
    e100 = abs(fine - expected) / expected
    order = math.log2(e50 / e100) if e100 > 0 else float("inf")
    r = _result(
        "spreading_3d",
        "3D spreading from a square hot spot",
        "2×2 mm, 10 W source on a 10×10×0.5 mm Si plate over a cold plate; mean source temperature rise "
        f"vs. Fourier-series solution at 100×100 cells. Observed order of accuracy {order:.2f} "
        f"(error {e50:.2%} at 50 cells → {e100:.2%} at 100).",
        expected,
        fine,
        1e-2,
    )
    r["observed_order"] = order
    r["passed"] = r["passed"] and order > 1.5
    return r


def bench_nonlinear_k():
    """Power-law k(T) slab via Kirchhoff transform: adiabatic bottom, fixed top."""
    n, k0, T0K = 1.3, 148.0, 300.0
    mats = {"a": _mat("a", k0, exponent=n)}
    P, L, Tt = 400.0, 1e-3, 25.0
    cells = 40
    d = _design(
        layers=[{"id": "s", "name": "slab", "thickness_um": 1000, "material": "a", "background_power_W": P, "cells_z": cells}],
        boundaries={"top": {"type": "fixed_temperature", "T_C": Tt}, "bottom": {"type": "adiabatic"}},
        solver={"temperature_dependent_k": True, "rel_tolerance": 1e-12, "nonlinear_tolerance_K": 1e-6, "max_nonlinear_iterations": 50},
    )
    out = thermal_fv.solve(d, mats)
    q3 = P / 1e-4 / L
    z = 0.5 * L / cells
    theta = q3 * (L**2 - z**2) / 2
    TtK = Tt + 273.15
    TbK = (TtK ** (1 - n) + theta * (1 - n) / (k0 * T0K**n)) ** (1 / (1 - n))
    return _result(
        "nonlinear_k",
        "Temperature-dependent conductivity (Si power law)",
        "k = k₀(300 K/T)^1.3 slab with generation; Kirchhoff-transform exact solution.",
        TbK - 273.15 - Tt,
        float(out.T[0].mean()) - Tt,
        2e-3,
    )


def bench_energy_balance():
    mats = {"a": _mat("a", 148), "b": _mat("b", 1.5), "c": _mat("c", 1800)}
    d = _design(
        mesh={"cells_x": 30, "cells_y": 24, "convergence_check": False},
        footprint={"x_mm": 12, "y_mm": 9},
        layers=[
            {"id": "l1", "name": "die1", "thickness_um": 300, "material": "a", "background_power_W": 20,
             "sources": [{"id": "h1", "rect": {"x_mm": 1.3, "y_mm": 2.1, "w_mm": 1.7, "h_mm": 0.9}, "power_W": 15}]},
            {"id": "b1", "name": "bond", "thickness_um": 2, "material": "b"},
            {"id": "l2", "name": "die2", "thickness_um": 100, "material": "a",
             "regions": [{"id": "r", "rect": {"x_mm": 6, "y_mm": 0, "w_mm": 3, "h_mm": 9}, "material": "c"}],
             "sources": [{"id": "h2", "rect": {"x_mm": 8.05, "y_mm": 5.5, "w_mm": 3.3, "h_mm": 2.2}, "power_W": 30}]},
            {"id": "s", "name": "spreader", "thickness_um": 1000, "material": "c"},
        ],
        boundaries={"top": {"type": "convection", "h_W_m2K": 20000, "T_C": 25},
                    "bottom": {"type": "convection", "h_W_m2K": 2000, "T_C": 45}},
    )
    out = thermal_fv.solve(d, mats)
    top, bot = boundary_heat(d, out)
    column_faces(d, out, 0, 0)
    return _result(
        "energy_balance",
        "Energy conservation, heterogeneous stack",
        "Unaligned sources, a material region, and dual-sided cooling at different temperatures: "
        "heat leaving equals heat generated.",
        65.0,
        top + bot,
        1e-8,
        quantity="heat leaving boundaries (W)",
    )


def bench_bimaterial_strip():
    """Laminate model vs Timoshenko (1925) bimetal curvature."""
    from .dimensions import laminate

    E1, E2, nu = 150e9, 120e9, 0.3
    t1, t2 = 100e-6, 30e-6
    a1, a2 = 2.6e-6, 16.7e-6
    dT = -175.0
    _, kappa, _ = laminate(
        [{"t": t1, "E": E1, "nu": nu, "a": a1}, {"t": t2, "E": E2, "nu": nu, "a": a2}], [dT, dT]
    )
    e1, e2 = E1 / (1 - nu), E2 / (1 - nu)
    num = 6 * e1 * e2 * t1 * t2 * (t1 + t2) * (a2 - a1) * dT
    den = e1**2 * t1**4 + 4 * e1 * e2 * t1**3 * t2 + 6 * e1 * e2 * t1**2 * t2**2 + 4 * e1 * e2 * t1 * t2**3 + e2**2 * t2**4
    return _result(
        "bimaterial_strip",
        "Bimaterial strip curvature (mechanics)",
        "Si/Cu bilayer cooled 175 K: laminate-theory curvature vs Timoshenko's closed-form bimetal solution.",
        num / den,
        kappa,
        1e-9,
        quantity="curvature (1/m)",
    )


BENCHMARKS = [bench_series_stack, bench_symmetric_slab, bench_spreading, bench_nonlinear_k, bench_energy_balance, bench_bimaterial_strip]


def run_all() -> list[dict]:
    return [b() for b in BENCHMARKS]
