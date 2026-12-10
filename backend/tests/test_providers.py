"""CLI-agent providers: the agent is faked, the bridge and session plumbing are real."""

import httpx
import pytest
from fastapi.testclient import TestClient

from fsl import providers


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("FSL_DATA_DIR", str(tmp_path))
    import importlib

    import fsl.store

    importlib.reload(fsl.store)
    import fsl.api

    importlib.reload(fsl.api)
    with TestClient(fsl.api.app) as c:
        yield c


def _fake_detect(*_a, **_k):
    return [{"id": "claude_code", "name": "Claude Code", "kind": "cli", "available": True, "binary": "/bin/claude", "models": [{"id": "haiku"}]}]


def test_providers_endpoint_lists_offline(client):
    r = client.get("/api/assistant/providers").json()
    ids = [p["id"] for p in r["providers"]]
    assert ids[0] == "offline" and "claude_code" in ids and "codex" in ids
    assert r["settings"]["provider"] == "offline"


def test_default_prefers_claude_code_without_consent(client, monkeypatch):
    monkeypatch.delenv("FSL_DEFAULT_PROVIDER")
    monkeypatch.setattr(providers, "detect", _fake_detect)
    s = client.get("/api/assistant/settings").json()
    assert s["provider"] == "claude_code" and s["model"] == "sonnet" and s["allow_remote"] is False


def test_cloud_cli_requires_consent(client, monkeypatch):
    monkeypatch.setattr(providers, "detect", _fake_detect)
    client.put("/api/assistant/settings", json={"provider": "claude_code", "model": "haiku", "allow_remote": False})
    out = client.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "hi"}], "context": {}}).json()
    assert out["provider"] == "blocked" and "Allow sending" in out["reply"]


def test_cli_agent_tools_flow_through_bridge(client, monkeypatch):
    """The fake agent calls the lab tools over HTTP exactly as the MCP server would."""
    monkeypatch.setattr(providers, "detect", _fake_detect)
    designs = client.get("/api/designs").json()
    did = designs[0]["id"]
    seen = {}

    def fake_run(binary, model, system, prompt, api_base, session):
        seen.update(binary=binary, model=model, prompt=prompt)
        post = lambda name, args: client.post("/api/assistant/tool", json={"session": session, "name": name, "args": args}).json()  # noqa: E731
        ctx = post("get_screen_context", {})
        assert ctx["screen"]["design_id"] == did
        prop = post("run_simulation", {"patches": {"boundaries.top.h_W_m2K": 40000}, "label": "stronger cooling"})
        assert prop["status"] == "awaiting user approval"
        return f"Design is {ctx['design']['name']}."

    monkeypatch.setattr(providers, "run_claude", fake_run)
    client.put("/api/assistant/settings", json={"provider": "claude_code", "model": "haiku", "allow_remote": True})
    out = client.post(
        "/api/assistant/chat",
        json={"messages": [{"role": "user", "content": "what am I looking at?"}], "context": {"design_id": did, "tab": "results"}},
    ).json()
    assert out["reply"].startswith("Design is")
    assert seen["model"] == "haiku" and '"tab": "results"' in seen["prompt"]
    assert [c["tool"] for c in out["tool_calls"]] == ["get_screen_context", "run_simulation"]
    assert out["proposals"][0]["design_id"] == did

    # Session is closed after the turn: the bridge refuses stale sessions.
    stale = client.post("/api/assistant/tool", json={"session": "nope", "name": "list_materials", "args": {}}).json()
    assert "error" in stale


def test_agent_failure_falls_back_to_offline(client, monkeypatch):
    monkeypatch.setattr(providers, "detect", _fake_detect)

    def boom(*a, **k):
        raise providers.AgentError("not logged in")

    monkeypatch.setattr(providers, "run_claude", boom)
    client.put("/api/assistant/settings", json={"provider": "claude_code", "model": "haiku", "allow_remote": True})
    out = client.post("/api/assistant/chat", json={"messages": [{"role": "user", "content": "explain the equations"}], "context": {}}).json()
    assert "couldn't sign in" in out["reply"] and out["fallback_reason"] == "not logged in" and out["provider"] == "offline analyst"


def test_ollama_models_parsed(monkeypatch):
    def handler(req):
        return httpx.Response(200, json={"models": [{"name": "qwen3:8b", "details": {"parameter_size": "8B"}}]})

    real = httpx.get
    monkeypatch.setattr(httpx, "get", lambda url, **k: httpx.Client(transport=httpx.MockTransport(handler)).get(url) if "11434" in url else real(url, **k))
    assert providers._ollama_models() == [{"id": "qwen3:8b", "label": "qwen3:8b", "description": "8B"}]
