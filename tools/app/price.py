"""Preise im Web: eine Produktseite abrufen und den Preis lesen, Angebote über Vane suchen.

Der Dienst speichert nichts; den Verlauf führt der Core. Die Abrufe gehen an Adressen, die ein Sprachmodell liefert.
Damit darüber kein Dienst im Heimnetz (Proxmox, NAS, Metadaten-Endpunkte) angefragt werden kann, sind nur öffentliche
Ziele erlaubt, auch nach Weiterleitungen. `APEX_PRICE_ALLOW_PRIVATE=1` hebt das bewusst auf (nur für Tests)."""

from __future__ import annotations

import asyncio
import ipaddress
import os
import socket
from urllib.parse import urljoin, urlparse

import httpx

from .price_extract import ExtractError, extract_price
from .vane import VaneError
from .vane import search as vane_search

USER_AGENT = "Mozilla/5.0 (compatible; ApexPriceAgent/1.0; +https://github.com/cheinisch/apex-core)"
MAX_BYTES = 3_000_000
MAX_REDIRECTS = 5
TIMEOUT = 15.0
SEARCH_PAGES = 6


class PriceError(Exception):
    """Seite nicht abrufbar oder ohne Preis; die Meldung geht unverändert an Core und Modell."""


def _allow_private() -> bool:
    return os.environ.get("APEX_PRICE_ALLOW_PRIVATE", "") == "1"


async def check_url(url: str) -> None:
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise PriceError(f"Nur http(s)-Adressen sind erlaubt: {url[:100]!r}")
    if _allow_private():
        return
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise PriceError(f"Host nicht auflösbar: {p.hostname}") from exc
    for info in infos:
        if not ipaddress.ip_address(info[4][0].split("%")[0]).is_global:
            raise PriceError("Nicht-öffentliche Adresse blockiert")


async def fetch_page(url: str) -> tuple[str, str]:
    """Seite holen (Weiterleitungen einzeln geprüft). Gibt (End-URL, Text) zurück."""
    headers = {"User-Agent": USER_AGENT, "Accept-Language": "de-DE,de;q=0.9,en;q=0.5"}
    async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False, headers=headers) as client:
        for _ in range(MAX_REDIRECTS + 1):
            await check_url(url)
            try:
                async with client.stream("GET", url) as res:
                    if res.status_code in (301, 302, 303, 307, 308) and res.headers.get("location"):
                        url = urljoin(url, res.headers["location"])
                        continue
                    if res.status_code >= 400:
                        raise PriceError(f"HTTP {res.status_code} von {urlparse(url).hostname}")
                    chunks, size = [], 0
                    async for chunk in res.aiter_bytes():
                        size += len(chunk)
                        if size > MAX_BYTES:
                            raise PriceError("Antwort zu groß")
                        chunks.append(chunk)
                    return url, b"".join(chunks).decode(res.encoding or "utf-8", errors="replace")
            except httpx.HTTPError as exc:
                raise PriceError(f"Abruf fehlgeschlagen: {exc.__class__.__name__}") from exc
    raise PriceError("Zu viele Weiterleitungen")


def shop_of(url: str) -> str:
    host = urlparse(url).hostname or ""
    return host[4:] if host.startswith("www.") else host


async def fetch_offer(url: str) -> dict:
    """Aktueller Preis einer Produktseite: `{url, shop, name, price, currency, available, method}`."""
    final_url, html = await fetch_page(url)
    try:
        ex = extract_price(html)
    except ExtractError as exc:
        raise PriceError(str(exc)) from exc
    return {
        "url": final_url,
        "shop": shop_of(final_url),
        "name": (ex.name or "")[:200] or None,
        "price": ex.price,
        "currency": ex.currency or "EUR",
        "available": ex.available,
        "method": ex.method,
    }


async def search_offers(query: str, vane_url: str | None, models: dict | None, limit: int = 6) -> dict:
    """Angebote suchen: Vane liefert Trefferseiten, jede wird auf einen Preis geprüft. Nach Preis sortiert."""
    try:
        found = await vane_search(f"{query} kaufen Preis", vane_url, models)
    except VaneError as exc:
        raise PriceError(str(exc)) from exc
    pages = [s for s in found.get("sources", []) if s.get("url")][:SEARCH_PAGES]

    async def probe(source: dict) -> dict | None:
        try:
            offer = await fetch_offer(source["url"])
        except PriceError:
            return None
        offer["title"] = source.get("title") or offer["name"]
        return offer

    probed = await asyncio.gather(*(probe(s) for s in pages))
    offers = sorted((o for o in probed if o), key=lambda o: o["price"])[: max(1, min(limit, 12))]
    return {"query": query, "results": offers, "pages_checked": len(pages), "pages_without_price": sum(1 for o in probed if o is None)}
