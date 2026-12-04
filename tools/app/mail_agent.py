"""Postfach-Agent: ordnet neue Nachrichten nach Dringlichkeit ein. Liest nur; schreibt und verschickt nichts.

Der Core reicht Zugangsdaten, Ollama-Adresse und Modell pro Anfrage durch. Der Agent holt die Nachrichten über
`mail_client`, lässt jede einzelne vom Chat-Modell einordnen und gibt sie sortiert zurück. Was daraus folgt
(etwa eine Telegram-Meldung), entscheidet der Core."""

from __future__ import annotations

import json
from typing import Any

import httpx

from .mail_client import MailError, list_messages, read_message
from .ollama_options import OPTIONS

PRIORITY_ORDER = {"hoch": 0, "mittel": 1, "niedrig": 2, "unbekannt": 3}
SNIPPET_CHARS = 1500

RULES = (
    "Du ordnest E-Mails nach Dringlichkeit für den Empfänger ein.\n"
    "hoch: braucht zeitnah eine Antwort oder Handlung (Frist, Zahlungsaufforderung, Behörde, Termin in Kürze, "
    "Störung bei Konto oder Lieferung, Nachricht einer Person, die auf eine Antwort wartet).\n"
    "mittel: lesenswert, aber nicht eilig (Bestätigungen, Rückfragen ohne Frist, Informationen zu eigenen Interessen).\n"
    "niedrig: Werbung, allgemeine Newsletter, automatische Mitteilungen ohne Handlungsbedarf.\n"
    "Nenne den Grund in höchstens 15 Wörtern. Erfinde nichts, was nicht in der Mail steht.\n"
    'Antworte ausschließlich mit JSON: {"priority": "hoch" | "mittel" | "niedrig", "reason": "..."}'
)


def classify(client: httpx.Client, ollama_url: str, model: str, mail: dict[str, Any], body: str) -> tuple[str, str]:
    """Eine Nachricht vom Modell einordnen lassen. Wirft bei Modellfehlern oder unbrauchbarer Antwort."""
    user = (
        f"Von: {mail['from']}\nBetreff: {mail['subject']}\nDatum: {mail['date']}\n\n"
        f"Text (Auszug):\n{body[:SNIPPET_CHARS]}"
    )
    res = client.post(
        f"{ollama_url.rstrip('/')}/api/chat",
        json={
            "model": model,
            "stream": False,
            "options": OPTIONS,
            "think": False,
            "format": "json",
            "messages": [{"role": "system", "content": RULES}, {"role": "user", "content": user}],
        },
    )
    res.raise_for_status()
    data = json.loads(res.json().get("message", {}).get("content", "") or "{}")
    if not isinstance(data, dict) or data.get("priority") not in ("hoch", "mittel", "niedrig"):
        raise ValueError("ungültige Einordnung")
    return data["priority"], str(data.get("reason", ""))[:200]


def triage(
    cfg: dict[str, Any],
    ollama_url: str,
    model: str,
    folder: str = "INBOX",
    limit: int = 10,
    since_uid: int | None = None,
) -> dict[str, Any]:
    """Die neuesten Nachrichten (optional nur die mit UID größer `since_uid`) einordnen.

    Gibt `messages` (wichtigste zuerst) und `maxUid` (neueste UID im Ordner, sonst None) zurück.
    """
    newest_first = list_messages(cfg, folder, limit)
    max_uid = newest_first[0]["uid"] if newest_first else None
    mails = [m for m in newest_first if since_uid is None or m["uid"] > since_uid]

    results: list[dict[str, Any]] = []
    with httpx.Client(timeout=120) as client:
        for mail in mails:
            try:
                body = read_message(cfg, folder, mail["uid"])["body"]
            except MailError:
                body = ""
            try:
                priority, reason = classify(client, ollama_url, model, mail, body)
            except Exception:  # Modell nicht erreichbar oder Antwort unbrauchbar: die Nachricht bleibt sichtbar
                priority, reason = "unbekannt", "Einordnung fehlgeschlagen"
            results.append({**mail, "priority": priority, "reason": reason})

    results.sort(key=lambda r: (PRIORITY_ORDER[r["priority"]], -r["uid"]))
    return {"messages": results, "maxUid": max_uid}
