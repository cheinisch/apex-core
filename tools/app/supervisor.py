"""Supervisor: übernimmt ein Ziel („Morning Briefing“, „Was steht heute an?“), startet die dafür nötigen Agenten
und Datenquellen selbstständig, sammelt die Ergebnisse und verarbeitet sie zu einer Antwort.

Zwei Arbeitsweisen:

* **Planen** (Standard): Das Modell bekommt das Ziel und das Werkzeug `start_agent`. Es entscheidet, welche
  Arbeiter es braucht, und kann mehrere unabhängige gleichzeitig starten; nach jeder Runde sieht es die
  Ergebnisse und kann nachlegen. Danach schreibt es die Zusammenfassung.
* **Festgelegt** (`agents` gesetzt): Die genannten Arbeiter laufen ohne Planung gleichzeitig mit ihrem
  Standardauftrag, das Modell fasst nur zusammen. Das ist schneller und für kleine lokale Modelle verlässlicher
  (z. B. das Morning Briefing, das jeden Morgen gleich aussehen soll).

Arbeiter sind entweder Fachagenten (eigene Schleife mit Werkzeugen, `specialists.py`) oder reine Datenquellen
ohne Modell (Kalender, Aufgaben, Postfach). Das Postfach liefert nur Absender und Betreff, nie den Text.
Der Supervisor schreibt nichts und verschickt nichts; er liest und fasst zusammen.

Zugangsdaten für Nextcloud und Postfach bekommt er pro Anfrage vom Core, gespeichert wird nichts."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from . import planner
from .agent_loop import AgentError, dumps, now_context, parse_args
from .caldav_client import list_events
from .caldav_client import list_tasks as caldav_tasks
from .mail_client import list_messages
from .news_digest import news_digest
from .ops_agent import digest as projects_digest
from .specialists import Context, run_specialist
from .ollama_options import OPTIONS

MAX_PLAN_ROUNDS = 3  # Runden, in denen das Modell Arbeiter starten darf
MAX_RUNS = 8  # Arbeiterläufe insgesamt pro Anfrage
WORKER_TIMEOUT = 150.0  # Sekunden pro Arbeiter
RESULT_CHARS = 6000  # Länge eines Ergebnisses, das ans Modell geht
PROFILE_CHARS = 3000


@dataclass(frozen=True)
class Sources:
    """Zugangsdaten für Datenquellen; `None` heißt „nicht verbunden“."""

    nextcloud: dict[str, Any] | None = None
    mail: dict[str, Any] | None = None
    projects: list[dict[str, Any]] | None = None  # Momentaufnahme der Projekte vom Core


@dataclass(frozen=True)
class Worker:
    description: str
    run: Callable[[str], Awaitable[str]]
    default_task: str = ""  # leer: im festgelegten Modus nicht ohne eigenen Auftrag startbar


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        return ZoneInfo("Europe/Berlin")


# --- Arbeiter -------------------------------------------------------------------------------------------

SPECIALISTS: dict[str, tuple[str, str]] = {
    "weather": (
        "Wetter für einen Ort (Standard: Heimatstandort): aktuelle Lage und Vorhersage. Auftrag als konkrete Frage formulieren.",
        "Wetter heute und morgen am Heimatstandort, kurz.",
    ),
    "astro": (
        "Astronomie und Weltraum für einen Ort (Standard: Heimatstandort): Nordlicht, Mond (Phase, Entfernung, Abstand zu Planeten und Sternen), Planeten, Meteore, Raketenstarts, Tierkreis (Planetenstände, Aspekte, Mondzeichen). "
        "Auftrag als konkrete Frage formulieren.",
        "Was ist heute Nacht am Himmel bemerkenswert? Nordlicht nur bei Alarm, Mondphase, Planeten, Meteore, nächste Raketenstarts. Nur Bemerkenswertes nennen, höchstens drei Sätze.",
    ),
    "warnings": (
        "Aktive DWD-Wetterwarnungen und Bevölkerungsschutz-Warnungen für einen Ort (Standard: Heimatstandort).",
        "Gibt es aktive Warnungen (DWD und Bevölkerungsschutz) am Heimatstandort?",
    ),
    "stocks": ("Aktienkurse. Im Auftrag die Symbole nennen (z. B. AAPL, SAP.DE).", ""),
    "news": (
        "Aktuelle Nachrichten aus den eingerichteten RSS-Feeds, optional zu einem Stichwort.",
        "Fasse die fünf wichtigsten aktuellen Meldungen zusammen: erst get_news, dann alle fünf Links in einem Aufruf mit "
        "read_articles öffnen und zu jeder Meldung zwei bis drei Sätze schreiben.",
    ),
}


def _specialist(agent_id: str, ctx: Context, cards: dict[str, list]) -> Callable[[str], Awaitable[str]]:
    async def run(task: str) -> str:
        out = await run_specialist(agent_id, task, ctx)
        cards["weather"].extend(out.get("weatherCards", []))
        cards["stocks"].extend(out.get("cards", []))
        return out["answer"]

    return run


def _calendar(cfg: dict[str, Any], tz_name: str) -> Callable[[str], Awaitable[str]]:
    async def run(_task: str) -> str:
        tz = _zone(tz_name)
        start = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
        end = start + timedelta(days=3)
        events, todos = await asyncio.gather(
            asyncio.to_thread(list_events, cfg, start, end, tz_name),
            asyncio.to_thread(caldav_tasks, cfg, False, tz_name),
        )
        return dumps(
            {
                "zeitraum": f"{start:%Y-%m-%d} bis {(end - timedelta(days=1)):%Y-%m-%d}",
                "termine": events[:30],
                "offene_aufgaben": [t for t in todos if not t["done"]][:15],
            }
        )

    return run


async def _planner(_task: str) -> str:
    open_tasks = [
        {"title": t["title"], "due": t["due"], "origin": t.get("source", "manual")}
        for t in await asyncio.to_thread(planner.list_tasks)
        # Das Briefing soll sich nicht selbst als offene Aufgabe aufzählen
        if not t["done"] and t.get("action") != "briefing"
    ]
    return dumps({"offene_aufgaben": open_tasks[:20], "gesamt_offen": len(open_tasks)})


def _mail(cfg: dict[str, Any]) -> Callable[[str], Awaitable[str]]:
    async def run(_task: str) -> str:
        newest = await asyncio.to_thread(list_messages, cfg, "INBOX", 15)
        unseen = [m for m in newest if m.get("unseen")]
        # Nur Absender, Betreff und Datum: der Nachrichtentext verlässt das Postfach hier nicht.
        pick = [{"von": m["from"], "betreff": m["subject"], "datum": m["date"]} for m in unseen[:10]]
        return dumps({"ungelesen_unter_den_letzten_15": len(unseen), "nachrichten": pick})

    return run


def _projects(snapshot: list[dict[str, Any]], tz_name: str) -> Callable[[str], Awaitable[str]]:
    async def run(_task: str) -> str:
        return dumps(projects_digest(snapshot, tz_name))

    return run


def build_workers(ctx: Context, src: Sources, cards: dict[str, list] | None = None) -> dict[str, Worker]:
    cards = cards if cards is not None else {"weather": [], "stocks": []}
    workers = {name: Worker(desc, _specialist(name, ctx, cards), default) for name, (desc, default) in SPECIALISTS.items()}
    if src.nextcloud:
        workers["calendar"] = Worker(
            "Nextcloud: Termine von heute bis übermorgen und offene Aufgaben (Rohdaten, der Auftragstext wird nicht ausgewertet).",
            _calendar(src.nextcloud, ctx.timezone),
            "Termine und Aufgaben",
        )
    workers["planner"] = Worker(
        "Apex-Planer: offene Aufgaben mit Fälligkeit (Rohdaten, der Auftragstext wird nicht ausgewertet).",
        _planner,
        "Offene Aufgaben",
    )
    if src.projects:
        workers["projects"] = Worker(
            "Apex-Projekte: nur Auffälliges aus aktiven Projekten – überfällige und bald fällige Aufgaben, stockende Projekte (Rohdaten, der Auftragstext wird nicht ausgewertet).",
            _projects(src.projects, ctx.timezone),
            "Auffälligkeiten in den Projekten",
        )
    if src.mail:
        workers["mail"] = Worker(
            "Postfach: ungelesene Nachrichten, nur Absender und Betreff (Rohdaten, der Auftragstext wird nicht ausgewertet).",
            _mail(src.mail),
            "Ungelesene Mails",
        )
    return workers


# --- Ausführung -----------------------------------------------------------------------------------------


async def _run_worker(name: str, task: str, worker: Worker) -> dict[str, Any]:
    """Startet einen Arbeiter. Fehler und Zeitüberschreitung werden zum Ergebnis, sie brechen den Supervisor nicht ab."""
    started = time.monotonic()
    try:
        text = await asyncio.wait_for(worker.run(task), timeout=WORKER_TIMEOUT)
        error = None
    except asyncio.TimeoutError:
        text, error = "", "Zeitüberschreitung"
    except Exception as exc:  # Datenquelle oder Modell nicht erreichbar, Agent-Grenze, falsche Zugangsdaten
        text, error = "", (str(exc) or exc.__class__.__name__)[:300]
    return {
        "agent": name,
        "task": task,
        "ok": error is None,
        "error": error,
        "seconds": round(time.monotonic() - started, 1),
        "text": text[:RESULT_CHARS],
    }


def _step(r: dict[str, Any]) -> dict[str, Any]:
    """Ohne Ergebnistext: Der Core bekommt nur, was lief und ob es klappte."""
    return {k: r[k] for k in ("agent", "task", "ok", "error", "seconds")}


def _result_for_model(r: dict[str, Any]) -> str:
    return dumps({"agent": r["agent"], "error": r["error"]}) if not r["ok"] else r["text"] or "(leeres Ergebnis)"


def _system(ctx: Context, style: str | None, profile: str | None, planning: bool) -> str:
    parts = [
        "Du bist der Supervisor von Apex.",
        (
            "Du bekommst ein Ziel. Starte die dafür nötigen Arbeiter mit start_agent, mehrere gleichzeitig, wenn sie nicht "
            "voneinander abhängen. Starte nur, was das Ziel braucht. Wenn die Ergebnisse reichen, schreibe die Antwort."
            if planning
            else "Du bekommst ein Ziel und die Ergebnisse der Arbeiter, die dafür gelaufen sind. Schreibe daraus die Antwort."
        ),
        "Nutze nur Angaben aus den Ergebnissen, erfinde nichts und rechne nichts dazu.",
        "Ist eine Quelle ausgefallen, sag das in einem Satz, statt es zu überspielen. Lass Leeres weg.",
        "Antworte auf Deutsch, kurz und nach Wichtigkeit sortiert: Warnungen und Termine vor Wetter und Nachrichten.",
    ]
    if style:
        parts.append(style.strip())
    if profile and profile.strip():
        parts.append(f"Wissen über den Nutzer (nur nutzen, wenn es zum Ziel passt):\n{profile.strip()[:PROFILE_CHARS]}")
    parts.append(now_context(ctx.timezone))
    return "\n".join(parts)


def _tool(workers: dict[str, Worker]) -> dict:
    listing = "\n".join(f"- {name}: {w.description}" for name, w in workers.items())
    return {
        "type": "function",
        "function": {
            "name": "start_agent",
            "description": f"Startet einen Arbeiter und liefert dessen Ergebnis. Verfügbar:\n{listing}",
            "parameters": {
                "type": "object",
                "properties": {
                    "agent": {"type": "string", "enum": list(workers), "description": "Name des Arbeiters"},
                    "task": {"type": "string", "description": "Konkreter Auftrag als Satz oder Frage"},
                },
                "required": ["agent", "task"],
            },
        },
    }


async def _chat(client: httpx.AsyncClient, ctx: Context, messages: list[dict], tools: list[dict] | None) -> dict:
    body: dict[str, Any] = {"model": ctx.model, "messages": messages, "stream": False, "think": False}
    if tools:
        body["tools"] = tools
    body["options"] = OPTIONS
    res = await client.post(f"{ctx.ollama_url.rstrip('/')}/api/chat", json=body)
    res.raise_for_status()
    return res.json().get("message") or {}


async def run_supervisor(goal: str, ctx: Context, src: Sources, **options: Any) -> dict[str, Any]:
    """Führt ein Ziel aus. `cards` enthält die Wetter- und Aktienkarten der gelaufenen Fachagenten."""
    cards: dict[str, list] = {"weather": [], "stocks": []}
    out = await _supervise(goal, ctx, src, cards, **options)
    return {**out, "cards": cards}


async def _supervise(
    goal: str,
    ctx: Context,
    src: Sources,
    cards: dict[str, list],
    *,
    agents: list[str] | None = None,
    style: str | None = None,
    profile: str | None = None,
) -> dict[str, Any]:
    """Führt ein Ziel aus. Gibt `answer`, `model`, `steps` (was lief) und `skipped` (was nicht lief und warum) zurück."""
    workers = build_workers(ctx, src, cards)
    steps: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []

    async with httpx.AsyncClient(timeout=httpx.Timeout(150.0)) as client:
        if agents is not None:
            # Festgelegt: alle gleichzeitig mit Standardauftrag, danach nur zusammenfassen.
            # Ein Eintrag ist ein Name oder (Name, Auftrag); gleiche Einträge laufen nur einmal.
            jobs: list[tuple[str, str]] = []
            for name, task in dict.fromkeys((a, "") if isinstance(a, str) else (a[0], a[1].strip()) for a in agents):
                worker = workers.get(name)
                if worker is None:
                    skipped.append({"agent": name, "reason": "nicht verfügbar (unbekannt oder nicht verbunden)"})
                elif not (task or worker.default_task):
                    skipped.append({"agent": name, "reason": "braucht einen konkreten Auftrag"})
                else:
                    jobs.append((name, task or worker.default_task))
            if not jobs:
                raise AgentError("Kein Arbeiter verfügbar")
            # Nachrichten mit Standardauftrag stellt der Code selbst zusammen und hängt sie hinten an
            digest = ("news", SPECIALISTS["news"][1]) in jobs
            if digest:
                jobs.remove(("news", SPECIALISTS["news"][1]))
            tasks = [_run_worker(n, t, workers[n]) for n, t in jobs]
            if digest:
                writer = Worker("", lambda _task: news_digest(client, ctx))
                tasks.append(_run_worker("news", SPECIALISTS["news"][1], writer))
            results = list(await asyncio.gather(*tasks))
            steps.extend(_step(r) for r in results)
            news = ""
            if digest:
                last = results[-1]
                if last["ok"]:
                    news = results.pop()["text"]
                if not results:
                    return {"answer": news, "model": ctx.model, "steps": steps, "skipped": skipped}
            sections = "\n\n".join(f"## {r['agent']}\n{_result_for_model(r)}" for r in results)
            messages = [
                {
                    "role": "system",
                    "content": _system(ctx, style, profile, planning=False)
                    + ("\nDie Nachrichten werden danach automatisch angehängt: Schreibe nichts über Nachrichten." if news else ""),
                },
                {"role": "user", "content": f"Ziel: {goal}\n\nErgebnisse:\n\n{sections}"},
            ]
            msg = await _chat(client, ctx, messages, None)
            answer = "\n\n".join(p for p in ((msg.get("content") or "").strip(), news) if p)
            return {"answer": answer, "model": ctx.model, "steps": steps, "skipped": skipped}

        tools = [_tool(workers)]
        messages = [
            {"role": "system", "content": _system(ctx, style, profile, planning=True)},
            {"role": "user", "content": goal},
        ]
        runs = 0
        for round_no in range(MAX_PLAN_ROUNDS + 1):
            # In der letzten Runde bekommt das Modell keine Werkzeuge mehr und muss antworten.
            last = round_no == MAX_PLAN_ROUNDS or runs >= MAX_RUNS
            msg = await _chat(client, ctx, messages, None if last else tools)
            calls = [] if last else (msg.get("tool_calls") or [])
            if not calls:
                return {"answer": (msg.get("content") or "").strip(), "model": ctx.model, "steps": steps, "skipped": skipped}

            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            batch: list[tuple[str, str]] = []
            for call in calls:
                fn = call.get("function") or {}
                a = parse_args(fn.get("arguments"))
                name, task = str(a.get("agent") or ""), str(a.get("task") or "").strip()
                batch.append((name, task))

            async def one(name: str, task: str) -> dict[str, Any]:
                worker = workers.get(name)
                if worker is None:
                    return {"agent": name, "task": task, "ok": False, "text": "", "seconds": 0.0, "error": f'unbekannter Arbeiter "{name}"; verfügbar: {", ".join(workers)}'}
                if not task:
                    return {"agent": name, "task": task, "ok": False, "text": "", "seconds": 0.0, "error": "kein Auftrag angegeben"}
                return await _run_worker(name, task, worker)

            allowed = batch[: max(0, MAX_RUNS - runs)]
            results = await asyncio.gather(*(one(n, t) for n, t in allowed))
            runs += len(allowed)
            steps.extend(_step(r) for r in results)
            for i in range(len(calls)):
                content = _result_for_model(results[i]) if i < len(results) else dumps({"error": "Grenze für Arbeiterläufe erreicht"})
                messages.append({"role": "tool", "content": content})

    raise AgentError("Supervisor ohne Antwort beendet")  # nicht erreichbar, die letzte Runde antwortet immer
