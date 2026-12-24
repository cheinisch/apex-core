#!/usr/bin/env bash
# Richtet Apex ein: Repo holen (falls nötig), .env anlegen, Befehl `apex` verlinken, Stack bauen und starten.
# Aufruf im Klon:  ./install.sh [--no-start]
# Ohne Klon:       curl -fsSL https://raw.githubusercontent.com/cheinisch/apex-core/main/install.sh | bash
set -euo pipefail

START=1
[ "${1:-}" = "--no-start" ] && START=0

fail() { echo "Fehler: $*" >&2; exit 1; }
command -v python3 >/dev/null || fail "python3 fehlt"
command -v git >/dev/null || fail "git fehlt"

# Liegt das Skript in einem Klon, gilt dieser; sonst (curl | bash) wird nach ~/.apex/apex-core geklont.
SELF="${BASH_SOURCE[0]:-}"
ROOT=""
if [ -n "$SELF" ] && [ -f "$SELF" ]; then ROOT="$(cd "$(dirname "$(readlink -f "$SELF")")" && pwd)"; fi
if [ -z "$ROOT" ] || [ ! -f "$ROOT/docker-compose.yml" ]; then
  ROOT="${APEX_HOME:-$HOME/.apex/apex-core}"
  if [ ! -d "$ROOT/.git" ]; then
    git clone "${APEX_REPO:-https://github.com/cheinisch/apex-core}" "$ROOT"
  fi
fi
if [ "$START" = 1 ]; then
  docker compose version >/dev/null 2>&1 || fail "Docker mit Compose-Plugin fehlt (oder --no-start verwenden)"
fi

# Vorhandene .env bleibt unangetastet; eine neue bekommt einen eigenen Schlüssel für gespeicherte Zugangsdaten.
if [ ! -f "$ROOT/.env" ]; then
  (umask 077 && cp "$ROOT/.env.example" "$ROOT/.env")
  chmod 600 "$ROOT/.env"
  sed -i '/^APEX_SECRET_KEY=/d' "$ROOT/.env"
  printf '\nAPEX_SECRET_KEY=%s\n' "$(python3 -c 'import secrets; print(secrets.token_hex(32))')" >> "$ROOT/.env"
  echo ".env angelegt"
fi

if [ "$(id -u)" = 0 ]; then BIN=/usr/local/bin; else BIN="$HOME/.local/bin"; fi
mkdir -p "$BIN"
if [ -e "$BIN/apex" ] && [ ! -L "$BIN/apex" ]; then
  fail "$BIN/apex existiert bereits und ist kein Link"
fi
ln -sfn "$ROOT/apex" "$BIN/apex"
echo "Befehl eingerichtet: $BIN/apex"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) echo "Hinweis: $BIN fehlt im PATH. In ~/.bashrc ergänzen: export PATH=\"$BIN:\$PATH\"" ;;
esac

if [ "$START" = 1 ]; then "$ROOT/apex" up --build; fi
echo "Fertig. Weiter mit: apex login, dann apex"
