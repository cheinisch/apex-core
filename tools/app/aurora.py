"""Nordlicht-Lage über das NOAA Space Weather Prediction Center (https://services.swpc.noaa.gov),
ohne API-Key. Drei Quellen:

- aktueller Kp-Index (`json/planetary_k_index_1m.json`, jede Minute)
- Kp-Vorhersage für drei Tage (`products/noaa-planetary-k-index-forecast.json`, 3-Stunden-Werte)
- Sonnenwind (`products/solar-wind/mag-1-day.json` und `plasma-1-day.json`): Bz-Komponente und
  Geschwindigkeit als Echtzeit-Frühwarnung (Vorlauf etwa 15 bis 60 Minuten)
- Ovation-Modell (`json/ovation_aurora_latest.json`, ca. 0,9 MB, alle paar Minuten neu): Nordlicht-Wahrscheinlichkeit
  in Prozent je Gitterpunkt (Länge 0 bis 359, Breite -90 bis 90, 1°-Raster) für die nächste halbe Stunde;
  ausgewertet für den Standort und für das Band nördlich davon (dort entscheidet sich, ob man es am Horizont sieht)

Kp und Vorhersage sind Pflicht; fällt der Sonnenwind oder das Ovation-Modell aus oder ändert NOAA sein Format, fehlt
`solarWind` bzw. `ovation` einfach (Best-Effort wie bei den Bevölkerungsschutz-Warnungen).
Alle Zeiten von NOAA sind UTC und werden hier als ISO-String mit `Z` zurückgegeben."""

from datetime import datetime, timezone

import math
import time

import httpx

BASE_URL = "https://services.swpc.noaa.gov"
KP_NOW_URL = f"{BASE_URL}/json/planetary_k_index_1m.json"
KP_FORECAST_URL = f"{BASE_URL}/products/noaa-planetary-k-index-forecast.json"
MAG_URL = f"{BASE_URL}/products/solar-wind/mag-1-day.json"
PLASMA_URL = f"{BASE_URL}/products/solar-wind/plasma-1-day.json"
OVATION_URL = f"{BASE_URL}/json/ovation_aurora_latest.json"

# Ab diesen Werten gilt der Sonnenwind als nordlichtfreundlich (Bz deutlich südwärts, schnell).
LIVE_BZ = -7.0
LIVE_SPEED = 450.0

# Ovation: Wahrscheinlichkeit am Standort bzw. im Band 2 bis 10° nördlich davon (±10° Länge), ab der Apex Nordlicht meldet.
# Eigene Richtwerte, keine Vorgabe von NOAA: am Standort reicht wenig (steht fast über einem), am Horizont braucht es mehr.
OVATION_HERE = 10
OVATION_NORTH = 40
OVATION_CACHE_SECONDS = 5 * 60

# Sichtbarkeit nach Kp: südliche Grenze des Nordlichtovals in geomagnetischer Breite (häufig zitierte Näherungstabelle,
# Kp 0 bis 9). Der geomagnetische Pol ist der Dipolpol (IGRF, ca. 2025). Alles ist eine Faustregel, keine Garantie.
OVAL_EDGE = [66.5, 64.5, 62.4, 60.4, 58.3, 56.3, 54.2, 52.2, 50.1, 48.1]
POLE_LAT, POLE_LON = 80.65, -72.68
# Am Horizont sieht man das Oval noch, wenn seine Südkante bis etwa 5° (geomagnetisch) nördlich von einem liegt (Aurora in
# 100 bis 300 km Höhe, Sichtlinie nach Norden).
HORIZON_MARGIN = 5.0

HEADERS = {"User-Agent": "apex-core/aurora (+https://github.com/cheinisch/apex-core)"}


def geomagnetic_latitude(lat: float, lon: float) -> float:
    p, q = math.radians(POLE_LAT), math.radians(lat)
    d = math.radians(lon - POLE_LON)
    return math.degrees(math.asin(max(-1.0, min(1.0, math.sin(q) * math.sin(p) + math.cos(q) * math.cos(p) * math.cos(d)))))


def _kp_for(edge_limit: float) -> int | None:
    """Kleinster Kp, dessen Ovalkante höchstens `edge_limit` (geomagnetische Breite) beträgt; None = auch Kp 9 reicht nicht."""
    for kp, edge in enumerate(OVAL_EDGE):
        if edge <= edge_limit:
            return kp
    return None


def visibility(lat: float, lon: float) -> dict:
    """Ab welchem Kp ist Nordlicht an diesem Ort sichtbar: am Nordhorizont bzw. über einem."""
    g = geomagnetic_latitude(lat, lon)
    return {
        "geomagneticLatitude": round(g, 1),
        "kpHorizon": _kp_for(g + HORIZON_MARGIN),
        "kpOverhead": _kp_for(g),
    }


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


_ovation_cache: dict = {"at": 0.0, "grid": None, "observed": None, "forecast": None}


async def _ovation_grid(client: httpx.AsyncClient) -> dict:
    """Ovation-Gitter {(Länge, Breite): Prozent}, 5 Minuten zwischengespeichert (die Datei ist fast 1 MB groß)."""
    if _ovation_cache["grid"] is None or time.time() - _ovation_cache["at"] > OVATION_CACHE_SECONDS:
        data = await _get(client, OVATION_URL)
        grid = {(int(c[0]), int(c[1])): float(c[2]) for c in data["coordinates"]}
        _ovation_cache.update(
            at=time.time(), grid=grid, observed=data.get("Observation Time"), forecast=data.get("Forecast Time")
        )
    return _ovation_cache


def _ovation_at(cache: dict, lat: float, lon: float) -> dict:
    grid = cache["grid"]
    glon, glat = round(lon) % 360, max(-90, min(90, round(lat)))
    here = grid.get((glon, glat))
    north = [
        (grid[(dl % 360, la)], la, dl % 360)
        for la in range(glat + 2, min(90, glat + 10) + 1)
        for dl in range(glon - 10, glon + 11)
        if (dl % 360, la) in grid
    ]
    peak = max(north, default=None)
    return {
        "observationTime": cache["observed"],
        "forecastTime": cache["forecast"],
        "probability": here,
        # höchster Wert im Band nördlich des Standorts, dazu die Breite, auf der er liegt
        "northMax": peak[0] if peak else None,
        "northLatitude": peak[1] if peak else None,
    }


async def _get(client: httpx.AsyncClient, url: str):
    res = await client.get(url, headers=HEADERS)
    res.raise_for_status()
    return res.json()


async def fetch_aurora(min_kp: float = 7.0, lat: float | None = None, lon: float | None = None) -> dict:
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

        ovation: dict | None = None
        if lat is not None and lon is not None:
            try:
                ovation = _ovation_at(await _ovation_grid(client), lat, lon)
            except Exception:
                ovation = None  # Best-Effort wie der Sonnenwind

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

    if ovation:
        if (ovation["probability"] or 0) >= OVATION_HERE:
            reasons.append(f"Ovation: {ovation['probability']:.0f} % am Standort")
        elif (ovation["northMax"] or 0) >= OVATION_NORTH:
            reasons.append(f"Ovation: bis {ovation['northMax']:.0f} % bei {ovation['northLatitude']}° N (Horizont)")

    return {
        "source": "NOAA SWPC",
        "kpNow": {"kp": kp_now, "time": _iso(kp_time)},
        "forecast": forecast,
        "peak": peak,
        "solarWind": solar_wind,
        "ovation": ovation,
        # Kp-Werte, ab denen Nordlicht am Standort sichtbar ist (nur mit Standort); None = auch Kp 9 reicht nicht
        "visibility": visibility(lat, lon) if lat is not None and lon is not None else None,
        "minKp": min_kp,
        "alert": bool(reasons),
        "live": live,
        "reasons": reasons,
    }
