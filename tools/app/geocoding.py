"""Adress-Geocoding über Nominatim (OpenStreetMap) – kein API-Key nötig, aber ein eigener
User-Agent ist laut Nutzungsbedingungen Pflicht (https://operations.osmfoundation.org/policies/nominatim/)."""

from typing import Optional

import httpx

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
HEADERS = {"User-Agent": "apex-core/1.0 (selbst gehostetes Homelab-Projekt)"}


async def geocode(query: str) -> Optional[dict]:
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        res = await client.get(NOMINATIM_URL, params={"q": query, "format": "json", "limit": 1})
        res.raise_for_status()
        results = res.json()

    if not results:
        return None

    hit = results[0]
    return {
        "displayName": hit.get("display_name", query),
        "lat": float(hit["lat"]),
        "lon": float(hit["lon"]),
    }
