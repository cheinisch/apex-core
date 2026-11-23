"""Warnungen für einen Ort aus zwei unabhängigen Quellen: DWD-Wetterwarnungen (Bright Sky) und
Bevölkerungsschutz-Warnungen (MoWaS/KATWARN/BIWAPP/LHP über NINA/BBK). Gemeinsam genutzt von
`GET /warnings` und dem Warnungs-Agenten."""

from .alerts import fetch_alerts
from .bund_warnings import fetch_bund_warnings
from .geocoding import regionalschluessel


async def fetch_warnings(lat: float, lon: float) -> dict:
    dwd = await fetch_alerts(lat, lon)  # Fehler hier sind echte Fehler (502 im Aufrufer)

    bund: list[dict] = []
    try:
        ars = await regionalschluessel(lat, lon)
        if ars:
            bund = await fetch_bund_warnings(ars)
    except Exception:
        pass  # MoWaS/NINA ist ein Best-Effort-Zusatz: ohne auflösbaren Regionalschlüssel oder
        # bei Fehler bleibt die Liste einfach leer, statt die ganze Anfrage scheitern zu lassen.

    return {"dwd": dwd, "bund": bund}
