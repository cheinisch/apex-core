"""Websuche über Vane (KI-Antwortmaschine mit SearXNG, https://github.com/ItzCrazyKns/Vane).

Adresse und Modellwahl kommen pro Anfrage vom Core (Einstellungen in der Datenbank). Fehlt etwas,
gelten die Umgebungsvariablen (APEX_VANE_URL, APEX_VANE_CHAT_PROVIDER, ...). Der Dienst fragt Vane nach
den eingerichteten Modellen (GET /api/providers) und schickt die Suche an POST /api/search. Zurück
kommen Antwort und Quellen; der Rohtext der Quellen bleibt draußen.
"""

import os

import httpx

DEFAULT_VANE_URL = os.environ.get("APEX_VANE_URL", "").rstrip("/")
DEFAULT_MODELS = {
    "chat_provider": os.environ.get("APEX_VANE_CHAT_PROVIDER", "MyOllama"),
    "chat_model": os.environ.get("APEX_VANE_CHAT_MODEL", "llama3.1:8b"),
    "embed_provider": os.environ.get("APEX_VANE_EMBED_PROVIDER", "Transformers"),
    "embed_model": os.environ.get("APEX_VANE_EMBED_MODEL", "Xenova/all-MiniLM-L6-v2"),
}

# Provider-Listen je Vane-Adresse, damit ein Adresswechsel in den Einstellungen sofort greift.
_providers: dict[str, list[dict]] = {}


class VaneError(Exception):
    """Fehler, dessen Meldung unverändert an den Core und das Modell geht."""


def _models(overrides: dict | None) -> dict:
    """Gewählte Modelle; was der Core nicht angibt, kommt aus der Vorgabe."""
    o = overrides or {}
    return {k: (o.get(k) or default) for k, default in DEFAULT_MODELS.items()}


def _resolve(providers: list[dict], provider_name: str, model: str, kind: str) -> dict:
    provider = next((p for p in providers if p.get("name") == provider_name), None)
    if provider is None:
        raise VaneError(f'Vane-Provider "{provider_name}" nicht gefunden')
    found = next(
        (m for m in provider.get(kind, []) if m.get("name") == model or m.get("key") == model),
        None,
    )
    if found is None:
        raise VaneError(f'Modell "{model}" bei Vane-Provider "{provider_name}" nicht gefunden')
    return {"providerId": provider["id"], "key": found["key"]}


async def search(query: str, vane_url: str | None = None, overrides: dict | None = None) -> dict:
    base = (vane_url or DEFAULT_VANE_URL).strip().rstrip("/")
    if not base:
        raise VaneError("Vane ist nicht konfiguriert (IP und Port in den Einstellungen setzen)")
    m = _models(overrides)
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            if base not in _providers:
                res = await client.get(f"{base}/api/providers")
                res.raise_for_status()
                _providers[base] = res.json().get("providers", [])
            providers = _providers[base]
            body = {
                "chatModel": _resolve(providers, m["chat_provider"], m["chat_model"], "chatModels"),
                "embeddingModel": _resolve(providers, m["embed_provider"], m["embed_model"], "embeddingModels"),
                "optimizationMode": "speed",
                "sources": ["web"],
                "query": query,
                "history": [],
                "stream": False,
            }
            res = await client.post(f"{base}/api/search", json=body)
            res.raise_for_status()
            data = res.json()
    except VaneError:
        raise
    except Exception as exc:  # Netz, HTTP-Fehler, unerwartetes Format
        _providers.pop(base, None)  # beim nächsten Aufruf Provider-Liste neu lesen
        raise VaneError(f"Vane-Suche fehlgeschlagen ({base}): {exc}") from exc

    sources = []
    for s in (data.get("sources") or [])[:6]:
        meta = s.get("metadata") or {}
        sources.append({"title": meta.get("title", ""), "url": meta.get("url", "")})
    return {"answer": (data.get("message") or "")[:4000], "sources": sources}


async def check(vane_url: str | None = None, overrides: dict | None = None) -> dict:
    """Prüft die Verbindung zu Vane, die gewählten Modelle und listet alle Anbieter mit ihren Modellen."""
    base = (vane_url or DEFAULT_VANE_URL).strip().rstrip("/")
    if not base:
        raise VaneError("Keine Adresse hinterlegt")
    m = _models(overrides)
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            res = await client.get(f"{base}/api/providers")
            res.raise_for_status()
            providers = res.json().get("providers", [])
    except Exception as exc:
        raise VaneError(f"Vane nicht erreichbar unter {base}: {exc}") from exc
    _providers[base] = providers

    def found(provider_name: str, model: str, kind: str) -> bool:
        try:
            _resolve(providers, provider_name, model, kind)
            return True
        except VaneError:
            return False

    return {
        "providers": len(providers),
        "chatModel": found(m["chat_provider"], m["chat_model"], "chatModels"),
        "embedModel": found(m["embed_provider"], m["embed_model"], "embeddingModels"),
        "chat": {"provider": m["chat_provider"], "model": m["chat_model"]},
        "embed": {"provider": m["embed_provider"], "model": m["embed_model"]},
        "list": [
            {
                "name": p.get("name", ""),
                "chatModels": [x.get("name", "") for x in p.get("chatModels", [])],
                "embeddingModels": [x.get("name", "") for x in p.get("embeddingModels", [])],
            }
            for p in providers
        ],
    }
