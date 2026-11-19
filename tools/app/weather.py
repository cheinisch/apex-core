"""Wetter über Bright Sky (https://brightsky.dev) – ein offener JSON-Wrapper um die
Rohdaten des Deutschen Wetterdienstes (DWD). Keine Registrierung/API-Key nötig."""

import httpx

BRIGHTSKY_URL = "https://api.brightsky.dev/current_weather"

# Bright Sky liefert ein grobes Icon statt eines Klartexts; auf Deutsch übersetzt.
_ICON_SUMMARY = {
    "clear-day": "Klar",
    "clear-night": "Klar",
    "partly-cloudy-day": "Leicht bewölkt",
    "partly-cloudy-night": "Leicht bewölkt",
    "cloudy": "Bewölkt",
    "fog": "Nebel",
    "wind": "Windig",
    "rain": "Regen",
    "sleet": "Schneeregen",
    "snow": "Schnee",
    "hail": "Hagel",
    "thunderstorm": "Gewitter",
}


async def fetch_weather(lat: float, lon: float) -> dict:
    async with httpx.AsyncClient(timeout=8.0) as client:
        res = await client.get(BRIGHTSKY_URL, params={"lat": lat, "lon": lon})
        res.raise_for_status()
        data = res.json()["weather"]

    icon = data.get("icon")
    return {
        "tempC": data.get("temperature"),
        # Der Anzeigename kommt vom Dashboard (dort vom Nutzer vergeben) – hier bewusst leer.
        "place": "",
        "summary": _ICON_SUMMARY.get(icon, icon or "Unbekannt"),
    }
