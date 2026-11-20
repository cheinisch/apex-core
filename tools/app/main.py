"""Apex Tools: kleiner Python-Dienst für Werkzeuge, die Agenten später per
Function-Calling aufrufen sollen (Wetter, perspektivisch Embeddings/Vektorsuche fürs
Gedächtnis, Home-Assistant-Steuerung, ...). Bewusst in Python statt im Node-Core, damit
spätere ML-lastige Tools (Embeddings etc.) nicht nachträglich umgezogen werden müssen.

Wird nur intern vom Apex-Core aufgerufen (kein öffentlicher Zugriff, kein CORS nötig)."""

from fastapi import FastAPI, HTTPException, Query

from .alerts import fetch_alerts
from .bund_warnings import fetch_bund_warnings
from .geocoding import geocode as geocode_address
from .geocoding import regionalschluessel
from .weather import fetch_weather

app = FastAPI(title="Apex Tools")


@app.get("/healthz")
def healthz() -> str:
    return "ok"


@app.get("/weather")
async def weather(lat: float = Query(...), lon: float = Query(...)) -> dict:
    try:
        return await fetch_weather(lat, lon)
    except Exception as exc:  # DWD/Bright Sky nicht erreichbar, ungültige Koordinaten, ...
        raise HTTPException(status_code=502, detail=f"Wetterdienst nicht erreichbar: {exc}") from exc


@app.get("/geocode")
async def geocode(q: str = Query(..., min_length=2)) -> dict:
    try:
        result = await geocode_address(q)
    except Exception as exc:  # Nominatim nicht erreichbar, ...
        raise HTTPException(status_code=502, detail=f"Geocoding nicht erreichbar: {exc}") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="Adresse nicht gefunden")
    return result


@app.get("/warnings")
async def warnings(lat: float = Query(...), lon: float = Query(...)) -> dict:
    try:
        dwd = await fetch_alerts(lat, lon)
    except Exception as exc:  # DWD/Bright Sky nicht erreichbar, ...
        raise HTTPException(status_code=502, detail=f"DWD-Warnungen nicht erreichbar: {exc}") from exc

    bund: list[dict] = []
    try:
        ars = await regionalschluessel(lat, lon)
        if ars:
            bund = await fetch_bund_warnings(ars)
    except Exception:
        pass  # MoWaS/NINA ist ein Best-Effort-Zusatz: ohne auflösbaren Regionalschlüssel oder
        # bei Fehler bleibt die Liste einfach leer, statt die ganze Anfrage scheitern zu lassen.

    return {"dwd": dwd, "bund": bund}
