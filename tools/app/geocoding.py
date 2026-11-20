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


async def geocode_photon(query: str, base_url: str) -> Optional[dict]:
    """Geocoding über Photon (Komoot, OpenStreetMap-Daten). Eigene Instanz über die Einstellungen."""
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        res = await client.get(f"{base_url.rstrip('/')}/api", params={"q": query, "limit": 1})
        res.raise_for_status()
        features = res.json().get("features") or []
    if not features:
        return None
    feature = features[0]
    lon, lat = feature["geometry"]["coordinates"][:2]
    props = feature.get("properties") or {}
    parts = [props.get("name"), props.get("city"), props.get("country")]
    return {
        "displayName": ", ".join(p for p in parts if p) or query,
        "lat": float(lat),
        "lon": float(lon),
    }


async def geocode_with(query: str, provider: str = "nominatim", base_url: Optional[str] = None) -> Optional[dict]:
    """Geocoding über den gewählten Anbieter: `nominatim` (Standard) oder `photon` (braucht base_url)."""
    if provider == "photon" and base_url:
        return await geocode_photon(query, base_url)
    return await geocode(query)


async def regionalschluessel(lat: float, lon: float) -> Optional[str]:
    """Amtlicher Regionalschlüssel (ARS) für Koordinaten, per Nominatim-Reverse-Geocoding über den
    Tag de:regionalschluessel der getroffenen OSM-Verwaltungsgrenze. Nicht jede Grenze trägt den
    Tag, darum erst auf Gemeinde-Ebene (zoom=10) versuchen und, falls das nichts liefert, auf
    Kreis-Ebene (zoom=8) zurückfallen – ein Kreis-ARS (die ersten 5 Stellen, mit Nullen auf 12
    aufgefüllt) ist für die Bevölkerungsschutz-Warnungen (MoWaS/NINA) immer noch sinnvoll, weil
    dort auch auf Landkreis-Ebene gewarnt wird. Liefert weiterhin None, wenn beides fehlschlägt –
    dann bleibt die bund-Warnliste einfach leer (siehe bund_warnings.py)."""
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        for zoom in (10, 8):
            res = await client.get(
                NOMINATIM_REVERSE_URL,
                params={"lat": lat, "lon": lon, "format": "jsonv2", "extratags": 1, "zoom": zoom},
            )
            res.raise_for_status()
            data = res.json()
            ars = (data.get("extratags") or {}).get("de:regionalschluessel")
            if ars:
                return ars

    return None
