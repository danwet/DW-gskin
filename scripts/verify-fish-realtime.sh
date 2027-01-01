#!/bin/sh
# Offline protocol regression; does not open a socket, microphone or provider.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TEMP=$(mktemp -d "${TMPDIR:-/tmp}/focus-fish-test.XXXXXX")
trap 'rm -rf "$TEMP"' EXIT HUP INT TERM
clang -fobjc-arc -framework Foundation -I "$ROOT/src-tauri/src" "$ROOT/src-tauri/src/FishRealtime.m" "$ROOT/scripts/verify-fish-realtime.m" -o "$TEMP/test"
"$TEMP/test"
