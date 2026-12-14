from __future__ import annotations

import csv
import io
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from . import runner, templates, validation
from .assistant import Assistant
from .jobs import JobManager
from .schema import Design
from .solver import thermal_fv
from .store import Store

store: Store
jobs: JobManager
assistant: Assistant
_validation_cache: dict = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    global store, jobs, assistant
    store = Store()
    store.mark_interrupted()
    jobs = JobManager(store)
    assistant = Assistant(store, api_base=f"http://127.0.0.1:{os.environ.get('FSL_PORT', '8765')}")
    if not store.list_designs():
        for key in ("planar", "logic_sram", "dual_sided", "stack4"):
            store.save_design(templates.TEMPLATES[key]["build"]())
    yield


app = FastAPI(title="Future Silicon Lab", version="0.1.0", lifespan=lifespan)


def _validate(data: dict) -> Design:
    try:
        return Design.model_validate(data)
    except ValidationError as e:
        raise HTTPException(422, detail=[{"loc": ".".join(map(str, err["loc"])), "msg": err["msg"]} for err in e.errors()])


def _material_refs(d: Design) -> set[str]:
    return {l.material for l in d.layers} | {r.material for l in d.layers for r in l.regions}


def _submit_run(data: dict, *, design_id=None, experiment_id=None, label=None, question="", options=None, reproduces=None,
                materials=None) -> dict:
    d = _validate(data)
    options = {"uncertainty": bool((options or {}).get("uncertainty"))}
    if materials is None:
        try:
            materials = store.resolve_materials(_material_refs(d))
        except KeyError as e:
            raise HTTPException(422, detail=str(e))
    ih = runner.input_hash(data, materials, options)
    rid = store.create_run(
        design_id=design_id, experiment_id=experiment_id, label=label, question=question, design=data, materials=materials,
        options=options, environment=runner.environment(), input_hash=ih, reproduces=reproduces,
    )
    jobs.submit(rid)
    return store.get_run(rid, full=False)


# ---------------- learn mode ----------------
@app.post("/api/learn/simulate")
def learn_simulate(body: dict = Body(...)):
    from . import learn

    return {"run": _learn_run(body.get("knobs") or {}), "knobs": {**learn.DEFAULT_KNOBS, **(body.get("knobs") or {})}}


@app.get("/api/learn/rack")
def learn_rack_catalogue():
    from . import rack

    return rack.load()


@app.post("/api/learn/rack")
def learn_rack(body: dict = Body(...)):
    from . import rack

    cfg = body.get("config") or {}
    custom = None
    if any((cfg.get(s) or {}).get("accel") == "custom" for s in ("primary", "secondary")):
        run = _learn_run(body.get("chip_knobs") or {})
        km = run["result"]["summary"]["key_metrics"]
        power = sum(s["power_W"] for l in run["design_snapshot"]["layers"] for s in l.get("sources", []))
        custom = rack.custom_from_learn(body.get("chip_knobs") or {}, km, power)
    try:
        out = rack.simulate(cfg, custom)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    if custom:
        out["custom_chip"] = custom
    return out


def _learn_run(knobs: dict) -> dict:
    from . import learn

    data = learn.design_from_knobs(knobs)
    d = _validate(data)
    materials = store.resolve_materials(_material_refs(d))
    options = {"uncertainty": False, "convergence_check": False}
    ih = runner.input_hash(data, materials, options)
    rid = f"learn_{ih[:12]}"
    rec = store.get_run(rid)
    if rec is None:
        result = runner.execute(data, materials, options, log=lambda m: None)
        rec = {
            "id": rid, "design_id": None, "experiment_id": None, "label": data["name"], "question": "", "status": "succeeded",
            "created_at": time.time(), "started_at": None, "finished_at": time.time(), "input_hash": ih,
            "result_fingerprint": result["result_fingerprint"], "error": None, "reproduces": None, "notes": "", "logs": "",
            "design_snapshot": data, "materials_snapshot": materials, "options": options, "environment": runner.environment(), "result": result,
        }
        store.put_ephemeral_run(rec)
    return rec


@app.get("/api/learn/landscape")
def learn_landscape():
    from .assistant import load_landscape

    return load_landscape()


@app.post("/api/learn/to-design")
def learn_to_design(body: dict = Body(...)):
    from . import learn

    data = learn.design_from_knobs(body.get("knobs") or {})
    data["name"] = body.get("name") or "My first 3D chip"
    data["mesh"] = {"cells_x": 40, "cells_y": 40, "convergence_check": True}
    _validate(data)
    return store.save_design(data)


# ---------------- meta ----------------
@app.get("/api/health")
def health():
    return {"ok": True, "version": app.version}


@app.get("/api/solvers")
def solvers():
    return [{"id": thermal_fv.SOLVER_ID, "version": thermal_fv.SOLVER_VERSION, "capabilities": thermal_fv.CAPABILITIES}]


@app.get("/api/schema/design")
def design_schema():
    return Design.model_json_schema()


# ---------------- materials ----------------
@app.get("/api/materials")
def materials():
    return list(store.latest_materials().values())


@app.get("/api/materials/proposals")
def material_proposals():
    return store.proposals()


@app.get("/api/materials/{mid}/versions")
def material_versions(mid: str):
    return store.material_versions(mid)


@app.post("/api/materials")
def create_material_version(body: dict = Body(...)):
    note = body.pop("note", "") or "edited in UI"
    for f in ("id", "name", "k_xy_W_mK", "k_z_W_mK", "maturity"):
        if f not in body:
            raise HTTPException(422, f"missing field {f}")
    for f in ("k_xy_W_mK", "k_z_W_mK"):
        k = body[f]
        if not (0 < k["low"] <= k["nominal"] <= k["high"]):
            raise HTTPException(422, f"{f} must satisfy 0 < low ≤ nominal ≤ high")
    data = {k: v for k, v in body.items() if k not in ("version", "status", "note", "author", "created_at")}
    return store.add_material_version(data, note, "user")


@app.post("/api/materials/{mid}/{version}/{action}")
def review_material(mid: str, version: int, action: str):
    if action not in ("accept", "reject"):
        raise HTTPException(400, "action must be accept or reject")
    rec = store.material(mid, version)
    if not rec or rec["status"] != "proposed":
        raise HTTPException(404, "no such proposal")
    store.set_material_status(mid, version, "accepted" if action == "accept" else "rejected")
    return store.material(mid, version)


@app.get("/api/materials/{mid}/impact")
def material_impact(mid: str):
    """Runs whose snapshot used an older version of this material than the latest accepted."""
    latest = store.latest_materials().get(mid)
    if not latest:
        raise HTTPException(404)
    hits = []
    for r in store.list_runs(limit=500):
        if r["status"] != "succeeded":
            continue
        full = store.get_run(r["id"])
        for ref, rec in full["materials_snapshot"].items():
            if rec["id"] == mid and rec["version"] < latest["version"] and "@" not in ref:
                hits.append({"run_id": r["id"], "label": r["label"] or r["design_name"], "used_version": rec["version"]})
    return {"latest_version": latest["version"], "impacted_runs": hits}


# ---------------- designs & templates ----------------
@app.get("/api/templates")
def list_templates():
    return [{"id": k, "name": v["name"]} for k, v in templates.TEMPLATES.items()]


@app.post("/api/templates/{tid}")
def instantiate_template(tid: str):
    if tid not in templates.TEMPLATES:
        raise HTTPException(404)
    return store.save_design(templates.TEMPLATES[tid]["build"]())


@app.get("/api/designs")
def list_designs():
    return store.list_designs()


@app.post("/api/designs")
def create_design(body: dict = Body(...)):
    _validate(body)
    return store.save_design(body)


@app.post("/api/designs/validate")
def validate_design(body: dict = Body(...)):
    try:
        d = Design.model_validate(body)
    except ValidationError as e:
        return {"ok": False, "errors": [{"loc": ".".join(map(str, err["loc"])), "msg": err["msg"]} for err in e.errors()]}
    try:
        store.resolve_materials(_material_refs(d))
    except KeyError as e:
        return {"ok": False, "errors": [{"loc": "materials", "msg": str(e)}]}
    g = thermal_fv.build_grid(d)
    return {"ok": True, "errors": [], "cells": g.nx * g.ny * g.nz, "total_power_W": d.total_power_W()}


@app.get("/api/designs/{did}")
def get_design(did: str):
    d = store.get_design(did)
    if not d:
        raise HTTPException(404)
    return d


@app.put("/api/designs/{did}")
def update_design(did: str, body: dict = Body(...)):
    _validate(body)
    return store.save_design(body, did)


@app.delete("/api/designs/{did}")
def delete_design(did: str):
    store.delete_design(did)
    return {"ok": True}


# ---------------- runs ----------------
@app.post("/api/runs")
def create_run(body: dict = Body(...)):
    did = body.get("design_id")
    data = body.get("design")
    if data is None:
        d = store.get_design(did or "")
        if not d:
            raise HTTPException(404, "design not found")
        data = d["data"]
    return _submit_run(data, design_id=did, label=body.get("label"), question=body.get("question", ""), options=body.get("options"))


@app.get("/api/runs")
def list_runs(design_id: str | None = None, experiment_id: str | None = None, limit: int = 200):
    return store.list_runs(design_id, experiment_id, limit)


@app.get("/api/runs/{rid}")
def get_run(rid: str):
    r = store.get_run(rid)
    if not r:
        raise HTTPException(404)
    if r.get("reproduces") and r["status"] == "succeeded":
        orig = store.get_run(r["reproduces"])
        if orig and orig["status"] == "succeeded":
            r["reproduction"] = {
                "original_run": orig["id"],
                "fingerprint_match": orig["result_fingerprint"] == r["result_fingerprint"],
                "input_hash_match": orig["input_hash"] == r["input_hash"],
                "peak_abs_diff_K": abs(orig["result"]["summary"]["peak_C"] - r["result"]["summary"]["peak_C"]),
            }
    return r


@app.get("/api/runs/{rid}/status")
def run_status(rid: str):
    r = store.get_run(rid, full=False)
    if not r:
        raise HTTPException(404)
    return r


@app.post("/api/runs/{rid}/cancel")
def cancel_run(rid: str):
    jobs.cancel(rid)
    return store.get_run(rid, full=False)


@app.post("/api/runs/{rid}/reproduce")
def reproduce_run(rid: str):
    r = store.get_run(rid)
    if not r:
        raise HTTPException(404)
    return _submit_run(
        r["design_snapshot"], design_id=r["design_id"], experiment_id=None, label=f"reproduce: {r['label'] or r['design_snapshot']['name']}",
        question=r["question"], options=r["options"], reproduces=rid, materials=r["materials_snapshot"],
    )


@app.post("/api/runs/{rid}/rerun-latest")
def rerun_with_latest(rid: str):
    """Re-run a historical design against the current accepted material library."""
    r = store.get_run(rid)
    if not r:
        raise HTTPException(404)
    return _submit_run(r["design_snapshot"], design_id=r["design_id"], label=f"latest materials: {r['label'] or r['design_snapshot']['name']}",
                       question=r["question"], options=r["options"])


@app.post("/api/runs/{rid}/to-design")
def run_to_design(rid: str):
    r = store.get_run(rid)
    if not r:
        raise HTTPException(404)
    data = {**r["design_snapshot"], "name": (r["label"] or r["design_snapshot"]["name"])}
    return store.save_design(data)


@app.patch("/api/runs/{rid}")
def annotate_run(rid: str, body: dict = Body(...)):
    if "notes" in body:
        store.update_run(rid, notes=str(body["notes"]))
    return store.get_run(rid, full=False)


@app.get("/api/runs/{rid}/export")
def export_run(rid: str, format: str = Query("json")):
    r = store.get_run(rid)
    if not r:
        raise HTTPException(404)
    name = f"{rid}.{format}"
    if format == "json":
        return Response(json.dumps(r, indent=2), media_type="application/json", headers={"Content-Disposition": f"attachment; filename={name}"})
    if format == "csv":
        if r["status"] != "succeeded":
            raise HTTPException(409, "run has no results")
        buf = io.StringIO()
        w = csv.writer(buf)
        s = r["result"]["summary"]
        w.writerow(["# run", rid, "design", r["design_snapshot"]["name"], "input_hash", r["input_hash"]])
        w.writerow(["# peak_C", s["peak_C"], "R_th_K_W", s["R_th_peak_K_W"], "total_power_W", s["total_power_W"], "fidelity", r["result"]["fidelity"]])
        cols = ["id", "name", "kind", "material", "z0_um", "z1_um", "T_max_C", "T_mean_C", "T_min_C", "power_W", "qz_top_max_W_cm2"]
        w.writerow(cols)
        for l in r["result"]["layers"]:
            w.writerow([l[c] for c in cols])
        return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f"attachment; filename={name}"})
    raise HTTPException(400, "format must be json or csv")


@app.get("/api/compare")
def compare(ids: str):
    out = []
    for rid in ids.split(","):
        r = store.get_run(rid)
        if r and r["status"] == "succeeded":
            out.append({
                "id": rid, "label": r["label"] or r["design_snapshot"]["name"], "summary": r["result"]["summary"],
                "layers": r["result"]["layers"], "uncertainty": r["result"].get("uncertainty"),
                "convergence": r["result"].get("convergence"), "warnings": r["result"]["warnings"],
                "materials": {k: v["version"] for k, v in r["materials_snapshot"].items()},
            })
    return out


# ---------------- experiments ----------------
@app.get("/api/experiments/catalog")
def experiment_catalog():
    return [{"kind": k, **v} for k, v in templates.EXPERIMENTS.items()]


@app.get("/api/experiments")
def list_experiments():
    return store.list_experiments()


@app.post("/api/experiments")
def create_experiment(body: dict = Body(...)):
    kind = body.get("kind")
    if kind not in templates.EXPERIMENTS:
        raise HTTPException(404, f"unknown experiment kind {kind}")
    meta = templates.EXPERIMENTS[kind]
    params = body.get("params") or {}
    try:
        variants = templates.experiment_variants(kind, params)
    except (KeyError, TypeError, ValueError) as e:
        raise HTTPException(422, str(e))
    for _, d in variants:
        _validate(d)
    exp = store.create_experiment(kind, body.get("name") or meta["name"], body.get("question") or meta["question"], params)
    options = {"uncertainty": bool(body.get("uncertainty", True))}
    for label, d in variants:
        _submit_run(d, experiment_id=exp["id"], label=label, question=exp["question"], options=options)
    return {**exp, "runs": store.list_runs(experiment_id=exp["id"])}


@app.get("/api/experiments/{eid}")
def get_experiment(eid: str):
    e = store.get_experiment(eid)
    if not e:
        raise HTTPException(404)
    runs = store.list_runs(experiment_id=eid)
    runs.reverse()
    return {**e, "runs": runs}


# ---------------- validation ----------------
@app.get("/api/validation")
def get_validation(refresh: bool = False):
    if refresh or not _validation_cache:
        t = time.time()
        _validation_cache.update({"results": validation.run_all(), "ran_at": time.time(), "elapsed_s": time.time() - t,
                                  "solver": {"id": thermal_fv.SOLVER_ID, "version": thermal_fv.SOLVER_VERSION}})
    return _validation_cache


# ---------------- assistant ----------------
@app.get("/api/assistant/settings")
def get_assistant_settings():
    return assistant.settings()


@app.put("/api/assistant/settings")
def put_assistant_settings(body: dict = Body(...)):
    return assistant.update_settings(body)


@app.get("/api/assistant/providers")
def assistant_providers(refresh: bool = False):
    from . import providers

    return {"providers": providers.detect(refresh), "settings": assistant.settings()}


@app.post("/api/assistant/tool")
def assistant_tool(body: dict = Body(...)):
    return assistant.bridge_tool(body.get("session", ""), body.get("name", ""), body.get("args") or {})


@app.post("/api/assistant/chat")
def assistant_chat(body: dict = Body(...)):
    return assistant.chat(body.get("messages", []), body.get("context", {}))


@app.post("/api/assistant/approve")
def approve_proposal(body: dict = Body(...)):
    p = body.get("proposal") or {}
    if p.get("type") != "run_variant":
        raise HTTPException(400, "unsupported proposal")
    if p.get("design_id"):
        d = store.get_design(p["design_id"])
        if not d:
            raise HTTPException(404, "base design not found")
        base = d["data"]
    else:
        r = store.get_run(p.get("run_id") or "")
        if not r:
            raise HTTPException(404, "base run not found")
        base = r["design_snapshot"]
    try:
        data = templates.apply_patches(base, p["patches"])
    except KeyError as e:
        raise HTTPException(422, str(e))
    data["name"] = f"{base['name']} — {p['label']}"
    store.audit("user", "approve_run_simulation", p, "approved")
    return _submit_run(data, label=p["label"], question=p.get("rationale", ""), options={"uncertainty": False})


@app.get("/api/audit")
def audit():
    return store.audit_log()


# ---------------- static UI ----------------
DIST = Path(os.environ.get("FSL_UI_DIST", Path(__file__).resolve().parents[2] / "frontend" / "dist"))
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(DIST / "index.html")
else:
    @app.get("/", include_in_schema=False)
    def no_ui():
        return JSONResponse({"message": "UI not built. Run `npm run build` in frontend/ or use the Vite dev server."})
