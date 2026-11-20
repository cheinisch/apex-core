"""Bevölkerungsschutz-Warnungen (MoWaS, KATWARN, BIWAPP, Hochwasser-Portal LHP) über die
offizielle NINA/BBK-API (https://warnung.bund.de/api31/dashboard/<Regionalschlüssel>.json,
dokumentiert u. a. in https://github.com/bundesAPI/deutschland/blob/main/docs/nina). Braucht
den 12-stelligen amtlichen Regionalschlüssel (ARS) der Gemeinde, nicht lat/lon direkt – den
liefert geocoding.regionalschluessel() per Reverse-Geocoding.

DWD-Einträge werden hier bewusst ausgefiltert: die kommen über alerts.py/Bright Sky schon
granularer (Text, Severity, Handlungsempfehlung) – hier geht es um die übrigen Warnkanäle."""

import httpx

DASHBOARD_URL = "https://warnung.bund.de/api31/dashboard/{ars}.json"
HEADERS = {"User-Agent": "apex-core/1.0 (selbst gehostetes Homelab-Projekt)"}


async def fetch_bund_warnings(ars: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=8.0, headers=HEADERS) as client:
        res = await client.get(DASHBOARD_URL.format(ars=ars))
        if res.status_code == 404:
            return []
        res.raise_for_status()
        items = res.json()

    out = []
    for item in items:
        payload = item.get("payload") or {}
        data = payload.get("data") or {}
        provider = data.get("provider")
        if provider == "DWD":
            continue
        out.append(
            {
                "id": item.get("id") or payload.get("id"),
                "provider": provider,
                "severity": data.get("severity"),
                "headline": (item.get("i18nTitle") or {}).get("de") or data.get("headline") or "",
                "sent": item.get("sent"),
                "onset": item.get("onset"),
            }
        )
    return out
