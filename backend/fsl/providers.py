"""Detect locally available AI providers and run CLI agents headless.

Claude Code and Codex are driven non-interactively with every built-in tool
disabled (no shell, no file edits) and a single MCP server, ``fsl``, that
exposes the lab's read-only and proposal tools. The agent therefore sees the
same capabilities as any other provider, and proposals still need approval.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

from .store import DATA_DIR

BACKEND_DIR = Path(__file__).resolve().parent.parent
AGENT_TIMEOUT_S = float(os.environ.get("FSL_AGENT_TIMEOUT_S", "300"))
_EXTRA_PATHS = ["~/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "~/.npm-global/bin", "~/.bun/bin"]

CLAUDE_MODELS = [
    {"id": "sonnet", "label": "Sonnet (latest)"},
    {"id": "opus", "label": "Opus (latest)"},
    {"id": "haiku", "label": "Haiku (latest, fastest)"},
]

_cache: dict[str, tuple[float, object]] = {}


def _cached(key: str, ttl: float, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    val = fn()
    _cache[key] = (time.time(), val)
    return val


def find_binary(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    for d in _EXTRA_PATHS:
        p = Path(d).expanduser() / name
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return None


def _claude_default_model() -> str | None:
    try:
        return json.loads((Path.home() / ".claude" / "settings.json").read_text()).get("model")
    except Exception:  # noqa: BLE001
        return None


def _codex_models(binary: str) -> list[dict]:
    try:
        out = subprocess.run([binary, "debug", "models"], capture_output=True, text=True, timeout=20)
        data = json.loads(out.stdout)
    except Exception:  # noqa: BLE001
        return []
    models = data.get("models", data) if isinstance(data, dict) else data
    rows = []
    for m in models or []:
        if not isinstance(m, dict) or m.get("visibility", "list") != "list":
            continue
        mid = m.get("slug") or m.get("id") or m.get("model")
        if mid:
            rows.append({"id": mid, "label": m.get("display_name") or mid, "description": m.get("description", "")})
    return rows


def _openai_models(base_url: str, timeout: float = 0.6) -> list[dict] | None:
    try:
        r = httpx.get(base_url.rstrip("/") + "/models", timeout=timeout)
        r.raise_for_status()
        return [{"id": m["id"], "label": m["id"]} for m in r.json().get("data", [])]
    except Exception:  # noqa: BLE001
        return None


def _ollama_models() -> list[dict] | None:
    try:
        r = httpx.get("http://localhost:11434/api/tags", timeout=0.6)
        r.raise_for_status()
        return [
            {"id": m["name"], "label": m["name"], "description": m.get("details", {}).get("parameter_size", "")}
            for m in r.json().get("models", [])
        ]
    except Exception:  # noqa: BLE001
        return None


def detect(refresh: bool = False) -> list[dict]:
    if refresh:
        _cache.clear()
    providers = [
        {
            "id": "offline",
            "name": "Built-in analyst (no AI)",
            "kind": "offline",
            "available": True,
            "local": True,
            "detail": "Instant, rule-based answers from the lab's own numbers. No language model, so it can't handle open-ended questions.",
            "models": [{"id": "default", "label": "Deterministic analyst"}],
        }
    ]

    claude = find_binary("claude")
    if claude:
        default = _claude_default_model()
        models = [{"id": "default", "label": f"Your Claude Code default{f' ({default})' if default else ''}"}, *CLAUDE_MODELS]
        version = _cached("claude_ver", 3600, lambda: _version(claude))
        providers.append(
            {
                "id": "claude_code",
                "name": "Claude Code",
                "kind": "cli",
                "available": True,
                "local": False,
                "binary": claude,
                "version": version,
                "detail": "Uses your Claude Code login. Runs headless with only the lab's tools (no shell or file access).",
                "models": models,
            }
        )
    else:
        providers.append({"id": "claude_code", "name": "Claude Code", "kind": "cli", "available": False, "detail": "`claude` not found on PATH", "models": []})

    codex = find_binary("codex")
    if codex:
        models = _cached("codex_models", 600, lambda: _codex_models(codex))
        providers.append(
            {
                "id": "codex",
                "name": "Codex",
                "kind": "cli",
                "available": bool(models),
                "local": False,
                "binary": codex,
                "version": _cached("codex_ver", 3600, lambda: _version(codex)),
                "detail": "Uses your Codex login. Runs in a read-only sandbox with only the lab's tools.",
                "models": models or [],
            }
        )
    else:
        providers.append({"id": "codex", "name": "Codex", "kind": "cli", "available": False, "detail": "`codex` not found on PATH", "models": []})

    ollama = _ollama_models()
    providers.append(
        {
            "id": "ollama",
            "name": "Ollama",
            "kind": "openai_compatible",
            "base_url": "http://localhost:11434/v1",
            "available": bool(ollama),
            "local": True,
            "detail": "Local models served by Ollama." if ollama is not None else "Ollama not running on localhost:11434",
            "models": ollama or [],
        }
    )
    lms = _openai_models("http://localhost:1234/v1")
    providers.append(
        {
            "id": "lmstudio",
            "name": "LM Studio",
            "kind": "openai_compatible",
            "base_url": "http://localhost:1234/v1",
            "available": bool(lms),
            "local": True,
            "detail": "Local models served by LM Studio." if lms is not None else "LM Studio server not running on localhost:1234",
            "models": lms or [],
        }
    )
    providers.append(
        {
            "id": "openai_compatible",
            "name": "Custom OpenAI-compatible endpoint",
            "kind": "openai_compatible",
            "available": True,
            "local": None,
            "detail": "Any /v1/chat/completions server. API key is stored in the macOS Keychain.",
            "models": [],
        }
    )
    return providers


def _version(binary: str) -> str:
    try:
        return subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:  # noqa: BLE001
        return ""


# ---------------------------------------------------------------- CLI runners


def _workdir() -> Path:
    d = DATA_DIR / "agent-workdir"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _mcp_env(api_base: str, session: str) -> dict:
    return {"FSL_API": api_base, "FSL_CHAT_SESSION": session, "PYTHONPATH": str(BACKEND_DIR)}


class AgentError(RuntimeError):
    pass


def _clean_env() -> dict:
    env = dict(os.environ)
    for k in ("FSL_CHAT_SESSION", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"):
        env.pop(k, None)
    return env


def run_claude(binary: str, model: str, system: str, prompt: str, api_base: str, session: str) -> str:
    cfg = {"mcpServers": {"fsl": {"type": "stdio", "command": sys.executable, "args": ["-m", "fsl.mcp_server"], "env": _mcp_env(api_base, session)}}}
    cmd = [
        binary, "-p",
        "--output-format", "json",
        "--system-prompt", system,
        "--tools", "",
        "--mcp-config", json.dumps(cfg),
        "--strict-mcp-config",
        "--allowedTools", "mcp__fsl",
        "--no-session-persistence",
    ]
    if model and model != "default":
        cmd += ["--model", model]
    try:
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True, timeout=AGENT_TIMEOUT_S, cwd=_workdir(), env=_clean_env())
    except subprocess.TimeoutExpired as e:
        raise AgentError(f"Claude Code timed out after {AGENT_TIMEOUT_S:.0f}s") from e
    try:
        data = json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception as e:  # noqa: BLE001
        raise AgentError(f"Claude Code exited {proc.returncode}: {(proc.stderr or proc.stdout)[-600:]}") from e
    if data.get("is_error"):
        raise AgentError(f"Claude Code error: {data.get('result') or data.get('subtype')}")
    return data.get("result") or ""


def _toml(v) -> str:
    return json.dumps(v)


def run_codex(binary: str, model: str, system: str, prompt: str, api_base: str, session: str) -> str:
    env_items = ", ".join(f"{k} = {_toml(v)}" for k, v in _mcp_env(api_base, session).items())
    with tempfile.NamedTemporaryFile("r", suffix=".txt", delete=False) as f:
        out_file = f.name
    cmd = [
        binary, "exec",
        "--skip-git-repo-check", "--ephemeral", "--ignore-user-config",
        "--sandbox", "read-only",
        "-c", 'approval_policy="never"',
        "-c", f"mcp_servers.fsl.command={_toml(sys.executable)}",
        "-c", 'mcp_servers.fsl.args=["-m", "fsl.mcp_server"]',
        "-c", f"mcp_servers.fsl.env={{ {env_items} }}",
        "-c", "mcp_servers.fsl.default_tools_approval_mode=\"approve\"",
        "-o", out_file,
    ]
    if model and model != "default":
        cmd += ["-m", model]
    cmd.append("-")
    try:
        proc = subprocess.run(
            cmd, input=f"{system}\n\n{prompt}", capture_output=True, text=True, timeout=AGENT_TIMEOUT_S, cwd=_workdir(), env=_clean_env()
        )
    except subprocess.TimeoutExpired as e:
        raise AgentError(f"Codex timed out after {AGENT_TIMEOUT_S:.0f}s") from e
    try:
        text = Path(out_file).read_text().strip()
    finally:
        Path(out_file).unlink(missing_ok=True)
    if proc.returncode != 0 or not text:
        tail = "\n".join(l for l in (proc.stderr or "").splitlines() if "ERROR" in l or "error" in l)[-600:]
        raise AgentError(f"Codex exited {proc.returncode}: {tail or (proc.stderr or '')[-600:]}")
    return text
