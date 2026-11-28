"""Termine, Aufgaben und Notizen (Python): Nextcloud-Agent mit Werkzeugen für CalDAV (Termine VEVENT, Aufgaben VTODO)
und die Notizen-App. Zugangsdaten, Ollama-Adresse, Modell und Zeitzone kommen pro Anfrage vom Core; hier wird nichts gespeichert.

Der Agent legt nur an oder ergänzt, was der Nutzer ausdrücklich verlangt (höchstens MAX_WRITES Schreibvorgänge je Auftrag).
Löschen und Überschreiben gibt es nicht."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from . import notes_client
from .agent_loop import dumps, run_agent, tool_def
from .caldav_client import CalDAVError, complete_task, create_event, create_task, list_events, list_tasks, parse_time
from .notes_client import NotesError

MAX_WRITES = 5

SYSTEM = " ".join(
    [
        "Du bist der Agent für Termine, Aufgaben und Notizen von Apex (Nextcloud).",
        "Nutze dafür immer die Werkzeuge, erfinde keine Einträge.",
        "Bei Terminfragen setzt du from und to immer selbst aus dem heutigen Datum: „heute“ = heute 00:00 bis morgen 00:00; „morgen“ = der Folgetag;",
        "„diese Woche“ = Montag bis Sonntag der laufenden Woche; „nächste Woche“ = Montag bis Sonntag der Woche danach (to = Montag der Woche darauf, 00:00);",
        "ohne Zeitangabe 14 Tage ab jetzt. Nenne in der Antwort nur Termine in genau diesem Zeitraum und erwähne die Abfrage-Parameter nicht.",
        "Lege nur an, erledige oder ergänze, was der Nutzer ausdrücklich verlangt. Fehlen Titel oder Zeit, frage nach, statt zu raten.",
        "Notizen: Zum Finden search_notes, zum Lesen read_note (die id kommt aus search_notes). Eine neue Notiz legst du mit create_note an;",
        "zu einer bestehenden Notiz kannst du nur Text am Ende anhängen (append_to_note). Du kannst Notizen weder löschen noch umschreiben.",
        "Gib Notizinhalte nur so weit wieder, wie die Frage es braucht.",
        "Alle Zeiten in den Ergebnissen sind bereits Ortszeit des Nutzers (Zeitzone im Versatz, z. B. +01:00); rechne sie nicht um.",
        "Bei Terminen übernimmst du das Feld `when` (bei Aufgaben `dueText`) wörtlich: Wochentag, Datum und Uhrzeit nie selbst berechnen, umformen oder ändern.",
        "Antworte auf Deutsch, kurz: Bei Terminen Titel, Datum und Uhrzeit, bei Aufgaben Titel und Fälligkeit, bei Notizen Titel und das Gefragte.",
        "Bei Angelegtem nenne, was genau angelegt wurde.",
    ]
)

STR = {"type": "string"}

TOOLS = [
    tool_def(
        "list_events",
        "Termine aus den freigegebenen Nextcloud-Kalendern in einem Zeitraum abrufen (wiederkehrende Termine mit jedem Vorkommen). Zeitraum immer angeben; ohne Angaben: die nächsten 14 Tage.",
        {
            "from": {**STR, "description": "Beginn, ISO-Format, z. B. 2026-11-21T00:00 (Ortszeit laut Einstellung Zeitzone)"},
            "to": {**STR, "description": "Ende, ISO-Format"},
        },
    ),
    tool_def(
        "create_event",
        "Einen Termin in Nextcloud anlegen. Titel und Startzeit sind Pflicht.",
        {
            "title": {**STR, "description": "Titel des Termins"},
            "start": {**STR, "description": "Beginn, ISO-Format (Ortszeit laut Einstellung Zeitzone)"},
            "end": {**STR, "description": "Ende, ISO-Format; Vorgabe eine Stunde nach Beginn"},
            "all_day": {"type": "boolean", "description": "Ganztägiger Termin"},
            "location": {**STR, "description": "Ort (optional)"},
        },
        ["title", "start"],
    ),
    tool_def(
        "list_tasks",
        "Offene Aufgaben aus Nextcloud abrufen, nach Fälligkeit sortiert.",
        {"include_done": {"type": "boolean", "description": "Auch erledigte Aufgaben zeigen"}},
    ),
    tool_def(
        "create_task",
        "Eine Aufgabe in Nextcloud anlegen. Titel ist Pflicht, Fälligkeit optional.",
        {
            "title": {**STR, "description": "Titel der Aufgabe"},
            "due": {**STR, "description": "Fällig am, ISO-Format (Ortszeit laut Einstellung Zeitzone), optional"},
        },
        ["title"],
    ),
    tool_def(
        "complete_task",
        "Eine Aufgabe als erledigt markieren. Die uid stammt aus list_tasks.",
        {"uid": {**STR, "description": "uid der Aufgabe aus list_tasks"}},
        ["uid"],
    ),
    tool_def(
        "search_notes",
        "Notizen in der Nextcloud-Notizen-App suchen (Titel, Kategorie und Text; alle Suchwörter müssen vorkommen). "
        "Ohne Suchbegriff: die zuletzt geänderten. Liefert id, Titel, Kategorie, Änderungsdatum und einen kurzen Auszug.",
        {
            "query": {**STR, "description": "Suchwörter, optional"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 20, "description": "Anzahl Treffer, Standard 10"},
        },
    ),
    tool_def(
        "read_note",
        "Eine Notiz vollständig lesen (gekürzt auf 8 000 Zeichen). Die id stammt aus search_notes.",
        {"id": {"type": "integer", "description": "id der Notiz aus search_notes"}},
        ["id"],
    ),
    tool_def(
        "create_note",
        "Eine neue Notiz anlegen. Titel ist Pflicht (wird die erste Zeile), Text und Kategorie sind optional.",
        {
            "title": {**STR, "description": "Titel der Notiz"},
            "content": {**STR, "description": "Text der Notiz (Markdown), optional"},
            "category": {**STR, "description": "Kategorie bzw. Ordner in der Notizen-App, optional"},
        },
        ["title"],
    ),
    tool_def(
        "append_to_note",
        "Text am Ende einer bestehenden Notiz anhängen. Vorhandener Text bleibt unverändert. Die id stammt aus search_notes.",
        {
            "id": {"type": "integer", "description": "id der Notiz aus search_notes"},
            "text": {**STR, "description": "Anzuhängender Text"},
        },
        ["id", "text"],
    ),
]

WRITE_TOOLS = {"create_event", "create_task", "complete_task", "create_note", "append_to_note"}


def _zone(tz: str) -> str:
    try:
        ZoneInfo(tz)
        return tz
    except (ZoneInfoNotFoundError, ValueError):
        return "Europe/Berlin"


def _s(v) -> str:
    return v.strip() if isinstance(v, str) else ""


def _note_id(v) -> int | None:
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _executor(cfg: dict[str, Any], tz_name: str):
    tz = _zone(tz_name)
    writes = 0

    def run(name: str, args: dict) -> str:
        if name == "list_events":
            start = parse_time(_s(args.get("from")), tz) if _s(args.get("from")) else datetime.now().astimezone()
            end = parse_time(_s(args.get("to")), tz) if _s(args.get("to")) else start + timedelta(days=14)
            return dumps({"events": list_events(cfg, start, end, tz)})
        if name == "create_event":
            title, start_s = _s(args.get("title")), _s(args.get("start"))
            if not title or not start_s:
                return dumps({"error": "Titel und Startzeit sind erforderlich"})
            all_day = args.get("all_day") is True
            start = parse_time(start_s, tz)
            end = parse_time(_s(args.get("end")), tz) if _s(args.get("end")) else start + (timedelta(days=1) if all_day else timedelta(hours=1))
            if end <= start:
                return dumps({"error": "Das Ende liegt vor dem Beginn"})
            created = create_event(cfg, title[:300], start, end, all_day, _s(args.get("location"))[:300] or None)
            return dumps({"created": True, "title": title, "start": start.astimezone(ZoneInfo(tz)).isoformat(), **created})
        if name == "list_tasks":
            return dumps({"tasks": list_tasks(cfg, args.get("include_done") is True, tz)})
        if name == "create_task":
            title = _s(args.get("title"))
            if not title:
                return dumps({"error": "Titel ist erforderlich"})
            due = parse_time(_s(args.get("due")), tz) if _s(args.get("due")) else None
            return dumps({"created": True, "title": title, **create_task(cfg, title[:300], due, tz)})
        if name == "complete_task":
            uid = _s(args.get("uid"))
            if not uid:
                return dumps({"error": "uid ist erforderlich"})
            return dumps({"completed": complete_task(cfg, uid, tz)})
        if name == "search_notes":
            try:
                limit = int(args.get("limit") or 10)
            except (TypeError, ValueError):
                limit = 10
            return dumps({"notes": notes_client.search_notes(cfg, _s(args.get("query")) or None, limit)})
        if name == "read_note":
            nid = _note_id(args.get("id"))
            return dumps(notes_client.read_note(cfg, nid) if nid else {"error": "id ist erforderlich"})
        if name == "create_note":
            title = _s(args.get("title"))
            if not title:
                return dumps({"error": "Titel ist erforderlich"})
            note = notes_client.create_note(cfg, title[:200], _s(args.get("content")), _s(args.get("category"))[:100] or None)
            return dumps({"created": True, **note})
        if name == "append_to_note":
            nid = _note_id(args.get("id"))
            if not nid:
                return dumps({"error": "id ist erforderlich"})
            return dumps(notes_client.append_note(cfg, nid, _s(args.get("text"))))
        return dumps({"error": f'unbekanntes Werkzeug "{name}"'})

    async def execute(name: str, args: dict) -> str:
        nonlocal writes
        if name in WRITE_TOOLS:
            if writes >= MAX_WRITES:
                return dumps({"error": f"Höchstens {MAX_WRITES} Änderungen je Auftrag"})
            writes += 1
        try:
            return await asyncio.to_thread(run, name, args)
        except (CalDAVError, NotesError) as exc:
            return dumps({"error": str(exc)})
        except ValueError:  # Zeitangabe nicht lesbar
            return dumps({"error": "Zeitangabe nicht lesbar, bitte als ISO-Zeit angeben (z. B. 2026-11-21T09:00)"})

    return execute


async def run_calendar(query: str, cfg: dict[str, Any], *, ollama_url: str, model: str, timezone: str) -> dict:
    return await run_agent(
        system=SYSTEM,
        query=query,
        tools=TOOLS,
        execute=_executor(cfg, timezone),
        ollama_url=ollama_url,
        model=model,
        timezone=timezone,
    )
