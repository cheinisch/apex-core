"""Apex Tools: kleiner Python-Dienst für Werkzeuge, die Agenten später per
Function-Calling aufrufen sollen (Wetter, perspektivisch Embeddings/Vektorsuche fürs
Gedächtnis, Home-Assistant-Steuerung, ...). Bewusst in Python statt im Node-Core, damit
spätere ML-lastige Tools (Embeddings etc.) nicht nachträglich umgezogen werden müssen.

Wird nur intern vom Apex-Core aufgerufen (kein öffentlicher Zugriff, kein CORS nötig)."""

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from .alerts import fetch_alerts
from .bund_warnings import fetch_bund_warnings
from .geocoding import geocode as geocode_address
from .geocoding import regionalschluessel
from .news import fetch_news
from .stocks import StockNotFound, fetch_quote
from .vane import VaneError
from .vane import check as vane_check
from .vane import search as vane_search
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


class ResearchIn(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    # Vane-Adresse aus den Einstellungen des Cores; fehlt sie, gilt APEX_VANE_URL
    vane_url: str | None = Field(default=None, max_length=300, pattern=r'^https?://')
    # Gewählte Modelle aus den Einstellungen; fehlt eines, gilt die Vorgabe
    chat_provider: str | None = Field(default=None, max_length=100)
    chat_model: str | None = Field(default=None, max_length=200)
    embed_provider: str | None = Field(default=None, max_length=100)
    embed_model: str | None = Field(default=None, max_length=200)


MODEL_KEYS = ('chat_provider', 'chat_model', 'embed_provider', 'embed_model')


@app.post("/research")
async def research(body: ResearchIn) -> dict:
    try:
        return await vane_search(body.query, body.vane_url, {k: getattr(body, k) for k in MODEL_KEYS})
    except VaneError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/vane/status")
async def vane_status(
    url: str | None = Query(default=None, pattern=r"^https?://"),
    chat_provider: str | None = Query(default=None, max_length=100),
    chat_model: str | None = Query(default=None, max_length=200),
    embed_provider: str | None = Query(default=None, max_length=100),
    embed_model: str | None = Query(default=None, max_length=200),
) -> dict:
    overrides = {
        "chat_provider": chat_provider,
        "chat_model": chat_model,
        "embed_provider": embed_provider,
        "embed_model": embed_model,
    }
    try:
        return await vane_check(url, overrides)
    except VaneError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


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


@app.get("/stocks")
async def stocks(symbol: str = Query(..., min_length=1, max_length=15)) -> dict:
    try:
        return await fetch_quote(symbol)
    except StockNotFound as exc:
        raise HTTPException(status_code=404, detail=f"Kein Kurs für {symbol} gefunden") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # Stooq nicht erreichbar, ...
        raise HTTPException(status_code=502, detail=f"Kursdienst nicht erreichbar: {exc}") from exc


@app.get("/news")
async def news(
    query: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=8, ge=1, le=20),
) -> dict:
    return {"items": await fetch_news(query.strip() if query else None, limit)}
