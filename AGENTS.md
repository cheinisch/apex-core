# AGENTS.md

Anleitung für KI-Agenten (Claude Code, Codex, Copilot u. a.), die in diesem Repository arbeiten.

## Projekt

**Apex** ist ein Agentic OS: ein selbst gehosteter Kern (`apex-core`), der mehrere spezialisierte Agenten
(Orchestrator, Recherche, Postfach, Haus, Gedächtnis …) steuert, plus ein Web-Dashboard als Oberfläche.

## Aufbau

```
dashboard/            React + Vite + TypeScript Web-Oberfläche
  src/components/     wiederverwendbare UI-Bausteine (Orb, NavBar, Chat-Widget, Agenda …)
  src/views/          jede Route ihre eigene Datei (Overview, Chat, Agents, Tasks, Memory, System, Settings)
  src/lib/api.ts      einzige Stelle für Aufrufe an den Core (/api/*), mit Demo-Fallback
  src/lib/mock.ts     Demo-Daten, wenn kein Core erreichbar ist
  src/lib/types.ts    gemeinsame Typen (Agent, Task, SystemInfo …)
  src/lib/ollama.ts   Client für die Ollama-API (Modelle abrufen, Chat streamen)
  src/lib/useChat.ts  gemeinsame Chat-Logik für das Übersichts-Widget und die /chat-Seite
  src/lib/settings.ts Einstellungen (Ollama-Adresse, Modell, Standort, System-Prompt), gespeichert im Core (/settings)
  Dockerfile          Multi-Stage-Build → nginx, leitet /api weiter
core/                 Node + TypeScript + Express + SQLite: der Apex-Core selbst
  src/db.ts           SQLite-Anbindung und Schema (conversations, messages, memories)
  src/routes/         Express-Router je Resource (messages.ts, memories.ts, weather.ts, geocode.ts, warnings.ts)
  src/index.ts        Express-App, mountet die Router, /healthz
  Dockerfile           Multi-Stage-Build (better-sqlite3 wird in der Build-Stufe kompiliert)
tools/                Python + FastAPI: interner Dienst für Werkzeuge (Wetter/Warnungen über DWD, Geocoding über Nominatim, Bevölkerungsschutz-Warnungen über NINA/BBK)
  app/main.py         FastAPI-App, Endpunkte (/healthz, /weather, /geocode, /warnings)
  app/weather.py      Bright-Sky-Client, übersetzt DWD-Icon in einen deutschen Kurztext
  app/alerts.py        Bright-Sky-Client für DWD-Wetterwarnungen (/alerts)
  app/bund_warnings.py NINA/BBK-Client für MoWaS/KATWARN/BIWAPP/Hochwasser-Warnungen
  app/geocoding.py    Nominatim-Client (OpenStreetMap): Adresse → {displayName, lat, lon}, Koordinaten → Regionalschlüssel
  Dockerfile          python:3.12-slim, kein öffentlicher Port nötig (nur core spricht ihn an)
docker-compose.yml    Startet den Stack (Dashboard + Core + Tools); Werte aus .env. Ollama ist kein Teil davon.
apex                   CLI (Python-Stdlib, ausführbar): Compose-Wrapper + Tools + Terminal-Chat, siehe unten
.github/workflows/    CI: baut die Docker-Images auf manuellen Start und veröffentlicht sie nach GHCR
```

## Befehle

```bash
cd dashboard
npm ci            # Abhängigkeiten
npm run dev       # Dev-Server auf :5173, /api → $APEX_API_URL
npm run build     # Typecheck + Produktions-Build nach dist/
docker build -t apex-dashboard dashboard
docker run -p 8080:80 -e APEX_API_URL=http://host:8080 apex-dashboard

cd core
npm ci
npm run dev       # Dev-Server auf :8080 (tsx watch), Daten in ./data/apex.db
npm run build     # Typecheck + Produktions-Build nach dist/
docker build -t apex-core core

cd tools
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8081   # Dev-Server auf :8081
docker build -t apex-tools tools

docker compose up -d --build   # ganzer Stack, lokal gebaut
```

Vor jedem Commit muss `npm run build` (in `dashboard/` **und** in `core/`, je nachdem was geändert wurde) ohne
Fehler durchlaufen; bei Änderungen in `tools/` mindestens `python -m py_compile app/*.py`.

## API-Vertrag (Core → Dashboard)

Bereits implementiert (SQLite, siehe `core/src/db.ts`):

| Methode | Pfad                            | Antwort                              |
|---------|----------------------------------|---------------------------------------|
| POST    | `/conversations`                 | `Conversation`                         |
| GET     | `/conversations`                 | `Conversation[]`                       |
| PATCH   | `/conversations/:id`             | `{title}` → `Conversation`             |
| DELETE  | `/conversations/:id`             | `204` (Nachrichten per Cascade mitgelöscht) |
| GET     | `/conversations/:id/messages`    | `Message[]`                            |
| POST    | `/conversations/:id/messages`    | `{role, content, model?}` → `Message`  |
| GET     | `/memories`                      | `Memory[]` (optional `?q=suchbegriff`) |
| POST    | `/memories`                      | `{title, content, tags?}` → `Memory`   |
| PATCH   | `/memories/:id`                  | `{title?, content?, tags?}` → `Memory` |
| DELETE  | `/memories/:id`                  | `204`                                  |
| GET     | `/weather?lat=&lon=`             | `Weather` (Core reicht an `tools/` durch) |
| GET     | `/geocode?q=`                    | `GeocodeResult` (Core reicht an `tools/` durch, 404 wenn nichts gefunden) |
| GET     | `/warnings?lat=&lon=`            | `Warnings` (`{dwd, bund}`, Core reicht an `tools/` durch) |
| GET     | `/settings`                      | gespeicherte Einstellungen (freies JSON-Objekt, Form gehört dem Dashboard) |
| PATCH   | `/settings`                      | Teil-Update → gemergtes, gespeichertes Objekt |

Noch nicht implementiert, Dashboard zeigt bis dahin Demo-Daten (`dashboard/src/lib/mock.ts`):

| Methode | Pfad        | Antwort                 |
|---------|-------------|-------------------------|
| GET     | `/agents`   | `Agent[]`               |
| GET     | `/tasks`    | `Task[]`                |
| GET     | `/activity` | `ActivityEvent[]`       |
| GET     | `/system`   | `SystemInfo`            |
| POST    | `/chat`     | `{text}` → `ChatMessage`|

Typen stehen in `dashboard/src/lib/types.ts` (Dashboard-Seite) bzw. `core/src/types.ts` (Core-Seite) – bei
Änderungen am Vertrag beide gemeinsam anpassen.

## Datenbank

Der Core speichert in **einer SQLite-Datei** (`better-sqlite3`, Pfad über `APEX_DB_PATH`, Standard
`./data/apex.db`). Für ein selbst gehostetes Agentic OS passt das gut: eine Datei statt eigenem DB-Server, die sich
sichern und inspizieren lässt; strukturierte SQL-Abfragen statt proprietärer Agenten-Formate; genug Durchsatz für
einen Haushalt/Homelab (WAL-Modus erlaubt parallele Leser); erweiterbar für spätere Vektorsuche im Gedächtnis
(z. B. `sqlite-vec`), ohne die Speicherart wechseln zu müssen. Schema und Begründung stehen in `core/src/db.ts`.

Persistenz über Container-Neustarts/-Updates hinweg ist bewusst eingebaut, nicht nachträglich zu prüfen:
- `apex-core` mountet in `docker-compose.yml` das benannte Volume `apex-data:/data` (Dockerfile legt zusätzlich
  `VOLUME ["/data"]` fest) – `docker compose up -d --build`, ein Image-Update oder `restart` lassen die SQLite-Datei
  unangetastet; nur ein `docker compose down -v` (mit `-v`/`--volumes`) löscht sie. Neue persistente Core-Daten
  gehören also unter `/data`, nie ins Container-Dateisystem daneben.
- Dashboard-Einstellungen (Ollama-Adresse, Modell, Standort, System-Prompt) liegen seit `GET`/`PATCH /settings`
  ebenfalls in dieser SQLite-Datei (Tabelle `settings`, eine Zeile mit `id='app'` und dem Einstellungs-Objekt als
  JSON in `data`) statt im Browser – bewusst so, damit sie einen anderen Browser, ein anderes Gerät oder ein
  geleertes Profil überleben. `dashboard/src/lib/settings.ts` lädt sie beim Start per `GET /settings` nach
  (`hydrate()`) und schreibt Änderungen per `PATCH /settings` zurück; ohne erreichbaren Core bleibt es bei den
  Vorgabewerten, nur für die laufende Sitzung im Speicher (kein Fehler, kein Blockieren der Oberfläche).
- Ob der Core erreichbar ist, prüft das Dashboard über `api.healthz()` (`GET /healthz` alle 10 s, in `App.tsx`).
  Ist er nicht erreichbar, erscheint oben rechts der Hinweis „Core offline“ (`.core-offline`). Nicht `isDemo()`
  dafür verwenden: Die noch nicht implementierten Routen (`/agents`, `/tasks`, …) liefern immer 404.

Jede Chat-Nachricht (Nutzer, Apex, Fehler) wird über `src/lib/api.ts#saveMessage` im Core abgelegt; ohne laufenden
Core läuft der Chat trotzdem (nur ohne Verlauf über Neuladen hinweg). Erinnerungen („Wissen“-Ansicht) werden
vollständig im Core verwaltet (anlegen, auflisten, löschen); ohne Core nur für die laufende Sitzung im Speicher.

Jede Unterhaltung bekommt bei der ersten Frage automatisch einen passenden Titel: Ollama erzeugt ihn (`src/lib/ollama.ts#suggestTitle`,
`think: false`, kurzer Prompt), gespeichert wird er per `PATCH /conversations/:id`. Schlägt das fehl (kein Core, Ollama
nicht erreichbar), wird ersatzweise die gekürzte erste Frage als Titel gesetzt. Unter `/chat` listet eine Seitenleiste
alle Unterhaltungen (`GET /conversations`) zum Fortsetzen, umzubenennen (Stift-Icon, `PATCH /conversations/:id`) und zu
löschen (✕, `DELETE /conversations/:id`); `src/lib/useChat.ts` hält Verlauf und aktive Unterhaltung gemeinsam für das
Übersichts-Widget und die `/chat`-Seite. Der Zustand liegt im Modul (`useSyncExternalStore`), nicht im Komponenten-State:
Eine laufende Antwort geht beim Wechsel zwischen Übersicht und `/chat` nicht verloren, weil beim Unmount nichts
abgebrochen wird. Abgebrochen wird nur per Stop-Knopf oder bei expliziten Aktionen (neues/anderes Gespräch).

## Tools (Python)

`tools/` ist ein kleiner, bewusst eigenständiger Python-Dienst (FastAPI + httpx, `uvicorn`), für Werkzeuge, die
Agenten später per Function-Calling aufrufen sollen. Aktuell Wetter (`GET /weather?lat=&lon=`, über
[Bright Sky](https://brightsky.dev) – ein offener JSON-Wrapper um DWD-Rohdaten, kein API-Key nötig), Geocoding
(`GET /geocode?q=`, über [Nominatim](https://nominatim.org)/OpenStreetMap, ebenfalls kein API-Key, aber Pflicht-
`User-Agent`) und Warnungen (`GET /warnings?lat=&lon=`, `app/alerts.py` + `app/bund_warnings.py`, siehe unten).
Läuft nur intern im Docker-Netzwerk (`APEX_TOOLS_URL`, Standard `http://apex-tools:8081`); kein öffentlicher Port,
kein CORS nötig, weil nur der Node-Core die Endpunkte anspricht (`core/src/routes/weather.ts`, `geocode.ts`,
`warnings.ts`), nicht der Browser direkt.

Bewusste Entscheidung, hier Python statt Node zu nutzen: Der Rest des Stacks ist komplett TypeScript, aber geplante
Agenten (siehe Projekt-Beschreibung oben, v. a. ein Gedächtnis-Agent mit echter Vektorsuche/Embeddings) brauchen
eher früher als später das Python-ML-Ökosystem (sentence-transformers, LangChain/LlamaIndex & Co.). Statt das dann
nachträglich umzubauen, bekommt `tools/` von Anfang an seinen eigenen Python-Container; neue Werkzeuge, die nur
eine externe REST-API anzapfen (wie das Wetter), könnten auch in Node leben – aber alles, was perspektivisch
ML-Bibliotheken braucht, gehört hier rein, nicht in den Node-Core.

Neue Tools: eigene Datei unter `tools/app/`, Route in `tools/app/main.py`, und eine passende Route im Core unter
`core/src/routes/`, die nur durchreicht (Muster wie `weather.ts`) – der Browser spricht `tools/` nie direkt an.

## Warnungen

`GET /warnings?lat=&lon=` liefert `{dwd: WeatherAlert[], bund: BundWarning[]}`, aus zwei unabhängigen Quellen:

- **`dwd`** – amtliche DWD-Wetterwarnungen (Sturm, Starkregen, Frost, Glätte, ...) über Bright Skys
  [`/alerts`](https://brightsky.dev/docs/#get-/alerts) (`app/alerts.py`), direkt per `lat`/`lon`. Felder: `event`,
  `severity` (`minor`/`moderate`/`severe`/`extreme`), `headline`, `description`, `instruction`, `onset`, `expires`.
- **`bund`** – Bevölkerungsschutz-Warnungen (MoWaS, KATWARN, BIWAPP, Hochwasser-Portal LHP) über die offizielle
  NINA/BBK-API (`https://warnung.bund.de/api31/dashboard/<ARS>.json`, `app/bund_warnings.py`). DWD-Einträge daraus
  werden ausgefiltert (kommen granularer schon über `dwd`). Diese API braucht keinen lat/lon, sondern den
  amtlichen Regionalschlüssel (ARS); den liefert `geocoding.regionalschluessel()` per Nominatim-Reverse-Geocoding
  (`extratags=1`, Tag `de:regionalschluessel`) – erst auf Gemeinde-Ebene (`zoom=10`), und falls die getroffene
  OSM-Grenze den Tag dort nicht trägt, als Fallback auf Kreis-Ebene (`zoom=8`). Liefert auch das nichts, bleibt
  `bund` einfach leer, statt die Anfrage scheitern zu lassen (Best-Effort, anders als `dwd`, dessen Fehler einen
  echten 502 auslösen).

Im Dashboard zeigt `components/Clock.tsx` eine Warnzeile nur, wenn `warnings` (aus `App.tsx`, für den
Heimatstandort geladen) tatsächlich Einträge hat – sonst nichts, kein leerer Platzhalter. Im Chat gibt es dafür
das Werkzeug `check_warnings` (siehe unten), in der CLI `./apex warnings <ort>`.

## CLI (`./apex`)

Ausführbares Python-Skript im Repo-Root (nur Standardbibliothek, kein `pip install` nötig), eine Oberfläche für
den ganzen Stack statt separater `docker compose`-/`npm`-/`python`-Befehle:

- `./apex up [--build]` / `down` / `restart <dienst>` / `ps` / `logs [dienst]` / `shell <dienst>` – dünner
  Wrapper um `docker compose`, läuft im Repo-Root (`cwd=ROOT`).
- `./apex weather <ort>` / `geocode <adresse>` / `warnings <ort>` – ruft dieselben Core-Routen auf wie das
  Dashboard (`GET /geocode`, `GET /weather`, `GET /warnings`), über `APEX_API_URL` (Standard
  `http://localhost:${CORE_PORT:-8090}`).
- `./apex chat` – Terminal-Chat gegen Ollama (`OLLAMA_URL` env, Pflicht; Modell über `--model` oder `APEX_MODEL`
  env), mit denselben Werkzeugen (`get_weather`, `geocode_address`, `check_warnings`) und derselben Mehrrunden-
  Logik wie der Dashboard-Chat (`src/lib/useChat.ts`) – bewusst dupliziert, nicht importiert, weil die CLI in
  Python läuft und der Dashboard-Code in TypeScript/Browser-JS. Legt standardmäßig eine Unterhaltung im Core an
  (`POST /conversations`), die dann auch unter `/chat` im Dashboard auftaucht; `--no-history` lässt das weg.

Da `apex-core` dafür vom Host aus erreichbar sein muss, veröffentlicht `docker-compose.yml` zusätzlich
`${CORE_PORT:-8090}:8080` auf dem Core-Dienst – nur für CLI/Host-Werkzeuge, das Dashboard spricht intern weiter
über `APEX_API_URL`/den Docker-Netzwerknamen mit ihm.

Neuer Befehl: eigene `cmd_*`-Funktion plus `sub.add_parser(...)` in `apex` ergänzen – reine REST-Anfragen reichen
die bestehenden `api_get`/`api_post`-Helfer durch.

## Standort

Der Heimatstandort (Anzeigename + Breiten-/Längengrad, für die Wetterabfrage) wird wie die Ollama-Adresse
ausschließlich im Dashboard unter „Einstellungen" gesetzt (`components/LocationSettingsModal.tsx`). Eingabe ist
eine Adresse, die per Geocoding (`api.geocode` → `GET /geocode?q=`) in Koordinaten übersetzt wird; „Standort des
Browsers verwenden" liefert die Koordinaten alternativ direkt über die Geolocation-API, ohne Adresse. Gespeichert
wird über `settings.ts` im Core (`homeName`, `homeLat`, `homeLon`, siehe „Datenbank" oben). Ohne
gesetzten Standort bleibt das Wetter in der Übersicht einfach
ausgeblendet (`App.tsx`), es wird nicht geraten.

## Ollama (Chat-Modell)

Der Chat im Dashboard spricht **direkt vom Browser aus** mit [Ollama](https://ollama.com) – nicht über den Apex-Core,
und **ohne Umgebungsvariable oder Server-Proxy**. Die Adresse wird ausschließlich vom Nutzer in den Einstellungen
(`src/views/Settings.tsx` zeigt nur Status + Button „Einstellungen"; Adresse, Verbinden und Modellliste stecken im
`components/OllamaSettingsModal.tsx`) eingegeben und über `src/lib/settings.ts` im Core gehalten (`GET`/`PATCH
/settings`, siehe „Datenbank" oben), Standard ist leer.
Der Zugriff selbst läuft über `src/lib/ollama.ts`:

- `GET {ollamaUrl}/api/tags` – gefundene Modelle abrufen
- `GET {ollamaUrl}/api/version` – Erreichbarkeit/Version prüfen
- `POST {ollamaUrl}/api/show` – Fähigkeiten eines Modells (`capabilities`, z. B. `tools`/`vision`/`thinking`), pro
  Modell nach `listModels()` einmal nachgeladen (`showModel()`); erscheinen im Einstellungen-Modal als Pille hinter
  Parametergröße/Quantisierung/Größe. Ältere Ollama-Versionen ohne `capabilities`-Feld liefern einfach keine Pille.
- `POST {ollamaUrl}/api/chat` (stream) – Chat-Antwort, tokenweise

Neben der Modellauswahl im Chat zeigt ein Punkt den Zustand des Modells (`components/ChatControls.tsx#ModelDot`,
Logik in `src/lib/modelStatus.ts#modelDot`): rot = Ollama nicht erreichbar, orange = Anfrage läuft, Modell noch
nicht geladen, lila = Modell denkt, grün = Modell geladen und verfügbar, grau = nicht geladen (lädt beim nächsten
Senden). Grundlage ist `GET {ollamaUrl}/api/ps` (alle 5 s); die Phase (`sending`/`thinking`/`answering`) setzt
`useChat.ts` während einer Anfrage.

Beim Öffnen der Web-UI wird das gewählte Modell vorab geladen (`preloadModel()` in `modelStatus.ts`, ausgelöst einmal
pro Seitenladen in `App.tsx`, sobald die Einstellungen vom Core da sind): `POST {ollamaUrl}/api/generate` mit
`{model, keep_alive}` ohne Prompt, was laut Ollama-API nur lädt. Während des Ladens steht der Punkt auf orange.
Solange das Dashboard offen ist, prüft `App.tsx` alle 60 s per `ensureModelLoaded()` (`modelStatus.ts`), ob das Modell
noch geladen ist, und lädt es nach, wenn Ollama erreichbar ist und gerade nichts läuft. Das läuft im Browser: ohne
offene Seite (oder bei gedrosselten Hintergrund-Tabs) passiert nichts. Ein Lauf im Core wäre nur möglich, wenn der
Core Ollama erreichen darf – das widerspricht der oben festgehaltenen Entscheidung „Ollama direkt vom Browser“.

In den Einstellungen lassen sich gefundene Modelle einzeln als **verfügbar** markieren (Häkchen je Zeile,
`settings.availableModels`); nur diese erscheinen im Modell-Dropdown im Chat (`components/ChatControls.tsx`), getrennt
von der reinen Modellwahl. Dort lässt sich außerdem **Denken** an-/ausschalten und bei eingeschaltetem Denken der
**Aufwand** (niedrig/mittel/hoch) wählen – wird beim Streamen als `think` an `/api/chat` durchgereicht (`false` bzw.
`"low"`/`"medium"`/`"high"`); Modelle ohne Thinking-Unterstützung ignorieren den Parameter einfach.

Damit der Browser Ollama direkt erreichen darf, muss auf dem Ollama-Host `OLLAMA_ORIGINS` die Adresse des
Dashboards erlauben (oder `*`). Keinen `/ollama`-Proxy, keine `OLLAMA_URL`-Variable in Dockerfile, nginx, Vite oder
docker-compose.yml wieder einführen – das war bewusst so entschieden.

### Werkzeuge im Chat (Function Calling)

Das Modell kann selbst Werkzeuge aufrufen (Ollamas `tools`-Parameter, OpenAI-kompatibles Function-Calling-Format).
Verfügbare Werkzeuge stehen in `src/lib/tools.ts` (`TOOLS`-Schema + `runTool()`); aktuell `get_weather`,
`geocode_address` und `check_warnings`, alle über dieselben Core-Routen wie die Übersicht
(`api.weather`/`api.geocode`/`api.warnings` → Core → `apex-tools`). `src/lib/useChat.ts#submit` fährt dafür bis zu
4 Runden Modell → Werkzeug → Modell: verlangt die
Antwort `tool_calls`, wird `runTool()` ausgeführt und das Ergebnis als `role: "tool"`-Nachricht zurück an `/api/chat`
geschickt, bis das Modell eine normale Textantwort liefert. Unterstützt ein Modell keine Werkzeuge (Ollama meldet
dann einen Fehler), wird derselbe Chat automatisch einmal ohne `tools` wiederholt, statt mit einer Fehlermeldung
abzubrechen.

Neues Werkzeug: Schema + Fall in `runTool()`s `switch` in `tools.ts` ergänzen – kein weiterer Code nötig, solange es
eine bestehende `api.*`-Funktion nutzt. Braucht es einen neuen externen Dienst, zuerst eine Route in `tools/` bzw.
`core/src/routes/` anlegen (siehe oben), dann in `tools.ts` darauf zugreifen.

## Konventionen

- UI-Texte auf **Deutsch**, Code und Bezeichner auf Englisch.
- Keine UI-Bibliotheken; Styles liegen zentral in `src/styles/app.css` mit CSS-Variablen.
- Design: dunkel, ruhig, Cyan `#4fd6ff` mit Violett-Akzent `#a46bff`. Lieber weglassen als überladen.
- Neue Datenquellen nur über `src/lib/api.ts`, immer mit Demo-Fallback in `mock.ts`.
- Neue Core-Routen bekommen einen eigenen Router unter `core/src/routes/`, in `core/src/index.ts` eingehängt.
- Neues Werkzeug/Tool: reine API-Anfragen weiterreichen reicht auch in Node/`core/src/routes/`; sobald eine
  ML-Bibliothek (Embeddings, Vektorsuche, …) gebraucht wird, gehört es nach `tools/` (Python/FastAPI), nie in den
  Node-Core gemischt. Der Browser spricht `tools/` nie direkt an, nur der Core reicht durch.
- Jede Dashboard-Route bekommt eine eigene Datei unter `dashboard/src/views/`; neue Route zusätzlich in `NavBar.tsx` (View-Typ + Menüpunkt) und `App.tsx` (Routing) eintragen.
- Routing läuft über echte Pfade (`/dashboard`, `/chat`, `/agents`, `/tasks`, `/memory`, `/system`, `/settings`), nicht
  über `#hash` – kein Router-Paket, nur `history.pushState`/`popstate` in `App.tsx`. `NavBar.tsx` rendert dafür
  echte `<a href="/...">`-Links (Strg/Cmd-Klick, neuer Tab, „Link kopieren" funktionieren), kein Routing nur per
  `onClick`. Nginx (`try_files $uri /index.html;`) und der Vite-Dev-Server liefern für jeden unbekannten Pfad die
  SPA aus, dafür muss also nichts extra konfiguriert werden.
- Keine Secrets im Repo; Konfiguration über Umgebungsvariablen.
- Commits klein und beschreibend (Conventional Commits: `feat:`, `fix:`, `ci:` …).
