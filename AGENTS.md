# AGENTS.md

Anleitung für KI-Agenten (Claude Code, Codex, Copilot u. a.), die in diesem Repository arbeiten.

## Projekt

**Apex** ist ein Agentic OS: ein selbst gehosteter Kern (`apex-core`), der mehrere spezialisierte Agenten
(Orchestrator, Recherche, Postfach, Haus, Gedächtnis …) steuert, plus ein Web-Dashboard als Oberfläche.

## Aufbau

```
dashboard/            React + Vite + TypeScript Web-Oberfläche
  src/components/     wiederverwendbare UI-Bausteine (Orb, NavBar, Chat, Agenda …)
  src/views/          Seiten der Navigation (Übersicht, Agenten, Aufgaben, Wissen, System)
  src/lib/api.ts      einzige Stelle für Aufrufe an den Core (/api/*), mit Demo-Fallback
  src/lib/mock.ts     Demo-Daten, wenn kein Core erreichbar ist
  src/lib/types.ts    gemeinsame Typen (Agent, Task, SystemInfo …)
  src/lib/ollama.ts   Client für die Ollama-API (Modelle abrufen, Chat streamen)
  src/lib/settings.ts Einstellungen im Browser gespeichert (Ollama-Adresse, Modell, System-Prompt)
  Dockerfile          Multi-Stage-Build → nginx, leitet /api und /ollama weiter
docker-compose.yml    Startet den Stack (Dashboard, später Core); Werte aus .env
.github/workflows/    CI: baut das Docker-Image auf manuellen Start und veröffentlicht es nach GHCR
```

## Befehle

```bash
cd dashboard
npm ci            # Abhängigkeiten
npm run dev       # Dev-Server auf :5173, /api und /ollama → $APEX_API_URL / $OLLAMA_URL
npm run build     # Typecheck + Produktions-Build nach dist/
docker build -t apex-dashboard dashboard
docker run -p 8080:80 -e APEX_API_URL=http://host:8080 -e OLLAMA_URL=http://host:11434 apex-dashboard
docker compose up -d --build   # ganzer Stack, lokal gebaut
```

Vor jedem Commit muss `npm run build` ohne Fehler durchlaufen.

## API-Vertrag (Core → Dashboard)

| Methode | Pfad        | Antwort                 |
|---------|-------------|-------------------------|
| GET     | `/agents`   | `Agent[]`               |
| GET     | `/tasks`    | `Task[]`                |
| GET     | `/activity` | `ActivityEvent[]`       |
| GET     | `/system`   | `SystemInfo`            |
| GET     | `/weather`  | `Weather`               |
| POST    | `/chat`     | `{text}` → `ChatMessage`|

Typen stehen in `dashboard/src/lib/types.ts`. Änderungen am Vertrag dort zuerst anpassen.

## Ollama (Chat-Modell)

Der Chat im Dashboard spricht **direkt vom Browser aus** mit [Ollama](https://ollama.com) – nicht über den Apex-Core.
Adresse, gewähltes Modell und System-Prompt stehen in den Einstellungen (`src/views/Settings.tsx`) und werden im
`localStorage` gehalten (`src/lib/settings.ts`). Der Zugriff selbst läuft über `src/lib/ollama.ts`:

- `GET /ollama/api/tags` – verfügbare Modelle abrufen
- `GET /ollama/api/version` – Erreichbarkeit/Version prüfen
- `POST /ollama/api/chat` (stream) – Chat-Antwort, tokenweise

`/ollama` wird von nginx (Produktion, `OLLAMA_URL`) bzw. Vite (`npm run dev`, Variable `OLLAMA_URL`) an die echte
Ollama-Instanz weitergeleitet, damit der Browser nicht direkt dorthin muss (CORS). Eine direkte Adresse in den
Einstellungen funktioniert nur, wenn Ollama mit `OLLAMA_ORIGINS` entsprechend gestartet wurde.

## Konventionen

- UI-Texte auf **Deutsch**, Code und Bezeichner auf Englisch.
- Keine UI-Bibliotheken; Styles liegen zentral in `src/styles/app.css` mit CSS-Variablen.
- Design: dunkel, ruhig, Cyan `#4fd6ff` mit Violett-Akzent `#a46bff`. Lieber weglassen als überladen.
- Neue Datenquellen nur über `src/lib/api.ts`, immer mit Demo-Fallback in `mock.ts`.
- Keine Secrets im Repo; Konfiguration über Umgebungsvariablen.
- Commits klein und beschreibend (Conventional Commits: `feat:`, `fix:`, `ci:` …).
