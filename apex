#!/usr/bin/env python3
"""Apex-CLI: eine Oberfläche für den ganzen Docker-Compose-Stack, für Werkzeuge (Wetter, Geocoding,
Warnungen) und einen Terminal-Chat. Alles läuft über den Apex-Core – auch Ollama und die Werkzeuge
im Chat. Die CLI spricht Ollama nicht mehr direkt an.

Nur Python-Standardbibliothek, kein extra Setup nötig: einfach `./apex <befehl>`.
"""

import argparse
import getpass
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime

ROOT = os.path.dirname(os.path.realpath(__file__))  # realpath: `apex` ist meist ein Link ins Repo
TOKEN_FILE = os.path.expanduser("~/.apex/token")
API_URL = os.environ.get("APEX_API_URL", f"http://localhost:{os.environ.get('CORE_PORT', '8090')}").rstrip("/")
DEFAULT_MODEL = os.environ.get("APEX_MODEL", "")

# --- Dienste: Docker Compose oder (nach `install.sh --native`) systemd --------------

NATIVE = os.path.exists(os.path.expanduser("~/.config/systemd/user/apex-core.service"))
UNITS = {"core": "apex-core", "apex-core": "apex-core", "tools": "apex-tools", "apex-tools": "apex-tools",
         "dashboard": "apex-web"}
ALL_UNITS = ["apex-tools", "apex-core", "apex-web"]
if NATIVE:  # fehlt z. B. nach `su`; ohne die Variable findet systemctl --user den Benutzerdienst nicht
    os.environ.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")


def compose(*args: str) -> int:
    return subprocess.run(["docker", "compose", *args], cwd=ROOT).returncode


def systemctl(action: str, dienst: str | None = None) -> int:
    units = [UNITS[dienst]] if dienst else ALL_UNITS
    return subprocess.run(["systemctl", "--user", action, *units]).returncode


def cmd_up(args):
    if NATIVE:
        if args.build:
            sys.exit(subprocess.run([os.path.join(ROOT, "install.sh"), "--native"]).returncode)
        sys.exit(systemctl("start"))
    sys.exit(compose("up", "-d", *(["--build"] if args.build else [])))


def service(name: str) -> str:
    """Kurzname (`core`, `tools`, `dashboard`) oder voller Compose-Name."""
    return f"apex-{name}" if name in ("core", "tools") else name


def cmd_start(args):
    if NATIVE:
        sys.exit(systemctl("start", args.dienst))
    sys.exit(compose("up", "-d", *([args.dienst] if args.dienst else [])))


def cmd_stop(args):
    if NATIVE:
        sys.exit(systemctl("stop", args.dienst))
    sys.exit(compose("stop", *([args.dienst] if args.dienst else [])))


def cmd_down(_args):
    sys.exit(systemctl("stop") if NATIVE else compose("down"))


def cmd_restart(args):
    if NATIVE:
        sys.exit(systemctl("restart", args.dienst))
    sys.exit(compose("restart", *([args.dienst] if args.dienst else [])))


def cmd_ps(_args):
    if NATIVE:
        sys.exit(subprocess.run(["systemctl", "--user", "status", "--no-pager", *ALL_UNITS]).returncode)
    sys.exit(compose("ps"))


def cmd_logs(args):
    if NATIVE:
        names = [UNITS[args.dienst]] if args.dienst else ALL_UNITS
        cmd = ["journalctl", "--user", "-n", "100"] + ([] if args.no_follow else ["-f"])
        for name in names:
            cmd += ["-u", name]
        sys.exit(subprocess.run(cmd).returncode)
    cmd = ["logs"] + ([] if args.no_follow else ["-f"]) + ([args.dienst] if args.dienst else [])
    sys.exit(compose(*cmd))


def cmd_shell(args):
    if NATIVE:
        sys.exit("`apex shell` gibt es nur mit Docker. Programme: ~/.apex/app, Daten: ~/.apex/data")
    sys.exit(compose("exec", args.dienst, args.cmd))


def cmd_update(_args):
    code = subprocess.run(["git", "pull", "--ff-only"], cwd=ROOT).returncode
    if code:
        sys.exit(code)
    if NATIVE:
        sys.exit(subprocess.run([os.path.join(ROOT, "install.sh"), "--native"]).returncode)
    sys.exit(compose("up", "-d", "--build"))


# --- Anmeldung -------------------------------------------------------------------

def cmd_login(_args):
    """Meldet die CLI am Core an und legt nur das Sitzungs-Token ab, nie das Passwort."""
    user = input("Benutzername: ").strip()
    data = json.dumps({"username": user, "password": getpass.getpass("Passwort: ")}).encode()
    req = urllib.request.Request(f"{API_URL}/auth/login", data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            cookie = r.headers.get("Set-Cookie", "")
    except urllib.error.HTTPError as e:
        sys.exit(f"Fehler: {_error_detail(e)}")
    except urllib.error.URLError as e:
        sys.exit(f"Core nicht erreichbar ({API_URL}): {e.reason}")
    name, _, value = cookie.split(";")[0].partition("=")
    if name != "apex_session" or not value:
        sys.exit("Fehler: Der Core hat keine Sitzung geliefert.")
    os.makedirs(os.path.dirname(TOKEN_FILE), mode=0o700, exist_ok=True)
    with os.fdopen(os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(urllib.parse.unquote(value))
    print("Angemeldet.")


# --- Tools (über den Core, wie das Dashboard auch) ----------------------------------

def _auth(headers: dict | None = None) -> dict:
    """Header mit dem Anmelde-Token aus APEX_TOKEN oder von `apex login`."""
    h = dict(headers or {})
    token = os.environ.get("APEX_TOKEN", "").strip()
    if not token:
        try:
            with open(TOKEN_FILE, encoding="utf-8") as f:
                token = f.read().strip()
        except OSError:
            pass
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def api_get(path: str) -> dict:
    try:
        req = urllib.request.Request(f"{API_URL}{path}", headers=_auth())
        with urllib.request.urlopen(req, timeout=10) as r:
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


def _error_detail(e: urllib.error.HTTPError) -> str:
    body = e.read().decode(errors="replace")
    try:
        return json.loads(body).get("error", body)
    except (json.JSONDecodeError, AttributeError):
        return body


def api_post(path: str, body: dict, timeout: int = 10) -> dict:
    data = json.dumps(body).encode()
    req = urllib.request.Request(f"{API_URL}{path}", data=data, headers=_auth({"Content-Type": "application/json"}), method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{e.code}: {_error_detail(e)}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"Core nicht erreichbar ({API_URL}): {e.reason}") from e


def api_delete(path: str) -> None:
    req = urllib.request.Request(f"{API_URL}{path}", headers=_auth(), method="DELETE")
    try:
        with urllib.request.urlopen(req, timeout=10):
            pass
    except urllib.error.URLError as e:
        raise RuntimeError(f"Core nicht erreichbar ({API_URL}): {e}") from e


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


# --- Chat über den Core (Modell und Werkzeuge laufen dort) ---------------------------

def stream_chat(conv_id: str, on_event) -> None:
    """Liest den SSE-Stream einer Antwort (`/chat/:id/stream`) bis `done`."""
    with urllib.request.urlopen(urllib.request.Request(f"{API_URL}/chat/{conv_id}/stream", headers=_auth()), timeout=600) as r:
        name, data = "message", ""
        for raw in r:
            line = raw.decode().rstrip("\r\n")
            if line.startswith("event: "):
                name = line[7:]
            elif line.startswith("data: "):
                data += line[6:]
            elif line == "":
                if data:
                    on_event(name, json.loads(data))
                    if name == "done":
                        return
                name, data = "message", ""


ASSISTANT = "Apex"  # wird beim Chat-Start aus den Einstellungen gelesen


def assistant_name() -> str:
    try:
        return str(api_get("/settings").get("assistantName") or "").strip() or "Apex"
    except RuntimeError:
        return "Apex"


def on_chat_event(name: str, data: dict) -> None:
    if name in ("snapshot", "token"):
        print(data.get("text", ""), end="", flush=True)
    elif name == "tool":
        print(f"\n  🔧 {data.get('names', '')}")
        print(f"{ASSISTANT}> ", end="", flush=True)
    elif name == "notice":
        print(f"\n  ℹ {data.get('message', '')}")
        print(f"{ASSISTANT}> ", end="", flush=True)
    elif name == "error":
        print(f"\nFehler: {data.get('message', '')}", file=sys.stderr)
    elif name == "done":
        print()


def cmd_chat(args):
    global ASSISTANT
    ASSISTANT = assistant_name()
    body = {}
    model = args.model or DEFAULT_MODEL  # ohne Angabe: Modell aus den Einstellungen des Cores
    if model:
        body["model"] = model
    if args.no_tools:
        body["tools"] = False
    try:
        conv_id = api_post("/conversations", {})["id"]
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)

    print(f"{ASSISTANT}-Chat über den Core{' · ohne Werkzeuge' if args.no_tools else ''} – Strg+C zum Beenden.")
    try:
        while True:
            try:
                text = input("Du> ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
                break
            if not text:
                continue
            try:
                api_post(f"/chat/{conv_id}", {"text": text, **body})
            except RuntimeError as e:
                print(f"Fehler: {e}", file=sys.stderr)
                continue
            print(f"{ASSISTANT}> ", end="", flush=True)
            try:
                stream_chat(conv_id, on_chat_event)
            except KeyboardInterrupt:
                api_post(f"/chat/{conv_id}/stop", {})
                print("\n(abgebrochen – der bisherige Text ist gespeichert)")
            except (urllib.error.URLError, RuntimeError) as e:
                print(f"\nFehler: {e}", file=sys.stderr)
    finally:
        if args.no_history:
            try:
                api_delete(f"/conversations/{conv_id}")
            except RuntimeError:
                pass


def cmd_tool(args):
    try:
        payload = json.loads(args.json) if args.json else {}
    except json.JSONDecodeError as e:
        print(f"Ungültiges JSON: {e}", file=sys.stderr)
        sys.exit(1)
    try:
        result = api_post(f"/tools/{urllib.parse.quote(args.name)}", payload)
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    print(json.dumps(result, ensure_ascii=False, indent=2))


def _print_supervisor(result: dict) -> None:
    print(result.get("answer", "").strip() or "(keine Antwort)")
    steps = result.get("steps") or []
    ran = ", ".join(f"{s['agent']}{'' if s.get('ok') else ' (Fehler: ' + str(s.get('error')) + ')'}" for s in steps)
    skipped = ", ".join(f"{s['agent']} ({s['reason']})" for s in result.get("skipped") or [])
    print(f"\n[Supervisor] gelaufen: {ran or '-'}" + (f" | übersprungen: {skipped}" if skipped else ""), file=sys.stderr)
    d = result.get("delivery")
    if d:
        tg = {"sent": "Telegram gesendet", "failed": "Telegram fehlgeschlagen", "skipped": "Telegram nicht verbunden"}.get(d.get("telegram"), "")
        print(f"[Zustellung] Kanäle: {', '.join(d.get('channels') or [])}" + (f" | {tg}" if tg else "") + (" | Rückfall auf Web" if d.get("fallback") else ""), file=sys.stderr)


def _supervisor_call(path: str, body: dict) -> None:
    print("Supervisor arbeitet … (das kann etwas dauern)", file=sys.stderr)
    try:
        _print_supervisor(api_post(path, body, timeout=1230))  # etwas länger als die Wartezeit des Cores (20 Minuten)
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)


def cmd_briefing(args):
    _supervisor_call("/agents/briefing", {"deliver": True} if args.senden else {})


def _agent_call(path: str, body: dict, label: str) -> dict:
    print(f"{label} arbeitet …", file=sys.stderr)
    try:
        return api_post(path, body, timeout=620)
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)


def cmd_ops(args):
    r = _agent_call("/agents/ops", {"question": " ".join(args.frage)}, "OPS")
    print(r.get("answer", "").strip() or "(keine Antwort)")
    for a in r.get("actions") or []:
        print(f"[{'ok' if a.get('ok') else 'abgelehnt'}] {a.get('detail')}", file=sys.stderr)


def cmd_price(args):
    r = _agent_call("/agents/price", {"question": " ".join(args.auftrag)}, "Preis-Agent")
    print(r.get("answer", "").strip() or "(keine Antwort)")
    for a in r.get("actions") or []:
        print(f"[{'ok' if a.get('ok') else 'abgelehnt'}] {a.get('detail')}", file=sys.stderr)


def cmd_news(args):
    """Ohne Auftrag: neueste Meldungen der aktiven Feeds (ohne Modell). Mit Auftrag: News-Agent (kann Artikel öffnen)."""
    if args.auftrag:
        r = _agent_call("/agents/news", {"query": " ".join(args.auftrag)}, "News-Agent")
        print(r.get("answer", "").strip() or "(keine Antwort)")
        return
    items = api_get("/news?limit=10").get("items") or []
    if not items:
        print("Keine Meldungen. Feeds unter Einstellungen → Nachrichten einrichten (`./apex feeds` zeigt sie).")
    for i in items:
        print(f"{(i.get('published') or '')[:16].replace('T', ' ')}  {i['source']}: {i['title']}\n    {i['link']}")


def cmd_feeds(_args):
    feeds = api_get("/news/feeds")
    if not feeds:
        print("Keine Feeds eingerichtet.")
    for f in feeds:
        print(f"{f['id']}  {f['name'][:30]:30}  {f['url']}{'' if f['active'] else '  [aus]'}")


def cmd_article(args):
    """Artikel komplett öffnen (ohne Modell)."""
    from urllib.parse import quote

    a = api_get(f"/news/article?url={quote(args.url, safe='')}")
    print(f"{a['title']}\n{a['url']}" + (f"\n{a['byline']}" if a.get("byline") else "") + "\n")
    print(a["text"] + ("\n\n[gekürzt]" if a.get("truncated") else ""))


def _money(value, currency="EUR") -> str:
    return "-" if value is None else f"{value:.2f} {currency}".replace(".", ",")


def cmd_prices(args):
    """Beobachtete Artikel; mit ID zusätzlich der Preisverlauf."""
    if args.id:
        d = api_get(f"/prices/{args.id}")
        print(f"{d['name']} ({d.get('shop') or '-'})  aktuell {_money(d['lastPrice'], d['currency'])}  niedrigster {_money(d['minPrice'], d['currency'])}  höchster {_money(d['maxPrice'], d['currency'])}")
        for p in d.get("history") or []:
            print(f"  {p['at'][:16].replace('T', ' ')}  {_money(p['price'], d['currency'])}")
        return
    items = api_get("/prices")
    if not items:
        print("Nichts beobachtet. Mit `./apex watch <url>` oder `./apex price beobachte …` anfangen.")
    for i in items:
        flag = "" if i["active"] else " [pausiert]"
        err = f"  Fehler: {i['lastError']}" if i.get("lastError") else ""
        print(f"{i['id']}  {i['name'][:40]:40}  {_money(i['lastPrice'], i['currency']):>12}  Ziel {_money(i['targetPrice'], i['currency'])}{flag}{err}")


def cmd_watch(args):
    body: dict = {"url": args.url}
    if args.ziel is not None:
        body["targetPrice"] = args.ziel
    if args.stunden is not None:
        body["intervalHours"] = args.stunden
    try:
        i = api_post("/prices", body, timeout=60)
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    print(f"Beobachte „{i['name']}“ ({_money(i['lastPrice'], i['currency'])}), ID {i['id']}")


def cmd_comm(args):
    r = _agent_call("/agents/comm", {"request": " ".join(args.auftrag)}, "Comm")
    print(r.get("answer", "").strip() or "(keine Antwort)")
    for d in r.get("delivered") or []:
        tg = {"sent": "Telegram gesendet", "failed": "Telegram fehlgeschlagen", "skipped": "Telegram nicht verbunden"}.get(d.get("telegram"), "")
        print(f"[zugestellt] {d.get('title')} → {', '.join(d.get('channels') or [])}" + (f" | {tg}" if tg else "") + (" | Rückfall auf Web" if d.get("fallback") else ""), file=sys.stderr)


def cmd_channels(_args):
    try:
        c = api_get("/comm/channels")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    tg, web, app = c["telegram"], c["web"], c["app"]
    print(f"Telegram: {'verbunden (' + str(tg.get('bot')) + ')' if tg['connected'] else 'nicht verbunden'}")
    print(f"Web:      {web['sessions']} Sitzung(en)")
    print(f"App:      {'verbunden, zuletzt ' + str(app.get('lastSeen')) if app['connected'] else 'keine Sitzung'}")


def cmd_supervisor(args):
    body: dict = {"goal": " ".join(args.ziel)}
    if args.agents:
        body["agents"] = [a.strip() for a in args.agents.split(",") if a.strip()]
    _supervisor_call("/agents/supervisor", body)


def _local_time(iso: str | None, with_date: bool = True) -> str:
    """ISO-Zeitpunkt als Ortszeit des Rechners („Fr 28.11. 18:30“); `—` ohne Angabe."""
    if not iso:
        return "—"
    try:
        d = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone()
    except ValueError:
        return iso
    days = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
    return f"{days[d.weekday()]} {d:%d.%m. %H:%M}" if with_date else f"{d:%H:%M}"


def _print_planner_tasks(alle: bool) -> int:
    """Aufgaben aus dem Planer (`GET /tasks`); gibt die Zahl der gezeigten Aufgaben zurück."""
    tasks = api_get("/tasks")
    shown = [t for t in tasks if alle or not t["done"]]
    now = datetime.now().astimezone()
    for t in shown:
        mark = "x" if t["done"] else " "
        late = ""
        if t.get("due") and not t["done"]:
            try:
                if datetime.fromisoformat(t["due"].replace("Z", "+00:00")) < now:
                    late = "  (überfällig)"
            except ValueError:
                pass
        origin = "  [Agent]" if t.get("source") == "agent" else ""
        print(f"[{mark}] {_local_time(t.get('due')):<16} {t['title']}{late}{origin}   {t['id']}")
    return len(shown)


def _print_nextcloud_tasks(agenda: dict) -> int:
    """Offene Nextcloud-Aufgaben (VTODO) aus `GET /agenda`; gibt die Zahl der gezeigten Aufgaben zurück."""
    now = datetime.now().astimezone()
    tasks = agenda.get("tasks") or []
    for t in tasks:
        late = ""
        if t.get("due"):
            try:
                if datetime.fromisoformat(t["due"].replace("Z", "+00:00")) < now:
                    late = "  (überfällig)"
            except ValueError:
                pass
        print(f"[ ] {_local_time(t.get('due')):<16} {t['title']}{late}  [{t['calendar']}]")
    return len(tasks)


def cmd_tasks(args):
    """Offene Aufgaben: Planer (wie im Dashboard) und Nextcloud (VTODO, nur freigegebene Listen)."""
    try:
        print("Planer:")
        n = _print_planner_tasks(args.alle)
        if n == 0:
            print("  keine" if args.alle else "  keine offenen Aufgaben")
        agenda = api_get("/agenda")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    print("\nNextcloud:")
    if not agenda["configured"]:
        print("  nicht verbunden")
    elif agenda.get("tasksError"):
        print(f"  nicht verfügbar ({agenda['tasksError']})")
    elif not _print_nextcloud_tasks(agenda):
        print("  keine offenen Aufgaben")


def cmd_agenda(_args):
    """Was die Agenda-Kachel zeigt: heutige Nextcloud-Termine, offene Nextcloud-Aufgaben und offene Planer-Aufgaben."""
    try:
        agenda = api_get("/agenda")
        planner_tasks = api_get("/tasks")
    except RuntimeError as e:
        print(f"Fehler: {e}", file=sys.stderr)
        sys.exit(1)
    if not agenda["configured"]:
        print("Nextcloud: nicht verbunden")
    elif agenda.get("eventsError"):
        print(f"Termine: nicht verfügbar ({agenda['eventsError']})")
    elif not agenda["events"]:
        print("Termine heute: keine")
    else:
        print("Termine heute:")
        for e in agenda["events"]:
            when = "ganztägig" if e["allDay"] else _local_time(e["start"], with_date=False)
            where = f"  ({e['location']})" if e.get("location") else ""
            print(f"  {when:<10} {e['title']}{where}  [{e['calendar']}]")
    print("\nAufgaben:")
    if agenda["configured"] and agenda.get("tasksError"):
        print(f"  Nextcloud nicht verfügbar ({agenda['tasksError']})")
    count = _print_nextcloud_tasks(agenda)
    open_planner = [t for t in planner_tasks if not t["done"]]
    if open_planner:
        count += _print_planner_tasks(False)
    if not count:
        print("  keine offenen Aufgaben")


# --- CLI -----------------------------------------------------------------------------

def main():
    p = argparse.ArgumentParser(prog="apex", description="Apex-CLI: Docker-Compose-Stack, Tools und Chat.")
    sub = p.add_subparsers(dest="befehl")

    s = sub.add_parser("update", help="neuesten Stand holen, neu bauen und starten")
    s.set_defaults(func=cmd_update)

    s = sub.add_parser("login", help="am Core anmelden (für Chat und Abfragen)")
    s.set_defaults(func=cmd_login)

    s = sub.add_parser("up", help="Stack starten (docker compose up -d)")
    s.add_argument("--build", action="store_true", help="vorher lokal bauen")
    s.set_defaults(func=cmd_up)

    s = sub.add_parser("down", help="Stack stoppen")
    s.set_defaults(func=cmd_down)

    s = sub.add_parser("start", help="Dienste starten (alle oder einer)")
    s.add_argument("dienst", nargs="?", type=service, help="core, tools oder dashboard")
    s.set_defaults(func=cmd_start)

    s = sub.add_parser("stop", help="Dienste anhalten (alle oder einer)")
    s.add_argument("dienst", nargs="?", type=service, help="core, tools oder dashboard")
    s.set_defaults(func=cmd_stop)

    s = sub.add_parser("restart", help="Dienste neu starten (alle oder einer)")
    s.add_argument("dienst", nargs="?", type=service, help="core, tools oder dashboard")
    s.set_defaults(func=cmd_restart)

    s = sub.add_parser("ps", aliases=["status"], help="Stand der Dienste anzeigen")
    s.set_defaults(func=cmd_ps)

    s = sub.add_parser("logs", help="Logs anzeigen")
    s.add_argument("dienst", type=service, nargs="?", choices=["dashboard", "apex-core", "apex-tools"])
    s.add_argument("--no-follow", action="store_true")
    s.set_defaults(func=cmd_logs)

    s = sub.add_parser("shell", help="Shell in einem Dienst öffnen")
    s.add_argument("dienst", type=service, choices=["dashboard", "apex-core", "apex-tools"])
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

    s = sub.add_parser("chat", help="Terminal-Chat über den Core (mit Werkzeugen)")
    s.add_argument("--model", help="überschreibt APEX_MODEL und das Modell aus den Einstellungen")
    s.add_argument("--no-tools", action="store_true", help="Function Calling deaktivieren")
    s.add_argument("--no-history", action="store_true", help="Unterhaltung nach dem Beenden wieder löschen")
    s.set_defaults(func=cmd_chat)

    s = sub.add_parser("tool", help="ein Chat-Werkzeug direkt über den Core ausführen (zum Testen)")
    s.add_argument("name", help="z. B. get_weather, geocode_address, check_warnings")
    s.add_argument("json", nargs="?", help='Argumente als JSON, z. B. \'{"place": "Geisenheim"}\'')
    s.set_defaults(func=cmd_tool)

    s = sub.add_parser("briefing", help="Morning Briefing: Supervisor holt Warnungen, Termine, Aufgaben, Projekte, Post, Wetter, Nachrichten")
    s.add_argument("--senden", action="store_true", help="Ergebnis zusätzlich über die Kommunikation zustellen (Telegram, Web, App)")
    s.set_defaults(func=cmd_briefing)

    s = sub.add_parser("ops", help="OPS, den Projektmanager, fragen oder beauftragen")
    s.add_argument("frage", nargs="+", help="z. B. welche Projekte stocken?")
    s.set_defaults(func=cmd_ops)

    s = sub.add_parser("news", help="Meldungen der Feeds anzeigen (ohne Auftrag, ohne Modell) oder den News-Agenten beauftragen")
    s.add_argument("auftrag", nargs="*", help="z. B. lies den ersten Artikel zu Proxmox und fass ihn zusammen")
    s.set_defaults(func=cmd_news)

    s = sub.add_parser("feeds", help="eingerichtete Nachrichten-Feeds anzeigen (ohne Modell)")
    s.set_defaults(func=cmd_feeds)

    s = sub.add_parser("article", help="einen Artikel komplett öffnen und den Text ausgeben (ohne Modell)")
    s.add_argument("url", help="Adresse des Artikels")
    s.set_defaults(func=cmd_article)

    s = sub.add_parser("price", help="Preis-Agent: Preise suchen, Artikel beobachten lassen, Verlauf erfragen")
    s.add_argument("auftrag", nargs="+", help="z. B. such die Sony WH-1000XM5 und beobachte das günstigste Angebot, Ziel 250 €")
    s.set_defaults(func=cmd_price)

    s = sub.add_parser("prices", help="beobachtete Artikel anzeigen; mit ID auch den Preisverlauf (ohne Modell)")
    s.add_argument("id", nargs="?", help="ID eines Artikels")
    s.set_defaults(func=cmd_prices)

    s = sub.add_parser("watch", help="Artikel per Adresse beobachten (ohne Modell)")
    s.add_argument("url", help="Adresse der Produktseite")
    s.add_argument("--ziel", type=float, help="Zielpreis: Meldung, wenn er erreicht wird")
    s.add_argument("--stunden", type=float, help="Prüfintervall in Stunden (Standard 6, mindestens 0,25)")
    s.set_defaults(func=cmd_watch)

    s = sub.add_parser("comm", help="Comm, den Kommunikations-Agenten, beauftragen (Meldung verschicken, Kanäle abfragen)")
    s.add_argument("auftrag", nargs="+", help="z. B. schick mir aufs Handy: Backup ist durch")
    s.set_defaults(func=cmd_comm)

    s = sub.add_parser("channels", help="Stand der Kanäle anzeigen (Telegram, Web, App), ohne Modell")
    s.set_defaults(func=cmd_channels)

    s = sub.add_parser("tasks", help="Aufgaben aus dem Planer anzeigen (offene zuerst), ohne Modell")
    s.add_argument("--alle", action="store_true", help="auch erledigte Aufgaben zeigen")
    s.set_defaults(func=cmd_tasks)

    s = sub.add_parser("agenda", help="heutige Nextcloud-Termine und offene Aufgaben anzeigen, ohne Modell")
    s.set_defaults(func=cmd_agenda)

    s = sub.add_parser("supervisor", help="Supervisor mit einem Ziel beauftragen; er startet die nötigen Agenten selbst")
    s.add_argument("ziel", nargs="+", help="z. B. was steht heute an und brauche ich eine Jacke?")
    s.add_argument("--agents", help="feste Arbeiter statt Planung, kommagetrennt (z. B. calendar,weather)")
    s.set_defaults(func=cmd_supervisor)

    args = p.parse_args(sys.argv[1:] or ["chat"])  # nur `apex` öffnet den Chat
    args.func(args)


if __name__ == "__main__":
    main()
