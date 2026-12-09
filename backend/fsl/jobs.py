from __future__ import annotations

import multiprocessing as mp
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from .store import Store

_ctx = mp.get_context("spawn")


def _worker(design, materials, options, conn):
    try:
        from .runner import execute

        result = execute(design, materials, options, log=lambda m: conn.send(("log", m)))
        conn.send(("result", result))
    except Exception as e:  # noqa: BLE001 — reported to the user verbatim
        conn.send(("error", f"{type(e).__name__}: {e}\n{traceback.format_exc(limit=3)}"))
    finally:
        conn.close()


class JobManager:
    def __init__(self, store: Store, max_parallel: int = 2):
        self.store = store
        self.pool = ThreadPoolExecutor(max_workers=max_parallel)
        self.procs: dict[str, mp.Process] = {}
        self.cancelled: set[str] = set()
        self.lock = threading.Lock()

    def submit(self, run_id: str):
        self.pool.submit(self._run, run_id)

    def cancel(self, run_id: str) -> bool:
        with self.lock:
            self.cancelled.add(run_id)
            p = self.procs.get(run_id)
        if p and p.is_alive():
            p.terminate()
        run = self.store.get_run(run_id, full=False)
        if run and run["status"] == "queued":
            self.store.update_run(run_id, status="cancelled", finished_at=time.time())
        return True

    def _run(self, run_id: str):
        if run_id in self.cancelled:
            return
        run = self.store.get_run(run_id)
        self.store.update_run(run_id, status="running", started_at=time.time())
        parent, child = _ctx.Pipe(duplex=False)
        p = _ctx.Process(
            target=_worker, args=(run["design_snapshot"], run["materials_snapshot"], run["options"], child), daemon=True
        )
        with self.lock:
            self.procs[run_id] = p
        p.start()
        child.close()
        outcome = None
        try:
            while True:
                if parent.poll(0.2):
                    try:
                        kind, payload = parent.recv()
                    except EOFError:
                        break
                    if kind == "log":
                        self.store.append_log(run_id, f"[{time.strftime('%H:%M:%S')}] {payload}")
                    else:
                        outcome = (kind, payload)
                        break
                elif not p.is_alive():
                    break
        finally:
            p.join(timeout=5)
            with self.lock:
                self.procs.pop(run_id, None)
        now = time.time()
        if run_id in self.cancelled:
            self.store.append_log(run_id, "cancelled by user")
            self.store.update_run(run_id, status="cancelled", finished_at=now)
        elif outcome and outcome[0] == "result":
            res = outcome[1]
            self.store.update_run(
                run_id, status="succeeded", finished_at=now, result=res, result_fingerprint=res["result_fingerprint"]
            )
        else:
            err = outcome[1] if outcome else f"worker exited unexpectedly (exit code {p.exitcode})"
            self.store.append_log(run_id, "ERROR " + err.splitlines()[0])
            self.store.update_run(run_id, status="failed", finished_at=now, error=err)
