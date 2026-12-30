import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {beslisRustGps} from '../lib/gev/kaart-rust-gps.ts';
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
const s=readFileSync('components/FocusKaartDesktop.tsx','utf8');assert.match(s,/locatie\.current=p;setGps\(true\);\s*werkRustGpsBij\(moved\)/);assert.match(s,/rendererGereed\.current=!!actual;[^\n]+werkRustGpsBij\(false\)/);assert.match(s,/if\(actief\)rustGpsWacht\.current=false;else\{setMenu\(false\);wisWerkroute\(false\);terug\(\);\}/);assert.match(s,/else werkRustGpsBij\(true\)/);
console.log('OK: startup GPS before/after renderer ready, same fix flush once, lock/visibility, active cancellation and invalid GPS fallback. Existing active-to-rest path unchanged.');
