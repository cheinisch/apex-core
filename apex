#!/usr/bin/env python3
"""Apex-CLI: eine Oberfläche für den ganzen Docker-Compose-Stack, die Tools (Wetter,
Geocoding) und einen Terminal-Chat gegen Ollama – mit denselben Werkzeugen, die auch
der Dashboard-Chat per Function Calling nutzt (siehe dashboard/src/lib/tools.ts).

Nur Python-Standardbibliothek, kein extra Setup nötig: einfach `./apex <befehl>`.
"""

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
API_URL = os.environ.get("APEX_API_URL", f"http://localhost:{os.environ.get('CORE_PORT', '8090')}").rstrip("/")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "").rstrip("/")
DEFAULT_MODEL = os.environ.get("APEX_MODEL", "")

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_weather",
            "description": "Aktuelles Wetter (Temperatur, kurze Beschreibung) für einen Ort oder eine Adresse abfragen.",
            "parameters": {
                "type": "object",
                "properties": {
                    "place": {"type": "string", "description": 'Ortsname oder Adresse, z. B. "Geisenheim" oder "Berlin, Alexanderplatz"'},
                },
                "required": ["place"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "geocode_address",
            "description": "Adresse oder Ortsname in geografische Koordinaten (Breiten-/Längengrad) übersetzen.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "Adresse oder Ortsname"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_warnings",
            "description": (
                "Aktuelle Wetterwarnungen (DWD) und Bevölkerungsschutz-Warnungen (MoWaS/KATWARN/BIWAPP/"
                "Hochwasser) für einen Ort abfragen. Leere Liste, wenn keine Warnungen aktiv sind."
            ),
            "parameters": {
                "type": "object",
                "properties": {"place": {"type": "string", "description": 'Ortsname oder Adresse, z. B. "Geisenheim"'}},
                "required": ["place"],
            },
        },
    },
]


# --- Docker Compose ----------------------------------------------------------------

def compose(*args: str) -> int:
    return subprocess.run(["docker", "compose", *args], cwd=ROOT).returncode


def cmd_up(args):
    sys.exit(compose("up", "-d", *(["--build"] if args.build else [])))


def cmd_down(_args):
    sys.exit(compose("down"))


def cmd_restart(args):
    sys.exit(compose("restart", args.dienst))


def cmd_ps(_args):
    sys.exit(compose("ps"))


def cmd_logs(args):
    cmd = ["logs"] + ([] if args.no_follow else ["-f"]) + ([args.dienst] if args.dienst else [])
    sys.exit(compose(*cmd))


def cmd_shell(args):
    sys.exit(compose("exec", args.dienst, args.cmd))


# --- Tools (über den Core, wie das Dashboard auch) ----------------------------------

def api_get(path: str) -> dict:
    try:
        with urllib.request.urlopen(f"{API_URL}{path}", timeout=10) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        try:
            detail = json.loads(body).get("error", body)
        except json.JSONDecodeError:
            detail = body
        raise RuntimeError(f"{e.code}: {detail}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"Core nicht erreichbar ({API_URL}): {e.reason}") from e


def api_post(path: str, body: dict) -> dict:
    data = json.dumps(body).encode()
    req = urllib.request.Request(f"{API_URL}{path}", data=data, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.load(r)
    except urllib.error.URLError as e:
        raise RuntimeError(f"Core nicht erreichbar ({API_URL}): {e}") from e


def run_tool(name: str, args: dict) -> str:
    try:
        if name == "get_weather":
            place = str(args.get("place", "")).strip()
            if not place:
                return json.dumps({"error": "kein Ort angegeben"})
            geo = api_get(f"/geocode?q={urllib.parse.quote(place)}")
            w = api_get(f"/weather?lat={geo['lat']}&lon={geo['lon']}")
            return json.dumps({"place": geo["displayName"], "tempC": w["tempC"], "summary": w["summary"]})
        if name == "geocode_address":
            query = str(args.get("query", "")).strip()
            if not query:
                return json.dumps({"error": "keine Adresse angegeben"})
            return json.dumps(api_get(f"/geocode?q={urllib.parse.quote(query)}"))
        if name == "check_warnings":
            place = str(args.get("place", "")).strip()
            if not place:
                return json.dumps({"error": "kein Ort angegeben"})
            geo = api_get(f"/geocode?q={urllib.parse.quote(place)}")
            w = api_get(f"/warnings?lat={geo['lat']}&lon={geo['lon']}")
            return json.dumps({"place": geo["displayName"], **w})
        return json.dumps({"error": f'unbekanntes Werkzeug "{name}"'})
    except RuntimeError as e:
        return json.dumps({"error": str(e)})


def cmd_weather(args):
    ort = " ".join(args.ort)
    try:
        geo = api_get(f"/geocode?q={urllib.parse.quote(ort)}")
        w = api_get(f"/weather?lat={geo['lat']}&lon={geo['lon']}")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    print(f"{geo['displayName']}: {w['tempC']:.1f}°C, {w['summary']}")


def cmd_geocode(args):
    adresse = " ".join(args.adresse)
    try:
        r = api_get(f"/geocode?q={urllib.parse.quote(adresse)}")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    print(f"{r['displayName']} -> {r['lat']}, {r['lon']}")


def cmd_warnings(args):
    ort = " ".join(args.ort)
    try:
        geo = api_get(f"/geocode?q={urllib.parse.quote(ort)}")
        w = api_get(f"/warnings?lat={geo['lat']}&lon={geo['lon']}")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)

    dwd, bund = w.get("dwd", []), w.get("bund", [])
    if not dwd and not bund:
        print(f"{geo['displayName']}: keine aktiven Warnungen.")
        return
    print(f"{geo['displayName']}:")
    for a in dwd:
        print(f"  [DWD/{a['severity']}] {a['headline']}")
    for b in bund:
        print(f"  [{b['provider']}/{b['severity']}] {b['headline']}")


# --- Chat gegen Ollama, mit denselben Werkzeugen wie im Dashboard-Chat --------------

def ollama_chat_stream(model, messages, tools, on_token):
    body = {"model": model, "messages": messages, "stream": True}
    if tools:
        body["tools"] = tools
    req = urllib.request.Request(
        f"{OLLAMA_URL}/api/chat",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    tool_calls = None
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            for raw in r:
                line = raw.decode().strip()
                if not line:
                    continue
                msg = json.loads(line)
                if msg.get("error"):
                    raise RuntimeError(msg["error"])
                m = msg.get("message", {})
                if m.get("content"):
                    on_token(m["content"])
                if m.get("tool_calls"):
                    tool_calls = m["tool_calls"]
    except urllib.error.HTTPError as e:
        body_txt = e.read().decode(errors="replace")
        raise RuntimeError(f"Ollama-Fehler {e.code}: {body_txt[:200]}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"Ollama nicht erreichbar ({OLLAMA_URL}): {e.reason}") from e
    return {"tool_calls": tool_calls}


def cmd_chat(args):
    if not OLLAMA_URL:
        print("OLLAMA_URL ist nicht gesetzt, z. B.: export OLLAMA_URL=http://localhost:11434", file=sys.stderr)
        sys.exit(1)
    model = args.model or DEFAULT_MODEL
    if not model:
        print("Kein Modell: --model <name> angeben oder APEX_MODEL setzen.", file=sys.stderr)
        sys.exit(1)

    conv_id = None
    if not args.no_history:
        try:
            conv = api_post("/conversations", {})
            conv_id = conv.get("id")
        except RuntimeError:
            pass  # Core nicht erreichbar – Chat funktioniert trotzdem, nur ohne Verlauf

    messages: list = []
    use_tools = not args.no_tools
    print(f"Apex-Chat ({model}){'· ohne Werkzeuge' if args.no_tools else ''} – Strg+C zum Beenden.")
    while True:
        try:
            text = input("Du> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not text:
            continue
        messages.append({"role": "user", "content": text})
        if conv_id:
            try:
                api_post(f"/conversations/{conv_id}/messages", {"role": "user", "content": text})
            except RuntimeError:
                pass

        print("Apex> ", end="", flush=True)
        full = ""
        try:
            for _round in range(4):
                round_text = ""

                def on_token(tok):
                    nonlocal round_text, full
                    round_text += tok
                    full += tok
                    print(tok, end="", flush=True)

                try:
                    result = ollama_chat_stream(model, messages, TOOLS if use_tools else None, on_token)
                except RuntimeError as e:
                    if use_tools and "tool" in str(e).lower():
                        use_tools = False
                        continue  # dieselbe Runde ohne Werkzeuge wiederholen
                    raise
                if not result["tool_calls"]:
                    break
                names = ", ".join(c["function"]["name"] for c in result["tool_calls"])
                print(f"\n  🔧 {names}")
                tool_msgs = [
                    {"role": "tool", "content": run_tool(c["function"]["name"], c["function"]["arguments"])}
                    for c in result["tool_calls"]
                ]
                messages.append({"role": "assistant", "content": round_text, "tool_calls": result["tool_calls"]})
                messages.extend(tool_msgs)
                print("Apex> ", end="", flush=True)
            else:
                print("\n(zu viele Werkzeugaufrufe in Folge – abgebrochen)")
        except RuntimeError as e:
            print(f"\nFehler: {e}", file=sys.stderr)
            messages.pop()  # letzte Nutzerfrage nicht als beantwortet behandeln
            continue
        print()
        if full:
            messages.append({"role": "assistant", "content": full})
            if conv_id:
                try:
                    api_post(f"/conversations/{conv_id}/messages", {"role": "assistant", "content": full, "model": model})
                except RuntimeError:
                    pass


# --- CLI -----------------------------------------------------------------------------

def main():
    p = argparse.ArgumentParser(prog="apex", description="Apex-CLI: Docker-Compose-Stack, Tools und Chat.")
    sub = p.add_subparsers(dest="befehl", required=True)

    s = sub.add_parser("up", help="Stack starten (docker compose up -d)")
    s.add_argument("--build", action="store_true", help="vorher lokal bauen")
    s.set_defaults(func=cmd_up)

    s = sub.add_parser("down", help="Stack stoppen")
    s.set_defaults(func=cmd_down)

    s = sub.add_parser("restart", help="einen Dienst neu starten")
    s.add_argument("dienst", choices=["dashboard", "apex-core", "apex-tools"])
    s.set_defaults(func=cmd_restart)

    s = sub.add_parser("ps", help="laufende Dienste anzeigen")
    s.set_defaults(func=cmd_ps)

    s = sub.add_parser("logs", help="Logs anzeigen")
    s.add_argument("dienst", nargs="?", choices=["dashboard", "apex-core", "apex-tools"])
    s.add_argument("--no-follow", action="store_true")
    s.set_defaults(func=cmd_logs)

    s = sub.add_parser("shell", help="Shell in einem Dienst öffnen")
    s.add_argument("dienst", choices=["dashboard", "apex-core", "apex-tools"])
    s.add_argument("--cmd", default="sh")
    s.set_defaults(func=cmd_shell)

    s = sub.add_parser("weather", help="Wetter für einen Ort abfragen")
    s.add_argument("ort", nargs="+")
    s.set_defaults(func=cmd_weather)

    s = sub.add_parser("geocode", help="Adresse in Koordinaten übersetzen")
    s.add_argument("adresse", nargs="+")
    s.set_defaults(func=cmd_geocode)

    s = sub.add_parser("warnings", help="Wetter- und Bevölkerungsschutz-Warnungen für einen Ort abfragen")
    s.add_argument("ort", nargs="+")
    s.set_defaults(func=cmd_warnings)

    s = sub.add_parser("chat", help="Terminal-Chat gegen Ollama (mit Werkzeugen)")
    s.add_argument("--model", help="überschreibt APEX_MODEL")
    s.add_argument("--no-tools", action="store_true", help="Function Calling deaktivieren")
    s.add_argument("--no-history", action="store_true", help="nicht im Core speichern")
    s.set_defaults(func=cmd_chat)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
