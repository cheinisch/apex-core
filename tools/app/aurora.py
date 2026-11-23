"""Nordlicht-Lage über das NOAA Space Weather Prediction Center (https://services.swpc.noaa.gov),
ohne API-Key. Drei Quellen:

- aktueller Kp-Index (`json/planetary_k_index_1m.json`, jede Minute)
- Kp-Vorhersage für drei Tage (`products/noaa-planetary-k-index-forecast.json`, 3-Stunden-Werte)
- Sonnenwind (`products/solar-wind/mag-1-day.json` und `plasma-1-day.json`): Bz-Komponente und
  Geschwindigkeit als Echtzeit-Frühwarnung (Vorlauf etwa 15 bis 60 Minuten)

Kp und Vorhersage sind Pflicht; fällt der Sonnenwind aus oder ändert NOAA sein Format, fehlt
`solarWind` einfach (Best-Effort wie bei den Bevölkerungsschutz-Warnungen).
Alle Zeiten von NOAA sind UTC und werden hier als ISO-String mit `Z` zurückgegeben."""

from datetime import datetime, timezone

import httpx

BASE_URL = "https://services.swpc.noaa.gov"
KP_NOW_URL = f"{BASE_URL}/json/planetary_k_index_1m.json"
KP_FORECAST_URL = f"{BASE_URL}/products/noaa-planetary-k-index-forecast.json"
MAG_URL = f"{BASE_URL}/products/solar-wind/mag-1-day.json"
PLASMA_URL = f"{BASE_URL}/products/solar-wind/plasma-1-day.json"

# Ab diesen Werten gilt der Sonnenwind als nordlichtfreundlich (Bz deutlich südwärts, schnell).
LIVE_BZ = -7.0
LIVE_SPEED = 450.0

HEADERS = {"User-Agent": "apex-core/aurora (+https://github.com/cheinisch/apex-core)"}


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "")).replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _iso(dt: datetime | None) -> str | None:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ") if dt else None


def _num(value) -> float | None:
    try:
        return float(value) if value not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _rows(data) -> list[dict]:
    """NOAA liefert mal eine Liste von Objekten, mal eine Liste von Listen mit Kopfzeile."""
    if not isinstance(data, list) or not data:
        return []
    if isinstance(data[0], dict):
        return data
    header = data[0]
    return [dict(zip(header, row)) for row in data[1:]]


def _latest(rows: list[dict], key: str) -> tuple[float | None, datetime | None]:
    for row in reversed(rows):
        value = _num(row.get(key))
        if value is not None:
            return value, _parse_time(row.get("time_tag"))
    return None, None


async def _get(client: httpx.AsyncClient, url: str):
    res = await client.get(url, headers=HEADERS)
    res.raise_for_status()
    return res.json()


async def fetch_aurora(min_kp: float = 7.0) -> dict:
    now = datetime.now(timezone.utc)

    async with httpx.AsyncClient(timeout=10.0) as client:
        kp_rows = _rows(await _get(client, KP_NOW_URL))
        forecast_rows = _rows(await _get(client, KP_FORECAST_URL))

        solar_wind: dict | None = None
        try:
            mag = _rows(await _get(client, MAG_URL))
            plasma = _rows(await _get(client, PLASMA_URL))
            bz, bz_time = _latest(mag, "bz_gsm")
            speed, _ = _latest(plasma, "speed")
            if bz is not None or speed is not None:
                solar_wind = {"bz": bz, "speed": speed, "time": _iso(bz_time)}
        except Exception:
            solar_wind = None  # Best-Effort: Kp und Vorhersage reichen für eine Aussage

    kp_now, kp_time = _latest(kp_rows, "estimated_kp")

    forecast = []
    for row in forecast_rows:
        t = _parse_time(row.get("time_tag"))
        kp = _num(row.get("kp"))
        if t is None or kp is None:
            continue
        forecast.append({"time": _iso(t), "kp": kp, "observed": row.get("observed") == "observed"})
    upcoming = [f for f in forecast if _parse_time(f["time"]) >= now.replace(minute=0, second=0, microsecond=0)]
    peak = max(upcoming, key=lambda f: f["kp"], default=None)

    reasons: list[str] = []
    if peak and peak["kp"] >= min_kp:
        reasons.append(f"Kp-Vorhersage {peak['kp']:.1f} (Schwelle {min_kp:g})")
    if kp_now is not None and kp_now >= min_kp:
        reasons.append(f"aktueller Kp {kp_now:.1f} (Schwelle {min_kp:g})")
    live = bool(
        solar_wind
        and solar_wind["bz"] is not None
        and solar_wind["speed"] is not None
        and solar_wind["bz"] <= LIVE_BZ
        and solar_wind["speed"] >= LIVE_SPEED
    )
    if live:
        reasons.append(f"Sonnenwind: Bz {solar_wind['bz']:.1f} nT, {solar_wind['speed']:.0f} km/s")

    return {
        "source": "NOAA SWPC",
        "kpNow": {"kp": kp_now, "time": _iso(kp_time)},
        "forecast": forecast,
        "peak": peak,
        "solarWind": solar_wind,
        "minKp": min_kp,
        "alert": bool(reasons),
        "live": live,
        "reasons": reasons,
    }
