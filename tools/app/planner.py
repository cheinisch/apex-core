"""Aufgabenplaner: Aufgaben als YAML-Dateien, eine Datei je Aufgabe, unter APEX_TASKS_DIR.

Die Prüfung der Abläufe (Bausteine und Verbindungen), die Sortierung und das atomare Schreiben
entsprechen der früheren Core-Logik. Herkunft: `manual` (Dashboard) oder `agent` (vom LLM angelegt)."""

from __future__ import annotations

import calendar
import json
import logging
import math
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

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
FREQS = ("daily", "weekly", "monthly", "yearly")
ACTIONS = ("remind", "briefing")
MAX_INTERVAL = 99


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


def validate_repeat(value: Any) -> dict | None:
    """`{freq, interval, days?, anchor?}`; `days` 1=Montag … 7=Sonntag (nur wöchentlich). Wirft ValueError."""
    if value is None:
        return None
    if not isinstance(value, dict) or value.get("freq") not in FREQS:
        raise ValueError("Wiederholung ist ungültig")
    interval = value.get("interval", 1)
    if type(interval) is not int or not 1 <= interval <= MAX_INTERVAL:
        raise ValueError("Abstand der Wiederholung ist ungültig")
    out: dict = {"freq": value["freq"], "interval": interval}
    if value["freq"] == "weekly":
        days = value.get("days")
        if not isinstance(days, list) or not days or any(type(d) is not int or not 1 <= d <= 7 for d in days):
            raise ValueError("Für die wöchentliche Wiederholung fehlen die Wochentage")
        out["days"] = sorted(set(days))
    anchor = value.get("anchor")
    if type(anchor) is int and 1 <= anchor <= 31:
        out["anchor"] = anchor
    return out


def _step(local: datetime, repeat: dict) -> datetime:
    """Der nächste Termin nach `local` (Ortszeit ohne Zeitzone, die Uhrzeit bleibt)."""
    freq, interval = repeat["freq"], repeat["interval"]
    if freq == "daily":
        return local + timedelta(days=interval)
    if freq == "weekly":
        later = [d for d in repeat["days"] if d > local.isoweekday()]
        if later:
            return local + timedelta(days=later[0] - local.isoweekday())
        return local + timedelta(days=7 * interval - local.isoweekday() + repeat["days"][0])
    months = local.year * 12 + local.month - 1 + interval * (12 if freq == "yearly" else 1)
    year, month = divmod(months, 12)
    day = min(repeat.get("anchor", local.day), calendar.monthrange(year, month + 1)[1])
    return local.replace(year=year, month=month + 1, day=day)


def next_due(due: str, repeat: dict, tz: ZoneInfo, now: datetime) -> str:
    """Erster Termin der Reihe nach `now`; gerechnet in Ortszeit, damit die Uhrzeit die Zeitumstellung übersteht."""
    local = datetime.fromisoformat(due).astimezone(tz).replace(tzinfo=None)
    while True:
        local = _step(local, repeat)
        moment = local.replace(tzinfo=tz).astimezone(timezone.utc)
        if moment > now:
            return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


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
    try:
        repeat = validate_repeat(data.get("repeat"))
    except ValueError:
        repeat = None
    action = data.get("action") if data.get("action") in ACTIONS else "remind"
    return {
        "id": task_id,
        "title": title.strip(),
        "details": clean_details(details),
        "due": due,
        "done": done,
        "flow": flow if flow is not None else {"nodes": [], "edges": []},
        "source": source,
        "repeat": repeat if due else None,
        "action": action,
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


def create_task(title: str, due: str | None, flow: dict | None, source: str = "manual", details: str = "",
                repeat: dict | None = None, action: str = "remind") -> dict:
    now = now_iso()
    task = {
        "id": str(uuid.uuid4()),
        "title": title.strip(),
        "details": clean_details(details),
        "due": due,
        "done": False,
        "flow": flow if flow is not None else {"nodes": [], "edges": []},
        "source": source if source in SOURCES else "manual",
        "repeat": repeat,
        "action": action,
        "notifiedAt": None,
        "createdAt": now,
        "updatedAt": now,
    }
    write_task(task)
    return task


def _bad(detail: str) -> HTTPException:
    return HTTPException(status_code=400, detail=detail)


def _schedule(body: dict, repeat: dict | None, action: str, due: str | None) -> tuple[dict | None, str]:
    """Wiederholung und Aktion aus der Anfrage, sonst die bisherigen Werte."""
    if "repeat" in body:
        try:
            repeat = validate_repeat(body["repeat"])
        except ValueError as exc:
            raise _bad(str(exc)) from exc
    if "action" in body:
        action = body["action"]
        if action not in ACTIONS:
            raise _bad("action ist ungültig")
    if (repeat or action == "briefing") and not due:
        raise _bad("Dafür braucht die Aufgabe einen Termin")
    return repeat, action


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
    repeat, action = _schedule(body, None, "remind", due)
    return create_task(title, due, flow, source=str(body.get("source", "manual")), details=body.get("details", ""),
                       repeat=repeat, action=action)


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
    # Ohne Termin gibt es keine Wiederholung; ein neuer Termin setzt auch den Monatstag neu
    old_repeat = existing["repeat"] if due else None
    if old_repeat and due != existing["due"]:
        old_repeat = {k: v for k, v in old_repeat.items() if k != "anchor"}
    repeat, action = _schedule(body, old_repeat, existing["action"], due)
    updated = {
        **existing,
        "title": title.strip() if isinstance(title, str) and title.strip() else existing["title"],
        "details": clean_details(body["details"]) if "details" in body else existing["details"],
        "due": due,
        "done": done if isinstance(done, bool) else existing["done"],
        "flow": flow,
        "repeat": repeat,
        "action": action,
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


@router.post("/tasks/{task_id}/advance")
def planner_advance(task_id: str, body: dict = Body(default_factory=dict)) -> dict:
    """Setzt eine wiederkehrende Aufgabe auf den nächsten Termin in der Zukunft."""
    existing = get_task(task_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Aufgabe nicht gefunden")
    repeat = existing["repeat"]
    if not repeat or not existing["due"]:
        raise _bad("Aufgabe wiederholt sich nicht")
    try:
        tz = ZoneInfo(str(body.get("timezone") or "Europe/Berlin"))
    except Exception as exc:
        raise _bad("timezone ist ungültig") from exc
    if repeat["freq"] in ("monthly", "yearly") and "anchor" not in repeat:
        repeat = {**repeat, "anchor": datetime.fromisoformat(existing["due"]).astimezone(tz).day}
    due = next_due(existing["due"], repeat, tz, datetime.now(timezone.utc))
    updated = {**existing, "repeat": repeat, "due": due, "notifiedAt": None, "updatedAt": now_iso()}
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
