"""Routen-Agent: beantwortet Fragen zu Strecke und Fahrzeit. Läuft in Python: Ollama-Schleife mit einem
Werkzeug (`get_route`), das Start und Ziel per Nominatim auflöst und dann den Routen-Dienst abfragt.

Ollama-Adresse, Modell, Zeitzone und Routing-Einstellungen kommen vom Core (aus den Einstellungen)."""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, replace
from datetime import datetime, timezone as dt_timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from . import geocoding
from .routing import NoRoute, fetch_route
from .ollama_options import OPTIONS

log = logging.getLogger("apex.route_agent")

MAX_ROUNDS = 4
PROFILES = ("driving", "cycling", "walking")

SYSTEM = (
    "Du bist der Routen-Agent von Apex. "
    "Berechne Strecken immer mit dem Werkzeug get_route, erfinde keine Entfernungen oder Zeiten. "
    "Antworte auf Deutsch und kurz: Start, Ziel, Strecke in Kilometern und Fahrzeit in Stunden und Minuten. "
    "Weise darauf hin, dass die Fahrzeit ohne aktuellen Verkehr gilt, wenn der Nutzer danach fragt."
)

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_route",
            "description": "Strecke (km) und Fahrzeit in Minuten zwischen zwei Orten oder Adressen berechnen.",
            "parameters": {
                "type": "object",
                "properties": {
                    "from": {"type": "string", "description": 'Startort oder Adresse, z. B. "Geisenheim"'},
                    "to": {"type": "string", "description": "Zielort oder Adresse"},
                },
                "required": ["from", "to"],
            },
        },
    }
]


class RouteAgentError(Exception):
    pass


def now_context(tz_name: str) -> str:
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz, tz_name = dt_timezone.utc, "UTC"
    now = datetime.now(tz).strftime("%Y-%m-%d %H:%M")
    return f"Jetzt ist es {now} (Zeitzone {tz_name})."


def _json(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False)


@dataclass(frozen=True)
class Services:
    """Anbieter und Adressen aus den Einstellungen des Cores."""

    routing_provider: str = "osrm"  # osrm | valhalla
    routing_url: str | None = None
    geocoder_provider: str = "nominatim"  # nominatim | photon
    geocoder_url: str | None = None
    profile: str = "driving"
    # Aktueller Standort des Nutzers (z. B. per Telegram geteilt); nur für diese Anfrage, nie gespeichert.
    origin: tuple[float, float] | None = None


HERE_RE = re.compile(r"\b(hier|aktueller standort|mein standort|meine position|aktuelle position)\b", re.IGNORECASE)


async def _resolve(text: str, svc: Services) -> dict | None:
    if svc.origin and HERE_RE.search(text):
        return {"displayName": "Aktueller Standort", "lat": svc.origin[0], "lon": svc.origin[1]}
    return await geocoding.geocode_with(text, svc.geocoder_provider, svc.geocoder_url)


async def _get_route(args: dict, svc: Services) -> str:
    start = str(args.get("from") or "").strip()
    end = str(args.get("to") or "").strip()
    if not start and svc.origin:
        start = "Aktueller Standort"
    if not start or not end:
        return _json({"error": "Start und Ziel angeben"})
    try:
        a = await _resolve(start, svc)
        b = await _resolve(end, svc)
    except httpx.HTTPError as exc:  # Geocoder nicht erreichbar: dem Modell als Werkzeugfehler melden
        return _json({"error": f"Geocoding nicht erreichbar: {exc}"})
    if a is None:
        return _json({"error": f'Start "{start}" nicht gefunden'})
    if b is None:
        return _json({"error": f'Ziel "{end}" nicht gefunden'})
    try:
        r = await fetch_route(
            a["lat"],
            a["lon"],
            b["lat"],
            b["lon"],
            provider=svc.routing_provider,
            base_url=svc.routing_url,
            profile=svc.profile,
        )
    except NoRoute:
        return _json({"error": "Keine Route gefunden"})
    except httpx.HTTPError as exc:
        return _json({"error": f"Routendienst nicht erreichbar: {exc}"})
    return _json({"from": a["displayName"], "to": b["displayName"], **r})


async def run_route_agent(
    query: str,
    *,
    ollama_url: str,
    model: str,
    timezone: str,
    services: Services | None = None,
) -> dict:
    svc = services or Services()
    if svc.profile not in PROFILES:
        svc = replace(svc, profile="driving")
    system = f"{SYSTEM} {now_context(timezone)}"
    if svc.origin:
        system += (
            ' Der aktuelle Standort des Nutzers ist bekannt. Nennt der Nutzer keinen Startort, '
            'verwende als Start "Aktueller Standort".'
        )
    messages: list[dict] = [
        {"role": "system", "content": system},
        {"role": "user", "content": query},
    ]
    async with httpx.AsyncClient(timeout=httpx.Timeout(150.0)) as client:
        for _ in range(MAX_ROUNDS):
            res = await client.post(
                f"{ollama_url.rstrip('/')}/api/chat",
                json={"model": model, "messages": messages, "tools": TOOLS, "stream": False, "think": False, "options": OPTIONS},
            )
            res.raise_for_status()
            msg = res.json().get("message") or {}
            calls = msg.get("tool_calls") or []
            if not calls:
                return {"answer": (msg.get("content") or "").strip(), "model": model}

            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for call in calls:
                fn = call.get("function") or {}
                args = fn.get("arguments") or {}
                if isinstance(args, str):  # manche Modelle liefern die Argumente als JSON-Text
                    try:
                        args = json.loads(args)
                    except json.JSONDecodeError:
                        args = {}
                if fn.get("name") == "get_route":
                    content = await _get_route(args, svc)
                else:
                    content = _json({"error": f'unbekanntes Werkzeug "{fn.get("name")}"'})
                messages.append({"role": "tool", "content": content})
    raise RouteAgentError("Zu viele Werkzeugaufrufe in Folge")
