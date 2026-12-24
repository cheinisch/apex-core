# Apex

Apex ist ein selbst gehostetes **Agentic OS**: ein Kern (`core/`), der Nachrichten und Erinnerungen in SQLite
speichert, ein kleiner Python-Dienst (`tools/`) für externe Werkzeuge (aktuell Wetter über DWD/Bright Sky), und ein
Dashboard (`dashboard/`) als Oberfläche – inklusive Chat gegen ein eigenes Ollama, dessen Adresse ausschließlich im
Dashboard unter „Einstellungen“ hinterlegt wird (kein `.env`, kein Server-Proxy).

## Dashboard

```bash
cd dashboard && npm ci && npm run dev
```

Ohne laufenden Core zeigt das Dashboard Demo-Daten; der Chat selbst spricht direkt mit Ollama. Adresse dafür unter
„Einstellungen“ im Dashboard eintragen – dort, und nur dort, wird sie konfiguriert. Ollama muss Anfragen von dieser
Seite erlauben (`OLLAMA_ORIGINS` auf dem Ollama-Host).

## Core

```bash
cd core && npm ci && npm run dev   # läuft auf :8080, Daten in ./core/data/apex.db
```

Speichert Unterhaltungen, Nachrichten und Erinnerungen. Siehe [AGENTS.md](./AGENTS.md) für den API-Vertrag.

## Tools (Python)

```bash
cd tools && pip install -r requirements.txt && uvicorn app.main:app --reload --port 8081
```

Kleiner interner Dienst für Werkzeuge, die ML-lastiger werden können (aktuell: Wetter über
[Bright Sky](https://brightsky.dev)/DWD). Bewusst in Python statt im Node-Core – siehe AGENTS.md. Läuft nur
intern, kein öffentlicher Port nötig; der Core spricht ihn über `APEX_TOOLS_URL` an.

### Docker Compose

```bash
cp .env.example .env
docker compose up -d          # Images aus GHCR
docker compose up -d --build  # lokal bauen
```

Das Dashboard läuft dann auf http://localhost:8080 und spricht intern mit `apex-core`. Die SQLite-Datenbank liegt
im Volume `apex-data`.

## Installation

```bash
curl -fsSL https://raw.githubusercontent.com/cheinisch/apex-core/main/install.sh | bash   # .env, Befehl `apex`, Stack bauen und starten
apex login                 # Konto vorher im Browser anlegen
apex                       # Chat
apex update                # neuesten Stand holen und neu starten
apex status                # Stand der Dienste
apex restart core          # auch start/stop/logs; core, tools, dashboard oder ohne Angabe alle
```

## CLI (`./apex`)

```bash
./apex up --build          # Stack bauen und starten
./apex weather Geisenheim  # Wetter über dieselbe Core-Route wie das Dashboard
./apex geocode "Hauptstraße 1, Geisenheim"
export OLLAMA_URL=http://localhost:11434 APEX_MODEL=llama3.1
./apex chat                # Terminal-Chat, inkl. Function Calling (Wetter/Geocoding)
./apex logs apex-core      # Logs/Shell/Restart je Dienst, Wrapper um docker compose
```

Reines Python-Standardbibliotheks-Skript, kein Setup nötig. Braucht einen vom Host erreichbaren Core
(`CORE_PORT`, Standard `8090`, siehe `.env.example`). Details in [AGENTS.md](./AGENTS.md).

### Docker

```bash
docker run -p 8080:80 -e APEX_API_URL=http://apex-core:8080 ghcr.io/cheinisch/apex-dashboard:latest
docker run -p 8080:8080 -v apex-data:/data ghcr.io/cheinisch/apex-core:latest
docker run -p 8081:8081 ghcr.io/cheinisch/apex-tools:latest
```

Die Images werden manuell über GitHub Actions gebaut (Actions → „Dashboard Docker Image“ / „Core Docker Image“ /
„Tools Docker Image“ → Run workflow), für amd64 + arm64.

Hinweise für KI-Agenten: siehe [AGENTS.md](./AGENTS.md).
