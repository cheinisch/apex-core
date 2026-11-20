"""Aktienkurse über die CSV-Schnittstelle von Stooq (https://stooq.com), ohne API-Key.
Stooq-Format: US-Werte mit Kürzel ".us" (aapl.us), deutsche Werte mit ".de" (sap.de).
Ohne Kürzel gilt ".us"; Indizes mit "^" (z. B. ^dax) bleiben unverändert."""

import csv
import io
import re

import httpx

STOOQ_URL = "https://stooq.com/q/l/"
SYMBOL = re.compile(r"^[A-Za-z0-9.\-^]{1,15}$")


class StockNotFound(Exception):
    pass


def _num(value: str | None) -> float | None:
    try:
        return float(value) if value is not None else None
    except ValueError:
        return None


async def fetch_quote(symbol: str) -> dict:
    symbol = symbol.strip()
    if not SYMBOL.match(symbol):
        raise ValueError("ungültiges Symbol")

    s = symbol.lower()
    if "." not in s and not s.startswith("^"):
        s += ".us"

    async with httpx.AsyncClient(timeout=8.0) as client:
        res = await client.get(STOOQ_URL, params={"s": s, "f": "sd2t2ohlcv", "h": "", "e": "csv"})
        res.raise_for_status()
        rows = list(csv.DictReader(io.StringIO(res.text)))

    # Unbekannte Symbole liefert Stooq mit "N/D" zurück.
    if not rows or _num(rows[0].get("Close")) is None:
        raise StockNotFound(symbol)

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
