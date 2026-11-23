"""Anstehende Raketenstarts über die Launch Library 2 von The Space Devs (https://thespacedevs.com), ohne API-Key.
Die freie Stufe erlaubt nur etwa 15 Abfragen pro Stunde. Deshalb hält der Dienst die Antwort 20 Minuten im
Speicher und liefert bei einem Fehler den letzten Stand weiter (mit `stale: true`).

Felder werden defensiv gelesen: fehlt etwas oder ändert der Anbieter sein Format, bleibt der Wert `None`."""

import time

import httpx

URL = "https://ll.thespacedevs.com/2.2.0/launch/upcoming/"
CACHE_SECONDS = 20 * 60
FETCH_LIMIT = 10
HEADERS = {"User-Agent": "apex-core/launches (+https://github.com/cheinisch/apex-core)"}

_cache: dict = {"at": 0.0, "launches": None}


def _get(obj, *path):
    for key in path:
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj


def _short(text, limit: int = 220) -> str | None:
    if not isinstance(text, str) or not text.strip():
        return None
    text = text.strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _launch(item: dict) -> dict:
    return {
        "name": item.get("name"),
        "net": item.get("net"),  # frühester Starttermin (UTC, ISO)
        "windowStart": item.get("window_start"),
        "windowEnd": item.get("window_end"),
        "status": _get(item, "status", "abbrev") or _get(item, "status", "name"),
        "statusName": _get(item, "status", "name"),
        "provider": _get(item, "launch_service_provider", "name"),
        "rocket": _get(item, "rocket", "configuration", "full_name") or _get(item, "rocket", "configuration", "name"),
        "mission": _get(item, "mission", "name"),
        "missionType": _get(item, "mission", "type"),
        "description": _short(_get(item, "mission", "description")),
        "pad": _get(item, "pad", "name"),
        "location": _get(item, "pad", "location", "name"),
        "country": _get(item, "pad", "location", "country_code"),
        "probability": item.get("probability"),
        "webcastLive": bool(item.get("webcast_live")),
        "image": item.get("image") if isinstance(item.get("image"), str) else None,
    }


async def fetch_launches(limit: int = 5) -> dict:
    limit = max(1, min(FETCH_LIMIT, limit))
    now = time.time()
    stale = False

    if _cache["launches"] is None or now - _cache["at"] > CACHE_SECONDS:
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                res = await client.get(URL, params={"limit": FETCH_LIMIT}, headers=HEADERS)
                res.raise_for_status()
                results = res.json().get("results") or []
            _cache["launches"] = [_launch(r) for r in results if isinstance(r, dict)]
            _cache["at"] = now
        except Exception:
            if _cache["launches"] is None:
                raise
            stale = True  # Rate-Limit oder Ausfall: letzten Stand weiterverwenden

    return {
        "source": "Launch Library 2 (The Space Devs)",
        "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(_cache["at"])),
        "stale": stale,
        "launches": _cache["launches"][:limit],
    }
