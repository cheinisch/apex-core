"""Routenplanung über OSRM (Open Source Routing Machine). Standard ist der öffentliche Demo-Server, der
nur das Auto-Profil anbietet; eigene Instanz über APEX_ROUTING_URL (z. B. http://osrm:5000).

Liefert Strecke (km) und Fahrzeit (Minuten) zwischen zwei Koordinaten. Keine Ortsnamen – die löst der Core
über Nominatim auf (`geocode_address`)."""

from __future__ import annotations

import os

import httpx

HEADERS = {"User-Agent": "apex-core/1.0 (selbst gehostetes Homelab-Projekt)"}
DEFAULT_URL = "https://router.project-osrm.org"


class NoRoute(Exception):
    pass


async def fetch_route(from_lat: float, from_lon: float, to_lat: float, to_lon: float) -> dict:
    base = os.environ.get("APEX_ROUTING_URL", DEFAULT_URL).rstrip("/")
    url = f"{base}/route/v1/driving/{from_lon},{from_lat};{to_lon},{to_lat}"
    async with httpx.AsyncClient(timeout=10.0, headers=HEADERS) as client:
        r = await client.get(url, params={"overview": "false", "steps": "false"})
        r.raise_for_status()
        data = r.json()
    if data.get("code") != "Ok" or not data.get("routes"):
        raise NoRoute("Keine Route gefunden")
    route = data["routes"][0]
    return {
        "distanceKm": round(route["distance"] / 1000, 1),
        "durationMin": round(route["duration"] / 60),
        "profile": "auto",
    }
