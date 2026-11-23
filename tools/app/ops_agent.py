"""OPS-Agent (Projektmanager): kümmert sich um die angelegten Projekte und unterstützt dabei.

Die Projekte liegen im Core (SQLite und YAML), die Aufgaben im Planer. Der Core gibt pro Anfrage eine Momentaufnahme
mit (`projects`, jedes Projekt mit seinen Aufgaben); der Agent liest nur diese Momentaufnahme. Alles, was sich rechnen
lässt (Fortschritt, überfällig, Leerlauf, „stockt“), rechnet dieses Modul, nicht das Sprachmodell.

Schreiben tut der Agent nicht selbst. Wünscht der Nutzer eine Aufgabe oder einen Statuswechsel, merkt er sie als
Vorschlag in `actions` vor; der Core prüft und führt sie aus. Löschen kann der Agent nichts."""

from __future__ import annotations

from datetime import datetime, timezone as dt_timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .agent_loop import dumps, run_agent, tool_def

STATUSES = ("aktiv", "pausiert", "abgeschlossen")
STALLED_DAYS = 14  # aktives Projekt mit offenen Aufgaben, an dem so lange nichts passiert ist
SOON_DAYS = 3  # „bald fällig“
MAX_ACTIONS = 5
TITLE_MAX = 300


def _zone(name: str):
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        return dt_timezone.utc


def parse_time(value: Any, tz) -> datetime | None:
    """ISO-Zeit lesen; ohne Zeitzonenangabe gilt `tz`. Ungültiges ergibt `None`."""
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=tz)


def _flag(task: dict, now: datetime, tz) -> dict[str, Any]:
    due = parse_time(task.get("due"), tz)
    done = bool(task.get("done"))
    return {
        "title": task.get("title", ""),
        "due": task.get("due"),
        "done": done,
        "overdue": bool(due and not done and due < now),
    }


def overview(project: dict, now: datetime, tz) -> dict[str, Any]:
    """Kennzahlen eines Projekts, fertig gerechnet."""
    tasks = [t for t in (project.get("tasks") or []) if isinstance(t, dict)]
    open_tasks = [t for t in tasks if not t.get("done")]
    dated = sorted(
        ((parse_time(t.get("due"), tz), t) for t in open_tasks if parse_time(t.get("due"), tz)),
        key=lambda x: x[0],
    )
    overdue = [t for d, t in dated if d < now]
    upcoming = [(d, t) for d, t in dated if d >= now]
    stamps = [parse_time(project.get("updatedAt"), tz)] + [parse_time(t.get("updatedAt"), tz) for t in tasks]
    last = max((s for s in stamps if s), default=None)
    idle = (now - last).days if last else None
    status = project.get("status")
    return {
        "id": project.get("id"),
        "name": project.get("name"),
        "status": status,
        "aufgaben_gesamt": len(tasks),
        "aufgaben_erledigt": len(tasks) - len(open_tasks),
        "aufgaben_offen": len(open_tasks),
        "ueberfaellig": len(overdue),
        "naechste_faelligkeit": upcoming[0][1].get("due") if upcoming else None,
        "tage_ohne_aenderung": idle,
        "stockt": bool(status == "aktiv" and open_tasks and idle is not None and idle >= STALLED_DAYS),
    }


def digest(projects: list[dict], timezone_name: str) -> dict[str, Any]:
    """Nur Auffälliges aus allen aktiven Projekten, für Briefing und Supervisor: überfällig, bald fällig, stockend."""
    tz = _zone(timezone_name)
    now = datetime.now(tz)
    out: list[dict[str, Any]] = []
    for p in projects:
        if p.get("status") != "aktiv":
            continue
        ov = overview(p, now, tz)
        tasks = [_flag(t, now, tz) for t in (p.get("tasks") or []) if isinstance(t, dict)]
        soon = [
            t["title"]
            for t in tasks
            if not t["done"] and not t["overdue"] and (d := parse_time(t["due"], tz)) and (d - now).total_seconds() <= SOON_DAYS * 86400
        ]
        late = [t["title"] for t in tasks if t["overdue"]]
        if late or soon or ov["stockt"]:
            out.append(
                {
                    "projekt": ov["name"],
                    "fortschritt": f"{ov['aufgaben_erledigt']}/{ov['aufgaben_gesamt']}",
                    "ueberfaellig": late[:5],
                    "bald_faellig": soon[:5],
                    "stockt": ov["stockt"],
                }
            )
    active = sum(1 for p in projects if p.get("status") == "aktiv")
    return {"aktive_projekte": active, "auffaellig": out[:10]}


def _find(projects: list[dict], ref: str) -> dict | None:
    """Projekt über Id oder Name (ohne Rücksicht auf Groß-/Kleinschreibung, auch Teilname, wenn eindeutig)."""
    ref = ref.strip()
    for p in projects:
        if p.get("id") == ref:
            return p
    exact = [p for p in projects if str(p.get("name", "")).casefold() == ref.casefold()]
    if len(exact) == 1:
        return exact[0]
    part = [p for p in projects if ref and ref.casefold() in str(p.get("name", "")).casefold()]
    return part[0] if len(part) == 1 else None


TOOLS = [
    tool_def(
        "list_projects",
        "Alle Projekte mit Kennzahlen: Status, Fortschritt, überfällige Aufgaben, nächste Fälligkeit, Tage ohne Änderung, ob das Projekt stockt.",
        {"status": {"type": "string", "enum": list(STATUSES), "description": "Nur Projekte mit diesem Status; ohne Angabe alle"}},
    ),
    tool_def(
        "get_project",
        "Ein Projekt im Detail: Beschreibung und alle Aufgaben mit Fälligkeit, erledigt und überfällig.",
        {"project": {"type": "string", "description": "Name oder Id des Projekts"}},
        ["project"],
    ),
    tool_def(
        "add_project_task",
        "Merkt eine neue Aufgabe für ein Projekt vor (wird vom System angelegt und dem Projekt zugeordnet). Nur auf ausdrücklichen Wunsch des Nutzers.",
        {
            "project": {"type": "string", "description": "Name oder Id des Projekts"},
            "title": {"type": "string", "description": "Titel der Aufgabe"},
            "due": {"type": "string", "description": "Fälligkeit als ISO-Zeit (z. B. 2026-12-01T09:00); ohne Angabe keine Fälligkeit"},
        },
        ["project", "title"],
    ),
    tool_def(
        "set_project_status",
        "Merkt einen Statuswechsel für ein Projekt vor. Nur auf ausdrücklichen Wunsch des Nutzers.",
        {
            "project": {"type": "string", "description": "Name oder Id des Projekts"},
            "status": {"type": "string", "enum": list(STATUSES)},
        },
        ["project", "status"],
    ),
]

SYSTEM = " ".join(
    [
        "Du bist OPS, der Projektmanager-Agent von Apex. Du kümmerst dich um die angelegten Projekte:",
        "Stand und Fortschritt, überfällige und bald fällige Aufgaben, stockende Projekte und sinnvolle nächste Schritte.",
        "Hole Daten immer mit den Werkzeugen und erfinde keine Projekte oder Aufgaben.",
        "Rechne nicht selbst: Fortschritt, überfällig, Tage ohne Änderung und „stockt“ stehen fertig in den Ergebnissen.",
        "Lege Aufgaben nur an und ändere einen Status nur, wenn der Nutzer das ausdrücklich verlangt.",
        "Nächste Schritte, die du selbst vorschlägst, nennst du nur im Text und legst sie nicht an.",
        "Gelöscht wird nichts. Ist ein Projektname nicht eindeutig, frage nach.",
        "Antworte auf Deutsch und kurz; bei Statusfragen höchstens eine Zeile je Projekt, Wichtiges zuerst.",
    ]
)


async def run_ops(
    query: str,
    projects: list[dict],
    *,
    ollama_url: str,
    model: str,
    timezone: str,
) -> dict[str, Any]:
    """Beantwortet eine Frage zu den Projekten. Gibt `answer`, `model` und `actions` (Vorschläge für den Core) zurück."""
    tz = _zone(timezone)
    actions: list[dict[str, Any]] = []

    def room() -> str | None:
        return dumps({"error": f"höchstens {MAX_ACTIONS} Änderungen pro Auftrag"}) if len(actions) >= MAX_ACTIONS else None

    async def execute(name: str, args: dict) -> str:
        now = datetime.now(tz)
        if name == "list_projects":
            status = args.get("status")
            rows = [overview(p, now, tz) for p in projects if status in (None, "", p.get("status"))]
            return dumps({"projekte": rows})

        ref = str(args.get("project") or "")
        if name in ("get_project", "add_project_task", "set_project_status"):
            project = _find(projects, ref)
            if project is None:
                names = ", ".join(str(p.get("name")) for p in projects[:20]) or "keine Projekte angelegt"
                return dumps({"error": f'Projekt "{ref}" nicht eindeutig gefunden. Vorhanden: {names}'})

            if name == "get_project":
                return dumps(
                    {
                        **overview(project, now, tz),
                        "beschreibung": project.get("description") or "",
                        "aufgaben": [_flag(t, now, tz) for t in (project.get("tasks") or []) if isinstance(t, dict)][:50],
                    }
                )

            if (full := room()) is not None:
                return full

            if name == "add_project_task":
                title = str(args.get("title") or "").strip()[:TITLE_MAX]
                if not title:
                    return dumps({"error": "kein Titel angegeben"})
                if project.get("status") == "abgeschlossen":
                    return dumps({"error": "Projekt ist abgeschlossen; erst den Status ändern, wenn der Nutzer es wünscht"})
                due_raw = str(args.get("due") or "").strip()
                due = None
                if due_raw:
                    parsed = parse_time(due_raw, tz)
                    if parsed is None:
                        return dumps({"error": f'Fälligkeit "{due_raw}" ist keine gültige ISO-Zeit'})
                    due = parsed.isoformat()
                actions.append({"type": "add_task", "projectId": project["id"], "projectName": project.get("name"), "title": title, "due": due})
                return dumps({"vorgemerkt": f'Aufgabe "{title}" für Projekt "{project.get("name")}"'})

            status = str(args.get("status") or "")
            if status not in STATUSES:
                return dumps({"error": f"Status muss einer von {', '.join(STATUSES)} sein"})
            actions.append({"type": "set_status", "projectId": project["id"], "projectName": project.get("name"), "status": status})
            return dumps({"vorgemerkt": f'Status von "{project.get("name")}" auf {status}'})

        return dumps({"error": f'unbekanntes Werkzeug "{name}"'})

    result = await run_agent(
        system=SYSTEM,
        query=query,
        tools=TOOLS,
        execute=execute,
        ollama_url=ollama_url,
        model=model,
        timezone=timezone,
    )
    return {**result, "actions": actions}
