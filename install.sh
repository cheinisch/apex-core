#!/usr/bin/env bash
# Richtet Apex ein: Repo holen (falls nötig), .env anlegen, Befehl `apex` verlinken, Stack bauen und starten.
# Aufruf im Klon:  ./install.sh [--native] [--no-start]
# Ohne Klon:       curl -fsSL https://raw.githubusercontent.com/cheinisch/apex-core/main/install.sh | bash
#                  curl -fsSL …/install.sh | bash -s -- --native     (ohne Docker und ohne root)
set -euo pipefail

START=1
NATIVE=0
for arg in "$@"; do
  case "$arg" in
    --no-start) START=0 ;;
    --native) NATIVE=1 ;;
    *) echo "Unbekannte Option: $arg" >&2; exit 2 ;;
  esac
done
[ -f "$HOME/.config/systemd/user/apex-core.service" ] && NATIVE=1   # bestehende native Installation bleibt nativ

# Konfiguration liegt in ~/.apex (bei sudo im Heimatordner des aufrufenden Benutzers).
OWNER="${SUDO_USER:-$(id -un)}"
HOME_DIR="$(getent passwd "$OWNER" | cut -d: -f6)"
CONFIG="${APEX_CONFIG_DIR:-${HOME_DIR:-$HOME}/.apex}"

fail() { echo "Fehler: $*" >&2; exit 1; }
command -v python3 >/dev/null || fail "python3 fehlt"
command -v git >/dev/null || fail "git fehlt"
if [ "$NATIVE" = 1 ] && [ "$(id -u)" = 0 ]; then fail "Die native Installation läuft ohne root. Bitte als normaler Benutzer anmelden (siehe README)."; fi

# Liegt das Skript in einem Klon, gilt dieser; sonst (curl | bash) wird nach ~/.apex/apex-core geklont.
SELF="${BASH_SOURCE[0]:-}"
ROOT=""
if [ -n "$SELF" ] && [ -f "$SELF" ]; then ROOT="$(cd "$(dirname "$(readlink -f "$SELF")")" && pwd)"; fi
if [ -z "$ROOT" ] || [ ! -f "$ROOT/docker-compose.yml" ]; then
  ROOT="${APEX_HOME:-$CONFIG/apex-core}"
  if [ ! -d "$ROOT/.git" ]; then
    git clone "${APEX_REPO:-https://github.com/cheinisch/apex-core}" "$ROOT"
  fi
fi
if [ "$START" = 1 ] && [ "$NATIVE" = 0 ]; then
  docker compose version >/dev/null 2>&1 || fail "Docker mit Compose-Plugin fehlt (oder --native bzw. --no-start verwenden)"
fi

# Eine vorhandene Konfiguration bleibt unverändert; eine neue bekommt einen eigenen Schlüssel für gespeicherte
# Zugangsdaten. Im Repo liegt nur ein Link darauf, damit auch `docker compose` sie findet.
mkdir -p "$CONFIG"
chmod 700 "$CONFIG"
if [ -f "$ROOT/.env" ] && [ ! -L "$ROOT/.env" ]; then
  if [ -e "$CONFIG/.env" ]; then
    cmp -s "$ROOT/.env" "$CONFIG/.env" || fail "$ROOT/.env und $CONFIG/.env sind verschieden. Bitte eine davon entfernen (APEX_SECRET_KEY behalten!)."
    rm "$ROOT/.env"
  else
    mv "$ROOT/.env" "$CONFIG/.env"
    echo "Konfiguration verschoben nach $CONFIG/.env"
  fi
fi
if [ ! -f "$CONFIG/.env" ]; then
  (umask 077 && cp "$ROOT/.env.example" "$CONFIG/.env")
  sed -i '/^APEX_SECRET_KEY=/d' "$CONFIG/.env"
  printf '\nAPEX_SECRET_KEY=%s\n' "$(python3 -c 'import secrets; print(secrets.token_hex(32))')" >> "$CONFIG/.env"
  echo "Konfiguration angelegt: $CONFIG/.env"
fi
chmod 600 "$CONFIG/.env"
ln -sfn "$CONFIG/.env" "$ROOT/.env"
if [ -n "${SUDO_USER:-}" ]; then chown "$OWNER:" "$CONFIG" "$CONFIG/.env"; fi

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

if [ "$NATIVE" = 1 ]; then
  if [ "$START" = 1 ]; then APEX_CONFIG_DIR="$CONFIG" "$ROOT/install-native.sh" </dev/null; else APEX_CONFIG_DIR="$CONFIG" "$ROOT/install-native.sh" --no-start </dev/null; fi
elif [ "$START" = 1 ]; then
  "$ROOT/apex" up --build
fi
echo "Fertig. Weiter mit: apex login, dann apex"
