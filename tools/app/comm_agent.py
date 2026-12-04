"""Comm-Agent (Kommunikation): verwaltet, über welche Kanäle Apex den Nutzer erreicht – Telegram, Web-Oberfläche, App.

Kanäle, Zugangsdaten und Zustellung gehören dem Core (Telegram-Token, Sitzungen, Meldungsliste). Der Core gibt pro
Anfrage den Stand der Kanäle (`channels`) und die letzten Meldungen (`recent`) mit. Der Agent entscheidet, was an
welchen Kanal geht und wie es dort aussieht; verschickt wird nichts hier, sondern als Vorschlag in `actions`, den der
Core prüft und zustellt (mit Rückfall auf die Meldungsliste, wenn Telegram ausfällt)."""

from __future__ import annotations

import re
from typing import Any

from .agent_loop import dumps, run_agent, tool_def

CHANNELS = ("telegram", "web", "app")
PRIORITIES = ("low", "normal", "high")
MAX_ACTIONS = 3
TITLE_MAX = 80
TEXT_MAX = 1500
# Eindeutiger Sendeauftrag (Befehlsform) und Ziel Smartphone: darauf verlässt sich der Code, nicht das Modell.
SEND_REQUEST = re.compile(r"\b(schick|schicke|send|sende)\b", re.IGNORECASE)
PHONE = re.compile(r"\b(handy|smartphone|telefon|app)\b", re.IGNORECASE)
RETRY = " Wichtig: Dies ist ein Sendeauftrag. Rufe jetzt send_message auf; eine Antwort ohne diesen Aufruf verschickt nichts."
NOT_SENT = "Ich habe nichts gesendet: Es ist kein gültiger Zustellauftrag entstanden. Bitte versuch es noch einmal."

TOOLS = [
    tool_def("get_channels", "Stand der Kanäle: Telegram (verbunden, Bot), Web-Oberfläche (offene Sitzungen), App (verbunden, zuletzt gesehen)."),
    tool_def(
        "get_recent",
        "Die zuletzt zugestellten Meldungen mit Titel, Kanälen, Priorität und ob sie gelesen wurden.",
        {"limit": {"type": "integer", "minimum": 1, "maximum": 20, "description": "Anzahl, Standard 10"}},
    ),
    tool_def(
        "send_message",
        "Merkt eine Meldung an den Nutzer vor. Web und App lesen dieselbe Meldungsliste; Telegram bekommt sie zusätzlich als Nachricht. "
        "Nur, wenn der Nutzer ausdrücklich etwas schicken lassen will.",
        {
            "channels": {
                "type": "array",
                "items": {"type": "string", "enum": list(CHANNELS)},
                "description": "Zielkanäle; ohne Angabe Web und App, zusätzlich Telegram, wenn verbunden; Handy/Smartphone = app",
            },
            "title": {"type": "string", "description": "Kurzer Titel, höchstens 80 Zeichen"},
            "text": {"type": "string", "description": "Der Text der Meldung, sachlich und kurz"},
            "priority": {"type": "string", "enum": list(PRIORITIES), "description": "low: nur Meldungsliste, normal, high: Hinweis hervorgehoben"},
        },
        ["title", "text"],
    ),
]

SYSTEM = " ".join(
    [
        "Du bist Comm, der Kommunikations-Agent von Apex. Du verwaltest, wie Apex den Nutzer erreicht: Telegram, Web-Oberfläche und App.",
        "Frage den Stand der Kanäle immer mit get_channels ab, bevor du etwas über sie sagst; erfinde nichts.",
        "Schicke nur, was der Nutzer ausdrücklich verschickt haben will, mit genau dem Inhalt, den er nennt oder der aus dem Auftrag folgt.",
        "Handy oder Smartphone ist der Kanal app. Ohne Kanalangabe: Web und App, dazu Telegram, wenn verbunden. Ist ein gewünschter Kanal nicht verbunden, sag das klar und nenne die Alternative.",
        "Ob eine Meldung am Handy ankam, weiß erst der Core; behaupte es nicht selbst.",
        "Priorität high nur auf ausdrücklichen Wunsch. Titel höchstens 80 Zeichen, Text sachlich und kurz.",
        "Antworte auf Deutsch in ein bis zwei Sätzen und nenne, was du vorgemerkt hast.",
    ]
)


async def run_comm(
    query: str,
    channels: dict[str, Any],
    recent: list[dict[str, Any]],
    *,
    ollama_url: str,
    model: str,
    timezone: str,
) -> dict[str, Any]:
    """Bearbeitet einen Auftrag zur Kommunikation. Gibt `answer`, `model` und `actions` (Zustellvorschläge) zurück."""
    actions: list[dict[str, Any]] = []
    calls: list[str] = []
    tg_ok = bool((channels.get("telegram") or {}).get("connected"))

    async def execute(name: str, args: dict) -> str:
        result = await handle(name, args)
        calls.append(f"{name}: {result[:200]}" if name == "send_message" else name)
        return result

    async def handle(name: str, args: dict) -> str:
        if name == "get_channels":
            return dumps(channels)
        if name == "get_recent":
            try:
                limit = min(20, max(1, round(float(args.get("limit") or 10))))
            except (TypeError, ValueError):
                limit = 10
            return dumps({"meldungen": recent[:limit]})
        if name == "send_message":
            if len(actions) >= MAX_ACTIONS:
                return dumps({"error": f"höchstens {MAX_ACTIONS} Meldungen pro Auftrag"})
            title = str(args.get("title") or "").strip()[:TITLE_MAX]
            text = str(args.get("text") or "").strip()[:TEXT_MAX]
            if not title or not text:
                return dumps({"error": "Titel und Text sind nötig"})
            raw = args.get("channels")
            wanted = [c for c in raw if c in CHANNELS] if isinstance(raw, list) else []
            if not wanted:
                wanted = (["telegram"] if tg_ok else []) + ["web", "app"]
            if "telegram" in wanted and not tg_ok:
                return dumps({"error": "Telegram ist nicht verbunden; stattdessen web oder app wählen oder nachfragen"})
            priority = args.get("priority") if args.get("priority") in PRIORITIES else "normal"
            if PHONE.search(query):  # „aufs Handy“: immer App, nie niedrige Priorität (die löst keinen Push aus)
                wanted.append("app")
                priority = "normal" if priority == "low" else priority
            actions.append({"type": "send", "channels": list(dict.fromkeys(wanted)), "title": title, "text": text, "priority": priority})
            return dumps({"vorgemerkt": {"kanaele": list(dict.fromkeys(wanted)), "titel": title}})
        return dumps({"error": f'unbekanntes Werkzeug "{name}"'})

    async def attempt(system: str) -> dict:
        return await run_agent(
            system=system,
            query=query,
            tools=TOOLS,
            execute=execute,
            ollama_url=ollama_url,
            model=model,
            timezone=timezone,
        )

    result = await attempt(SYSTEM)
    if SEND_REQUEST.search(query) and not actions:
        result = await attempt(SYSTEM + RETRY)
        if not actions:
            result = {**result, "answer": NOT_SENT}
    return {**result, "actions": actions, "calls": calls}
