"""Websuche über das, was gerade verfügbar ist: zuerst Firecrawl, sonst Vane.

Vor der Suche wird jeder eingerichtete Dienst kurz angeklopft, damit ein ausgefallener nicht erst in die
lange Zeitgrenze läuft. Scheitert die Suche trotzdem, ist der nächste Dienst an der Reihe.
"""

import httpx

from .firecrawl import FirecrawlError
from .firecrawl import search as firecrawl_search
from .vane import DEFAULT_VANE_URL, VaneError
from .vane import search as vane_search

PROBE_TIMEOUT = 5.0


class SearchError(Exception):
    """Kein Anbieter konnte suchen; die Meldung nennt je Anbieter den Grund."""


async def _reachable(url: str) -> bool:
    """Jede Antwort ohne Serverfehler zählt: geprüft wird nur, ob der Dienst läuft."""
    try:
        async with httpx.AsyncClient(timeout=PROBE_TIMEOUT) as client:
            return (await client.get(url)).status_code < 500
    except Exception:
        return False


async def search(query: str, cfg: dict, summarize: bool = True) -> dict:
    """`{answer, sources, provider}`. `summarize=False` genügt, wenn nur die Trefferseiten gebraucht werden."""
    vane_url = (cfg.get("vane_url") or DEFAULT_VANE_URL).rstrip("/")
    firecrawl_url = (cfg.get("firecrawl_url") or "").rstrip("/")
    providers = []
    if firecrawl_url:
        providers.append((
            "Firecrawl",
            firecrawl_url,
            lambda: firecrawl_search(
                query,
                firecrawl_url,
                cfg.get("firecrawl_key"),
                cfg.get("summary_ollama_url"),
                cfg.get("summary_model"),
                summarize,
            ),
        ))
    if vane_url:
        providers.append(("Vane", f"{vane_url}/api/providers", lambda: vane_search(query, vane_url, cfg)))
    if not providers:
        raise SearchError("Keine Websuche eingerichtet (Vane oder Firecrawl in den Einstellungen setzen)")

    errors = []
    for name, probe_url, run in providers:
        if not await _reachable(probe_url):
            errors.append(f"{name} nicht erreichbar")
            continue
        try:
            return {**await run(), "provider": name.lower()}
        except (VaneError, FirecrawlError) as exc:
            errors.append(str(exc))
    raise SearchError("Websuche nicht möglich: " + "; ".join(errors))
