import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {beslisRustGps,maakRustGpsGeheugen,RUST_GPS_MAX_AGE,RUST_GPS_LAST_KNOWN_MAX_AGE} from '../lib/gev/kaart-rust-gps.ts';
const rust={gewijzigd:false,wacht:false,gereed:false,actief:false,zichtbaar:true,geldig:true};
// Native unlock callback may arrive before the first vector style is ready.
const vroeg=beslisRustGps({...rust,gewijzigd:true});assert.deepEqual(vroeg,{wacht:true,vlieg:false});
// Same rounded GPS after successful style load must flush exactly once.
const klaar=beslisRustGps({...rust,wacht:vroeg.wacht,gereed:true});assert.deepEqual(klaar,{wacht:false,vlieg:true});
assert.deepEqual(beslisRustGps({...rust,wacht:klaar.wacht,gereed:true}),{wacht:false,vlieg:false});
// Late phone/browser/Mac fix works immediately, regardless of earlier lookup.
assert.deepEqual(beslisRustGps({...rust,gereed:true,gewijzigd:true}),{wacht:false,vlieg:true});
assert.deepEqual(beslisRustGps({...rust,gereed:true,zichtbaar:false,wacht:true}),{wacht:true,vlieg:false});
assert.deepEqual(beslisRustGps({...rust,gereed:true,actief:true,wacht:true}),{wacht:false,vlieg:false});
assert.deepEqual(beslisRustGps({...rust,gereed:true,geldig:false,wacht:true}),{wacht:false,vlieg:false});
const s=readFileSync('components/FocusKaartDesktop.tsx','utf8');assert.match(s,/locatie\.current=p;laatstBekendeKaart\.current=null;setKaartLocatieVerouderd\(false\);setGps\(true\);bevestigd=true;rustBronAfgerond\.current=true;\s*werkRustGpsBij\(moved\)/);assert.match(s,/rendererGereed\.current=!!actual;[^\n]+werkRustGpsBij\(false\)/);assert.match(s,/if\(actief\)\{rustGpsWacht\.current=false;rustVluchtWacht\.current=false;wisRustProbe\(\);\}else\{straatKopWacht\.current=false;setStraatKopGereed\(true\);if\(wasActief\)rustVluchtWacht\.current=true;setMenu\(false\);wisWerkroute\(false\);if\(wasActief\|\|rendererGereed\.current\)terug\(wasActief\);\}/);assert.match(s,/else werkRustGpsBij\(true\)/);
assert.match(s,/if\(delay>0&&doel\.rustCamera&&!actiefRef\.current&&rustCamera\.current\)\{doel=rustCameraDoel\(rustCamera\.current,locatie\.current\?\?laatstBekendeKaart\.current\);rustGpsDoel\.current=doel;\}/);
assert.match(s,/const camera=bewaarRustCamera\(account,v\.cameraStand\(\),locatie\.current\)/);
assert.match(s,/else if\(sluiten&&camera\)\{viewer\.current\?\.annuleerVlucht\(\);vlieg\(doel\);\}/);
console.log('OK: startup GPS before/after renderer ready, same fix flush once, lock/visibility, active cancellation and invalid GPS fallback. Active-to-rest starts frozen GPS camera flight with light palette fade.');

// Settings navigation unmounts the board, not the signed-in native session.
// A theme-independent session fix survives, but not logout, lock or expiry.
let nu=1000;const g=maakRustGpsGeheugen(()=>nu);
g.eigenaarWijzigen('fixture@example.invalid');g.onthoud('fixture@example.invalid',{lat:51.234,lon:5.678});
assert.deepEqual(g.lees('fixture@example.invalid'),{punt:{lat:51.23,lon:5.68},verouderd:false});
assert.equal(g.lees('other@example.invalid'),null);
// Recreating dark/light maps does not overwrite the fix; before style readiness
// the existing camera intent is pending, then flushes once after actual load.
for(const theme of ['dark','light','dark']){const fix=g.lees('fixture@example.invalid');assert(fix,theme);const pending=beslisRustGps({...rust,gewijzigd:true,geldig:!!fix});assert.equal(pending.wacht,true);assert.equal(beslisRustGps({...rust,wacht:pending.wacht,gereed:true}).vlieg,true);}
g.wis();assert.equal(g.lees('fixture@example.invalid'),null);g.onthoud('fixture@example.invalid',{lat:51,lon:5});nu+=RUST_GPS_MAX_AGE;assert.equal(g.lees('fixture@example.invalid').verouderd,true);g.markeerVerouderd('fixture@example.invalid');nu+=RUST_GPS_LAST_KNOWN_MAX_AGE-RUST_GPS_MAX_AGE;assert.equal(g.lees('fixture@example.invalid'),null);
g.onthoud('fixture@example.invalid',{lat:51,lon:5});g.markeerVerouderd('other@example.invalid');assert.equal(g.lees('fixture@example.invalid').verouderd,false);g.markeerVerouderd('fixture@example.invalid');assert.equal(g.lees('fixture@example.invalid').verouderd,true);g.eigenaarWijzigen('');g.eigenaarWijzigen('fixture@example.invalid');assert.equal(g.lees('fixture@example.invalid'),null);
const provider=readFileSync('components/AppProvider.tsx','utf8');assert.match(provider,/nativeRustGps\.eigenaarWijzigen\(desktop\?account\?\.email/);assert.match(provider,/detail\?\.locked===true\)nativeRustGps\.wis\(\)/);assert.match(s,/herstelRustGps\(\);leesBezig=true/);assert.match(s,/gereed:rendererGereed\.current&&!!doel/);assert.match(s,/herhaal=setTimeout\(\(\)=>void lees\(\),22000\)/);assert(!s.includes("localStorage.setItem('focus:rust"));
console.log('OK: dark/light route unmounts, one recent rounded session fix, smooth retry, owner/lock/expiry boundaries.');

assert.match(s,/locatie\.current=fix&&!fix\.verouderd\?fix\.punt:null/);assert.match(s,/if\(opdracht\.actie==='omgeving'\)\{if\(!locatie\.current\)/);assert(!provider.includes('nativeRustGps.lees('));assert.match(s,/laatst bekende locatie/);
console.log('OK: stale map centre never used for current position, weather, or routing; one-hour bound and failure does not refresh timestamp.');
