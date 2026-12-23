"""Apex Tools: kleiner Python-Dienst für Werkzeuge, die Agenten später per
Function-Calling aufrufen sollen (Wetter, perspektivisch Embeddings/Vektorsuche fürs
Gedächtnis, Home-Assistant-Steuerung, ...). Bewusst in Python statt im Node-Core, damit
spätere ML-lastige Tools (Embeddings etc.) nicht nachträglich umgezogen werden müssen.

Wird nur intern vom Apex-Core aufgerufen (kein öffentlicher Zugriff, kein CORS nötig)."""

from zoneinfo import ZoneInfo
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field

from .astronomy import fetch_sky, moon_distance, moon_phases, moon_separations
from .aurora import fetch_aurora
from .launches import fetch_launches
from .chromecast import discover as discover_chromecast
from .chromecast import list_interfaces
from .caldav_client import (
    CalDAVError,
    complete_task,
    delete_task,
    create_event,
    create_task,
    list_calendars,
    list_events,
    list_tasks,
    parse_time,
    verify,
)
from .geocoding import geocode as geocode_address
from .calendar_agent import run_calendar
from .comm_agent import run_comm
from .mail_agent import triage as mail_triage
from .mail_client import MailError, list_folders, list_messages, list_period, read_message
from .news import NewsError, check_feed, fetch_article, fetch_news
from .ops_agent import run_ops
from .planner import router as planner_router
from .firecrawl import FirecrawlError
from .firecrawl import check as firecrawl_check
from .price import PriceError, fetch_offer, search_offers
from .price_agent import run_price
from .route_agent import Services, run_route_agent
from .routing import NoRoute, fetch_route
from .stocks import StockNotFound, fetch_quote
from .vane import VaneError
from .vane import check as vane_check
from .websearch import SearchError
from .websearch import search as web_search
from .specialists import AGENT_IDS, Context, run_specialist
from .supervisor import Sources, run_supervisor
from .warnings import fetch_warnings
from .weather import fetch_forecast, fetch_weather

app = FastAPI(title="Apex Tools")
app.include_router(planner_router)


@app.get("/healthz")
def healthz() -> str:
    return "ok"


@app.get("/weather")
async def weather(lat: float = Query(...), lon: float = Query(...)) -> dict:
    try:
        return await fetch_weather(lat, lon)
    except Exception as exc:  # DWD/Bright Sky nicht erreichbar, ungültige Koordinaten, ...
        raise HTTPException(status_code=502, detail=f"Wetterdienst nicht erreichbar: {exc}") from exc


@app.get("/weather/forecast")
async def weather_forecast(
    lat: float = Query(...),
    lon: float = Query(...),
    days: int = Query(2, ge=1, le=7),
    tz: str = Query("Europe/Berlin", max_length=64),
) -> dict:
    try:
        return await fetch_forecast(lat, lon, days, tz)
    except Exception as exc:  # DWD/Bright Sky nicht erreichbar, keine Vorhersage, ...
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


MODEL_KEYS = ('chat_provider', 'chat_model', 'embed_provider', 'embed_model')
SEARCH_KEYS = (
    'vane_url', 'firecrawl_url', 'firecrawl_key', 'summary_ollama_url', 'summary_model', *MODEL_KEYS,
)


class SearchCfg(BaseModel):
    """Such-Einstellungen, die der Core pro Anfrage mitgibt."""

    # Vane-Adresse aus den Einstellungen des Cores; fehlt sie, gilt APEX_VANE_URL
    vane_url: str | None = Field(default=None, max_length=300, pattern=r'^https?://')
    # Gewählte Vane-Modelle aus den Einstellungen; fehlt eines, gilt die Vorgabe
    chat_provider: str | None = Field(default=None, max_length=100)
    chat_model: str | None = Field(default=None, max_length=200)
    embed_provider: str | None = Field(default=None, max_length=100)
    embed_model: str | None = Field(default=None, max_length=200)
    firecrawl_url: str | None = Field(default=None, max_length=300, pattern=r'^https?://')
    firecrawl_key: str | None = Field(default=None, max_length=500)
    # Ollama für die Zusammenfassung der Firecrawl-Treffer
    summary_ollama_url: str | None = Field(default=None, max_length=300, pattern=r'^https?://')
    summary_model: str | None = Field(default=None, max_length=200)

    def search_cfg(self) -> dict:
        return {k: getattr(self, k) for k in SEARCH_KEYS}


class ResearchIn(SearchCfg):
    query: str = Field(min_length=2, max_length=500)


@app.post("/research")
async def research(body: ResearchIn) -> dict:
    try:
        return await web_search(body.query, body.search_cfg())
    except SearchError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


class FirecrawlCheckIn(BaseModel):
    url: str = Field(max_length=300, pattern=r'^https?://')
    key: str | None = Field(default=None, max_length=500)


@app.post("/firecrawl/status")
async def firecrawl_status(body: FirecrawlCheckIn) -> dict:
    try:
        return await firecrawl_check(body.url, body.key)
    except FirecrawlError as exc:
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
        return await fetch_warnings(lat, lon)
    except Exception as exc:  # DWD/Bright Sky nicht erreichbar, ...
        raise HTTPException(status_code=502, detail=f"DWD-Warnungen nicht erreichbar: {exc}") from exc


@app.get("/astronomy")
def astronomy(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    meteor_days: int = Query(60, ge=1, le=366),
) -> dict:
    try:
        return fetch_sky(lat, lon, meteor_days)
    except Exception as exc:  # ephem-Fehler bei ungültigen Werten
        raise HTTPException(status_code=500, detail=f"Astronomie-Berechnung fehlgeschlagen: {exc}") from exc


@app.get("/astronomy/moon")
def astronomy_moon(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    target: str | None = Query(default=None, max_length=40),
    days: int = Query(30, ge=1, le=60),
) -> dict:
    """Mondabstände: Entfernung Erde–Mond, nächste Phasen und Winkelabstand zu Planeten/Sternen (ohne `target` alle)."""
    try:
        return {
            "distance": moon_distance(),
            "phases": moon_phases(),
            **moon_separations(lat, lon, [target] if target else None, days),
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Astronomie-Berechnung fehlgeschlagen: {exc}") from exc


@app.get("/launches")
async def launches(limit: int = Query(5, ge=1, le=10)) -> dict:
    try:
        return await fetch_launches(limit)
    except Exception as exc:  # Launch Library nicht erreichbar oder Rate-Limit ohne Zwischenspeicher
        raise HTTPException(status_code=502, detail=f"Raketenstart-Daten nicht erreichbar: {exc}") from exc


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


@app.get("/route")
async def route(
    from_lat: float = Query(..., ge=-90, le=90),
    from_lon: float = Query(..., ge=-180, le=180),
    to_lat: float = Query(..., ge=-90, le=90),
    to_lon: float = Query(..., ge=-180, le=180),
    provider: str = Query("osrm", pattern=r"^(osrm|valhalla)$"),
    routing_url: str | None = Query(None, max_length=300, pattern=r"^https?://"),
    profile: str = Query("driving", pattern=r"^(driving|cycling|walking)$"),
) -> dict:
    try:
        return await fetch_route(
            from_lat, from_lon, to_lat, to_lon, provider=provider, base_url=routing_url, profile=profile
        )
    except NoRoute as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # Routendienst nicht erreichbar, ...
        raise HTTPException(status_code=502, detail=f"Routendienst nicht erreichbar: {exc}") from exc


class RouteAgentIn(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    # Werte aus den Einstellungen des Cores
    ollama_url: str = Field(max_length=300, pattern=r"^https?://")
    model: str = Field(min_length=1, max_length=200)
    timezone: str = Field(default="Europe/Berlin", max_length=64)
    routing_provider: str = Field(default="osrm", pattern=r"^(osrm|valhalla)$")
    routing_url: str | None = Field(default=None, max_length=300, pattern=r"^https?://")
    geocoder_provider: str = Field(default="nominatim", pattern=r"^(nominatim|photon)$")
    geocoder_url: str | None = Field(default=None, max_length=300, pattern=r"^https?://")
    profile: str = Field(default="driving", pattern=r"^(driving|cycling|walking)$")
    # Aktueller Standort des Nutzers, falls bekannt (z. B. per Telegram); wird nicht gespeichert.
    origin_lat: float | None = Field(default=None, ge=-90, le=90)
    origin_lon: float | None = Field(default=None, ge=-180, le=180)


@app.post("/agents/route")
async def agent_route(body: RouteAgentIn) -> dict:
    origin = (body.origin_lat, body.origin_lon) if body.origin_lat is not None and body.origin_lon is not None else None
    services = Services(
        routing_provider=body.routing_provider,
        routing_url=body.routing_url,
        geocoder_provider=body.geocoder_provider,
        geocoder_url=body.geocoder_url,
        profile=body.profile,
        origin=origin,
    )
    try:
        return await run_route_agent(
            body.query,
            ollama_url=body.ollama_url,
            model=body.model,
            timezone=body.timezone,
            services=services,
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"Routen-Agent fehlgeschlagen: {exc}") from exc


class NewsFeed(BaseModel):
    name: str = Field(default="", max_length=200)
    url: str = Field(max_length=2000, pattern=r"^https?://")


class AgentContextIn(BaseModel):
    """Gemeinsame Angaben für Agenten, die der Core pro Anfrage mitgibt (Ollama, Zeitzone, Standort, Himmelsquellen)."""

    ollama_url: str = Field(max_length=300, pattern=r"^https?://")
    model: str = Field(min_length=1, max_length=200)
    timezone: str = Field(default="Europe/Berlin", max_length=64)
    geocoder_provider: str = Field(default="nominatim", pattern=r"^(nominatim|photon)$")
    geocoder_url: str | None = Field(default=None, max_length=300, pattern=r"^https?://")
    # Heimatstandort aus den Einstellungen (Standardort für Wetter, Warnungen und Himmel)
    home_name: str | None = Field(default=None, max_length=200)
    home_lat: float | None = Field(default=None, ge=-90, le=90)
    home_lon: float | None = Field(default=None, ge=-180, le=180)
    # Himmelsquellen: fehlt der Wert, ist die Quelle abgeschaltet
    aurora_min_kp: float | None = Field(default=None, ge=1, le=9)
    astronomy: bool = False
    launches_limit: int | None = Field(default=None, ge=1, le=10)
    # Nachrichten-Feeds aus den Einstellungen; fehlt das Feld, gilt die Vorgabe des Dienstes
    news_feeds: list[NewsFeed] | None = Field(default=None, max_length=50)


class SpecialistIn(AgentContextIn):
    query: str = Field(min_length=2, max_length=2000)


def _agent_context(body: AgentContextIn) -> Context:
    home = (body.home_name or "Heimatstandort", body.home_lat, body.home_lon) if body.home_lat is not None and body.home_lon is not None else None
    return Context(
        ollama_url=body.ollama_url,
        model=body.model,
        timezone=body.timezone,
        geocoder_provider=body.geocoder_provider,
        geocoder_url=body.geocoder_url,
        home=home,
        aurora_min_kp=body.aurora_min_kp,
        astronomy=body.astronomy,
        launches_limit=body.launches_limit,
        news_feeds=[f.model_dump() for f in body.news_feeds] if body.news_feeds is not None else None,
    )


class NewsIn(BaseModel):
    feeds: list[NewsFeed] | None = Field(default=None, max_length=50)
    query: str = Field(default="", max_length=100)
    limit: int = Field(default=8, ge=1, le=20)


class ArticleIn(BaseModel):
    url: str = Field(max_length=2000, pattern=r"^https?://")
    feeds: list[NewsFeed] | None = Field(default=None, max_length=50)


class FeedCheckIn(BaseModel):
    url: str = Field(max_length=2000, pattern=r"^https?://")


@app.post("/news")
async def news(body: NewsIn) -> dict:
    """Meldungen der übergebenen Feeds (ohne `feeds`: Vorgabe des Dienstes), ohne Modell."""
    feeds = [f.model_dump() for f in body.feeds] if body.feeds is not None else None
    return {"items": await fetch_news(feeds, body.query.strip() or None, body.limit)}


@app.post("/news/article")
async def news_article(body: ArticleIn) -> dict:
    """Artikel komplett öffnen (nur öffentliche Ziele). 422 bei ungültiger Adresse, 502 wenn nicht lesbar."""
    try:
        return await fetch_article(body.url, [f.model_dump() for f in body.feeds] if body.feeds else None)
    except NewsError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/news/check")
async def news_check(body: FeedCheckIn) -> dict:
    """Prüft eine Feed-Adresse (für „Hinzufügen“ und „Bearbeiten“ in den Einstellungen) → `{title, items}`."""
    try:
        return await check_feed(body.url)
    except NewsError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


# --- Nextcloud (CalDAV): Zugangsdaten und Zeitzone kommen pro Anfrage vom Core ---

class CalCfg(BaseModel):
    url: str = Field(..., min_length=8)
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)
    # Freigaben je Kalender: {"events": {<id>: {"read": bool, "write": bool}}, "tasks": {…}}; ohne Angabe ist nichts erlaubt
    access: dict[str, dict[str, dict[str, bool]]] = Field(default_factory=dict)


class CalBase(BaseModel):
    cfg: CalCfg
    tz: str = "Europe/Berlin"


class EventsIn(CalBase):
    start: str | None = None
    end: str | None = None


class EventCreateIn(CalBase):
    title: str = Field(..., min_length=1, max_length=300)
    start: str
    end: str | None = None
    all_day: bool = False
    location: str | None = Field(None, max_length=300)


class TasksIn(CalBase):
    include_done: bool = False
    list_id: str | None = Field(None, max_length=500)
    exclude_ids: list[str] = Field(default_factory=list, max_length=100)


class TaskCreateIn(CalBase):
    title: str = Field(..., min_length=1, max_length=300)
    due: str | None = None


class TaskCompleteIn(CalBase):
    uid: str = Field(..., min_length=1, max_length=300)


def _zone(tz: str) -> str:
    from zoneinfo import ZoneInfo

    try:
        ZoneInfo(tz)
        return tz
    except Exception:
        return "Europe/Berlin"


def _caldav(fn, *args):
    try:
        return fn(*args)
    except CalDAVError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/caldav/verify")
def caldav_verify(body: CalCfg) -> dict:
    names = _caldav(verify, body.model_dump())
    return {"calendars": names}


@app.post("/caldav/calendars")
def caldav_calendars(body: CalCfg) -> dict:
    """Alle Kalender und Aufgabenlisten des Kontos mit Kennung und Name (für die Freigabe in den Einstellungen)."""
    return _caldav(list_calendars, body.model_dump())


@app.post("/caldav/events")
def caldav_events(body: EventsIn) -> dict:
    from datetime import datetime, timedelta

    tz = _zone(body.tz)
    start = parse_time(body.start, tz) if body.start else datetime.now().astimezone()
    end = parse_time(body.end, tz) if body.end else start + timedelta(days=14)
    return {"events": _caldav(list_events, body.cfg.model_dump(), start, end, tz)}


@app.post("/caldav/events/create")
def caldav_event_create(body: EventCreateIn) -> dict:
    from datetime import timedelta

    tz = _zone(body.tz)
    start = parse_time(body.start, tz)
    default = timedelta(days=1) if body.all_day else timedelta(hours=1)
    end = parse_time(body.end, tz) if body.end else start + default
    if end <= start:
        raise HTTPException(status_code=400, detail="Das Ende liegt vor dem Beginn")
    created = _caldav(create_event, body.cfg.model_dump(), body.title, start, end, body.all_day, body.location)
    return {"created": True, "title": body.title, "start": start.astimezone(ZoneInfo(tz)).isoformat(), **created}


@app.post("/caldav/tasks")
def caldav_tasks(body: TasksIn) -> dict:
    tz = _zone(body.tz)
    return {"tasks": _caldav(list_tasks, body.cfg.model_dump(), body.include_done, tz, body.list_id, body.exclude_ids)}


@app.post("/caldav/tasks/create")
def caldav_task_create(body: TaskCreateIn) -> dict:
    tz = _zone(body.tz)
    due = parse_time(body.due, tz) if body.due else None
    created = _caldav(create_task, body.cfg.model_dump(), body.title, due, tz)
    return {"created": True, "title": body.title, **created}


@app.post("/caldav/tasks/delete")
def caldav_task_delete(body: TaskCompleteIn) -> dict:
    return {"deleted": _caldav(delete_task, body.cfg.model_dump(), body.uid)}


@app.post("/caldav/tasks/complete")
def caldav_task_complete(body: TaskCompleteIn) -> dict:
    tz = _zone(body.tz)
    return {"completed": _caldav(complete_task, body.cfg.model_dump(), body.uid, tz)}


class MailCfg(BaseModel):
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(993, ge=1, le=65535)
    ssl: bool = True
    username: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=1, max_length=500)


class MailListIn(BaseModel):
    cfg: MailCfg
    folder: str = Field("INBOX", min_length=1, max_length=200)
    limit: int = Field(20, ge=1, le=50)


class MailReadIn(BaseModel):
    cfg: MailCfg
    folder: str = Field("INBOX", min_length=1, max_length=200)
    uid: int = Field(..., ge=1)


def _mail(fn, *args):
    try:
        return fn(*args)
    except MailError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/mail/verify")
def mail_verify(body: MailCfg) -> dict:
    return {"folders": _mail(list_folders, body.model_dump())}


@app.post("/mail/messages")
def mail_messages(body: MailListIn) -> dict:
    return {"messages": _mail(list_messages, body.cfg.model_dump(), body.folder, body.limit)}


@app.post("/mail/message")
def mail_message(body: MailReadIn) -> dict:
    return _mail(read_message, body.cfg.model_dump(), body.folder, body.uid)


class MailTriageIn(BaseModel):
    cfg: MailCfg
    ollama_url: str = Field(..., min_length=1, max_length=500)
    model: str = Field(..., min_length=1, max_length=200)
    folder: str = Field("INBOX", min_length=1, max_length=200)
    limit: int = Field(10, ge=1, le=20)
    since_uid: int | None = Field(None, ge=0)


@app.post("/mail/triage")
def mail_triage_route(body: MailTriageIn) -> dict:
    return _mail(
        mail_triage,
        body.cfg.model_dump(),
        body.ollama_url,
        body.model,
        body.folder,
        body.limit,
        body.since_uid,
    )


class MailPeriodIn(BaseModel):
    cfg: MailCfg
    folder: str = Field("INBOX", min_length=1, max_length=200)
    since: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    before: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    limit: int = Field(30, ge=1, le=50)


@app.post("/mail/period")
def mail_period(body: MailPeriodIn) -> dict:
    return {"messages": _mail(list_period, body.cfg.model_dump(), body.folder, body.since, body.before, body.limit)}


class TaskSnap(BaseModel):
    id: str = Field(max_length=100)
    title: str = Field(max_length=400)
    due: str | None = Field(default=None, max_length=64)
    done: bool = False
    updatedAt: str | None = Field(default=None, max_length=64)


class ProjectSnap(BaseModel):
    """Momentaufnahme eines Projekts, vom Core pro Anfrage mitgegeben (der Agent liest nur)."""

    id: str = Field(max_length=100)
    name: str = Field(max_length=200)
    status: str = Field(max_length=20)
    description: str = Field(default="", max_length=2000)
    updatedAt: str | None = Field(default=None, max_length=64)
    tasks: list[TaskSnap] = Field(default_factory=list, max_length=100)


class OllamaIn(BaseModel):
    ollama_url: str = Field(max_length=300, pattern=r"^https?://")
    model: str = Field(min_length=1, max_length=200)
    timezone: str = Field(default="Europe/Berlin", max_length=64)


class OpsIn(OllamaIn):
    query: str = Field(min_length=2, max_length=2000)
    projects: list[ProjectSnap] = Field(default_factory=list, max_length=50)


@app.post("/agents/ops")
async def agent_ops(body: OpsIn) -> dict:
    """OPS-Agent (Projektmanager): beantwortet Fragen zu den Projekten; Änderungen kommen als `actions` zurück, der Core führt sie aus."""
    try:
        return await run_ops(
            body.query,
            [p.model_dump() for p in body.projects],
            ollama_url=body.ollama_url,
            model=body.model,
            timezone=body.timezone,
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"OPS-Agent fehlgeschlagen: {exc}") from exc


class PriceSearchIn(SearchCfg):
    query: str = Field(min_length=2, max_length=200)
    limit: int = Field(default=6, ge=1, le=12)


@app.get("/price")
async def price(url: str = Query(..., min_length=8, max_length=2000)) -> dict:
    """Aktueller Preis einer Produktseite (strukturierte Daten der Seite); 502 ohne auswertbaren Preis. Speichert nichts."""
    try:
        return await fetch_offer(url)
    except PriceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/price/search")
async def price_search(body: PriceSearchIn) -> dict:
    """Angebote im Web suchen und auf jeder Trefferseite den Preis lesen, nach Preis sortiert."""
    try:
        return await search_offers(body.query, body.search_cfg(), body.limit)
    except PriceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


class PriceItemSnap(BaseModel):
    """Beobachteter Artikel, vom Core pro Anfrage mitgegeben (der Agent liest nur)."""

    id: str = Field(max_length=100)
    name: str = Field(max_length=200)
    url: str = Field(max_length=2000)
    shop: str | None = Field(default=None, max_length=200)
    currency: str = Field(default="EUR", max_length=8)
    lastPrice: float | None = None
    minPrice: float | None = None
    maxPrice: float | None = None
    targetPrice: float | None = None
    intervalMinutes: int = 360
    active: bool = True
    lastCheckedAt: str | None = Field(default=None, max_length=64)
    lastError: str | None = Field(default=None, max_length=400)
    history: list[dict[str, Any]] = Field(default_factory=list, max_length=60)


class PriceAgentIn(OllamaIn, SearchCfg):
    query: str = Field(min_length=2, max_length=2000)
    items: list[PriceItemSnap] = Field(default_factory=list, max_length=100)


@app.post("/agents/price")
async def agent_price(body: PriceAgentIn) -> dict:
    """Preis-Agent: sucht Preise und beobachtet Artikel; Änderungen kommen als `actions` zurück, der Core führt sie aus."""
    try:
        return await run_price(
            body.query,
            [i.model_dump() for i in body.items],
            ollama_url=body.ollama_url,
            model=body.model,
            timezone=body.timezone,
            search=body.search_cfg(),
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"Preis-Agent fehlgeschlagen: {exc}") from exc


class CalendarIn(OllamaIn):
    query: str = Field(min_length=2, max_length=2000)
    cfg: CalCfg  # Nextcloud-Zugangsdaten, nur für diese Anfrage


@app.post("/agents/calendar")
async def agent_calendar(body: CalendarIn) -> dict:
    """Agent für Termine, Aufgaben und Notizen (Nextcloud): Werkzeuge laufen direkt hier, der Core liefert nur die Zugangsdaten."""
    try:
        return await run_calendar(
            body.query,
            body.cfg.model_dump(),
            ollama_url=body.ollama_url,
            model=body.model,
            timezone=body.timezone,
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"Termin-Agent fehlgeschlagen: {exc}") from exc


class CommIn(OllamaIn):
    query: str = Field(min_length=2, max_length=2000)
    channels: dict[str, Any] = Field(default_factory=dict)  # Stand der Kanäle vom Core
    recent: list[dict[str, Any]] = Field(default_factory=list, max_length=20)  # letzte Meldungen


@app.post("/agents/comm")
async def agent_comm(body: CommIn) -> dict:
    """Comm-Agent (Kommunikation): Kanalstand und Zustellaufträge; Versand kommt als `actions` zurück, der Core stellt zu."""
    try:
        return await run_comm(
            body.query,
            body.channels,
            body.recent,
            ollama_url=body.ollama_url,
            model=body.model,
            timezone=body.timezone,
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"Comm-Agent fehlgeschlagen: {exc}") from exc


class SupervisorJob(BaseModel):
    agent: str = Field(min_length=1, max_length=40)
    task: str = Field(default="", max_length=1000)  # leer: Standardauftrag des Arbeiters


class SupervisorIn(AgentContextIn):
    goal: str = Field(min_length=2, max_length=2000)
    # Gesetzt: genau diese Arbeiter laufen gleichzeitig mit Standardauftrag (kein Planen). Fehlt: das Modell plant selbst.
    agents: list[str] | None = Field(default=None, max_length=10)
    # Wie `agents`, aber mit eigenem Auftrag je Arbeiter (Briefing aus Ablauf-Bausteinen); hat Vorrang
    jobs: list[SupervisorJob] | None = Field(default=None, max_length=12)
    style: str | None = Field(default=None, max_length=1500)  # Hinweise zur Form der Antwort
    profile: str | None = Field(default=None, max_length=6000)  # „Wissen über mich“, falls freigegeben
    # Datenquellen mit Zugangsdaten; fehlt eine, steht der Arbeiter nicht zur Verfügung
    nextcloud: CalCfg | None = None
    mail: MailCfg | None = None
    projects: list[ProjectSnap] | None = Field(default=None, max_length=50)  # Momentaufnahme der Projekte


@app.post("/agents/supervisor")
async def agent_supervisor(body: SupervisorIn) -> dict:
    """Supervisor: startet Fachagenten und Datenquellen selbstständig und fasst die Ergebnisse zusammen."""
    sources = Sources(
        nextcloud=body.nextcloud.model_dump() if body.nextcloud else None,
        mail=body.mail.model_dump() if body.mail else None,
        projects=[p.model_dump() for p in body.projects] if body.projects else None,
    )
    try:
        return await run_supervisor(
            body.goal,
            _agent_context(body),
            sources,
            agents=[(j.agent, j.task) for j in body.jobs] if body.jobs else body.agents,
            style=body.style,
            profile=body.profile,
        )
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, kein Arbeiter verfügbar
        raise HTTPException(status_code=502, detail=f"Supervisor fehlgeschlagen: {exc}") from exc


# Muss nach allen festen Pfaden `/agents/<name>` stehen (route, supervisor): FastAPI nimmt die erste passende Route.
@app.post("/agents/{agent_id}")
async def agent_specialist(agent_id: str, body: SpecialistIn) -> dict:
    """Fachagenten Wetter (inkl. Himmel), Warnungen, Aktien, Nachrichten. `/agents/route` ist ein eigener Agent."""
    if agent_id not in AGENT_IDS:
        raise HTTPException(status_code=404, detail="Unbekannter Agent")
    try:
        return await run_specialist(agent_id, body.query, _agent_context(body))
    except Exception as exc:  # Ollama nicht erreichbar, Modellfehler, Agent-Grenze
        raise HTTPException(status_code=502, detail=f"Agent fehlgeschlagen: {exc}") from exc


@app.get("/chromecast")
def chromecast(
    timeout: float = Query(5.0, ge=1.0, le=15.0),
    interface: str | None = Query(None, pattern=r"^\d{1,3}(\.\d{1,3}){3}$"),
) -> dict:
    return {"devices": discover_chromecast(timeout, interface)}


@app.get("/network/interfaces")
def network_interfaces() -> dict:
    return {"interfaces": list_interfaces()}
