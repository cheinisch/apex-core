"""Apex Tools: kleiner Python-Dienst für Werkzeuge, die Agenten später per
Function-Calling aufrufen sollen (Wetter, perspektivisch Embeddings/Vektorsuche fürs
Gedächtnis, Home-Assistant-Steuerung, ...). Bewusst in Python statt im Node-Core, damit
spätere ML-lastige Tools (Embeddings etc.) nicht nachträglich umgezogen werden müssen.

Wird nur intern vom Apex-Core aufgerufen (kein öffentlicher Zugriff, kein CORS nötig)."""

from fastapi import FastAPI, HTTPException, Query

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
