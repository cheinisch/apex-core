"""Nextcloud über CalDAV: Termine (VEVENT) und Aufgaben (VTODO) lesen, anlegen und erledigen.

Der Core reicht die Zugangsdaten und die Zeitzone pro Anfrage durch; hier wird nichts gespeichert.
Wiederkehrende Termine erscheinen mit ihrem ersten Termin. Zeiten werden in UTC geschrieben."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

import caldav
from icalendar import Calendar, Event, Todo


class CalDAVError(Exception):
    """Nextcloud nicht erreichbar, Zugangsdaten falsch oder Antwort unbrauchbar."""


def dav_url(url: str) -> str:
    """Adresse wie https://cloud.example.de wird zum DAV-Pfad ergänzt; ein volles DAV-Ziel bleibt unverändert."""
    base = url.strip().rstrip("/")
    return base if base.endswith("remote.php/dav") else f"{base}/remote.php/dav"


def _client(cfg: dict[str, str]) -> caldav.DAVClient:
    return caldav.DAVClient(
        url=dav_url(cfg["url"]),
        username=cfg["username"],
        password=cfg["password"],
        # Klartext nur, wenn der Nutzer selbst http:// eingetragen hat.
        require_tls=cfg["url"].strip().startswith("https://"),
        timeout=20,
    )


def parse_time(value: str, tz: str) -> datetime:
    """ISO-Zeit aus dem Chat. Ohne Zeitzonenangabe gilt `tz`. Nur ein Datum wird als Mitternacht gelesen."""
    dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=ZoneInfo(tz))
    return dt


def _calendars(client: caldav.DAVClient, component: str) -> list[Any]:
    out = []
    for cal in client.principal().calendars():
        try:
            comps = [str(c).upper() for c in cal.get_supported_components()]
        except Exception:  # Server ohne Angabe: Kalender trotzdem nehmen
            comps = []
        if not comps or component in comps:
            out.append(cal)
    return out


def _cal_name(cal: Any) -> str:
    try:
        return _text(cal.get_display_name()) or "Kalender"
    except Exception:
        return "Kalender"


def _iso(value: Any, tz: str) -> tuple[str | None, bool]:
    """Datum oder Zeit aus iCalendar als ISO-Text; liefert zusätzlich, ob es ein ganzer Tag ist."""
    if value is None:
        return None, False
    dt = value.dt if hasattr(value, "dt") else value
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ZoneInfo(tz))
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"), False
    if isinstance(dt, date):
        return datetime(dt.year, dt.month, dt.day, tzinfo=ZoneInfo(tz)).isoformat(), True
    return None, False


def _text(value: Any) -> str:
    return str(value) if value is not None else ""


def verify(cfg: dict[str, str]) -> list[str]:
    """Prüft die Zugangsdaten und gibt die Namen der Kalender zurück."""
    try:
        cals = _client(cfg).principal().calendars()
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return [_cal_name(c) for c in cals]


def list_events(cfg: dict[str, str], start: datetime, end: datetime, tz: str) -> list[dict[str, Any]]:
    client = _client(cfg)
    out: list[dict[str, Any]] = []
    try:
        for cal in _calendars(client, "VEVENT"):
            for ev in cal.search(start=start, end=end, event=True, expand=False):
                vevent = ev.icalendar_component
                s_iso, all_day = _iso(vevent.get("dtstart"), tz)
                if s_iso is None:
                    continue
                e_iso, _ = _iso(vevent.get("dtend"), tz)
                out.append({
                    "uid": _text(vevent.get("uid")),
                    "title": _text(vevent.get("summary")) or "(ohne Titel)",
                    "start": s_iso,
                    "end": e_iso,
                    "allDay": all_day,
                    "location": _text(vevent.get("location")) or None,
                    "calendar": _cal_name(cal),
                })
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return sorted(out, key=lambda e: e["start"] or "")


def create_event(
    cfg: dict[str, str], title: str, start: datetime, end: datetime, all_day: bool, location: str | None
) -> dict[str, str]:
    client = _client(cfg)
    try:
        cals = _calendars(client, "VEVENT")
        if not cals:
            raise CalDAVError("Kein Kalender gefunden, der Termine aufnehmen kann")
        cal = cals[0]
        ev = Event()
        ev.add("uid", str(uuid.uuid4()))
        ev.add("dtstamp", datetime.now(timezone.utc))
        ev.add("summary", title)
        if all_day:
            ev.add("dtstart", start.date())
            ev.add("dtend", end.date())
        else:
            ev.add("dtstart", start.astimezone(timezone.utc))
            ev.add("dtend", end.astimezone(timezone.utc))
        if location:
            ev.add("location", location)
        ics = _wrap(ev)
        cal.save_event(ics)
        return {"uid": str(ev["uid"]), "calendar": _cal_name(cal)}
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc


def _wrap(component: Any) -> str:
    cal = Calendar()
    cal.add("prodid", "-//Apex//DE")
    cal.add("version", "2.0")
    cal.add_component(component)
    return cal.to_ical().decode("utf-8")


def _task_row(todo: Any, cal_name: str, tz: str) -> dict[str, Any]:
    vtodo = todo.icalendar_component
    due, _ = _iso(vtodo.get("due"), tz)
    status = _text(vtodo.get("status")).upper()
    return {
        "uid": _text(vtodo.get("uid")),
        "title": _text(vtodo.get("summary")) or "(ohne Titel)",
        "due": due,
        "done": status == "COMPLETED",
        "calendar": cal_name,
    }


def list_tasks(cfg: dict[str, str], include_done: bool, tz: str) -> list[dict[str, Any]]:
    client = _client(cfg)
    out: list[dict[str, Any]] = []
    try:
        for cal in _calendars(client, "VTODO"):
            name = _cal_name(cal)
            for todo in cal.todos(include_completed=include_done):
                row = _task_row(todo, name, tz)
                if row["uid"]:
                    out.append(row)
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return sorted(out, key=lambda t: (t["due"] is None, t["due"] or ""))


def create_task(cfg: dict[str, str], title: str, due: datetime | None, tz: str) -> dict[str, str]:
    client = _client(cfg)
    try:
        cals = _calendars(client, "VTODO")
        if not cals:
            raise CalDAVError("Kein Kalender gefunden, der Aufgaben aufnehmen kann")
        cal = cals[0]
        todo = Todo()
        todo.add("uid", str(uuid.uuid4()))
        todo.add("dtstamp", datetime.now(timezone.utc))
        todo.add("summary", title)
        todo.add("status", "NEEDS-ACTION")
        if due is not None:
            todo.add("due", due.astimezone(timezone.utc))
        cal.save_todo(_wrap(todo))
        return {"uid": str(todo["uid"]), "calendar": _cal_name(cal)}
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc


def complete_task(cfg: dict[str, str], uid: str, tz: str) -> dict[str, Any]:
    client = _client(cfg)
    try:
        for cal in _calendars(client, "VTODO"):
            for todo in cal.todos(include_completed=False):
                if _text(todo.icalendar_component.get("uid")) == uid:
                    todo.complete()
                    row = _task_row(todo, _cal_name(cal), tz)
                    row["done"] = True
                    return row
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    raise CalDAVError("Aufgabe nicht gefunden")
