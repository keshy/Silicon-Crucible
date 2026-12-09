import time

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client(tmp_path_factory, monkeypatch_module):
    data = tmp_path_factory.mktemp("data")
    monkeypatch_module.setenv("FSL_DATA_DIR", str(data))
    import importlib

    import fsl.store

    importlib.reload(fsl.store)
    import fsl.api

    importlib.reload(fsl.api)
    with TestClient(fsl.api.app) as c:
        yield c


@pytest.fixture(scope="module")
def monkeypatch_module():
    mp = pytest.MonkeyPatch()
    yield mp
    mp.undo()


def wait(client, rid, timeout=90):
    t = time.time()
    while time.time() - t < timeout:
        r = client.get(f"/api/runs/{rid}/status").json()
        if r["status"] in ("succeeded", "failed", "cancelled"):
            return r
        time.sleep(0.3)
    raise TimeoutError(rid)


def test_end_to_end(client):
    designs = client.get("/api/designs").json()
    assert len(designs) >= 3
    did = next(d["id"] for d in designs if d["name"].startswith("4-layer"))

    run = client.post("/api/runs", json={"design_id": did, "question": "baseline", "options": {"uncertainty": True}}).json()
    assert wait(client, run["id"])["status"] == "succeeded"
    full = client.get(f"/api/runs/{run['id']}").json()
    assert full["result"]["uncertainty"]
    assert "peak_C" in full["result"]["summary"]

    rep = client.post(f"/api/runs/{run['id']}/reproduce").json()
    assert wait(client, rep["id"])["status"] == "succeeded"
    rr = client.get(f"/api/runs/{rep['id']}").json()["reproduction"]
    assert rr["fingerprint_match"] and rr["input_hash_match"]

    csv_ = client.get(f"/api/runs/{run['id']}/export?format=csv")
    assert csv_.status_code == 200 and "T_max_C" in csv_.text

    chat = client.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "Why is it hot and how can I improve it?"}],
                                                    "context": {"design_id": did, "run_id": run["id"]}}).json()
    assert "Peak" in chat["reply"]
    assert chat["proposals"], chat
    approved = client.post("/api/assistant/approve", json={"proposal": chat["proposals"][0]}).json()
    assert wait(client, approved["id"])["status"] == "succeeded"
    assert client.get("/api/audit").json()


def test_cancel(client):
    designs = client.get("/api/designs").json()
    run = client.post("/api/runs", json={"design_id": designs[0]["id"], "options": {"uncertainty": True}}).json()
    time.sleep(0.5)
    client.post(f"/api/runs/{run['id']}/cancel")
    assert wait(client, run["id"])["status"] == "cancelled"


def test_experiment_and_materials(client):
    exp = client.post("/api/experiments", json={"kind": "stack_height", "params": {"layer_counts": [2, 4]}, "uncertainty": False}).json()
    for r in exp["runs"]:
        assert wait(client, r["id"])["status"] == "succeeded"
    cmp_ = client.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "compare these"}],
                                                    "context": {"experiment_id": exp["id"]}}).json()
    assert "2 layers" in cmp_["reply"]

    si = next(m for m in client.get("/api/materials").json() if m["id"] == "si")
    new = {**si, "k_z_W_mK": {"nominal": 140, "low": 110, "high": 156}, "note": "test"}
    v2 = client.post("/api/materials", json=new).json()
    assert v2["version"] == si["version"] + 1
    impact = client.get("/api/materials/si/impact").json()
    assert impact["impacted_runs"]

    bad = client.post("/api/designs", json={"name": "x"})
    assert bad.status_code == 422
