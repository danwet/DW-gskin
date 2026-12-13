#!/bin/sh
set -eu

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
bron="$repo/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Gskin.app"
doel=/Applications/Gskin.app
identifier=me.danwet.gskin

lees_identifier() {
    /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$1/Contents/Info.plist"
}

if [ "$(lees_identifier "$bron")" != "$identifier" ]; then
    echo "De gebouwde bundel is geen Gskin-app." >&2
    exit 1
fi
if [ -L "$doel" ] || { [ -e "$doel" ] && [ "$(lees_identifier "$doel")" != "$identifier" ]; }; then
    echo "$doel is geen vervangbare Gskin-installatie." >&2
    exit 1
fi

tijdelijk=$(/usr/bin/mktemp -d /Applications/.gskin-install.XXXXXX)
opruimen() {
    if [ -e "$tijdelijk/Vorige.app" ] && [ ! -e "$doel" ]; then
        /bin/mv "$tijdelijk/Vorige.app" "$doel" || return
    fi
    /bin/rm -rf -- "$tijdelijk"
}
trap opruimen EXIT
trap 'exit 1' HUP INT TERM

/usr/bin/ditto "$bron" "$tijdelijk/Gskin.app"
/usr/bin/codesign --verify --strict "$tijdelijk/Gskin.app"
if [ -e "$doel" ]; then
    /bin/mv "$doel" "$tijdelijk/Vorige.app"
fi
/bin/mv "$tijdelijk/Gskin.app" "$doel"
echo "Gskin geïnstalleerd in $doel"
