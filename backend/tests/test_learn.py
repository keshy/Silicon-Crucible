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


def test_final_challenge_is_solvable(client):
    m = km(sim(client, tiers=6, paste="metal", stagger=True))
    assert m["peak_C"] < 90 and m["ir_drop_pct"] < 5 and m["warpage_um"] < 75 and m["cost_usd"] < 200 and m["lifetime_pct"] >= 100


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
    d = client.post("/api/learn/to-design", json={"knobs": {"tiers": 6, "paste": "metal"}, "name": "Mine"}).json()
    assert d["data"]["name"] == "Mine" and d["data"]["mesh"]["cells_x"] == 40
