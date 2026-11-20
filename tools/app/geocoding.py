"""Adress-Geocoding über Nominatim (OpenStreetMap) – kein API-Key nötig, aber ein eigener
User-Agent ist laut Nutzungsbedingungen Pflicht (https://operations.osmfoundation.org/policies/nominatim/)."""

from typing import Optional

import httpx

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
HEADERS = {"User-Agent": "apex-core/1.0 (selbst gehostetes Homelab-Projekt)"}


async def geocode(query: str) -> Optional[dict]:
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        res = await client.get(NOMINATIM_SEARCH_URL, params={"q": query, "format": "json", "limit": 1})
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


async def regionalschluessel(lat: float, lon: float) -> Optional[str]:
    """Amtlicher Regionalschlüssel (ARS, 12-stellig) der Gemeinde für Koordinaten, falls die
    getroffene OSM-Verwaltungsgrenze den Tag de:regionalschluessel trägt (nicht jede tut das –
    dann None). Wird für Bevölkerungsschutz-Warnungen (MoWaS/NINA) gebraucht, die nach ARS statt
    lat/lon abgefragt werden (siehe bund_warnings.py)."""
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        res = await client.get(
            NOMINATIM_REVERSE_URL,
            params={"lat": lat, "lon": lon, "format": "jsonv2", "extratags": 1, "zoom": 10},
        )
        res.raise_for_status()
        data = res.json()

    return (data.get("extratags") or {}).get("de:regionalschluessel")
