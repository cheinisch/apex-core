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
  src/lib/settings.ts Einstellungen im Browser gespeichert (Ollama-Adresse, Modell, System-Prompt)
  Dockerfile          Multi-Stage-Build → nginx, leitet /api weiter
core/                 Node + TypeScript + Express + SQLite: der Apex-Core selbst
  src/db.ts           SQLite-Anbindung und Schema (conversations, messages, memories)
  src/routes/         Express-Router je Resource (messages.ts, memories.ts)
  src/index.ts        Express-App, mountet die Router, /healthz
  Dockerfile           Multi-Stage-Build (better-sqlite3 wird in der Build-Stufe kompiliert)
docker-compose.yml    Startet den Stack (Dashboard + Core); Werte aus .env. Ollama ist kein Teil davon.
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

docker compose up -d --build   # ganzer Stack, lokal gebaut
```

Vor jedem Commit muss `npm run build` (in `dashboard/` **und** in `core/`, je nachdem was geändert wurde) ohne
Fehler durchlaufen.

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

Noch nicht implementiert, Dashboard zeigt bis dahin Demo-Daten (`dashboard/src/lib/mock.ts`):

| Methode | Pfad        | Antwort                 |
|---------|-------------|-------------------------|
| GET     | `/agents`   | `Agent[]`               |
| GET     | `/tasks`    | `Task[]`                |
| GET     | `/activity` | `ActivityEvent[]`       |
| GET     | `/system`   | `SystemInfo`            |
| GET     | `/weather`  | `Weather`               |
| POST    | `/chat`     | `{text}` → `ChatMessage`|

Typen stehen in `dashboard/src/lib/types.ts` (Dashboard-Seite) bzw. `core/src/types.ts` (Core-Seite) – bei
Änderungen am Vertrag beide gemeinsam anpassen.

## Datenbank

Der Core speichert in **einer SQLite-Datei** (`better-sqlite3`, Pfad über `APEX_DB_PATH`, Standard
`./data/apex.db`). Für ein selbst gehostetes Agentic OS passt das gut: eine Datei statt eigenem DB-Server, die sich
sichern und inspizieren lässt; strukturierte SQL-Abfragen statt proprietärer Agenten-Formate; genug Durchsatz für
einen Haushalt/Homelab (WAL-Modus erlaubt parallele Leser); erweiterbar für spätere Vektorsuche im Gedächtnis
(z. B. `sqlite-vec`), ohne die Speicherart wechseln zu müssen. Schema und Begründung stehen in `core/src/db.ts`.

Jede Chat-Nachricht (Nutzer, Apex, Fehler) wird über `src/lib/api.ts#saveMessage` im Core abgelegt; ohne laufenden
Core läuft der Chat trotzdem (nur ohne Verlauf über Neuladen hinweg). Erinnerungen („Wissen“-Ansicht) werden
vollständig im Core verwaltet (anlegen, auflisten, löschen); ohne Core nur für die laufende Sitzung im Speicher.

Jede Unterhaltung bekommt bei der ersten Frage automatisch einen passenden Titel: Ollama erzeugt ihn (`src/lib/ollama.ts#suggestTitle`,
`think: false`, kurzer Prompt), gespeichert wird er per `PATCH /conversations/:id`. Schlägt das fehl (kein Core, Ollama
nicht erreichbar), wird ersatzweise die gekürzte erste Frage als Titel gesetzt. Unter `/chat` listet eine Seitenleiste
alle Unterhaltungen (`GET /conversations`) zum Fortsetzen, umzubenennen (Stift-Icon, `PATCH /conversations/:id`) und zu
löschen (✕, `DELETE /conversations/:id`); `src/lib/useChat.ts` hält Verlauf und aktive Unterhaltung gemeinsam für das
Übersichts-Widget und die `/chat`-Seite.

## Ollama (Chat-Modell)

Der Chat im Dashboard spricht **direkt vom Browser aus** mit [Ollama](https://ollama.com) – nicht über den Apex-Core,
und **ohne Umgebungsvariable oder Server-Proxy**. Die Adresse wird ausschließlich vom Nutzer in den Einstellungen
(`src/views/Settings.tsx` zeigt nur Status + Button „Einstellungen"; Adresse, Verbinden und Modellliste stecken im
`components/OllamaSettingsModal.tsx`) eingegeben und im `localStorage` gehalten (`src/lib/settings.ts`), Standard ist leer.
Der Zugriff selbst läuft über `src/lib/ollama.ts`:

- `GET {ollamaUrl}/api/tags` – gefundene Modelle abrufen
- `GET {ollamaUrl}/api/version` – Erreichbarkeit/Version prüfen
- `POST {ollamaUrl}/api/chat` (stream) – Chat-Antwort, tokenweise

In den Einstellungen lassen sich gefundene Modelle einzeln als **verfügbar** markieren (Häkchen je Zeile,
`settings.availableModels`); nur diese erscheinen im Modell-Dropdown im Chat (`components/ChatControls.tsx`), getrennt
von der reinen Modellwahl. Dort lässt sich außerdem **Denken** an-/ausschalten und bei eingeschaltetem Denken der
**Aufwand** (niedrig/mittel/hoch) wählen – wird beim Streamen als `think` an `/api/chat` durchgereicht (`false` bzw.
`"low"`/`"medium"`/`"high"`); Modelle ohne Thinking-Unterstützung ignorieren den Parameter einfach.

Damit der Browser Ollama direkt erreichen darf, muss auf dem Ollama-Host `OLLAMA_ORIGINS` die Adresse des
Dashboards erlauben (oder `*`). Keinen `/ollama`-Proxy, keine `OLLAMA_URL`-Variable in Dockerfile, nginx, Vite oder
docker-compose.yml wieder einführen – das war bewusst so entschieden.

## Konventionen

- UI-Texte auf **Deutsch**, Code und Bezeichner auf Englisch.
- Keine UI-Bibliotheken; Styles liegen zentral in `src/styles/app.css` mit CSS-Variablen.
- Design: dunkel, ruhig, Cyan `#4fd6ff` mit Violett-Akzent `#a46bff`. Lieber weglassen als überladen.
- Neue Datenquellen nur über `src/lib/api.ts`, immer mit Demo-Fallback in `mock.ts`.
- Neue Core-Routen bekommen einen eigenen Router unter `core/src/routes/`, in `core/src/index.ts` eingehängt.
- Jede Dashboard-Route bekommt eine eigene Datei unter `dashboard/src/views/`; neue Route zusätzlich in `NavBar.tsx` (View-Typ + Menüpunkt) und `App.tsx` (Routing) eintragen.
- Routing läuft über echte Pfade (`/dashboard`, `/chat`, `/agents`, `/tasks`, `/memory`, `/system`, `/settings`), nicht
  über `#hash` – kein Router-Paket, nur `history.pushState`/`popstate` in `App.tsx`. `NavBar.tsx` rendert dafür
  echte `<a href="/...">`-Links (Strg/Cmd-Klick, neuer Tab, „Link kopieren" funktionieren), kein Routing nur per
  `onClick`. Nginx (`try_files $uri /index.html;`) und der Vite-Dev-Server liefern für jeden unbekannten Pfad die
  SPA aus, dafür muss also nichts extra konfiguriert werden.
- Keine Secrets im Repo; Konfiguration über Umgebungsvariablen.
- Commits klein und beschreibend (Conventional Commits: `feat:`, `fix:`, `ci:` …).
