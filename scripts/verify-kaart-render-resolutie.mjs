import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webKaartRenderSchaal,WEB_KAART_DPR_CAP} from '../lib/gev/kaart-render-resolutie.ts';
// CesiumWidget multiplies DPR by resolutionScale only when its browser-
// recommended CSS-pixel mode is disabled. Guard that exact source contract.
const widget=readFileSync('node_modules/@cesium/engine/Source/Widget/CesiumWidget.js','utf8');
assert.match(widget,/_useBrowserRecommendedResolution\s*\? 1\.0\s*:\s*window\.devicePixelRatio/);assert.match(widget,/pixelRatio \*= widget\._resolutionScale/);
for(const dpr of [.75,1,1.25,1.5,2,3,4])assert.equal(dpr*webKaartRenderSchaal(dpr),Math.min(dpr,WEB_KAART_DPR_CAP));
assert.equal(webKaartRenderSchaal(NaN),1);assert.equal(webKaartRenderSchaal(0),1);
const v=readFileSync('lib/gev/focus-viewer.ts','utf8'),tsx=readFileSync('components/FocusKaartDesktop.tsx','utf8');assert.match(v,/platform:KaartPlatform='native'/);assert.match(v,/useBrowserRecommendedResolution:platform!=='web'/);assert.match(v,/platform==='web'\?webKaartRenderSchaal\(window\.devicePixelRatio\):Math\.min\(1,1\.5\/\(window\.devicePixelRatio\|\|1\)\)/);assert.match(v,/if\(platform!=='web'\)return false/);assert.match(tsx,/maakKaartRenderer\(canvas\.current,credit\.current,platform\)/);
console.log('OK: web Retina DPR2 0.75 → 1.5 framebuffer pixels/CSS-pixel, DPR1 unchanged, high-DPI cap 1.5, native preserves existing settings.');
