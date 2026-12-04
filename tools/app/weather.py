"""Wetter über Bright Sky (https://brightsky.dev) – ein offener JSON-Wrapper um die
Rohdaten des Deutschen Wetterdienstes (DWD). Keine Registrierung/API-Key nötig."""

from collections import Counter
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

BRIGHTSKY_URL = "https://api.brightsky.dev/current_weather"
BRIGHTSKY_HOURLY_URL = "https://api.brightsky.dev/weather"
MAX_FORECAST_DAYS = 7  # Vorhersage des DWD reicht etwa so weit; längere Aussichten liefert dieser Dienst nicht

# Bright Sky liefert ein grobes Icon statt eines Klartexts; auf Deutsch übersetzt.
_ICON_SUMMARY = {
    "clear-day": "Klar",
    "clear-night": "Klar",
    "partly-cloudy-day": "Leicht bewölkt",
    "partly-cloudy-night": "Leicht bewölkt",
    "cloudy": "Bewölkt",
    "fog": "Nebel",
    "wind": "Windig",
    "rain": "Regen",
    "sleet": "Schneeregen",
    "snow": "Schnee",
    "hail": "Hagel",
    "thunderstorm": "Gewitter",
}


async def fetch_weather(lat: float, lon: float) -> dict:
    async with httpx.AsyncClient(timeout=8.0) as client:
        res = await client.get(BRIGHTSKY_URL, params={"lat": lat, "lon": lon})
        res.raise_for_status()
        data = res.json()["weather"]

    icon = data.get("icon")
    return {
        "tempC": data.get("temperature"),
        # Der Anzeigename kommt vom Dashboard (dort vom Nutzer vergeben) – hier bewusst leer.
        "place": "",
        "summary": _ICON_SUMMARY.get(icon, icon or "Unbekannt"),
    }


def _num(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


def _summary(icon: str | None) -> str:
    return _ICON_SUMMARY.get(icon, icon or "Unbekannt")


async def fetch_forecast(lat: float, lon: float, days: int = 2, tz: str = "Europe/Berlin") -> dict:
    """Aktuelles Wetter, die nächsten Stunden und Tageswerte für `days` Tage ab heute (Ortszeit `tz`)."""
    try:
        zone = ZoneInfo(tz)
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("Europe/Berlin")
    days = max(1, min(days, MAX_FORECAST_DAYS))
    now = datetime.now(zone)
    start = now.date()
    # Bright Sky endet bei `last_date` um 00:00 Uhr: für den ganzen letzten Tag braucht es den Folgetag.
    last = start + timedelta(days=days)
    async with httpx.AsyncClient(timeout=10.0) as client:
        res = await client.get(
            BRIGHTSKY_HOURLY_URL,
            params={"lat": lat, "lon": lon, "date": start.isoformat(), "last_date": last.isoformat(), "tz": zone.key},
        )
        res.raise_for_status()
        raw = res.json().get("weather") or []

    entries = []
    for w in raw:
        temp = _num(w.get("temperature"))
        if temp is None:
            continue
        entries.append({
            "ts": datetime.fromisoformat(w["timestamp"]).astimezone(zone),
            "tempC": round(temp, 1),
            "icon": w.get("icon"),
            "windKmh": _num(w.get("wind_speed")),
            "humidity": _num(w.get("relative_humidity")),
            "precipMm": _num(w.get("precipitation")),
        })
    if not entries:
        raise ValueError("Keine Vorhersage verfügbar")

    past = [e for e in entries if e["ts"] <= now]
    cur = max(past, key=lambda e: e["ts"]) if past else entries[0]
    upcoming = [e for e in entries if e["ts"] >= now.replace(minute=0, second=0, microsecond=0)]

    by_day: dict = {}
    for e in entries:
        by_day.setdefault(e["ts"].date(), []).append(e)
    day_rows = []
    for offset in range(days):
        d = start + timedelta(days=offset)
        items = by_day.get(d, [])
        if not items:
            continue
        common = Counter(e["icon"] for e in items if e["icon"]).most_common(1)
        day_rows.append({
            "date": d.isoformat(),
            "minC": min(e["tempC"] for e in items),
            "maxC": max(e["tempC"] for e in items),
            "summary": _summary(common[0][0]) if common else "Unbekannt",
            "precipMm": round(sum(e["precipMm"] or 0 for e in items), 1),
        })

    return {
        "current": {
            "tempC": cur["tempC"],
            "summary": _summary(cur["icon"]),
            "windKmh": cur["windKmh"],
            "humidity": cur["humidity"],
        },
        "hours": [
            {
                "time": e["ts"].isoformat(),
                "tempC": e["tempC"],
                "summary": _summary(e["icon"]),
                "windKmh": e["windKmh"],
                "precipMm": e["precipMm"],
            }
            for e in upcoming[:24]
        ],
        "days": day_rows,
    }
