"""Aktienkurse: zuerst die CSV-Schnittstelle von Stooq (https://stooq.com, ohne API-Key), danach als Rückfall der
Chart-Endpunkt von Yahoo Finance (ebenfalls ohne Key). Beides ist „best effort“: Kennt eine Quelle das Symbol
nicht oder ist sie nicht erreichbar, springt die nächste ein.

Stooq-Format: US-Werte mit Kürzel ".us" (aapl.us), deutsche Werte mit ".de" (sap.de).
Ohne Kürzel gilt ".us"; Indizes mit "^" (z. B. ^dax) bleiben unverändert.
Firmennamen aus `ALIASES` (z. B. "Anthropic") werden vorab in ein Symbol übersetzt."""

import csv
import io
import re

import httpx

STOOQ_URL = "https://stooq.com/q/l/"
YAHOO_URL = "https://query1.finance.yahoo.com/v8/finance/chart/"
SYMBOL = re.compile(r"^[A-Za-z0-9.\-^]{1,15}$")

# Häufige Firmennamen → Börsenkürzel (nur Namen, bei denen das Kürzel nicht naheliegt).
ALIASES = {
    "anthropic": "ANT",
    "nvidia": "NVDA",
    "microsoft": "MSFT",
    "alphabet": "GOOGL",
    "google": "GOOGL",
    "amazon": "AMZN",
    "meta": "META",
    "tesla": "TSLA",
    "apple": "AAPL",
    "spacex": "SPCX",
    "sap": "SAP.DE",
    "siemens": "SIE.DE",
    "rheinmetall": "RHM.DE",
}


class StockNotFound(Exception):
    pass


def _num(value: str | float | None) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def resolve_symbol(text: str) -> str:
    """Firmenname (aus `ALIASES`) → Symbol; alles andere bleibt unverändert."""
    return ALIASES.get(text.strip().lower(), text.strip())


async def _stooq(client: httpx.AsyncClient, s: str) -> dict | None:
    res = await client.get(STOOQ_URL, params={"s": s, "f": "sd2t2ohlcv", "h": "", "e": "csv"})
    res.raise_for_status()
    rows = list(csv.DictReader(io.StringIO(res.text)))
    # Unbekannte Symbole liefert Stooq mit "N/D" zurück.
    if not rows or _num(rows[0].get("Close")) is None:
        return None
    r = rows[0]
    return {
        "symbol": r.get("Symbol") or s,
        "date": r.get("Date"),
        "time": r.get("Time"),
        "open": _num(r.get("Open")),
        "high": _num(r.get("High")),
        "low": _num(r.get("Low")),
        "close": _num(r.get("Close")),
        "volume": _num(r.get("Volume")),
        "source": "Stooq",
    }


async def _yahoo(client: httpx.AsyncClient, s: str) -> dict | None:
    # Stooq-Kürzel → Yahoo: ".us" entfällt, andere Endungen bleiben (SAP.DE), Großbuchstaben.
    ysym = s[:-3] if s.endswith(".us") else s
    res = await client.get(
        YAHOO_URL + ysym.upper(),
        params={"interval": "1d", "range": "1d"},
        headers={"User-Agent": "Mozilla/5.0 (apex-tools)"},
    )
    if res.status_code == 404:
        return None
    res.raise_for_status()
    result = (res.json().get("chart", {}).get("result") or [None])[0]
    meta = (result or {}).get("meta") or {}
    price = _num(meta.get("regularMarketPrice"))
    if price is None:
        return None
    return {
        "symbol": meta.get("symbol") or ysym.upper(),
        "date": None,
        "time": None,
        "open": None,
        "high": _num(meta.get("regularMarketDayHigh")),
        "low": _num(meta.get("regularMarketDayLow")),
        "close": price,
        "previous_close": _num(meta.get("chartPreviousClose")),
        "volume": _num(meta.get("regularMarketVolume")),
        "currency": meta.get("currency"),
        "market_time": meta.get("regularMarketTime"),  # Unix-Sekunden
        "source": "Yahoo Finance",
    }


async def fetch_quote(symbol: str) -> dict:
    symbol = resolve_symbol(symbol)
    if not SYMBOL.match(symbol):
        raise ValueError("ungültiges Symbol")

    s = symbol.lower()
    if "." not in s and not s.startswith("^"):
        s += ".us"

    async with httpx.AsyncClient(timeout=8.0) as client:
        for source in (_stooq, _yahoo):
            try:
                quote = await source(client, s)
            except httpx.HTTPError:
                continue  # Quelle nicht erreichbar: nächste versuchen
            if quote:
                return quote

    raise StockNotFound(symbol)
