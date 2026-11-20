"""Routenplanung für den Routen-Agenten. Zwei Anbieter, wählbar in den Einstellungen des Cores:

- `osrm` (Open Source Routing Machine): `GET /route/v1/{profile}/lon,lat;lon,lat`, Profile driving/cycling/walking.
  Der öffentliche Demo-Server kennt nur `driving`.
- `valhalla`: `POST /route` mit JSON, Kostenmodelle auto/bicycle/pedestrian.

Adressen (Ortsnamen) löst der Aufrufer vorher über den Geocoder auf; hier kommen nur Koordinaten an."""

from __future__ import annotations

import os

import httpx

HEADERS = {"User-Agent": "apex-core/1.0 (selbst gehostetes Homelab-Projekt)"}
OSRM_DEFAULT_URL = "https://router.project-osrm.org"
PROFILES = ("driving", "cycling", "walking")
VALHALLA_COSTING = {"driving": "auto", "cycling": "bicycle", "walking": "pedestrian"}


class NoRoute(Exception):
    pass


async def _osrm(client: httpx.AsyncClient, base: str, profile: str, a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
    url = f"{base}/route/v1/{profile}/{a[1]},{a[0]};{b[1]},{b[0]}"
    r = await client.get(url, params={"overview": "false", "steps": "false"})
    r.raise_for_status()
    data = r.json()
    if data.get("code") != "Ok" or not data.get("routes"):
        raise NoRoute("Keine Route gefunden")
    route = data["routes"][0]
    return route["distance"] / 1000, route["duration"]


async def _valhalla(client: httpx.AsyncClient, base: str, profile: str, a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
    body = {
        "locations": [{"lat": a[0], "lon": a[1]}, {"lat": b[0], "lon": b[1]}],
        "costing": VALHALLA_COSTING[profile],
        "units": "kilometers",
    }
    r = await client.post(f"{base}/route", json=body)
    if r.status_code == 400:  # Valhalla meldet „keine Route“ als 400 mit Fehlertext
        raise NoRoute("Keine Route gefunden")
    r.raise_for_status()
    summary = r.json()["trip"]["summary"]
    return float(summary["length"]), float(summary["time"])


async def fetch_route(
    from_lat: float,
    from_lon: float,
    to_lat: float,
    to_lon: float,
    *,
    provider: str = "osrm",
    base_url: str | None = None,
    profile: str = "driving",
) -> dict:
    """Strecke (km) und Dauer (Minuten). `base_url` aus den Einstellungen; fehlt er, gilt die Umgebungsvariable
    APEX_ROUTING_URL, sonst der Demo-Server von OSRM. Valhalla hat keinen öffentlichen Standard-Server."""
    if profile not in PROFILES:
        profile = "driving"
    base = (base_url or os.environ.get("APEX_ROUTING_URL") or OSRM_DEFAULT_URL).rstrip("/")
    a, b = (from_lat, from_lon), (to_lat, to_lon)
    async with httpx.AsyncClient(timeout=10.0, headers=HEADERS) as client:
        if provider == "valhalla":
            km, seconds = await _valhalla(client, base, profile, a, b)
        else:
            km, seconds = await _osrm(client, base, profile, a, b)
    return {
        "distanceKm": round(km, 1),
        "durationMin": round(seconds / 60),
        "profile": profile,
        "provider": provider,
    }
