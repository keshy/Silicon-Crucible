import json
from pathlib import Path

import pytest

from fsl import dimensions, runner, templates

SEED = json.loads((Path(__file__).parent.parent / "fsl" / "data" / "materials_seed.json").read_text())
MATS = {m["id"]: {**m, "version": 1} for m in SEED}


def _run(design):
    return runner.execute(design, MATS, {"uncertainty": False, "convergence_check": False}, log=lambda m: None)


@pytest.fixture(scope="module")
def sweep():
    return {label: _run(d) for label, d in templates.experiment_variants("stack_height", {"layer_counts": [2, 8]})}


def _dim(res, did):
    return next(d for d in res["dimensions"] if d["id"] == did)


def test_every_run_has_six_scored_dimensions(sweep):
    for res in sweep.values():
        ids = [d["id"] for d in res["dimensions"]]
        assert sorted(ids) == sorted(["thermal", "power", "interconnect", "mechanical", "reliability", "yield"])
        for d in res["dimensions"]:
            assert d["status"] in ("good", "warn", "bad", "n/a")
            assert d["headline"] and d["learn"] and d["metrics"]
        km = res["summary"]["key_metrics"]
        assert {"ir_drop_pct", "warpage_um", "cost_usd", "lifetime_pct"} <= set(km)


def test_taller_stacks_trade_offs(sweep):
    short, tall = sweep["2 layers"]["summary"]["key_metrics"], sweep["8 layers"]["summary"]["key_metrics"]
    assert tall["ir_drop_pct"] > short["ir_drop_pct"]
    assert tall["lifetime_pct"] < short["lifetime_pct"]
    assert tall["stack_yield_pct"] < short["stack_yield_pct"]
    assert tall["cost_usd"] > short["cost_usd"]


def test_power_delivery_budget_adds_up(sweep):
    d = _dim(sweep["8 layers"], "power")
    assert d["maps"]
    total = next(m["value"] for m in d["metrics"] if m["label"] == "Worst IR drop")
    assert total > 0


def test_lattice_factor_monotonic():
    assert dimensions.lattice_factor(0.01) > dimensions.lattice_factor(0.05) > dimensions.lattice_factor(0.2) > 0


def test_symmetric_laminate_does_not_bend():
    layer = {"t": 100e-6, "E": 150e9, "nu": 0.3, "a": 2.6e-6}
    cu = {"t": 20e-6, "E": 120e9, "nu": 0.3, "a": 16.7e-6}
    _, kappa, _ = dimensions.laminate([cu, layer, cu], [-100, -100, -100])
    assert abs(kappa) < 1e-9


def test_no_mismatch_no_stress():
    layer = {"t": 100e-6, "E": 150e9, "nu": 0.3, "a": 2.6e-6}
    _, kappa, stresses = dimensions.laminate([layer, dict(layer)], [-150, -150])
    assert abs(kappa) < 1e-12 and max(st["max_abs_MPa"] for st in stresses) < 1e-6
