#!/bin/sh
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$repo"
# Local build-only tools for the bundled WebRTC AEC3 dependency.
# Bootstrap: python3 -m venv "$HOME/.cache/focus/webrtc-build-tools"
# "$HOME/.cache/focus/webrtc-build-tools/bin/pip" install meson==1.13.1 ninja==1.13.2
# rustup component add llvm-tools-preview
if [ -d "$HOME/.cache/focus/webrtc-build-tools/bin" ]; then
    PATH="$HOME/.cache/focus/webrtc-build-tools/bin:$PATH"; export PATH
fi
conf="$HOME/.config/focus/macos-signing-identity"
installed=/Applications/Gskin.app
if [ -f "$conf" ]; then
    identity=$(cat "$conf")
    case "$identity" in *[!A-Fa-f0-9]*|'') echo 'Ongeldige lokale Focus-ondertekeningsidentiteit.' >&2; exit 1;; esac
    if [ "${#identity}" -ne 40 ] || ! /usr/bin/security find-identity -v -p codesigning | /usr/bin/grep -Fq "$identity"; then
        echo 'De vaste Apple-ondertekeningsidentiteit is niet geldig of ontbreekt. Geen ad-hoc terugval.' >&2; exit 1
    fi
    # The certificate and private key never enter this repository. Avoid any
    # stale shell override and demand the explicitly selected local identity.
    APPLE_SIGNING_IDENTITY="$identity" tauri build --target aarch64-apple-darwin --bundles app --config "{\"bundle\":{\"macOS\":{\"signingIdentity\":\"$identity\"}}}"
    app="$repo/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gskin.app"
    /usr/bin/codesign --verify --strict "$app"
    /usr/bin/codesign -d --verbose=4 "$app" 2>&1 | /usr/bin/grep -q '^Authority=Apple Development:' || { echo 'De app is niet met Apple Development ondertekend.' >&2; exit 1; }
    # Check the embedded public certificate against the chosen identity, not
    # just the name. Temporary copies are public certificates only.
    tmp=$(/usr/bin/mktemp -d /tmp/focus-signing.XXXXXX)
    trap 'rm -rf "$tmp"' EXIT
    /usr/bin/codesign -d --extract-certificates="$tmp/cert" "$app" >/dev/null 2>&1
    actual=$(/usr/bin/openssl x509 -inform DER -in "$tmp/cert0" -noout -fingerprint -sha1 | /usr/bin/sed 's/.*=//;s/://g')
    [ "$actual" = "$identity" ] || { echo 'De app heeft niet het gekozen Apple-certificaat.' >&2; exit 1; }
    # No silent identity switch after the first stable installation.
    if [ -e "$installed" ] && /usr/bin/codesign -d --verbose=4 "$installed" 2>&1 | /usr/bin/grep -q '^Authority=Apple Development:'; then
        old=$(/usr/bin/codesign -d -r- "$installed" 2>&1 | /usr/bin/sed -n 's/^designated => //p')
        new=$(/usr/bin/codesign -d -r- "$app" 2>&1 | /usr/bin/sed -n 's/^designated => //p')
        [ -n "$old" ] && [ "$old" = "$new" ] || { echo 'De app-identiteit is veranderd; installatie afgebroken.' >&2; exit 1; }
    fi
else
    if [ -e "$installed" ] && /usr/bin/codesign -d --verbose=4 "$installed" 2>&1 | /usr/bin/grep -q '^Authority=Apple Development:'; then
        echo 'Vaste Focus-ondertekening ontbreekt; geen ad-hoc terugval.' >&2; exit 1
    fi
    tauri build --target aarch64-apple-darwin --bundles app
fi
/bin/sh scripts/install-mac-app.sh
