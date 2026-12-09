import json

import httpx
import pytest

from fsl import assistant as assistant_mod
from fsl.assistant import Assistant
from fsl.store import Store


@pytest.fixture
def asst(tmp_path, monkeypatch):
    monkeypatch.setattr(Assistant, "_api_key", staticmethod(lambda: None))
    return Assistant(Store(tmp_path / "lab.sqlite"))


def _mock_client(monkeypatch, responses, seen):
    def handler(request: httpx.Request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json=responses.pop(0))

    real = httpx.Client
    monkeypatch.setattr(assistant_mod.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


def test_tool_calling_loop(asst, monkeypatch):
    asst.update_settings({"provider": "openai_compatible", "base_url": "http://localhost:11434/v1", "model": "fake"})
    seen = []
    responses = [
        {"choices": [{"message": {"content": "", "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "get_material_properties", "arguments": json.dumps({"material_id": "si"})}},
            {"id": "c2", "type": "function", "function": {"name": "search_research", "arguments": json.dumps({"query": "BAs"})}},
        ]}}]},
        {"choices": [{"message": {"content": "Silicon is 148 W/m·K nominal."}}]},
    ]
    _mock_client(monkeypatch, responses, seen)
    out = asst.chat([{"role": "user", "content": "what is si?"}], {"design_id": None, "run_id": None})
    assert out["reply"] == "Silicon is 148 W/m·K nominal."
    assert [c["tool"] for c in out["tool_calls"]] == ["get_material_properties", "search_research"]
    tool_msgs = [m for m in seen[1]["messages"] if m["role"] == "tool"]
    assert '"k_z_W_mK"' in tool_msgs[0]["content"]
    assert "Phase 3" in tool_msgs[1]["content"]
    assert len(seen[0]["tools"]) == len(assistant_mod.TOOLS)
    assert asst.store.audit_log()


def test_remote_endpoint_requires_consent(asst):
    asst.update_settings({"provider": "openai_compatible", "base_url": "https://api.example.com/v1", "allow_remote": False})
    out = asst.chat([{"role": "user", "content": "hi"}], {})
    assert out["provider"] == "blocked"


def test_library_proposal_enters_review_queue(asst):
    out = asst.call_tool(
        "propose_library_update",
        {"material_id": "diamond_cvd", "changes": {"k_z_W_mK": {"nominal": 2000, "low": 1500, "high": 2200}}, "citation": "test"},
        "test",
    )
    assert out["status"] == "in review queue"
    assert asst.store.latest_materials()["diamond_cvd"]["k_z_W_mK"]["nominal"] == 1800
    assert asst.store.proposals()[0]["id"] == "diamond_cvd"
    bad = asst.call_tool("propose_library_update", {"material_id": "si", "changes": {"name": "x"}, "citation": "c"}, "test")
    assert "error" in bad
