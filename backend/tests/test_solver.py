import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from fsl import runner, templates, validation
from fsl.schema import Design

SEED = {m["id"]: {**m, "version": 1} for m in json.loads((Path(__file__).parents[1] / "fsl/data/materials_seed.json").read_text())}


@pytest.mark.parametrize("bench", validation.BENCHMARKS, ids=lambda b: b.__name__)
def test_analytical_benchmarks(bench):
    r = bench()
    assert r["passed"], r


def test_rejects_all_adiabatic():
    d = templates.stack_design(2)
    d["boundaries"] = {"top": {"type": "adiabatic"}, "bottom": {"type": "adiabatic"}}
    with pytest.raises(ValidationError, match="no heat path"):
        Design.model_validate(d)


def test_rejects_source_outside_footprint():
    d = templates.stack_design(2)
    d["layers"][2]["sources"][0]["rect"]["x_mm"] = 9.5
    with pytest.raises(ValidationError, match="outside"):
        Design.model_validate(d)


def test_unknown_material_fails_explicitly():
    d = templates.stack_design(2)
    d["layers"][-1]["material"] = "unobtainium"
    with pytest.raises(Exception, match="unknown materials"):
        runner.execute(d, SEED, {}, log=lambda m: None)


def test_stack_run_conserves_energy_and_is_deterministic():
    d = templates.stack_design(4)
    a = runner.execute(d, SEED, {}, log=lambda m: None)
    b = runner.execute(d, SEED, {}, log=lambda m: None)
    s = a["summary"]
    assert abs(s["energy_balance_rel_error"]) < 1e-8
    assert abs(s["heat_out_top_W"] + s["heat_out_bottom_W"] - 48) < 1e-6
    assert a["result_fingerprint"] == b["result_fingerprint"]
    assert a["convergence"]["ok"]
    assert a["limitations"]


def test_more_layers_run_hotter():
    peaks = [runner.execute(d, SEED, {}, log=lambda m: None)["summary"]["peak_C"]
             for _, d in templates.experiment_variants("stack_height", {"layer_counts": [2, 4, 8]})]
    assert peaks == sorted(peaks)


def test_better_spreader_runs_cooler():
    runs = dict(templates.experiment_variants("material_substitution", {"materials": ["cu", "diamond_cvd"]}))
    cu = runner.execute(runs["cu"], SEED, {}, log=lambda m: None)["summary"]["peak_C"]
    dia = runner.execute(runs["diamond_cvd"], SEED, {}, log=lambda m: None)["summary"]["peak_C"]
    assert dia < cu


def test_uncertainty_envelope_brackets_nominal():
    r = runner.execute(templates.stack_design(2), SEED, {"uncertainty": True}, log=lambda m: None)
    u = r["uncertainty"]
    assert u["peak_C_high_k"] < r["summary"]["peak_C"] < u["peak_C_low_k"]
