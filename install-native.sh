#!/usr/bin/env bash
# Native Installation ohne Docker und ohne root (Linux mit systemd). Aufruf über `./install.sh --native`.
# Alles liegt unter ~/.apex: .env (Konfiguration), app/ (Programme), data/ (Daten).
# Die Dienste sind systemd-Benutzerdienste. Erneuter Aufruf = Aktualisierung; die Daten bleiben erhalten.
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
CONFIG="${APEX_CONFIG_DIR:-$HOME/.apex}"
ENVFILE="$CONFIG/.env"
APP="$CONFIG/app"
DATA="$CONFIG/data"
UNITS="$HOME/.config/systemd/user"
START=1
[ "${1:-}" = "--no-start" ] && START=0

fail() { echo "Fehler: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }

[ "$(id -u)" != 0 ] || fail "Die native Installation läuft ohne root. Bitte als normaler Benutzer anmelden (siehe README)."
[ -f "$ENVFILE" ] || fail "$ENVFILE fehlt (bitte über ./install.sh --native aufrufen)."
command -v systemctl >/dev/null || fail "systemd fehlt."
for tool in git curl tar; do command -v "$tool" >/dev/null || fail "$tool fehlt. Einmalig als root: apt install git curl xz-utils python3 python3-venv python3-dev build-essential"; done
command -v cc >/dev/null || fail "C-Compiler fehlt (für den Core). Einmalig als root: apt install build-essential"
python3 -c 'import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 11))' 2>/dev/null \
  || fail "Python 3.11+ mit venv fehlt. Einmalig als root: apt install python3 python3-venv python3-dev build-essential"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
if [ "$START" = 1 ]; then
  systemctl --user show-environment >/dev/null 2>&1 \
    || fail "Kein systemd für diesen Benutzer erreichbar. Einmalig als root: loginctl enable-linger $(id -un)"
fi
if command -v docker >/dev/null && [ -n "$(docker ps -q --filter 'name=^apex-(core|tools|dashboard)$' 2>/dev/null)" ]; then
  fail "Apex läuft noch in Docker. Erst 'docker compose down' (ohne -v!), dann erneut aufrufen."
fi

env_value() { sed -n "s/^$1=//p" "$ENVFILE" | tail -n1 | tr -d '\r'; }
port() {
  local v; v="$(env_value "$1")"; v="${v:-$2}"
  [[ "$v" =~ ^[0-9]+$ ]] && [ "$v" -ge 1024 ] || fail "$1 muss eine Zahl ab 1024 sein: $v"
  echo "$v"
}
DASHBOARD_PORT="$(port DASHBOARD_PORT 8080)"
CORE_PORT="$(port CORE_PORT 8090)"
TOOLS_PORT="$(port TOOLS_PORT 8081)"

mkdir -p "$APP" "$DATA/tasks" "$UNITS"
chmod 700 "$CONFIG" "$DATA"

# Node 20 oder neuer für das Dashboard: vorhandenes verwenden, sonst offizielles Paket von nodejs.org in den eigenen Ordner.
node_ok() { [ -x "$1/node" ] && [ -x "$1/npm" ] && [ "$("$1/node" -p 'process.versions.node.split(".")[0]')" -ge 20 ]; }
NODEDIR="$APP/node/bin"
if ! node_ok "$NODEDIR"; then
  found="$(command -v node || true)"
  if [ -n "$found" ] && node_ok "$(dirname "$found")"; then
    NODEDIR="$(dirname "$found")"
  else
    step "Node.js 22 nach $APP/node laden"
    case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) fail "Kein Node-Paket für $(uname -m)" ;; esac
    tmp="$(mktemp -d)"
    base=https://nodejs.org/dist/latest-v22.x
    curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
    file="$(awk -v s="-linux-$arch.tar.xz" 'index($2, s) {print $2}' "$tmp/SHASUMS256.txt")"
    [ -n "$file" ] || fail "Node-Paket nicht gefunden"
    curl -fsSL "$base/$file" -o "$tmp/$file"
    (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet) || fail "Prüfsumme von $file stimmt nicht"
    rm -rf "$APP/node" && mkdir -p "$APP/node"
    tar -xJf "$tmp/$file" -C "$APP/node" --strip-components=1
    rm -rf "$tmp"
  fi
fi
export PATH="$NODEDIR:$PATH"

# Rust für den Core: vorhandenes verwenden, sonst über rustup in den eigenen Ordner (nichts davon landet im Profil).
RUST_MIN=1.89
rust_ok() { local v; v="$(cargo --version 2>/dev/null | awk '{print $2}')"; [ -n "$v" ] && [ "$(printf '%s\n' "$RUST_MIN" "$v" | sort -V | head -n1)" = "$RUST_MIN" ]; }
if ! rust_ok; then
  export CARGO_HOME="$APP/rust/cargo" RUSTUP_HOME="$APP/rust/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
  if ! rust_ok; then
    step "Rust nach $APP/rust laden"
    tmp="$(mktemp -d)"
    curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o "$tmp/rustup-init.sh"
    sh "$tmp/rustup-init.sh" -y --no-modify-path --profile minimal --default-toolchain stable </dev/null
    rm -rf "$tmp"
    rust_ok || fail "Rust $RUST_MIN oder neuer ließ sich nicht einrichten"
  fi
fi

# Erst alles neu bauen, dann austauschen: schlägt ein Build fehl, läuft die alte Version weiter.
BUILD="$APP/build"
rm -rf "$BUILD"
mkdir -p "$BUILD/core" "$BUILD/dashboard"

step "Core bauen (beim ersten Mal einige Minuten)"
# Zwischenstände bleiben in app/cache liegen, damit die nächste Aktualisierung schnell geht.
cargo build --release --locked --manifest-path "$ROOT/core/Cargo.toml" --target-dir "$APP/cache/core" </dev/null
cp "$APP/cache/core/release/apex-core" "$BUILD/core/apex-core"

step "Dashboard bauen"
tar -C "$ROOT/dashboard" --exclude=node_modules --exclude=dist -cf - . | tar -C "$BUILD/dashboard" -xf -
(cd "$BUILD/dashboard" && npm ci --no-audit --no-fund </dev/null && VITE_API_URL=/api npm run build </dev/null)

step "Tools einrichten"
[ -x "$APP/venv/bin/python" ] || { rm -rf "$APP/venv"; python3 -m venv "$APP/venv"; }
"$APP/venv/bin/pip" install -q --no-cache-dir -r "$ROOT/tools/requirements.txt" </dev/null

rm -rf "$APP/core" "$APP/tools" "$APP/web" "$APP/server.mjs"
mv "$BUILD/core" "$APP/core"
mv "$BUILD/dashboard/dist" "$APP/web"
cp "$ROOT/dashboard/server.mjs" "$APP/server.mjs"
mkdir -p "$APP/tools"
cp -r "$ROOT/tools/app" "$APP/tools/app"
rm -rf "$BUILD"

# unit <name> <Beschreibung> <Ordner> <Befehl> [VARIABLE=wert …]
unit() {
  local name="$1" desc="$2" dir="$3" cmd="$4"; shift 4
  {
    printf '[Unit]\nDescription=%s\n\n[Service]\nWorkingDirectory=%s\nEnvironmentFile=%s\n' "$desc" "$dir" "$ENVFILE"
    printf 'Environment="%s"\n' "$@"
    printf 'ExecStart=%s\nRestart=always\nRestartSec=3\nNoNewPrivileges=true\n\n[Install]\nWantedBy=default.target\n' "$cmd"
  } > "$UNITS/$name.service"
}
# Die Tools haben keine eigene Anmeldung und sind deshalb nur lokal erreichbar.
unit apex-tools "Apex Tools" "$APP/tools" "\"$APP/venv/bin/python\" -m uvicorn app.main:app --host 127.0.0.1 --port $TOOLS_PORT" \
  "APEX_TASKS_DIR=$DATA/tasks" "PYTHONDONTWRITEBYTECODE=1"
unit apex-core "Apex Core" "$APP/core" "\"$APP/core/apex-core\"" \
  "PORT=$CORE_PORT" "APEX_DB_PATH=$DATA/apex.db" "APEX_FILES_DIR=$DATA" "APEX_TOOLS_URL=http://127.0.0.1:$TOOLS_PORT"
unit apex-web "Apex Dashboard" "$APP" "\"$NODEDIR/node\" server.mjs" \
  "APEX_WEB_DIR=$APP/web" "DASHBOARD_PORT=$DASHBOARD_PORT" "CORE_PORT=$CORE_PORT"

if [ "$START" = 1 ]; then
  step "Dienste starten"
  systemctl --user daemon-reload
  systemctl --user enable apex-tools apex-core apex-web
  systemctl --user restart apex-tools apex-core apex-web
  # Ohne „Linger“ enden die Dienste beim Abmelden.
  loginctl enable-linger "$(id -un)" 2>/dev/null \
    || echo "Hinweis: Damit Apex nach dem Abmelden weiterläuft, einmalig als root: loginctl enable-linger $(id -un)"
  echo "Dashboard: http://$(hostname -I 2>/dev/null | awk '{print $1}'):$DASHBOARD_PORT"
fi
