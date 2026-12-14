"""Rack to run: a first-order model of deploying accelerators as a system.

Takes a set of accelerators (catalogue parts or the chip designed in Learn mode), a topology and a workload,
and estimates facility power (including the host and network overhead), cooling, how long each step waits on
the interconnect, throughput, and energy per token. Screening-level: memory-bound decode with ring all-reduce
for tensor parallelism, and FSDP-style traffic for fine-tuning. Numbers live in data/rack.json.
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).parent / "data" / "rack.json"


@lru_cache(maxsize=1)
def load() -> dict:
    return json.loads(DATA.read_text())


def _accel(aid: str, custom: dict | None) -> dict:
    if aid == "custom":
        if not custom:
            raise ValueError("custom accelerator needs a chip from Learn mode")
        return custom
    a = load()["accelerators"].get(aid)
    if not a:
        raise ValueError(f"unknown accelerator {aid}")
    return {"id": aid, **a}


def custom_from_learn(knobs: dict, key_metrics: dict, total_power_W: float) -> dict:
    """Turns the Learn-mode chip into a rack part. Memory is assumed; compute is capped by both logic area and power."""
    from .learn import DEFAULT_KNOBS, NODES

    k = {**DEFAULT_KNOBS, **knobs}
    a = load()["custom_chip"]
    node = NODES.get(k["node"], NODES["n3"])
    pieces = int(k["tiers"])
    peak = key_metrics.get("peak_C") or 0.0
    throttle = a["throttle_factor"] if peak > a["throttle_above_C"] else 1.0
    return {
        "id": "custom",
        "label": f"Your chip ({pieces} × 100 mm², {k['arch']}, {k['node']})",
        "vendor": "you",
        "family": "custom",
        "tdp_W": round(total_power_W * a["board_overhead"], 1),
        "mem_GB": a["mem_GB"],
        "bw_TBps": a["bw_TBps"],
        "fp8_TFLOPS": round(min(pieces * a["tflops_per_100mm2_n3"] / node["area"], total_power_W * a["tflops_per_W_n3"] / node["power"]) * throttle, 1),
        "link": None,
        "throttled": throttle < 1.0,
        "peak_C": peak,
        "cost_usd": key_metrics.get("cost_usd"),
        "pkg_energy_pJ_bit": key_metrics.get("energy_pJ_bit"),
        "note": a["note"],
    }


def _link(topo: dict, acc: dict, k: int, n_total: int) -> dict:
    """The slowest link a group of k accelerators of one type has to cross."""
    links = load()["links"]
    if k <= 1:
        return links["none"]
    own = acc.get("link")
    if topo["id"] == "scaleup":
        return links[own]
    if own and k <= acc.get("link_group", 8):
        return links[own]
    if topo["id"] == "scaleout":
        return links["pcie5"] if k <= topo["per_server"] else links["network"]
    return links["pcie5"]


def _decode(model: dict, acc: dict, topo: dict, n_type: int, batch: int, eff: dict) -> dict | None:
    k = max(1, math.ceil(model["params_B"] * model["bytes_per_param"] * eff["kv_headroom"] / acc["mem_GB"]))
    if k > n_type:
        return None
    w_gb = model["params_B"] * model["bytes_per_param"] / k
    t_mem = w_gb / (eff["mem_bw"] * acc["bw_TBps"] * 1000)
    t_cmp = 2 * model["params_B"] * 1e9 * batch / k / (eff["compute"] * acc["fp8_TFLOPS"] * 1e12)
    link = _link(topo, acc, k, n_type)
    t_comm = 0.0
    if k > 1:
        msg_gb = batch * model["hidden"] * 2 * 2 * (k - 1) / k / 1e9
        t_comm = 2 * model["layers"] * (link["latency_us"] * 1e-6 + msg_gb / link["GBps"])
    t = max(t_mem, t_cmp) + t_comm
    return {
        "group": k,
        "itl_ms": round(t * 1000, 1),
        "tok_s_per_card": batch / t / k,
        "comm_pct": round(100 * t_comm / t, 1),
        "link": link["label"],
        "bound": "memory" if t_mem >= t_cmp else "compute",
    }


def _serve(models: list[tuple[dict, float]], types: list[tuple[dict, int]], topo: dict, routing: bool, cfg: dict) -> dict:
    d = load()
    batch, eff = d["workloads"]["batch"], d["efficiency"]
    per = {}
    for acc, n in types:
        per[acc["id"]] = {m["id"]: _decode(m, acc, topo, n, batch, eff) for m, _ in models}

    def cap(acc, m):
        r = per[acc["id"]][m["id"]]
        return r["tok_s_per_card"] if r else 0.0

    if not routing or len(models) == 1:
        total = 0.0
        for acc, n in types:
            if all(cap(acc, m) > 0 for m, _ in models):
                total += n / sum(share / cap(acc, m) for m, share in models)
        alloc = None
    else:
        (ms, s), (mb, _) = models
        best, alloc = 0.0, None
        steps = 32
        grids = [[i / steps for i in range(steps + 1)] for _ in types]
        for fs in _product(grids):
            small = sum(f * n * cap(acc, ms) for f, (acc, n) in zip(fs, types))
            big = sum((1 - f) * n * cap(acc, mb) for f, (acc, n) in zip(fs, types))
            r = min(small / s if s else math.inf, big / (1 - s) if s < 1 else math.inf)
            if r > best:
                best, alloc = r, fs
        total = best
        alloc = {acc["id"]: round(f, 2) for f, (acc, _) in zip(alloc or [], types)}
    return {"tokens_s": total, "per_type": per, "small_share_by_type": alloc}


def _product(grids):
    if not grids:
        yield ()
        return
    for x in grids[0]:
        for rest in _product(grids[1:]):
            yield (x, *rest)


def _finetune(model: dict, acc: dict, n: int, topo: dict, cfg: dict) -> dict:
    d = load()
    w = d["workloads"]["finetune"]
    eff = d["efficiency"]
    t_cmp = 6 * model["params_B"] * 1e9 * w["tokens_per_card_step"] / (eff["train_compute"] * acc["fp8_TFLOPS"] * 1e12)
    link = _link(topo, acc, n, n)
    traffic_gb = w["traffic_x_params"] * model["params_B"] * 2 * (n - 1) / n
    t_comm = traffic_gb / link["GBps"] + 2 * (n - 1) * link["latency_us"] * 1e-6 if n > 1 else 0.0
    t = max(t_cmp, t_comm) + w["exposed_fraction"] * min(t_cmp, t_comm)
    return {
        "tokens_s": n * w["tokens_per_card_step"] / t,
        "step_s": round(t, 2),
        "comm_pct": round(100 * max(0.0, t - t_cmp) / t, 1),
        "link": link["label"],
    }


def simulate(cfg: dict, custom: dict | None = None) -> dict:
    d = load()
    topo = {"id": cfg.get("topology", "scaleout"), **d["topologies"][cfg.get("topology", "scaleout")]}
    errors: list[str] = []
    types = []
    for slot in ("primary", "secondary"):
        s = cfg.get(slot) or {}
        n = int(s.get("count") or 0)
        if n > 0 and s.get("accel"):
            types.append((_accel(s["accel"], custom), n))
    if not types:
        return {"ok": False, "errors": ["Add at least one accelerator."]}
    n_total = sum(n for _, n in types)
    if topo.get("max_accels") and n_total > topo["max_accels"]:
        errors.append(f"{topo['label']} holds at most {topo['max_accels']} accelerators (you have {n_total}).")
    if topo.get("homogeneous") and len(types) > 1:
        errors.append(f"{topo['label']} is a single-vendor domain: use one accelerator type.")
    if topo.get("requires"):
        bad = [a["label"] for a, _ in types if a["id"] not in topo["requires"]]
        if bad:
            errors.append(f"{topo['label']} needs {', '.join(d['accelerators'][x]['label'] for x in topo['requires'])}.")
    if errors:
        return {"ok": False, "errors": errors}

    # Power
    util = d["efficiency"]["avg_power_fraction"]
    acc_w = sum(a["tdp_W"] * n for a, n in types) * util
    if topo["id"] == "scaleout":
        servers = sum(math.ceil(n / topo["per_server"]) for _, n in types)
    elif topo["id"] == "scaleup":
        servers = math.ceil(n_total / topo["per_server"])
    else:
        servers = 1
    host_w = servers * topo["host_W_per_server"] + n_total * topo.get("host_W_per_accel", 0)
    net_w = n_total * topo["net_W_per_accel"] + topo.get("net_W_fixed", 0)
    it_w = acc_w + host_w + net_w
    max_tdp = max(a["tdp_W"] for a, _ in types)
    racks_air = math.ceil(it_w / 1000 / d["cooling"]["air_kW_per_rack"])
    liquid = topo.get("liquid_required", False) or max_tdp > d["cooling"]["liquid_above_accel_W"]
    if not liquid and cfg.get("cooling") == "liquid":
        liquid = True
    racks = 1 if topo["id"] != "scaleout" and it_w / 1000 <= (d["cooling"]["liquid_kW_per_rack"] if liquid else d["cooling"]["air_kW_per_rack"]) else (
        math.ceil(it_w / 1000 / d["cooling"]["liquid_kW_per_rack"]) if liquid else racks_air
    )
    if topo["id"] == "pcie" and not liquid and it_w / 1000 > d["cooling"]["air_kW_per_rack"]:
        liquid = True
        racks = 1
    pue = d["cooling"]["pue_liquid"] if liquid else d["cooling"]["pue_air"]
    fac_w = it_w * pue

    # Work
    wl = cfg.get("workload", "agentic")
    models = d["models"]
    if wl == "finetune":
        acc, n = types[0]
        work = _finetune({"id": "m70", **models["m70"]}, acc, n, topo, cfg)
        idle = [a["label"] for a, _ in types[1:]]
        perf = {"kind": "finetune", **work, "idle": idle}
        rate = work["tokens_s"]
    else:
        if wl == "big":
            mix = [({"id": "m405", **models["m405"]}, 1.0)]
        else:
            s = float(cfg.get("small_share", d["workloads"]["agentic"]["small_share"]))
            mix = [({"id": "m8", **models["m8"]}, s), ({"id": "m70", **models["m70"]}, 1 - s)]
        served = _serve(mix, types, topo, bool(cfg.get("routing", True)), cfg)
        rate = served["tokens_s"]
        per_model = []
        for m, share in mix:
            rows = [{"accel": a["label"], **r} for a, _ in types if (r := served["per_type"][a["id"]][m["id"]])]
            per_model.append({"model": m["label"], "share": share, "runs_on": rows})
        perf = {"kind": "inference", "tokens_s": rate, "models": per_model, "small_share_by_type": served["small_share_by_type"]}
        if rate <= 0:
            return {"ok": False, "errors": ["No accelerator here can hold the model. Add more memory (more or bigger accelerators)."]}

    kwh_per_hour = fac_w / 1000
    tokens_per_kwh = rate * 3600 / kwh_per_hour
    price = d["cooling"]["usd_per_kWh"]
    notes = []
    for a, _ in types:
        if a.get("throttled"):
            notes.append(f"Your chip ran at {a['peak_C']:.0f} °C in Learn mode, so it is throttled here. Fix its cooling first.")
    if topo["id"] == "scaleout" and n_total > topo["per_server"]:
        notes.append(f"{servers} servers means {servers} operating systems and {servers} sets of CPUs, memory and NICs to power and manage.")
    if wl == "finetune" and len(types) > 1:
        notes.append("Mixed accelerators can't share one training job here: only the first type trains.")
    return {
        "ok": True,
        "topology": topo["label"],
        "accelerators": [{"label": a["label"], "count": n, "tdp_W": a["tdp_W"]} for a, n in types],
        "servers": servers,
        "power_kW": {
            "accelerators": round(acc_w / 1000, 1),
            "host": round(host_w / 1000, 1),
            "network": round(net_w / 1000, 1),
            "cooling": round((fac_w - it_w) / 1000, 1),
            "it": round(it_w / 1000, 1),
            "facility": round(fac_w / 1000, 1),
        },
        "host_tax_pct": round(100 * (host_w + net_w) / it_w, 1),
        "cooling": {"type": "liquid" if liquid else "air", "pue": pue, "racks": racks, "kW_per_rack": round(it_w / 1000 / racks, 1)},
        "perf": perf,
        "tokens_per_kWh": round(tokens_per_kwh),
        "usd_per_M_tokens_energy": round(price * 1e6 / tokens_per_kwh, 3),
        "notes": notes,
    }
