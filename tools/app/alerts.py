"""DWD-Wetterwarnungen über Bright Sky (https://brightsky.dev/docs/#get-/alerts), das die
Warn-CAP-Daten des DWD in JSON übersetzt. Liefert pro Ort die aktuell aktiven Warnungen
(Sturm, Starkregen, Frost, Glätte, ...), nicht nur die normale Wettervorhersage."""

import httpx

ALERTS_URL = "https://api.brightsky.dev/alerts"


async def fetch_alerts(lat: float, lon: float) -> list[dict]:
    async with httpx.AsyncClient(timeout=8.0) as client:
        res = await client.get(ALERTS_URL, params={"lat": lat, "lon": lon})
        res.raise_for_status()
        data = res.json()

    out = []
    for a in data.get("alerts", []):
        out.append(
            {
                "event": a.get("event_de") or a.get("event_en"),
                "severity": a.get("severity"),
                "headline": a.get("headline_de") or a.get("headline_en") or "",
                "description": a.get("description_de") or a.get("description_en") or "",
                "instruction": a.get("instruction_de") or a.get("instruction_en"),
                "onset": a.get("onset"),
                "expires": a.get("expires"),
            }
        )
    return out
