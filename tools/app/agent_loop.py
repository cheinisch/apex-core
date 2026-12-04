"""Gemeinsame Agentenschleife für die Fachagenten: Ollama-Chat mit Werkzeugen, bis das Modell antwortet.

Ollama-Adresse, Modell und Zeitzone kommen vom Core (aus den Einstellungen)."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone as dt_timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from .ollama_options import OPTIONS

MAX_ROUNDS = 4

Executor = Callable[[str, dict], Awaitable[str]]


class AgentError(Exception):
    pass


WEEKDAYS = ("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag")


def now_context(tz_name: str) -> str:
    """Aktuelles Datum und Uhrzeit, damit relative Angaben wie „morgen“ stimmen."""
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz, tz_name = dt_timezone.utc, "UTC"
    now = datetime.now(tz)
    # Den Wochentag mitgeben: Kleine Modelle rechnen ihn aus dem Datum falsch aus.
    return f"Jetzt ist es {WEEKDAYS[now.weekday()]}, {now:%Y-%m-%d %H:%M} (Zeitzone {tz_name})."


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)


def tool_def(name: str, description: str, properties: dict | None = None, required: list[str] | None = None) -> dict:
    """Werkzeugbeschreibung im Format von Ollama."""
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties or {}, "required": required or []},
        },
    }


def parse_args(raw) -> dict:
    if isinstance(raw, str):  # manche Modelle liefern die Argumente als JSON-Text
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return {}
    return raw if isinstance(raw, dict) else {}


async def run_agent(
    *,
    system: str,
    query: str,
    tools: list[dict],
    execute: Executor,
    ollama_url: str,
    model: str,
    timezone: str,
) -> dict:
    messages: list[dict] = [
        {"role": "system", "content": f"{system} {now_context(timezone)}"},
        {"role": "user", "content": query},
    ]
    async with httpx.AsyncClient(timeout=httpx.Timeout(150.0)) as client:
        for _ in range(MAX_ROUNDS):
            res = await client.post(
                f"{ollama_url.rstrip('/')}/api/chat",
                json={"model": model, "messages": messages, "tools": tools, "stream": False, "think": False, "options": OPTIONS},
            )
            res.raise_for_status()
            msg = res.json().get("message") or {}
            calls = msg.get("tool_calls") or []
            if not calls:
                answer = (msg.get("content") or "").strip()
                if not answer:  # leere Antwort nicht als Erfolg melden: sonst steht ein grüner Haken, aber nichts im Chat
                    raise AgentError("Das Modell hat nach den Werkzeugaufrufen keine Antwort geliefert")
                return {"answer": answer, "model": model}

            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for call in calls:
                fn = call.get("function") or {}
                name = fn.get("name") or ""
                try:
                    content = await execute(name, parse_args(fn.get("arguments")))
                except httpx.HTTPError as exc:  # Datenquelle nicht erreichbar: dem Modell als Werkzeugfehler melden
                    content = dumps({"error": f"Datenquelle nicht erreichbar: {exc}"})
                messages.append({"role": "tool", "content": content})
    raise AgentError("Zu viele Werkzeugaufrufe in Folge")
