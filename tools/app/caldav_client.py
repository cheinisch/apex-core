"""Nextcloud über CalDAV: Termine (VEVENT) und Aufgaben (VTODO) lesen, anlegen und erledigen.

Der Core reicht die Zugangsdaten und die Zeitzone pro Anfrage durch; hier wird nichts gespeichert.
Wiederkehrende Termine erscheinen mit jedem Vorkommen im abgefragten Zeitraum. Zeiten werden in UTC geschrieben und in der Zeitzone des Nutzers ausgegeben."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import unquote, urlparse
from zoneinfo import ZoneInfo

import caldav
from icalendar import Calendar, Event, Todo


class CalDAVError(Exception):
    """Nextcloud nicht erreichbar, Zugangsdaten falsch oder Antwort unbrauchbar."""


def dav_url(url: str) -> str:
    """Adresse wie https://cloud.example.de wird zum DAV-Pfad ergänzt; ein volles DAV-Ziel bleibt unverändert."""
    base = url.strip().rstrip("/")
    return base if base.endswith("remote.php/dav") else f"{base}/remote.php/dav"


def _client(cfg: dict[str, Any]) -> caldav.DAVClient:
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


def _components(cal: Any) -> list[str]:
    try:
        return [str(c).upper() for c in cal.get_supported_components()]
    except Exception:  # Server ohne Angabe: Kalender trotzdem nehmen
        return []


def cal_id(cal: Any) -> str:
    """Stabile Kennung eines Kalenders: sein DAV-Pfad (ohne Server und ohne Schrägstrich am Ende)."""
    return unquote(urlparse(str(cal.url)).path).rstrip("/")


def _allowed(cfg: dict[str, Any], component: str, cid: str, mode: str) -> bool:
    """Nur was der Nutzer ausdrücklich freigegeben hat (`access` im Auftrag vom Core). Fehlt die Angabe, ist nichts erlaubt."""
    kind = "events" if component == "VEVENT" else "tasks"
    perm = ((cfg.get("access") or {}).get(kind) or {}).get(cid) or {}
    return perm.get(mode) is True


def _calendars(client: caldav.DAVClient, component: str, cfg: dict[str, Any], mode: str) -> list[Any]:
    """Kalender, die `component` unterstützen und für `mode` (`read`/`write`) freigegeben sind."""
    out = []
    for cal in client.principal().calendars():
        comps = _components(cal)
        if (not comps or component in comps) and _allowed(cfg, component, cal_id(cal), mode):
            out.append(cal)
    return out


def _need(cals: list[Any], component: str, mode: str) -> list[Any]:
    if cals:
        return cals
    what = "Kalender" if component == "VEVENT" else "Aufgabenliste"
    verb = "zum Lesen" if mode == "read" else "zum Schreiben"
    raise CalDAVError(f"Keine {what} {verb} freigegeben – bitte in den Nextcloud-Einstellungen freigeben.")


def list_calendars(cfg: dict[str, Any]) -> dict[str, list[dict[str, str]]]:
    """Alle Kalender und Aufgabenlisten des Kontos (ohne Rücksicht auf Freigaben), für die Einstellungen."""
    try:
        cals = _client(cfg).principal().calendars()
        out: dict[str, list[dict[str, str]]] = {"events": [], "tasks": []}
        for cal in cals:
            comps = _components(cal)
            row = {"id": cal_id(cal), "name": _cal_name(cal)}
            if not comps or "VEVENT" in comps:
                out["events"].append(row)
            if not comps or "VTODO" in comps:
                out["tasks"].append(row)
        return out
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc


def _cal_name(cal: Any) -> str:
    try:
        return _text(cal.get_display_name()) or "Kalender"
    except Exception:
        return "Kalender"


def _iso(value: Any, tz: str) -> tuple[str | None, bool]:
    """Datum oder Zeit aus iCalendar als ISO-Text in der Zeitzone `tz`; liefert zusätzlich, ob es ein ganzer Tag ist."""
    if value is None:
        return None, False
    dt = value.dt if hasattr(value, "dt") else value
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ZoneInfo(tz))
        # Ortszeit mit Versatz (z. B. 2026-12-05T15:00:00+01:00), nicht UTC: Modelle rechnen sonst oft falsch oder gar nicht um
        return dt.astimezone(ZoneInfo(tz)).isoformat(), False
    if isinstance(dt, date):
        return datetime(dt.year, dt.month, dt.day, tzinfo=ZoneInfo(tz)).isoformat(), True
    return None, False


_WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]


def _local(iso: str | None, tz: str) -> datetime | None:
    if not iso:
        return None
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(ZoneInfo(tz))


def when_text(start: str | None, end: str | None, all_day: bool, tz: str) -> str:
    """Fertiger deutscher Text („Samstag, 05.12.2026, 15:00–16:00 Uhr“): Wochentag, Datum und Uhrzeit rechnet der Code, nicht das Modell."""
    s = _local(start, tz)
    if s is None:
        return ""
    day = f"{_WEEKDAYS[s.weekday()]}, {s:%d.%m.%Y}"
    if all_day:
        return f"{day} (ganztägig)"
    e = _local(end, tz)
    if e is not None and e.date() == s.date():
        return f"{day}, {s:%H:%M}–{e:%H:%M} Uhr"
    return f"{day}, {s:%H:%M} Uhr"


def _text(value: Any) -> str:
    return str(value) if value is not None else ""


def verify(cfg: dict[str, Any]) -> list[str]:
    """Prüft die Zugangsdaten und gibt die Namen der Kalender zurück."""
    try:
        cals = _client(cfg).principal().calendars()
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return [_cal_name(c) for c in cals]


def list_events(cfg: dict[str, Any], start: datetime, end: datetime, tz: str) -> list[dict[str, Any]]:
    client = _client(cfg)
    out: list[dict[str, Any]] = []
    try:
        for cal in _need(_calendars(client, "VEVENT", cfg, "read"), "VEVENT", "read"):
            # expand=True: wiederkehrende Termine kommen als einzelne Vorkommen im Zeitraum (mit ihrem echten Datum),
            # nicht mit dem Datum der ersten Folge
            for ev in cal.search(start=start, end=end, event=True, expand=True):
                for vevent in ev.icalendar_instance.walk("VEVENT"):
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
                        "when": when_text(s_iso, e_iso, all_day, tz),
                        "location": _text(vevent.get("location")) or None,
                        "calendar": _cal_name(cal),
                    })
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return sorted(out, key=lambda e: e["start"] or "")


def create_event(
    cfg: dict[str, Any], title: str, start: datetime, end: datetime, all_day: bool, location: str | None
) -> dict[str, str]:
    client = _client(cfg)
    try:
        cal = _need(_calendars(client, "VEVENT", cfg, "write"), "VEVENT", "write")[0]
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
        "dueText": when_text(due, None, False, tz) if due else None,
        "done": status == "COMPLETED",
        "calendar": cal_name,
    }


def list_tasks(cfg: dict[str, Any], include_done: bool, tz: str, list_id: str | None = None, exclude_ids: list[str] | None = None) -> list[dict[str, Any]]:
    """Offene (oder alle) Aufgaben der zum Lesen freigegebenen Listen; mit `list_id` nur diese eine Liste, sonst ohne die Listen in `exclude_ids`."""
    client = _client(cfg)
    out: list[dict[str, Any]] = []
    try:
        cals = _need(_calendars(client, "VTODO", cfg, "read"), "VTODO", "read")
        if list_id:
            cals = [c for c in cals if cal_id(c) == list_id]
            if not cals:
                raise CalDAVError("Die gewählte Aufgabenliste ist nicht (mehr) zum Lesen freigegeben.")
        elif exclude_ids:
            cals = [c for c in cals if cal_id(c) not in exclude_ids]
        for cal in cals:
            name = _cal_name(cal)
            for todo in cal.todos(include_completed=include_done):
                row = _task_row(todo, name, tz)
                if row["uid"]:
                    out.append(row)
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    return sorted(out, key=lambda t: (t["due"] is None, t["due"] or ""))


def create_task(cfg: dict[str, Any], title: str, due: datetime | None, tz: str) -> dict[str, str]:
    client = _client(cfg)
    try:
        cal = _need(_calendars(client, "VTODO", cfg, "write"), "VTODO", "write")[0]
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


def complete_task(cfg: dict[str, Any], uid: str, tz: str) -> dict[str, Any]:
    client = _client(cfg)
    try:
        for cal in _need(_calendars(client, "VTODO", cfg, "write"), "VTODO", "write"):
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


def delete_task(cfg: dict[str, Any], uid: str) -> dict[str, Any]:
    """Löscht eine Aufgabe (offen oder erledigt) aus einer zum Schreiben freigegebenen Liste."""
    client = _client(cfg)
    try:
        for cal in _need(_calendars(client, "VTODO", cfg, "write"), "VTODO", "write"):
            for todo in cal.todos(include_completed=True):
                if _text(todo.icalendar_component.get("uid")) == uid:
                    todo.delete()
                    return {"uid": uid, "calendar": _cal_name(cal)}
    except CalDAVError:
        raise
    except Exception as exc:
        raise CalDAVError(str(exc) or exc.__class__.__name__) from exc
    raise CalDAVError("Aufgabe nicht gefunden")
