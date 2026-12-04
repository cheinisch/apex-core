"""Aufgabenplaner: Aufgaben als YAML-Dateien, eine Datei je Aufgabe, unter APEX_TASKS_DIR.

Die Prüfung der Abläufe (Bausteine und Verbindungen), die Sortierung und das atomare Schreiben
entsprechen der früheren Core-Logik. Herkunft: `manual` (Dashboard) oder `agent` (vom LLM angelegt)."""

from __future__ import annotations

import json
import logging
import math
import os
import re
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import yaml
from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import Response

log = logging.getLogger("apex.planner")
router = APIRouter(prefix="/planner")

MAX_NODES = 50
MAX_EDGES = 100
MAX_FLOW_CHARS = 50_000
HANDLES = ("default", "true", "false")
SOURCES = ("manual", "agent")
SAFE_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")
EMPTY_FLOW: dict[str, list] = {"nodes": [], "edges": []}


MAX_DETAILS = 5000


def tasks_dir() -> Path:
    return Path(os.environ.get("APEX_TASKS_DIR", "./data/tasks"))


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def is_safe_id(value: Any) -> bool:
    return isinstance(value, str) and SAFE_ID.match(value) is not None


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def parse_due(value: Any) -> tuple[bool, str | None]:
    """(gültig, ISO-Text in UTC oder None für ohne Termin). Ohne Zeitzone gilt UTC, wie im Container."""
    if value is None or value == "":
        return True, None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, date):
        dt = datetime(value.year, value.month, value.day)
    elif isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.strip())
        except ValueError:
            return False, None
    else:
        return False, None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return True, dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def validate_flow(value: Any) -> dict | None:
    """Prüft einen Ablauf. `None` heißt ungültig, sonst ein bereinigtes Objekt."""
    if not isinstance(value, dict):
        return None
    nodes, edges = value.get("nodes"), value.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        return None
    if len(nodes) > MAX_NODES or len(edges) > MAX_EDGES:
        return None

    ids: set[str] = set()
    out_nodes = []
    for raw in nodes:
        if not isinstance(raw, dict):
            return None
        node_id, node_type = raw.get("id"), raw.get("type")
        x, y, config = raw.get("x"), raw.get("y"), raw.get("config")
        if not isinstance(node_id, str) or not node_id or len(node_id) > 64:
            return None
        if not isinstance(node_type, str) or not node_type or len(node_type) > 64:
            return None
        if not _finite(x) or not _finite(y) or node_id in ids:
            return None
        ids.add(node_id)
        out_nodes.append({
            "id": node_id,
            "type": node_type,
            "x": math.floor(x + 0.5),
            "y": math.floor(y + 0.5),
            "config": config if isinstance(config, dict) else {},
        })

    out_edges = []
    for raw in edges:
        if not isinstance(raw, dict):
            return None
        s, t = raw.get("s"), raw.get("t")
        if not isinstance(s, str) or not isinstance(t, str) or s == t or s not in ids or t not in ids:
            return None
        handle = raw.get("h", "default") if "h" in raw else "default"
        if not isinstance(handle, str) or handle not in HANDLES:
            return None
        out_edges.append({"s": s, "t": t, "h": handle})

    flow = {"nodes": out_nodes, "edges": out_edges}
    if len(json.dumps(flow, separators=(",", ":"), ensure_ascii=False)) > MAX_FLOW_CHARS:
        return None
    return flow


def clean_details(value: Any) -> str:
    return value.strip()[:MAX_DETAILS] if isinstance(value, str) else ""


def normalize(data: Any) -> dict:
    """Macht aus rohen Daten (YAML oder Anfrage) eine gültige Aufgabe. Wirft ValueError bei Fehlern."""
    if not isinstance(data, dict):
        raise ValueError("kein Objekt")
    task_id = data.get("id")
    if not is_safe_id(task_id):
        raise ValueError("ungültige id")
    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        raise ValueError("ungültiger Titel")
    ok, due = parse_due(data.get("due"))
    if not ok:
        raise ValueError("ungültiges Fälligkeitsdatum")
    done = data.get("done", False)
    if not isinstance(done, bool):
        raise ValueError("ungültiges done")
    details = data.get("details")
    source = data.get("source", "manual")
    if source not in SOURCES:
        source = "manual"
    flow = validate_flow(data.get("flow"))
    return {
        "id": task_id,
        "title": title.strip(),
        "details": clean_details(details),
        "due": due,
        "done": done,
        "flow": flow if flow is not None else {"nodes": [], "edges": []},
        "source": source,
        "notifiedAt": str(data.get("notifiedAt")) if data.get("notifiedAt") else None,
        "createdAt": str(data.get("createdAt") or ""),
        "updatedAt": str(data.get("updatedAt") or ""),
    }


def _file(task_id: str) -> Path:
    return tasks_dir() / f"{task_id}.yml"


def _read(path: Path) -> dict | None:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        return normalize(data)
    except Exception as exc:  # ungültige Datei: überspringen und melden
        log.warning("Aufgabe übersprungen (%s): %s", path.name, exc)
        return None


def list_tasks() -> list[dict]:
    """Offene zuerst, dann nach Fälligkeit (ohne Termin ans Ende), gleich fällige neueste zuerst."""
    directory = tasks_dir()
    if not directory.is_dir():
        return []
    tasks = [t for t in (_read(p) for p in sorted(directory.glob("*.yml"))) if t is not None]
    tasks.sort(key=lambda t: t["createdAt"], reverse=True)
    tasks.sort(key=lambda t: (t["done"], t["due"] is None, t["due"] or ""))
    return tasks


def get_task(task_id: str) -> dict | None:
    if not is_safe_id(task_id):
        return None
    path = _file(task_id)
    return _read(path) if path.exists() else None


def write_task(task: dict) -> None:
    directory = tasks_dir()
    directory.mkdir(parents=True, exist_ok=True)
    path = _file(task["id"])
    tmp = path.with_suffix(".yml.tmp")
    tmp.write_text(yaml.safe_dump(task, allow_unicode=True, sort_keys=False, width=float("inf")), encoding="utf-8")
    os.replace(tmp, path)


def create_task(title: str, due: str | None, flow: dict | None, source: str = "manual", details: str = "") -> dict:
    now = now_iso()
    task = {
        "id": str(uuid.uuid4()),
        "title": title.strip(),
        "details": clean_details(details),
        "due": due,
        "done": False,
        "flow": flow if flow is not None else {"nodes": [], "edges": []},
        "source": source if source in SOURCES else "manual",
        "createdAt": now,
        "updatedAt": now,
    }
    write_task(task)
    return task


def _bad(detail: str) -> HTTPException:
    return HTTPException(status_code=400, detail=detail)


@router.get("/tasks")
def planner_list() -> list[dict]:
    return list_tasks()


@router.post("/tasks", status_code=201)
def planner_create(body: dict = Body(default_factory=dict)) -> dict:
    title = body.get("title")
    if not isinstance(title, str) or not title.strip():
        raise _bad("title ist erforderlich")
    ok, due = parse_due(body.get("due"))
    if not ok:
        raise _bad("due ist kein gültiges Datum")
    flow_raw = body.get("flow")
    flow = {"nodes": [], "edges": []} if flow_raw is None else validate_flow(flow_raw)
    if flow is None:
        raise _bad("flow ist ungültig")
    return create_task(title, due, flow, source=str(body.get("source", "manual")), details=body.get("details", ""))


@router.patch("/tasks/{task_id}")
def planner_update(task_id: str, body: dict = Body(default_factory=dict)) -> dict:
    existing = get_task(task_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden")
    due = existing["due"]
    if "due" in body:
        ok, due = parse_due(body["due"])
        if not ok:
            raise _bad("due ist kein gültiges Datum")
    flow = existing["flow"]
    if "flow" in body:
        flow = {"nodes": [], "edges": []} if body["flow"] is None else validate_flow(body["flow"])
        if flow is None:
            raise _bad("flow ist ungültig")
    title = body.get("title")
    done = body.get("done")
    updated = {
        **existing,
        "title": title.strip() if isinstance(title, str) and title.strip() else existing["title"],
        "details": clean_details(body["details"]) if "details" in body else existing["details"],
        "due": due,
        "done": done if isinstance(done, bool) else existing["done"],
        "flow": flow,
        # Neuer Termin: die Fälligkeit wird wieder gemeldet
        "notifiedAt": existing["notifiedAt"] if due == existing["due"] else None,
        "updatedAt": now_iso(),
    }
    write_task(updated)
    return updated


@router.post("/tasks/{task_id}/notified")
def planner_mark_notified(task_id: str) -> dict:
    """Merkt sich, dass die Fälligkeit gemeldet wurde. Ein zweiter Aufruf ändert nichts."""
    existing = get_task(task_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden")
    if existing["notifiedAt"]:
        return existing
    updated = {**existing, "notifiedAt": now_iso(), "updatedAt": now_iso()}
    write_task(updated)
    return updated


@router.delete("/tasks/{task_id}", status_code=204)
def planner_delete(task_id: str) -> Response:
    if not is_safe_id(task_id) or not _file(task_id).exists():
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden")
    _file(task_id).unlink()
    return Response(status_code=204)


@router.post("/tasks/import")
def planner_import(body: dict = Body(default_factory=dict)) -> dict:
    """Übernimmt eine Aufgabe mit fester id (einmaliger Import aus der früheren Datenbank). Vorhandenes bleibt."""
    task_id = body.get("id")
    if not is_safe_id(task_id):
        raise _bad("ungültige id")
    if get_task(task_id) is not None:
        return {"imported": False}
    try:
        task = normalize(body)
    except ValueError as exc:
        raise _bad(str(exc)) from exc
    write_task(task)
    return {"imported": True}
