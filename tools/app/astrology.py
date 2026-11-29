"""Astrologie offline mit `ephem`: Planetenstände im tropischen Tierkreis (Zeichen und Grad), Rückläufigkeit,
Aspekte zwischen den Himmelskörpern, Aszendent für einen Ort und das Mondzeichen samt nächstem Zeichenwechsel.

Gerechnet wird nur die Astronomie dahinter (Positionen, Winkel). Deutungen sind traditionelle Symbolik und keine
wissenschaftlich belegte Aussage; das Modul liefert bewusst keine."""

from __future__ import annotations

import math
from datetime import datetime, timezone

import ephem

SIGNS = ["Widder", "Stier", "Zwillinge", "Krebs", "Löwe", "Jungfrau", "Waage", "Skorpion", "Schütze", "Steinbock", "Wassermann", "Fische"]
OBLIQUITY_DEG = 23.4392911

BODIES = [
    ("Sonne", ephem.Sun),
    ("Mond", ephem.Moon),
    ("Merkur", ephem.Mercury),
    ("Venus", ephem.Venus),
    ("Mars", ephem.Mars),
    ("Jupiter", ephem.Jupiter),
    ("Saturn", ephem.Saturn),
    ("Uranus", ephem.Uranus),
    ("Neptun", ephem.Neptune),
    ("Pluto", ephem.Pluto),
]

# (Name, Winkel, erlaubte Abweichung in Grad)
ASPECTS = [("Konjunktion", 0, 8), ("Sextil", 60, 4), ("Quadrat", 90, 6), ("Trigon", 120, 6), ("Opposition", 180, 8)]


def _iso(d) -> str:
    return ephem.Date(d).datetime().replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _lon(factory, d) -> float:
    """Tropische ekliptikale Länge in Grad (Äquinoktium des Datums)."""
    b = factory()
    b.compute(d, epoch=d)
    return math.degrees(ephem.Ecliptic(b).lon) % 360


def _sign(lon: float) -> tuple[str, float]:
    return SIGNS[int(lon // 30) % 12], lon % 30


def _fmt(lon: float) -> str:
    name, deg = _sign(lon)
    return f"{int(deg)}°{int((deg % 1) * 60):02d}′ {name}"


def _ascendant(lat: float, lon: float, d) -> float:
    o = ephem.Observer()
    o.lat, o.lon, o.elevation, o.pressure, o.date = str(lat), str(lon), 0, 0, d
    ramc = float(o.sidereal_time())
    eps = math.radians(OBLIQUITY_DEG)
    y = math.cos(ramc)
    x = -(math.sin(ramc) * math.cos(eps) + math.tan(math.radians(lat)) * math.sin(eps))
    return math.degrees(math.atan2(y, x)) % 360


def _moon_sign_change(d) -> dict:
    """Nächster Wechsel des Mondzeichens: stündlich abtasten, dann auf etwa eine Minute eingrenzen."""
    moon = ephem.Moon
    cur = int(_lon(moon, d) // 30)
    step = 1 / 24
    for i in range(1, 24 * 5):
        t = d + i * step
        if int(_lon(moon, t) // 30) != cur:
            lo, hi = d + (i - 1) * step, t
            for _ in range(12):
                mid = (lo + hi) / 2
                if int(_lon(moon, mid) // 30) == cur:
                    lo = mid
                else:
                    hi = mid
            return {"time": _iso(hi), "toSign": SIGNS[(cur + 1) % 12]}
    return {}


def fetch_astrology(lat: float | None = None, lon: float | None = None, now: datetime | None = None) -> dict:
    """Planetenstände jetzt; mit `lat`/`lon` zusätzlich der Aszendent."""
    d = ephem.Date((now or datetime.now(timezone.utc)).replace(tzinfo=None))
    pos = []
    lons: dict[str, float] = {}
    for name, factory in BODIES:
        a = _lon(factory, d)
        b = _lon(factory, d + 1 / 24)
        lons[name] = a
        sign, deg = _sign(a)
        speed = ((b - a + 180) % 360 - 180) * 24  # Grad pro Tag
        pos.append(
            {
                "body": name,
                "sign": sign,
                "degree": round(deg, 1),
                "position": _fmt(a),
                "retrograde": name not in ("Sonne", "Mond") and speed < 0,
            }
        )
    aspects = []
    names = [n for n, _ in BODIES]
    for i, n1 in enumerate(names):
        for n2 in names[i + 1 :]:
            diff = abs(lons[n1] - lons[n2]) % 360
            diff = 360 - diff if diff > 180 else diff
            for aname, angle, orb in ASPECTS:
                off = abs(diff - angle)
                if off <= orb:
                    aspects.append({"between": [n1, n2], "aspect": aname, "orbDeg": round(off, 1)})
                    break
    aspects.sort(key=lambda a: a["orbDeg"])
    out = {
        "source": "berechnet (ephem), tropischer Tierkreis",
        "now": _iso(d),
        "positions": pos,
        "moonSignChange": _moon_sign_change(d),
        "aspects": aspects,
        "note": "Nur berechnete Positionen und Winkel; astrologische Deutung ist traditionelle Symbolik und nicht wissenschaftlich belegt.",
    }
    if lat is not None and lon is not None:
        asc = _ascendant(lat, lon, d)
        out["ascendant"] = {"position": _fmt(asc), "sign": _sign(asc)[0]}
    return out
