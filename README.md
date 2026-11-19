# Apex

Apex ist ein selbst gehostetes **Agentic OS**: ein Kern, der spezialisierte Agenten steuert, und ein Dashboard als Oberfläche.

## Dashboard

```bash
cd dashboard && npm ci && npm run dev
```

Ohne laufenden Core zeigt das Dashboard Demo-Daten.

### Docker Compose

```bash
cp .env.example .env
docker compose up -d          # Image aus GHCR
docker compose up -d --build  # lokal bauen
```

Das Dashboard läuft dann auf http://localhost:8080.

### Docker

```bash
docker run -p 8080:80 -e APEX_API_URL=http://apex-core:8080 ghcr.io/cheinisch/apex-dashboard:latest
```

Das Image wird manuell über GitHub Actions gebaut (Actions → „Dashboard Docker Image“ → Run workflow), für amd64 + arm64.

Hinweise für KI-Agenten: siehe [AGENTS.md](./AGENTS.md).
