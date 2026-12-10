"""Canonical, solver-independent design schema (fsl.design/1).

Geometry is a rectilinear layer stack over a common footprint. Each layer has a
base material plus optional rectangular material regions and heat sources. All
units are explicit in field names.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

SCHEMA_VERSION = "fsl.design/1"


class LayerKind(str, Enum):
    logic_die = "logic_die"
    sram = "sram"
    dram = "dram"
    hbm = "hbm"
    interposer = "interposer"
    substrate = "substrate"
    heat_spreader = "heat_spreader"
    tim = "tim"
    bond_interface = "bond_interface"
    beol = "beol"
    tsv_layer = "tsv_layer"
    power_network = "power_network"
    other = "other"


class Rect(BaseModel):
    x_mm: float = Field(ge=0)
    y_mm: float = Field(ge=0)
    w_mm: float = Field(gt=0)
    h_mm: float = Field(gt=0)


class HeatSource(BaseModel):
    id: str
    name: str = ""
    rect: Rect
    power_W: float = Field(ge=0)


class MaterialRegion(BaseModel):
    id: str
    name: str = ""
    rect: Rect
    material: str


class Layer(BaseModel):
    id: str
    name: str
    kind: LayerKind = LayerKind.other
    thickness_um: float = Field(gt=0)
    material: str
    background_power_W: float = Field(default=0, ge=0)
    sources: list[HeatSource] = []
    regions: list[MaterialRegion] = []
    cells_z: int | None = Field(default=None, ge=1, le=64)


class Boundary(BaseModel):
    type: Literal["convection", "adiabatic", "fixed_temperature"] = "convection"
    h_W_m2K: float = Field(default=0, ge=0)
    T_C: float = 25.0

    @model_validator(mode="after")
    def _check(self):
        if self.type == "convection" and self.h_W_m2K <= 0:
            raise ValueError("convection boundary requires h_W_m2K > 0")
        return self


class Boundaries(BaseModel):
    top: Boundary = Boundary(type="convection", h_W_m2K=20000, T_C=25)
    bottom: Boundary = Boundary(type="adiabatic")
    sides: Literal["adiabatic"] = "adiabatic"


class Footprint(BaseModel):
    x_mm: float = Field(gt=0, le=200)
    y_mm: float = Field(gt=0, le=200)


class MeshSettings(BaseModel):
    cells_x: int = Field(default=40, ge=2, le=160)
    cells_y: int = Field(default=40, ge=2, le=160)
    convergence_check: bool = True


class SolverSettings(BaseModel):
    temperature_dependent_k: bool = True
    rel_tolerance: float = Field(default=1e-10, gt=0, le=1e-4)
    max_nonlinear_iterations: int = Field(default=12, ge=1, le=50)
    nonlinear_tolerance_K: float = Field(default=0.01, gt=0)


class Technology(BaseModel):
    """Process, power-delivery, interconnect and economics assumptions used by
    the non-thermal dimensions. Defaults are representative, not a specific node."""

    vdd_V: float = Field(default=0.75, gt=0, le=5)
    package_res_mohm: float = Field(default=0.15, ge=0, description="DC loop resistance of board + package PDN")
    pdn_sheet_res_mohm_sq: float = Field(default=50, gt=0, description="Effective sheet resistance of each die's power grid")
    power_tsv_pitch_um: float = Field(default=150, gt=1)
    tsv_diameter_um: float = Field(default=5, gt=0)
    hybrid_bond_pitch_um: float = Field(default=9, gt=0)
    microbump_pitch_um: float = Field(default=40, gt=0)
    signal_fraction: float = Field(default=0.05, gt=0, lt=1, description="Fraction of bond sites carrying signals; the rest are power, ground and dummy")
    gbps_per_signal: float = Field(default=2, gt=0)
    assembly_T_C: float = Field(default=150, description="Effective stress-free temperature after bonding/underfill cure")
    defect_density_per_cm2: float = Field(default=0.1, ge=0)
    wafer_cost_usd: float = Field(default=17000, gt=0)
    wafer_diameter_mm: float = Field(default=300, gt=0)
    bond_yield_per_interface: float = Field(default=0.99, gt=0, le=1)
    bonding_cost_usd_per_interface: float = Field(default=2.0, ge=0)
    known_good_die: bool = True
    layout: Literal["stack", "side_by_side"] = Field(
        default="stack", description="How active dies are arranged: stacked vertically, or side by side on an interposer (2.5D)"
    )
    chiplet_count: int = Field(default=1, ge=1, le=64, description="Number of side-by-side chiplets (layout=side_by_side)")
    d2d_energy_pj_bit: float = Field(default=0.5, gt=0, description="Energy per bit for a chiplet-to-chiplet link across the interposer")
    d2d_TBps_per_mm: float = Field(default=0.5, gt=0, description="Die-to-die bandwidth per mm of chiplet edge (shoreline)")
    interposer_cost_usd_per_mm2: float = Field(default=0.04, ge=0)
    backside_power: bool = Field(default=False, description="Power delivered through a dedicated network on the back of the die")
    backside_grid_factor: float = Field(default=0.3, gt=0, le=1, description="On-die grid resistance with backside power, relative to front-side")
    node: str = Field(default="generic", description="Process node label, for display")


class Design(BaseModel):
    schema_version: Literal["fsl.design/1"] = SCHEMA_VERSION
    name: str
    description: str = ""
    geometry_class: Literal["conceptual", "manufacturing_accurate"] = "conceptual"
    footprint: Footprint
    layers: list[Layer] = Field(min_length=1, description="Ordered bottom to top")
    boundaries: Boundaries = Boundaries()
    mesh: MeshSettings = MeshSettings()
    solver: SolverSettings = SolverSettings()
    technology: Technology = Technology()

    @field_validator("layers")
    @classmethod
    def _unique_ids(cls, layers: list[Layer]):
        ids = [l.id for l in layers]
        if len(ids) != len(set(ids)):
            raise ValueError("layer ids must be unique")
        return layers

    @model_validator(mode="after")
    def _rects_inside(self):
        fx, fy = self.footprint.x_mm, self.footprint.y_mm
        eps = 1e-9
        for layer in self.layers:
            for item in [*layer.sources, *layer.regions]:
                r = item.rect
                if r.x_mm + r.w_mm > fx + eps or r.y_mm + r.h_mm > fy + eps:
                    raise ValueError(
                        f"layer '{layer.name}': '{item.name or item.id}' extends outside the "
                        f"{fx}x{fy} mm footprint"
                    )
        b = self.boundaries
        if b.top.type == "adiabatic" and b.bottom.type == "adiabatic":
            raise ValueError(
                "all boundaries are adiabatic: no heat path exists, so no steady state is possible"
            )
        return self

    def total_power_W(self) -> float:
        return sum(l.background_power_W + sum(s.power_W for s in l.sources) for l in self.layers)
