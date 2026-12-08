#!/usr/bin/env bash
# Dev-only: run the Electron app on a Linux box without a desktop, using a
# library sysroot unpacked under .cache/ (never installed system-wide).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SR="$ROOT/.cache/sysroot"
export LD_LIBRARY_PATH="$SR/usr/lib/aarch64-linux-gnu:$SR/lib/aarch64-linux-gnu:$SR/usr/lib/x86_64-linux-gnu:$SR/lib/x86_64-linux-gnu:$SR/usr/lib"
export GSETTINGS_SCHEMA_DIR="$SR/usr/share/glib-2.0/schemas" GDK_BACKEND=x11
export FONTCONFIG_FILE="$ROOT/.cache/fonts.conf"
export XDG_CONFIG_HOME="$ROOT/.cache/xdg/config" XDG_CACHE_HOME="$ROOT/.cache/xdg/cache" XDG_DATA_HOME="$ROOT/.cache/xdg/data" HOME="$ROOT/.cache/home"
export TMPDIR="$ROOT/.cache/tmp"
mkdir -p "$TMPDIR" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$HOME" "$ROOT/.cache/xkb-out"
cat > "$FONTCONFIG_FILE" <<CONF
<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig><dir>$SR/usr/share/fonts</dir><cachedir>$ROOT/.cache/fontcache</cachedir>
<alias><family>sans-serif</family><prefer><family>Liberation Sans</family><family>DejaVu Sans</family></prefer></alias>
<alias><family>system-ui</family><prefer><family>Liberation Sans</family></prefer></alias></fontconfig>
CONF
# Chromium's headless Ozone platform renders offscreen — no X server needed.
# Prefer a Linux Electron unpacked under .cache (node_modules may hold the macOS build).
ELECTRON_BIN="$ROOT/.cache/electron-linux/electron"
[ -x "$ELECTRON_BIN" ] || ELECTRON_BIN="$ROOT/node_modules/electron/dist/electron"
"$ELECTRON_BIN" --no-sandbox --disable-gpu --ozone-platform=headless --enable-features=UseOzonePlatform --disable-dev-shm-usage --ozone-override-screen-size=1440,900 --user-data-dir="$ROOT/.cache/electron-user" "$@"
