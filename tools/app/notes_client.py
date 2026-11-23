"""Nextcloud Notes (App „Notizen“) über deren REST-API v1: suchen, lesen, anlegen, ergänzen.

Der Core reicht die Zugangsdaten pro Anfrage durch (dieselben wie für CalDAV); hier wird nichts gespeichert.
Bewusst nicht vorhanden: Löschen und Überschreiben. Bestehende Notizen werden nur am Ende ergänzt."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

CONTENT_MAX = 20000  # Zeichen je Schreibvorgang
READ_MAX = 8000  # Zeichen, die ein Lesevorgang höchstens liefert
EXCERPT = 200


class NotesError(Exception):
    """Notizen nicht erreichbar, Zugangsdaten falsch, App nicht installiert oder Notiz nicht schreibbar."""


def api_url(url: str) -> str:
    """Adresse wie https://cloud.example.de (auch mit angehängtem /remote.php/dav) → Basis der Notes-API."""
    base = url.strip().rstrip("/")
    if base.endswith("/remote.php/dav"):
        base = base[: -len("/remote.php/dav")]
    return f"{base}/index.php/apps/notes/api/v1"


def _client(cfg: dict[str, str]) -> httpx.Client:
    return httpx.Client(
        base_url=api_url(cfg["url"]),
        auth=(cfg["username"], cfg["password"]),
        headers={"OCS-APIRequest": "true", "Accept": "application/json"},
        timeout=20.0,
    )


def _request(cfg: dict[str, str], method: str, path: str, **kwargs: Any) -> Any:
    try:
        with _client(cfg) as client:
            res = client.request(method, path, **kwargs)
    except httpx.HTTPError as exc:
        raise NotesError(f"Nextcloud nicht erreichbar: {exc}") from exc
    if res.status_code == 401:
        raise NotesError("Zugangsdaten für Nextcloud werden abgelehnt")
    if res.status_code == 404 and path in ("/notes", "/notes?exclude=content"):
        raise NotesError("Die Nextcloud-App „Notizen“ ist nicht installiert oder nicht aktiv")
    if res.status_code == 404:
        raise NotesError("Notiz nicht gefunden")
    if res.status_code == 412:
        raise NotesError("Die Notiz wurde zwischenzeitlich geändert, bitte erneut versuchen")
    if res.status_code >= 400:
        raise NotesError(f"Notizen: Fehler {res.status_code}")
    try:
        return res.json()
    except ValueError as exc:
        raise NotesError("Notizen: Antwort nicht lesbar") from exc


def _iso(modified: Any) -> str | None:
    try:
        return datetime.fromtimestamp(int(modified), tz=timezone.utc).isoformat().replace("+00:00", "Z")
    except (TypeError, ValueError, OSError):
        return None


def _excerpt(content: str) -> str:
    # Die erste Zeile ist der Titel; der Auszug beginnt danach.
    body = content.split("\n", 1)[1] if "\n" in content else ""
    flat = " ".join(body.split())
    return flat[:EXCERPT] + ("…" if len(flat) > EXCERPT else "")


def _summary(note: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": note.get("id"),
        "title": note.get("title") or "(ohne Titel)",
        "category": note.get("category") or None,
        "modified": _iso(note.get("modified")),
        "excerpt": _excerpt(str(note.get("content") or "")),
    }


def search_notes(cfg: dict[str, str], query: str | None, limit: int = 10) -> list[dict[str, Any]]:
    """Notizen, deren Titel, Kategorie oder Text alle Suchwörter enthalten; ohne Suchbegriff die neuesten."""
    notes = _request(cfg, "GET", "/notes")
    if not isinstance(notes, list):
        raise NotesError("Notizen: unerwartete Antwort")
    words = [w for w in (query or "").lower().split() if w]
    if words:
        notes = [
            n
            for n in notes
            if all(w in f"{n.get('title', '')}\n{n.get('category', '')}\n{n.get('content', '')}".lower() for w in words)
        ]
    notes.sort(key=lambda n: n.get("modified") or 0, reverse=True)
    return [_summary(n) for n in notes[: max(1, min(limit, 20))]]


def read_note(cfg: dict[str, str], note_id: int) -> dict[str, Any]:
    note = _request(cfg, "GET", f"/notes/{int(note_id)}")
    content = str(note.get("content") or "")
    return {
        "id": note.get("id"),
        "title": note.get("title") or "(ohne Titel)",
        "category": note.get("category") or None,
        "modified": _iso(note.get("modified")),
        "content": content[:READ_MAX],
        "truncated": len(content) > READ_MAX,
    }


def create_note(cfg: dict[str, str], title: str, content: str, category: str | None) -> dict[str, Any]:
    """Legt eine Notiz an. Die erste Zeile des Textes ist in der Notizen-App der Titel."""
    title = " ".join(title.split())
    if not title:
        raise NotesError("Titel fehlt")
    text = content.strip()
    if len(text) > CONTENT_MAX:
        raise NotesError(f"Der Text ist zu lang (höchstens {CONTENT_MAX} Zeichen)")
    body = f"{title}\n\n{text}" if text else title
    note = _request(cfg, "POST", "/notes", json={"content": body, "category": (category or "").strip()})
    return {"id": note.get("id"), "title": note.get("title") or title, "category": note.get("category") or None}


def append_note(cfg: dict[str, str], note_id: int, text: str) -> dict[str, Any]:
    """Hängt Text an das Ende einer Notiz an; vorhandener Inhalt bleibt unverändert."""
    add = text.strip()
    if not add:
        raise NotesError("Es gibt nichts anzuhängen")
    if len(add) > CONTENT_MAX:
        raise NotesError(f"Der Text ist zu lang (höchstens {CONTENT_MAX} Zeichen)")
    note = _request(cfg, "GET", f"/notes/{int(note_id)}")
    if note.get("readonly"):
        raise NotesError("Diese Notiz ist schreibgeschützt")
    current = str(note.get("content") or "").rstrip()
    if len(current) + len(add) > 10 * CONTENT_MAX:
        raise NotesError("Die Notiz ist schon sehr lang, bitte eine neue anlegen")
    headers = {"If-Match": f'"{note["etag"]}"'} if note.get("etag") else {}
    updated = _request(cfg, "PUT", f"/notes/{int(note_id)}", json={"content": f"{current}\n\n{add}\n"}, headers=headers)
    return {"id": updated.get("id", note_id), "title": updated.get("title") or note.get("title"), "appended": True}
