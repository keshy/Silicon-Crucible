"""Steady-state 3D heat conduction on a structured, layer-conforming grid.

Finite-volume discretization of  -div(k grad T) = q  with harmonic face
conductances, orthotropic k (k_xy, k_z), Robin/Dirichlet/Neumann boundaries on
top and bottom faces and adiabatic sides. Optional temperature-dependent k is
resolved by Picard iteration. Linear systems are solved with algebraic
multigrid preconditioned CG.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

import numpy as np
import pyamg
import scipy.sparse as sp

from ..schema import Boundary, Design

SOLVER_ID = "fsl.thermal.fv-steady"
SOLVER_VERSION = "1.0.0"
CAPABILITIES = {
    "physics": ["heat_conduction_steady"],
    "boundaries": ["convection", "fixed_temperature", "adiabatic"],
    "sides": ["adiabatic"],
    "geometry": ["layer_stack", "rect_regions", "rect_sources"],
    "material_models": ["orthotropic_xy_z", "power_law_k_of_T"],
}

KELVIN = 273.15
Log = Callable[[str], None]


class SolverError(RuntimeError):
    pass


@dataclass
class Grid:
    nx: int
    ny: int
    nz: int
    dx: float
    dy: float
    dz: np.ndarray
    x_edges_mm: np.ndarray
    y_edges_mm: np.ndarray
    z_edges_um: np.ndarray
    layer_ranges: list[tuple[int, int]] = field(default_factory=list)


def auto_cells_z(thickness_um: float) -> int:
    if thickness_um <= 5:
        return 1
    if thickness_um <= 50:
        return 2
    return min(8, max(3, math.ceil(thickness_um / 100)))


def build_grid(design: Design, scale: float = 1.0) -> Grid:
    nx = max(2, round(design.mesh.cells_x * scale))
    ny = max(2, round(design.mesh.cells_y * scale))
    dz_list: list[float] = []
    ranges = []
    for layer in design.layers:
        n = layer.cells_z or auto_cells_z(layer.thickness_um)
        n = max(1, round(n * scale)) if scale != 1.0 else n
        start = len(dz_list)
        dz_list += [layer.thickness_um / n] * n
        ranges.append((start, len(dz_list)))
    dz_um = np.array(dz_list)
    fx, fy = design.footprint.x_mm, design.footprint.y_mm
    return Grid(
        nx=nx,
        ny=ny,
        nz=len(dz_list),
        dx=fx / nx * 1e-3,
        dy=fy / ny * 1e-3,
        dz=dz_um * 1e-6,
        x_edges_mm=np.linspace(0, fx, nx + 1),
        y_edges_mm=np.linspace(0, fy, ny + 1),
        z_edges_um=np.concatenate([[0], np.cumsum(dz_um)]),
        layer_ranges=ranges,
    )


def _overlap(edges: np.ndarray, a: float, b: float) -> np.ndarray:
    return np.clip(np.minimum(edges[1:], b) - np.maximum(edges[:-1], a), 0, None)


def rasterize(design: Design, grid: Grid, material_ids: list[str]):
    """Return (material index per cell, heat per cell in W, warnings)."""
    mat = np.zeros((grid.nz, grid.ny, grid.nx), dtype=np.int32)
    q = np.zeros((grid.nz, grid.ny, grid.nx))
    xc = 0.5 * (grid.x_edges_mm[:-1] + grid.x_edges_mm[1:])
    yc = 0.5 * (grid.y_edges_mm[:-1] + grid.y_edges_mm[1:])
    warnings: list[str] = []
    cell_w = grid.dx * 1e3
    cell_h = grid.dy * 1e3
    for layer, (z0, z1) in zip(design.layers, grid.layer_ranges):
        mat[z0:z1] = material_ids.index(layer.material)
        zfrac = grid.dz[z0:z1] / grid.dz[z0:z1].sum()
        for region in layer.regions:
            r = region.rect
            mx = (xc >= r.x_mm) & (xc < r.x_mm + r.w_mm)
            my = (yc >= r.y_mm) & (yc < r.y_mm + r.h_mm)
            mask = np.outer(my, mx)
            if not mask.any():
                warnings.append(
                    f"Region '{region.name or region.id}' in '{layer.name}' is smaller than one "
                    f"cell ({cell_w:.3f}×{cell_h:.3f} mm) and was not resolved."
                )
            mat[z0:z1][:, mask] = material_ids.index(region.material)
            if r.w_mm < 2 * cell_w or r.h_mm < 2 * cell_h:
                warnings.append(
                    f"Region '{region.name or region.id}' spans fewer than 2 cells; its shape is coarsely resolved."
                )
        if layer.background_power_W > 0:
            q[z0:z1] += (
                layer.background_power_W * zfrac[:, None, None] / (grid.nx * grid.ny)
            )
        for src in layer.sources:
            r = src.rect
            w2d = np.outer(
                _overlap(grid.y_edges_mm, r.y_mm, r.y_mm + r.h_mm),
                _overlap(grid.x_edges_mm, r.x_mm, r.x_mm + r.w_mm),
            ) / (r.w_mm * r.h_mm)
            q[z0:z1] += src.power_W * zfrac[:, None, None] * w2d[None]
            if r.w_mm < 2 * cell_w or r.h_mm < 2 * cell_h:
                warnings.append(
                    f"Heat source '{src.name or src.id}' spans fewer than 2 cells; local peak temperature "
                    "is likely under-resolved — refine the mesh."
                )
    return mat, q, warnings


def material_k(
    m: dict, scenario: str, T_C: np.ndarray | None, temperature_dependent: bool
) -> tuple[np.ndarray | float, np.ndarray | float]:
    kxy = m["k_xy_W_mK"][scenario]
    kz = m["k_z_W_mK"][scenario]
    model = m.get("temperature_model")
    if T_C is None or not temperature_dependent or not model:
        return kxy, kz
    lo, hi = m.get("valid_T_C", [-273, 1e6])
    T_K = np.clip(T_C, lo, hi) + KELVIN
    f = (model["T_ref_K"] / T_K) ** model["exponent"]
    return kxy * f, kz * f


def _boundary_conductance(b: Boundary, area: float, half_dz_over_k: np.ndarray) -> np.ndarray | None:
    if b.type == "adiabatic":
        return None
    if b.type == "fixed_temperature":
        return area / half_dz_over_k
    return area / (half_dz_over_k + 1.0 / b.h_W_m2K)


@dataclass
class System:
    A: sp.csr_matrix
    b: np.ndarray
    Gz: np.ndarray
    G_top: np.ndarray | None
    G_bot: np.ndarray | None


def assemble(design: Design, grid: Grid, kxy: np.ndarray, kz: np.ndarray, q: np.ndarray) -> System:
    nz, ny, nx = kxy.shape
    N = nz * ny * nx
    idx = np.arange(N).reshape(nz, ny, nx)
    dz = grid.dz[:, None, None]
    rows, cols, vals = [], [], []
    diag = np.zeros(N)

    def add_faces(i, j, G):
        i, j, G = i.ravel(), j.ravel(), G.ravel()
        rows.extend([i, j])
        cols.extend([j, i])
        vals.extend([-G, -G])
        np.add.at(diag, i, G)
        np.add.at(diag, j, G)

    Gx = (grid.dy * dz) / (grid.dx / 2 / kxy[:, :, :-1] + grid.dx / 2 / kxy[:, :, 1:])
    add_faces(idx[:, :, :-1], idx[:, :, 1:], Gx)
    Gy = (grid.dx * dz) / (grid.dy / 2 / kxy[:, :-1, :] + grid.dy / 2 / kxy[:, 1:, :])
    add_faces(idx[:, :-1, :], idx[:, 1:, :], Gy)
    area_z = grid.dx * grid.dy
    Gz = area_z / (dz[:-1] / 2 / kz[:-1] + dz[1:] / 2 / kz[1:])
    if nz > 1:
        add_faces(idx[:-1], idx[1:], Gz)

    b = q.ravel().copy()
    bnd = design.boundaries
    G_top = _boundary_conductance(bnd.top, area_z, grid.dz[-1] / 2 / kz[-1])
    if G_top is not None:
        np.add.at(diag, idx[-1].ravel(), G_top.ravel())
        np.add.at(b, idx[-1].ravel(), (G_top * bnd.top.T_C).ravel())
    G_bot = _boundary_conductance(bnd.bottom, area_z, grid.dz[0] / 2 / kz[0])
    if G_bot is not None:
        np.add.at(diag, idx[0].ravel(), G_bot.ravel())
        np.add.at(b, idx[0].ravel(), (G_bot * bnd.bottom.T_C).ravel())

    rows.append(np.arange(N))
    cols.append(np.arange(N))
    vals.append(diag)
    A = sp.coo_matrix(
        (np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(N, N)
    ).tocsr()
    return System(A=A, b=b, Gz=Gz, G_top=G_top, G_bot=G_bot)


def solve_linear(sys_: System, x0: np.ndarray | None, tol: float) -> tuple[np.ndarray, int, float]:
    ml = pyamg.smoothed_aggregation_solver(sys_.A, symmetry="symmetric", max_coarse=500)
    residuals: list[float] = []
    x = ml.solve(sys_.b, x0=x0, tol=tol, maxiter=500, accel="cg", residuals=residuals)
    rel = float(np.linalg.norm(sys_.b - sys_.A @ x) / np.linalg.norm(sys_.b))
    if not np.isfinite(rel) or rel > max(tol * 100, 1e-6):
        raise SolverError(f"linear solver did not converge (relative residual {rel:.2e})")
    return x, len(residuals), rel


@dataclass
class SolveOutput:
    grid: Grid
    T: np.ndarray
    mat: np.ndarray
    q: np.ndarray
    system: System
    kxy: np.ndarray
    kz: np.ndarray
    linear_iterations: list[int]
    nonlinear_history_K: list[float]
    rel_residual: float
    warnings: list[str]


def solve(
    design: Design,
    materials: dict[str, dict],
    scenario: str = "nominal",
    scale: float = 1.0,
    log: Log = lambda s: None,
) -> SolveOutput:
    material_ids = sorted(materials)
    missing = {l.material for l in design.layers} | {
        r.material for l in design.layers for r in l.regions
    }
    missing -= set(material_ids)
    if missing:
        raise SolverError(f"unknown materials: {', '.join(sorted(missing))}")

    grid = build_grid(design, scale)
    log(f"grid {grid.nx}×{grid.ny}×{grid.nz} = {grid.nx * grid.ny * grid.nz:,} cells ({scenario} k, scale {scale})")
    mat, q, warnings = rasterize(design, grid, material_ids)
    deposited = q.sum()
    if not math.isclose(deposited, design.total_power_W(), rel_tol=1e-9, abs_tol=1e-12):
        raise SolverError(f"power deposition mismatch: {deposited} vs {design.total_power_W()} W")

    td = design.solver.temperature_dependent_k
    nonlinear = td and any(materials[m].get("temperature_model") for m in material_ids)
    kxy = np.empty(mat.shape)
    kz = np.empty(mat.shape)

    def update_k(T_C):
        for i, mid in enumerate(material_ids):
            sel = mat == i
            if not sel.any():
                continue
            a, c = material_k(materials[mid], scenario, None if T_C is None else T_C[sel], td)
            kxy[sel] = a
            kz[sel] = c

    bnd = [b for b in (design.boundaries.top, design.boundaries.bottom) if b.type != "adiabatic"]
    T_init = max(b.T_C for b in bnd)
    T = np.full(mat.shape, T_init)
    update_k(T if nonlinear else None)

    iters: list[int] = []
    history: list[float] = []
    max_outer = design.solver.max_nonlinear_iterations if nonlinear else 1
    rel = float("nan")
    sys_ = None
    for it in range(max_outer):
        sys_ = assemble(design, grid, kxy, kz, q)
        x, n_it, rel = solve_linear(sys_, T.ravel(), design.solver.rel_tolerance)
        T_new = x.reshape(mat.shape)
        change = float(np.abs(T_new - T).max())
        T = T_new
        iters.append(n_it)
        if nonlinear:
            history.append(change)
            log(f"picard {it + 1}: max ΔT {change:.4f} K, CG iterations {n_it}, residual {rel:.1e}")
            if change < design.solver.nonlinear_tolerance_K:
                break
            if it < max_outer - 1:
                update_k(T)
        else:
            log(f"linear solve: CG iterations {n_it}, residual {rel:.1e}")
    else:
        if nonlinear:
            warnings.append(
                f"Temperature-dependent conductivity did not converge within {max_outer} iterations "
                f"(last change {history[-1]:.3f} K)."
            )
    return SolveOutput(grid, T, mat, q, sys_, kxy, kz, iters, history, rel, warnings)
