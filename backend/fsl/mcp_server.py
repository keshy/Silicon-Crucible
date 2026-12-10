"""Stdio MCP server that exposes the lab's assistant tools to CLI agents.

Every call is forwarded to the running backend (``FSL_API``) so tool use is
audit-logged and proposals reach the chat session (``FSL_CHAT_SESSION``) that
launched the agent.
"""

from __future__ import annotations

import json
import os
from typing import Any

import httpx
from mcp.server.mcpserver import MCPServer

API = os.environ.get("FSL_API", "http://127.0.0.1:8765").rstrip("/")
SESSION = os.environ.get("FSL_CHAT_SESSION", "")

server = MCPServer(
    "fsl",
    instructions="Future Silicon Lab tools. Numbers come from the lab's physics engine; quote them, don't invent them.",
)


def _call(name: str, args: dict) -> str:
    args = {k: v for k, v in args.items() if v is not None}
    r = httpx.post(f"{API}/api/assistant/tool", json={"session": SESSION, "name": name, "args": args}, timeout=120)
    r.raise_for_status()
    return json.dumps(r.json(), default=str)


@server.tool(description="What the user is looking at right now: open design, selected run, layer, tab, experiment. Call this first.")
def get_screen_context() -> str:
    return _call("get_screen_context", {})


@server.tool(description="Layer stack of a design or run snapshot: layers, materials, thicknesses, power, boundaries, technology parameters.")
def inspect_architecture(design_id: str | None = None, run_id: str | None = None) -> str:
    return _call("inspect_architecture", {"design_id": design_id, "run_id": run_id})


@server.tool(description="Peak temperature, its location, and the temperature budget through the hotspot column for a completed run.")
def inspect_hotspot(run_id: str) -> str:
    return _call("inspect_hotspot", {"run_id": run_id})


@server.tool(
    description="Engineering scorecard for a completed run: thermal, power delivery (IR drop), interconnect/bandwidth, "
    "mechanical stress & warpage, reliability/lifetime, yield & cost. Optionally a single dimension id."
)
def inspect_dimensions(run_id: str, dimension: str | None = None) -> str:
    return _call("inspect_dimensions", {"run_id": run_id, "dimension": dimension})


@server.tool(description="Compare completed runs side by side across all dimensions. Give run_ids or an experiment_id.")
def compare_experiments(run_ids: list[str] | None = None, experiment_id: str | None = None) -> str:
    return _call("compare_experiments", {"run_ids": run_ids, "experiment_id": experiment_id})


@server.tool(description="Accepted material record: thermal, mechanical and electrical properties with ranges, maturity, provenance.")
def get_material_properties(material_id: str) -> str:
    return _call("get_material_properties", {"material_id": material_id})


@server.tool(description="List available material ids with nominal conductivity and maturity.")
def list_materials() -> str:
    return _call("list_materials", {})


@server.tool(description="Explain the lab's models. topic: governing_equation | discretization | boundaries | verification | dimensions.")
def explain_physics(topic: str) -> str:
    return _call("explain_physics", {"topic": topic})


@server.tool(
    description="PROPOSE a what-if simulation: a variant with dotted-path patches, e.g. "
    "{'layers.tim.material': 'tim_indium', 'boundaries.top.h_W_m2K': 40000, 'technology.vdd_V': 0.8}. "
    "List items are addressed by id. The user must approve it in the chat before it runs."
)
def run_simulation(patches: dict[str, Any], label: str, design_id: str | None = None, run_id: str | None = None, rationale: str = "") -> str:
    return _call("run_simulation", {"patches": patches, "label": label, "design_id": design_id, "run_id": run_id, "rationale": rationale})


@server.tool(description="Propose a new version of a material record. It goes to the review queue and is never auto-accepted. Include a citation.")
def propose_library_update(material_id: str, changes: dict[str, Any], citation: str) -> str:
    return _call("propose_library_update", {"material_id": material_id, "changes": changes, "citation": citation})


@server.tool(
    description="Curated, sourced snapshot of industry practice: improvement levers, reference architectures (Intel 14A/18A, "
    "TSMC A14/A16/N2), shipped products. Optional topic filter. Use for real-world questions and cite its sources."
)
def get_industry_landscape(topic: str | None = None) -> str:
    return _call("get_industry_landscape", {"topic": topic})


@server.tool(
    description="PROPOSE Learn-mode sandbox settings (user clicks to apply). knobs: tiers 1-12, power_W 1-60, arch stack|chiplets|monolithic, "
    "node n3|n2|a14, power_side front|back, cooling passive|laptop|desktop|liquid|jet, paste basic|metal, lid copper|diamond, "
    "bond hybrid|bumps, stagger, power_vias sparse|normal|dense, board organic|glass, process new|maturing|mature, kgd."
)
def propose_learn_setup(knobs: dict[str, Any], label: str, rationale: str = "") -> str:
    return _call("propose_learn_setup", {"knobs": knobs, "label": label, "rationale": rationale})


if __name__ == "__main__":
    server.run("stdio")
