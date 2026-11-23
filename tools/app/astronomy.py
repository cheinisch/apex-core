"""Astronomie für einen Standort, komplett offline berechnet (Bibliothek `ephem`, keine externe Quelle):
Mondphase, Sonne und Dunkelheit, sichtbare Planeten, Milchstraße (galaktisches Zentrum) und die
nächsten Meteorströme mit der Mondlage zum Maximum.

Zeiten sind UTC (ISO mit Z). Die Meteorstrom-Maxima sind feste Näherungswerte (± 1 Tag, schwanken von Jahr zu Jahr),
die Zenitraten (ZHR) gelten für ideale Bedingungen; real sind es meist deutlich weniger."""

import math
from datetime import date, datetime, timedelta, timezone

import ephem

STEP_MIN = 10
HORIZON_REFRACTION = "-0:34"

# (Name, Monat, Tag des Maximums, ZHR, Hinweis)
METEOR_SHOWERS = [
    ("Quadrantiden", 1, 4, 80, "kurzes, scharfes Maximum, nur wenige Stunden"),
    ("Lyriden", 4, 22, 18, None),
    ("Eta-Aquariden", 5, 6, 50, "von Mitteleuropa aus nur schwach, Radiant steht tief"),
    ("Perseiden", 8, 12, 100, "der Klassiker im Sommer"),
    ("Orioniden", 10, 21, 20, "Reste des Halleyschen Kometen"),
    ("Leoniden", 11, 17, 15, None),
    ("Geminiden", 12, 14, 150, "stärkster Strom des Jahres"),
    ("Ursiden", 12, 22, 10, None),
]

PLANETS = [
    ("Merkur", ephem.Mercury),
    ("Venus", ephem.Venus),
    ("Mars", ephem.Mars),
    ("Jupiter", ephem.Jupiter),
    ("Saturn", ephem.Saturn),
]


def _iso(d) -> str | None:
    if d is None:
        return None
    dt = d.datetime() if isinstance(d, ephem.Date) else d
    return dt.replace(tzinfo=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _observer(lat: float, lon: float, when: datetime) -> ephem.Observer:
    o = ephem.Observer()
    o.lat = str(lat)
    o.lon = str(lon)
    o.elevation = 0
    o.pressure = 0  # keine Refraktion: Höhen sind geometrisch, Auf-/Untergang bekommt den Standardwert unten
    o.date = ephem.Date(when)
    return o


def _moon_phase_name(illum: float, waxing: bool) -> str:
    if illum < 2:
        return "Neumond"
    if illum > 98:
        return "Vollmond"
    if 45 <= illum <= 55:
        return "zunehmender Halbmond" if waxing else "abnehmender Halbmond"
    if illum < 45:
        return "zunehmende Sichel" if waxing else "abnehmende Sichel"
    return "zunehmender Mond" if waxing else "abnehmender Mond"


def _moon(o: ephem.Observer) -> dict:
    moon = ephem.Moon(o)
    illum = float(moon.phase)
    later = ephem.Moon(_shifted(o, hours=1))
    waxing = float(later.phase) > illum
    age = float(o.date - ephem.previous_new_moon(o.date))

    o2 = _shifted(o, hours=0)
    o2.horizon = HORIZON_REFRACTION
    rise = _event(o2.next_rising, ephem.Moon())
    set_ = _event(o2.next_setting, ephem.Moon())
    return {
        "phase": _moon_phase_name(illum, waxing),
        "illumination": round(illum, 1),
        "waxing": waxing,
        "ageDays": round(age, 1),
        "altitude": round(math.degrees(moon.alt), 1),
        "rise": _iso(rise),
        "set": _iso(set_),
        "nextFull": _iso(ephem.next_full_moon(o.date)),
        "nextNew": _iso(ephem.next_new_moon(o.date)),
    }


def _shifted(o: ephem.Observer, hours: float) -> ephem.Observer:
    c = ephem.Observer()
    c.lat, c.lon, c.elevation, c.pressure = o.lat, o.lon, o.elevation, o.pressure
    c.date = o.date + hours / 24.0
    return c


def _event(fn, body):
    try:
        return fn(body)
    except (ephem.AlwaysUpError, ephem.NeverUpError):
        return None  # Polartag/-nacht: kein Auf- oder Untergang


def _meteors(o: ephem.Observer, now: datetime, within_days: int) -> list[dict]:
    out = []
    today = now.date()
    for name, month, day, zhr, note in METEOR_SHOWERS:
        peak = date(today.year, month, day)
        if peak < today:
            peak = date(today.year + 1, month, day)
        days = (peak - today).days
        if days > within_days:
            continue
        night = _observer(math.degrees(o.lat), math.degrees(o.lon), datetime(peak.year, peak.month, peak.day, 1, 0))
        moon = ephem.Moon(night)
        illum = float(moon.phase)
        out.append(
            {
                "name": name,
                "peak": peak.isoformat(),
                "daysUntil": days,
                "zhr": zhr,
                "moonIllumination": round(illum, 0),
                "conditions": "gut" if illum < 30 else "mittel" if illum < 60 else "schlecht (heller Mond)",
                "note": note,
            }
        )
    return sorted(out, key=lambda m: m["daysUntil"])


def fetch_sky(lat: float, lon: float, meteor_days: int = 60, now: datetime | None = None) -> dict:
    now = (now or datetime.now(timezone.utc)).replace(tzinfo=None)
    o = _observer(lat, lon, now)

    sun = ephem.Sun()
    moon = ephem.Moon()
    gc = ephem.FixedBody()
    gc._ra = ephem.hours("17:45:40")
    gc._dec = ephem.degrees("-29:00:28")
    gc._epoch = ephem.J2000
    bodies = [(n, cls()) for n, cls in PLANETS]

    # Die nächsten 24 Stunden in 10-Minuten-Schritten abtasten.
    steps = []
    for i in range(0, 24 * 60 // STEP_MIN + 1):
        t = now + timedelta(minutes=i * STEP_MIN)
        c = _observer(lat, lon, t)
        sun.compute(c)
        moon.compute(c)
        gc.compute(c)
        planet_pos = {}
        for n, b in bodies:
            b.compute(c)
            planet_pos[n] = (math.degrees(b.alt), float(b.mag))
        steps.append(
            {
                "t": t,
                "sun": math.degrees(sun.alt),
                "moon": math.degrees(moon.alt),
                "gc": math.degrees(gc.alt),
                "bodies": planet_pos,
            }
        )

    dark = [s for s in steps if s["sun"] < -18]
    moon_free_dark = [s for s in dark if s["moon"] < 0]

    # erste zusammenhängende Dunkelphase
    dark_start = dark_end = None
    if dark:
        dark_start = dark[0]["t"]
        dark_end = dark[0]["t"]
        for prev, cur in zip(dark, dark[1:]):
            if (cur["t"] - prev["t"]).total_seconds() > STEP_MIN * 60 * 1.5:
                break
            dark_end = cur["t"]

    sun_o = _shifted(o, 0)
    sun_o.horizon = HORIZON_REFRACTION
    sunrise = _event(sun_o.next_rising, ephem.Sun())
    sunset = _event(sun_o.next_setting, ephem.Sun())

    night = [s for s in steps if s["sun"] < -6]  # ab bürgerlicher/nautischer Dämmerung gut beobachtbar
    planets = []
    for name, _ in bodies:
        best = max(night, key=lambda s: s["bodies"][name][0], default=None)
        if best is None:
            planets.append({"name": name, "visible": False, "maxAltitude": None, "bestTime": None, "magnitude": None})
            continue
        alt, mag = best["bodies"][name]
        planets.append(
            {
                "name": name,
                "visible": alt >= 10,
                "maxAltitude": round(alt, 0),
                "bestTime": _iso(best["t"]),
                "magnitude": round(mag, 1),
            }
        )

    best_gc = max(dark, key=lambda s: s["gc"], default=None)
    milky_way = {
        "visible": bool(best_gc and best_gc["gc"] >= 8 and any(s["moon"] < 0 for s in dark if s["gc"] >= 8)),
        "maxAltitude": round(best_gc["gc"], 0) if best_gc else None,
        "bestTime": _iso(best_gc["t"]) if best_gc else None,
    }

    return {
        "source": "berechnet (ephem)",
        "now": _iso(now),
        "moon": _moon(o),
        "sun": {
            "rise": _iso(sunrise),
            "set": _iso(sunset),
            "darkStart": _iso(dark_start),
            "darkEnd": _iso(dark_end),
            "darkHours": round(len(dark) * STEP_MIN / 60, 1),
            "moonFreeDarkHours": round(len(moon_free_dark) * STEP_MIN / 60, 1),
        },
        "planets": planets,
        "milkyWay": milky_way,
        "meteors": _meteors(o, now, meteor_days),
    }
