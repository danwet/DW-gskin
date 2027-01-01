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

# Compiling may continue while Focus is open, but installing cannot. Check
# the executable name (not just the app path: a previous bundle can be moved
# while its old executable remains mapped). An unavailable scanner fails shut.
focus_gestopt() {
    scan_status=0
    /usr/bin/pgrep -x gskin >/dev/null || scan_status=$?
    case "$scan_status" in
        1) return 0 ;;
        0) echo 'Focus draait nog. Sluit Focus volledig af (⌘Q), wacht tot het proces weg is en voer alleen de installatie opnieuw uit: /bin/sh scripts/install-mac-app.sh. De gebouwde bundel blijft klaar.' >&2; return 75 ;;
        *) echo 'Kan niet veilig vaststellen of Focus is afgesloten. Installatie niet voortzetten.' >&2; return 1 ;;
    esac
}
focus_gestopt

tijdelijk=$(/usr/bin/mktemp -d /Applications/.gskin-install.XXXXXX)
bewaar_vorige=0
opruimen() {
    if [ -e "$tijdelijk/Vorige.app" ] && [ ! -e "$doel" ]; then
        /bin/mv "$tijdelijk/Vorige.app" "$doel" || return
    fi
    # If a process appeared during/after the bundle switch, the old executable
    # may still be mapped. Never silently delete its backup in that case.
    if [ "$bewaar_vorige" -eq 1 ] && [ -e "$tijdelijk/Vorige.app" ]; then
        echo "Vorige bundel voor veilige controle bewaard: $tijdelijk/Vorige.app" >&2
        return
    fi
    /bin/rm -rf -- "$tijdelijk"
}
trap opruimen EXIT
trap 'exit 1' HUP INT TERM

/usr/bin/ditto "$bron" "$tijdelijk/Gskin.app"
/usr/bin/codesign --verify --strict "$tijdelijk/Gskin.app"
# Copy/signature verification may take time: check again immediately before
# moving the original. Check again in the very short replacement window;
# if Focus started, the EXIT trap restores the previous installation.
focus_gestopt
if [ -e "$doel" ]; then
    /bin/mv "$doel" "$tijdelijk/Vorige.app"
fi
focus_gestopt
/bin/mv "$tijdelijk/Gskin.app" "$doel"
# A launch between the last check and rename is still possible. Do not claim
# the runtime is current; retain the old bundle and return failure. Never
# kill or restart Focus. The new signed bundle is already on disk.
bewaar_vorige=1
if ! focus_gestopt; then
    echo 'Nieuwe bundel staat op schijf, maar Focus is tijdens de installatie gestart. Sluit Focus volledig af en open het opnieuw; verifieer daarna dat het actieve proces de nieuw geïnstalleerde executable gebruikt.' >&2
    exit 75
fi
bewaar_vorige=0
echo "Gskin geïnstalleerd in $doel (nog niet gestart). Open Focus en controleer de actieve executable voordat je een functie test."
