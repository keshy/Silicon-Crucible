import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    mp = pytest.MonkeyPatch()
    mp.setenv("FSL_DATA_DIR", str(tmp_path_factory.mktemp("learn")))
    import importlib

    import fsl.store

    importlib.reload(fsl.store)
    import fsl.api

    importlib.reload(fsl.api)
    with TestClient(fsl.api.app) as c:
        yield c
    mp.undo()


def sim(client, **knobs):
    r = client.post("/api/learn/simulate", json={"knobs": knobs})
    assert r.status_code == 200, r.text
    return r.json()["run"]


def km(run):
    return run["result"]["summary"]["key_metrics"]


def test_lesson_runs_are_ephemeral_and_cached(client):
    a = sim(client, tiers=2)
    b = sim(client, tiers=2)
    assert a["id"] == b["id"] and a["id"].startswith("learn_")
    assert all(not r["id"].startswith("learn_") for r in client.get("/api/runs").json())
    assert client.get(f"/api/runs/{a['id']}").json()["status"] == "succeeded"


def test_knobs_move_the_physics_in_the_taught_direction(client):
    base = km(sim(client, tiers=1, power_W=48))
    assert km(sim(client, tiers=1, power_W=48, paste="metal"))["peak_C"] < base["peak_C"] - 15
    assert km(sim(client, tiers=1, power_W=48, cooling="laptop"))["peak_C"] > base["peak_C"] + 30
    assert km(sim(client, tiers=2, board="glass"))["warpage_um"] < km(sim(client, tiers=2))["warpage_um"] / 5
    assert km(sim(client, tiers=8, power_vias="dense"))["ir_drop_pct"] < km(sim(client, tiers=8, power_vias="sparse"))["ir_drop_pct"]
    assert km(sim(client, tiers=8, kgd=False))["stack_yield_pct"] < km(sim(client, tiers=8, kgd=True))["stack_yield_pct"]


def _passes_final(m):
    return (
        m["peak_C"] < 90 and m["ir_drop_pct"] < 5 and abs(m["warpage_um"]) < 100 and m["lifetime_pct"] >= 100
        and m["cost_usd"] is not None and m["cost_usd"] < 450 and m["energy_pJ_bit"] <= 3.2
    )


def test_final_challenge_has_more_than_one_answer(client):
    stack = km(sim(client, tiers=8, arch="stack", cooling="liquid", paste="metal", lid="diamond", stagger=True, power_vias="dense"))
    chiplets = km(sim(client, tiers=8, arch="chiplets", node="n2", board="glass"))
    flat = km(sim(client, tiers=8, arch="monolithic", board="glass"))
    assert _passes_final(stack) and _passes_final(chiplets) and not _passes_final(flat)


def test_architecture_choices_trade_off(client):
    flat = km(sim(client, tiers=12, arch="monolithic"))
    chip = km(sim(client, tiers=12, arch="chiplets"))
    stack = km(sim(client, tiers=12, arch="stack"))
    assert flat.get("exceeds_reticle") and flat["cost_usd"] is None
    assert chip["cost_usd"] < 600 and chip["peak_C"] < 95
    assert chip["energy_pJ_bit"] > chip["energy_2d_pJ_bit"] > stack["energy_pJ_bit"]
    assert stack["peak_C"] > 150
    assert km(sim(client, tiers=8, arch="monolithic"))["stack_yield_pct"] < km(sim(client, tiers=8, arch="chiplets"))["stack_yield_pct"]


def test_backside_power_trades_heat_for_voltage(client):
    front = km(sim(client, tiers=1, power_W=60, power_vias="sparse"))
    back = km(sim(client, tiers=1, power_W=60, power_vias="sparse", power_side="back"))
    assert back["ir_drop_pct"] < front["ir_drop_pct"] * 0.6 and back["peak_C"] > front["peak_C"]
    fixed = km(sim(client, tiers=1, power_W=60, power_vias="sparse", power_side="back", paste="metal"))
    assert fixed["ir_drop_pct"] < 5 and fixed["peak_C"] < 100


def test_newer_nodes_are_cooler_but_pricier(client):
    n3, n2, a14 = (km(sim(client, tiers=1, power_W=48, node=n)) for n in ("n3", "n2", "a14"))
    assert n3["peak_C"] > n2["peak_C"] > a14["peak_C"]
    assert n3["cost_usd"] < n2["cost_usd"] < a14["cost_usd"]
    assert n2["peak_C"] < 95 and n2["cost_usd"] < 50 and a14["cost_usd"] >= 50


def test_landscape_and_learn_setup_tools(client):
    data = client.get("/api/learn/landscape").json()
    assert {r["id"] for r in data["reference_archs"]} == {"intel_14a", "tsmc_a14"}
    assert all(ex["url"].startswith("http") for lever in data["levers"] for ex in lever["examples"])
    for lever in data["levers"]:
        if lever.get("try"):
            r = client.post("/api/learn/simulate", json={"knobs": lever["try"]["knobs"]})
            assert r.status_code == 200 and r.json()["run"]["status"] == "succeeded", lever["id"]
    reply = client.post(
        "/api/assistant/chat",
        json={"messages": [{"role": "user", "content": "What is backside power and who uses it?"}], "context": {"mode": "learn", "page": "landscape"}},
    ).json()
    assert "PowerVia" in reply["reply"] and any(p["type"] == "learn_setup" for p in reply["proposals"])
    idea = client.post(
        "/api/assistant/chat",
        json={"messages": [{"role": "user", "content": "What if we put the cache memory under the cores?"}], "context": {"mode": "learn", "page": "ideas"}},
    ).json()
    assert "V-Cache" in idea["reply"]


def test_assistant_tools_see_lesson_runs(client):
    run = sim(client, tiers=4)
    out = client.post("/api/assistant/tool", json={"session": "x", "name": "inspect_hotspot", "args": {"run_id": run["id"]}}).json()
    assert "error" in out  # no session: bridge refuses
    reply = client.post(
        "/api/assistant/chat",
        json={"messages": [{"role": "user", "content": "why is it hot?"}], "context": {"run_id": run["id"], "mode": "learn"}},
    ).json()
    assert "Peak" in reply["reply"]


def test_graduate_to_lab_design(client):
    d = client.post("/api/learn/to-design", json={"knobs": {"tiers": 6, "paste": "metal", "arch": "chiplets"}, "name": "Mine"}).json()
    assert d["data"]["name"] == "Mine" and d["data"]["mesh"]["cells_x"] == 40


def test_idea_starters_match_sensible_levers():
    from fsl.assistant import landscape_matches

    top = lambda q: landscape_matches(q)[0]["id"]  # noqa: E731
    assert top("Use light instead of copper wires between chiplets") == "cpo"
    assert top("Cool the chip from both the top and the bottom") == "cooling"
    assert top("what does backside power buy me") == "bspdn"
    assert {h["id"] for h in landscape_matches("Intel 14A vs TSMC A14")} >= {"intel_14a", "tsmc_a14"}
