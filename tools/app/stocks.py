"""Aktienkurse: zuerst die CSV-Schnittstelle von Stooq (https://stooq.com, ohne API-Key), danach als Rückfall der
Chart-Endpunkt von Yahoo Finance (ebenfalls ohne Key). Beides ist „best effort“: Kennt eine Quelle das Symbol
nicht oder ist sie nicht erreichbar, springt die nächste ein.

Stooq-Format: US-Werte mit Kürzel ".us" (aapl.us), deutsche Werte mit ".de" (sap.de).
Ohne Kürzel gilt ".us"; Indizes mit "^" (z. B. ^dax) bleiben unverändert.
Firmennamen aus `ALIASES` (z. B. "Anthropic") werden vorab in ein Symbol übersetzt."""

import csv
import io
import re
from datetime import date, datetime, timedelta, timezone

import httpx

STOOQ_URL = "https://stooq.com/q/l/"
STOOQ_HISTORY_URL = "https://stooq.com/q/d/l/"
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


HISTORY_DAYS = 370  # etwa ein Jahr Tagesschlusskurse
MAX_POINTS = 260


def _stooq_symbol(symbol: str) -> str:
    s = resolve_symbol(symbol).lower()
    return s + ".us" if "." not in s and not s.startswith("^") else s


async def _history_yahoo(client: httpx.AsyncClient, s: str) -> dict | None:
    ysym = s[:-3] if s.endswith(".us") else s
    res = await client.get(
        YAHOO_URL + ysym.upper(),
        params={"interval": "1d", "range": "1y"},
        headers={"User-Agent": "Mozilla/5.0 (apex-tools)"},
    )
    if res.status_code == 404:
        return None
    res.raise_for_status()
    result = (res.json().get("chart", {}).get("result") or [None])[0] or {}
    meta = result.get("meta") or {}
    stamps = result.get("timestamp") or []
    closes = ((result.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    points = []
    for ts, close in zip(stamps, closes):
        if _num(close) is None:
            continue
        points.append([datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d"), round(float(close), 4)])
    if not points:
        return None
    return {
        "name": meta.get("longName") or meta.get("shortName"),
        "currency": meta.get("currency"),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "points": points,
        "source": "Yahoo Finance",
    }


async def _history_stooq(client: httpx.AsyncClient, s: str) -> dict | None:
    today = date.today()
    res = await client.get(
        STOOQ_HISTORY_URL,
        params={"s": s, "i": "d", "d1": (today - timedelta(days=HISTORY_DAYS)).strftime("%Y%m%d"), "d2": today.strftime("%Y%m%d")},
    )
    res.raise_for_status()
    points = []
    for r in csv.DictReader(io.StringIO(res.text)):
        close = _num(r.get("Close"))
        if close is not None and r.get("Date"):
            points.append([r["Date"], round(close, 4)])
    if not points:
        return None
    return {"name": None, "currency": None, "exchange": None, "points": points, "source": "Stooq"}


async def fetch_history(symbol: str) -> dict | None:
    """Tagesschlusskurse der letzten Monate (älteste zuerst). `None`, wenn keine Quelle etwas liefert."""
    symbol = resolve_symbol(symbol)
    if not SYMBOL.match(symbol):
        return None
    s = _stooq_symbol(symbol)
    async with httpx.AsyncClient(timeout=8.0) as client:
        for source in (_history_yahoo, _history_stooq):
            try:
                h = await source(client, s)
            except (httpx.HTTPError, ValueError):
                continue
            if h:
                return h
    return None


def _thin(points: list[list]) -> list[list]:
    if len(points) <= MAX_POINTS:
        return points
    step = len(points) / MAX_POINTS
    out = [points[int(i * step)] for i in range(MAX_POINTS - 1)]
    out.append(points[-1])
    return out


def build_card_item(quote: dict, history: dict) -> dict | None:
    """Eintrag für die Aktienkarte im Chat (Codeblock `stock`). Ohne Verlauf gibt es keine Karte."""
    points = history.get("points") or []
    price = quote.get("close")
    if len(points) < 2 or price is None:
        return None
    previous = quote.get("previous_close")
    if previous is None:
        # Der letzte Verlaufspunkt ist der heutige Kurs, wenn er das Datum des Kurses trägt.
        same_day = quote.get("date") and points[-1][0] == quote.get("date")
        previous = points[-2][1] if same_day else points[-1][1]
    symbol = str(quote.get("symbol") or "").upper().removesuffix(".US")
    currency = quote.get("currency") or history.get("currency") or ("EUR" if symbol.endswith(".DE") else "USD")
    as_of = quote.get("market_time")
    if isinstance(as_of, (int, float)):
        as_of = datetime.fromtimestamp(as_of, timezone.utc).isoformat()
    elif quote.get("date"):
        as_of = f"{quote['date']}T{quote.get('time') or '00:00:00'}"
    change = price - previous
    return {
        "symbol": symbol,
        "name": history.get("name"),
        "exchange": history.get("exchange"),
        "currency": currency,
        "price": round(price, 4),
        "change": round(change, 4),
        "changePct": round(change / previous * 100, 2) if previous else None,
        "open": quote.get("open"),
        "high": quote.get("high"),
        "low": quote.get("low"),
        "volume": quote.get("volume"),
        "source": quote.get("source"),
        "asOf": as_of,
        "points": _thin(points),
    }
