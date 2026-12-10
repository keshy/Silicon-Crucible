from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path

DATA_DIR = Path(os.environ.get("FSL_DATA_DIR", Path.home() / ".future-silicon-lab"))
SEED = Path(__file__).parent / "data" / "materials_seed.json"

SCHEMA = """
CREATE TABLE IF NOT EXISTS materials (
  id TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL,
  status TEXT NOT NULL, note TEXT, author TEXT, created_at REAL NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TABLE IF NOT EXISTS designs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL,
  created_at REAL NOT NULL, updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, question TEXT,
  params TEXT, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, design_id TEXT, experiment_id TEXT, label TEXT, question TEXT,
  status TEXT NOT NULL, created_at REAL NOT NULL, started_at REAL, finished_at REAL,
  design_snapshot TEXT NOT NULL, materials_snapshot TEXT NOT NULL, options TEXT NOT NULL,
  environment TEXT, input_hash TEXT NOT NULL, result TEXT, result_fingerprint TEXT,
  logs TEXT DEFAULT '', error TEXT, reproduces TEXT, notes TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS runs_design ON runs(design_id);
CREATE INDEX IF NOT EXISTS runs_experiment ON runs(experiment_id);
CREATE TABLE IF NOT EXISTS agent_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, provider TEXT, tool TEXT NOT NULL,
  args TEXT, summary TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

RUN_LIGHT_COLS = (
    "id, design_id, experiment_id, label, question, status, created_at, started_at, finished_at, "
    "input_hash, result_fingerprint, error, reproduces, notes"
)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class Store:
    def __init__(self, path: Path | None = None):
        path = path or DATA_DIR / "lab.sqlite"
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self._local = threading.local()
        self._lock = threading.Lock()
        self._ephemeral: dict[str, dict] = {}
        with self.conn() as c:
            c.executescript(SCHEMA)
        self._seed_materials()

    def conn(self) -> sqlite3.Connection:
        c = getattr(self._local, "c", None)
        if c is None:
            c = sqlite3.connect(self.path, timeout=30, isolation_level=None)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=FULL")
            self._local.c = c
        return c

    # ---------- materials ----------
    def _seed_materials(self):
        seed = json.loads(SEED.read_text())
        c = self.conn()
        existing = {r["id"] for r in c.execute("SELECT DISTINCT id FROM materials")}
        latest = self.latest_materials()
        for m in seed:
            if m["id"] not in existing:
                self._insert_material(m, "accepted", "seed library", "system")
                continue
            cur = latest.get(m["id"])
            if not cur:
                continue
            missing = {k: v for k, v in m.items() if k not in cur}
            if missing:
                data = {k: v for k, v in cur.items() if k not in ("version", "status", "note", "author", "created_at")}
                data.update(missing)
                self._insert_material(data, "accepted", f"seed update: added {', '.join(sorted(missing))}", "system")

    def _insert_material(self, data: dict, status: str, note: str, author: str) -> dict:
        with self._lock:
            c = self.conn()
            row = c.execute("SELECT MAX(version) v FROM materials WHERE id=?", (data["id"],)).fetchone()
            version = (row["v"] or 0) + 1
            rec = {**data, "version": version}
            c.execute(
                "INSERT INTO materials VALUES (?,?,?,?,?,?,?)",
                (data["id"], version, json.dumps(rec), status, note, author, time.time()),
            )
            return self._material_row(c.execute("SELECT * FROM materials WHERE id=? AND version=?", (data["id"], version)).fetchone())

    @staticmethod
    def _material_row(r) -> dict:
        return {
            **json.loads(r["data"]),
            "status": r["status"],
            "note": r["note"],
            "author": r["author"],
            "created_at": r["created_at"],
        }

    def latest_materials(self) -> dict[str, dict]:
        rows = self.conn().execute(
            "SELECT m.* FROM materials m JOIN (SELECT id, MAX(version) v FROM materials WHERE status='accepted' GROUP BY id) l "
            "ON m.id=l.id AND m.version=l.v ORDER BY m.id"
        )
        return {r["id"]: self._material_row(r) for r in rows}

    def material_versions(self, mid: str) -> list[dict]:
        rows = self.conn().execute("SELECT * FROM materials WHERE id=? ORDER BY version DESC", (mid,))
        return [self._material_row(r) for r in rows]

    def material(self, mid: str, version: int) -> dict | None:
        r = self.conn().execute("SELECT * FROM materials WHERE id=? AND version=?", (mid, version)).fetchone()
        return self._material_row(r) if r else None

    def add_material_version(self, data: dict, note: str, author: str = "user", status: str = "accepted") -> dict:
        return self._insert_material(data, status, note, author)

    def proposals(self) -> list[dict]:
        rows = self.conn().execute("SELECT * FROM materials WHERE status='proposed' ORDER BY created_at DESC")
        return [self._material_row(r) for r in rows]

    def set_material_status(self, mid: str, version: int, status: str):
        self.conn().execute("UPDATE materials SET status=? WHERE id=? AND version=?", (status, mid, version))

    def resolve_materials(self, refs: set[str]) -> dict[str, dict]:
        """Resolve 'id' (latest accepted) or 'id@version' (pinned) to frozen records."""
        latest = self.latest_materials()
        out = {}
        for ref in refs:
            if "@" in ref:
                mid, v = ref.split("@", 1)
                rec = self.material(mid, int(v))
                if not rec:
                    raise KeyError(f"material version '{ref}' not found")
            else:
                rec = latest.get(ref)
                if not rec:
                    raise KeyError(f"material '{ref}' not found")
            out[ref] = {k: v for k, v in rec.items() if k not in ("status", "note", "author", "created_at")}
        return out

    # ---------- designs ----------
    def list_designs(self) -> list[dict]:
        rows = self.conn().execute("SELECT id, name, created_at, updated_at FROM designs ORDER BY updated_at DESC")
        return [dict(r) for r in rows]

    def get_design(self, did: str) -> dict | None:
        r = self.conn().execute("SELECT * FROM designs WHERE id=?", (did,)).fetchone()
        if not r:
            return None
        return {"id": r["id"], "name": r["name"], "data": json.loads(r["data"]), "created_at": r["created_at"], "updated_at": r["updated_at"]}

    def save_design(self, data: dict, did: str | None = None) -> dict:
        now = time.time()
        c = self.conn()
        if did and c.execute("SELECT 1 FROM designs WHERE id=?", (did,)).fetchone():
            c.execute("UPDATE designs SET name=?, data=?, updated_at=? WHERE id=?", (data["name"], json.dumps(data), now, did))
        else:
            did = did or new_id("des")
            c.execute("INSERT INTO designs VALUES (?,?,?,?,?)", (did, data["name"], json.dumps(data), now, now))
        return self.get_design(did)

    def delete_design(self, did: str):
        self.conn().execute("DELETE FROM designs WHERE id=?", (did,))

    # ---------- experiments ----------
    def create_experiment(self, kind: str, name: str, question: str, params: dict) -> dict:
        eid = new_id("exp")
        self.conn().execute(
            "INSERT INTO experiments VALUES (?,?,?,?,?,?)", (eid, kind, name, question, json.dumps(params), time.time())
        )
        return self.get_experiment(eid)

    def get_experiment(self, eid: str) -> dict | None:
        r = self.conn().execute("SELECT * FROM experiments WHERE id=?", (eid,)).fetchone()
        return {**dict(r), "params": json.loads(r["params"] or "{}")} if r else None

    def list_experiments(self) -> list[dict]:
        rows = self.conn().execute("SELECT * FROM experiments ORDER BY created_at DESC")
        return [{**dict(r), "params": json.loads(r["params"] or "{}")} for r in rows]

    # ---------- runs ----------
    def create_run(self, *, design_id, experiment_id, label, question, design, materials, options, environment, input_hash, reproduces=None) -> str:
        rid = new_id("run")
        self.conn().execute(
            "INSERT INTO runs (id, design_id, experiment_id, label, question, status, created_at, design_snapshot, "
            "materials_snapshot, options, environment, input_hash, reproduces) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (rid, design_id, experiment_id, label, question, "queued", time.time(), json.dumps(design), json.dumps(materials),
             json.dumps(options), json.dumps(environment), input_hash, reproduces),
        )
        return rid

    def update_run(self, rid: str, **fields):
        if "result" in fields and fields["result"] is not None:
            fields["result"] = json.dumps(fields["result"])
        cols = ", ".join(f"{k}=?" for k in fields)
        self.conn().execute(f"UPDATE runs SET {cols} WHERE id=?", (*fields.values(), rid))

    def append_log(self, rid: str, line: str):
        self.conn().execute("UPDATE runs SET logs = COALESCE(logs,'') || ? WHERE id=?", (line + "\n", rid))

    def put_ephemeral_run(self, rec: dict, keep: int = 64) -> None:
        """Lesson results: looked up like runs, never persisted or listed."""
        with self._lock:
            self._ephemeral.pop(rec["id"], None)
            self._ephemeral[rec["id"]] = rec
            while len(self._ephemeral) > keep:
                self._ephemeral.pop(next(iter(self._ephemeral)))

    def get_run(self, rid: str, full: bool = True) -> dict | None:
        if rid in self._ephemeral:
            return self._ephemeral[rid]
        cols = "*" if full else RUN_LIGHT_COLS + ", logs"
        r = self.conn().execute(f"SELECT {cols} FROM runs WHERE id=?", (rid,)).fetchone()
        if not r:
            return None
        d = dict(r)
        for k in ("design_snapshot", "materials_snapshot", "options", "environment", "result"):
            if k in d and d[k]:
                d[k] = json.loads(d[k])
        return d

    def list_runs(self, design_id: str | None = None, experiment_id: str | None = None, limit: int = 200) -> list[dict]:
        q = f"SELECT {RUN_LIGHT_COLS}, json_extract(result,'$.summary') AS summary, json_extract(design_snapshot,'$.name') AS design_name FROM runs"
        args: list = []
        conds = []
        if design_id:
            conds.append("design_id=?")
            args.append(design_id)
        if experiment_id:
            conds.append("experiment_id=?")
            args.append(experiment_id)
        if conds:
            q += " WHERE " + " AND ".join(conds)
        q += " ORDER BY created_at DESC LIMIT ?"
        args.append(limit)
        out = []
        for r in self.conn().execute(q, args):
            d = dict(r)
            d["summary"] = json.loads(d["summary"]) if d["summary"] else None
            out.append(d)
        return out

    def mark_interrupted(self):
        self.conn().execute(
            "UPDATE runs SET status='failed', error='interrupted: server stopped while running' WHERE status IN ('queued','running')"
        )

    # ---------- audit / settings ----------
    def audit(self, provider: str, tool: str, args: dict, summary: str):
        self.conn().execute(
            "INSERT INTO agent_actions (at, provider, tool, args, summary) VALUES (?,?,?,?,?)",
            (time.time(), provider, tool, json.dumps(args), summary[:2000]),
        )

    def audit_log(self, limit=200) -> list[dict]:
        rows = self.conn().execute("SELECT * FROM agent_actions ORDER BY id DESC LIMIT ?", (limit,))
        return [{**dict(r), "args": json.loads(r["args"] or "{}")} for r in rows]

    def get_setting(self, key: str, default=None):
        r = self.conn().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return json.loads(r["value"]) if r else default

    def set_setting(self, key: str, value):
        self.conn().execute(
            "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value))
        )
