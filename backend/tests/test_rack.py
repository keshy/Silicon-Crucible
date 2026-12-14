from fastapi.testclient import TestClient

from fsl import rack

H100_CLUSTER = {"topology": "scaleout", "primary": {"accel": "h100", "count": 64}}
NVL72 = {"topology": "scaleup", "primary": {"accel": "gb200", "count": 72}}
HETERO = {"topology": "pcie", "primary": {"accel": "mi300x", "count": 16}, "secondary": {"accel": "rngd", "count": 48}}


def run(cfg, **kw):
    out = rack.simulate({**cfg, **kw})
    assert out["ok"], out
    return out


def test_one_host_cuts_the_host_tax():
    same = {"primary": {"accel": "mi300x", "count": 64}}
    cluster = run({"topology": "scaleout", **same})
    node = run({"topology": "pcie", **same})
    assert cluster["servers"] == 8 and node["servers"] == 1
    assert node["power_kW"]["host"] + node["power_kW"]["network"] < cluster["power_kW"]["host"] + cluster["power_kW"]["network"]
    assert node["host_tax_pct"] < cluster["host_tax_pct"]
    assert node["perf"]["tokens_s"] == cluster["perf"]["tokens_s"]
    assert node["tokens_per_kWh"] > cluster["tokens_per_kWh"]


def test_fast_links_matter_for_training_not_small_models():
    pcie = run(HETERO, workload="finetune")
    cluster = run(H100_CLUSTER, workload="finetune")
    scaleup = run(NVL72, workload="finetune")
    assert scaleup["perf"]["comm_pct"] < cluster["perf"]["comm_pct"]
    assert scaleup["perf"]["comm_pct"] < pcie["perf"]["comm_pct"]
    small = run(H100_CLUSTER, workload="agentic", small_share=0.95)
    assert small["perf"]["models"][0]["runs_on"][0]["comm_pct"] == 0


def test_rack_scale_domain_needs_liquid_and_one_vendor():
    out = run(NVL72)
    assert out["cooling"]["type"] == "liquid" and out["cooling"]["racks"] == 1
    bad = rack.simulate({"topology": "scaleup", "primary": {"accel": "gb200", "count": 36}, "secondary": {"accel": "rngd", "count": 8}})
    assert not bad["ok"]
    assert not rack.simulate({"topology": "pcie", "primary": {"accel": "h100", "count": 80}})["ok"]


def test_huge_model_must_be_split_and_pays_for_links():
    out = run(H100_CLUSTER, workload="big")
    r = out["perf"]["models"][0]["runs_on"][0]
    assert r["group"] > 1 and r["comm_pct"] > 0


def test_routing_never_hurts_and_power_is_compared_per_token():
    on = run(HETERO, workload="agentic", routing=True)
    off = run(HETERO, workload="agentic", routing=False)
    assert on["perf"]["tokens_s"] >= off["perf"]["tokens_s"] * 0.999
    small = run({"topology": "pcie", "primary": {"accel": "rngd", "count": 64}})
    big = run(H100_CLUSTER)
    assert small["power_kW"]["facility"] < big["power_kW"]["facility"]
    assert small["perf"]["tokens_s"] < big["perf"]["tokens_s"]


def test_rack_challenge_has_an_answer():
    out = run({"topology": "pcie", "primary": {"accel": "mi300x", "count": 48}}, workload="agentic")
    assert out["perf"]["tokens_s"] >= 300000 and out["power_kW"]["it"] <= 40 and out["cooling"]["type"] == "air", out
    same_chips_more_hosts = run({"topology": "scaleout", "primary": {"accel": "mi300x", "count": 48}}, workload="agentic")
    assert same_chips_more_hosts["perf"]["tokens_s"] >= 300000 and same_chips_more_hosts["power_kW"]["it"] > 40
    assert run(H100_CLUSTER)["power_kW"]["it"] > 40


def test_calibration_matches_published_systems():
    assert 51 <= run(H100_CLUSTER)["power_kW"]["it"] <= 82
    assert 90 <= run(NVL72)["power_kW"]["it"] <= 132
    assert 11 <= run({"topology": "pcie", "primary": {"accel": "rngd", "count": 64}})["power_kW"]["it"] <= 14
    cat = rack.load()
    assert len(cat["references"]) == 3 and cat["ladder"] and cat["compare"]
    assert all(c.get("flag") for c in next(r for r in cat["references"] if r["id"] == "symphony")["claims"])


def test_rack_api_uses_the_learn_chip(tmp_path, monkeypatch):
    monkeypatch.setenv("FSL_DB", str(tmp_path / "lab.sqlite"))
    import fsl.api

    with TestClient(fsl.api.app) as c:
        cat = c.get("/api/learn/rack").json()
        assert {"scaleout", "scaleup", "pcie"} <= set(cat["topologies"])
        r = c.post(
            "/api/learn/rack",
            json={"config": {"topology": "pcie", "primary": {"accel": "custom", "count": 32}, "workload": "agentic"}, "chip_knobs": {"tiers": 8, "arch": "chiplets", "node": "n2"}},
        ).json()
        assert r["ok"] and r["custom_chip"]["fp8_TFLOPS"] > 0
        hot = c.post(
            "/api/learn/rack",
            json={"config": {"topology": "pcie", "primary": {"accel": "custom", "count": 8}}, "chip_knobs": {"tiers": 8, "arch": "stack", "cooling": "laptop"}},
        ).json()
        assert hot["custom_chip"]["throttled"] and any("throttled" in n for n in hot["notes"])
