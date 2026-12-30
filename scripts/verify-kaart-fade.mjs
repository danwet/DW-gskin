import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const css=readFileSync('app/globals.css','utf8');
const regels=css.match(/\.focus-kaart-canvas,\.focus-kaart-sluier\{(-webkit-mask-image:[^}]+)\}/);
assert(regels,'Dezelfde maskering geldt voor kaart en sluier');
for(const regel of regels[1].split(';')){
  assert.match(regel,/linear-gradient\(to right,#000 calc/);
  const stops=[...regel.matchAll(/calc\(100% - ([\d.]+)px\)/g)].map(m=>Number(m[1]));
  assert.deepEqual(stops,[45,40.625,36.25,28.125,20]);
  assert.equal(stops[0]-stops.at(-1),25);
  assert.equal(stops.at(-1),20);
  assert.match(regel,/transparent calc\(100% - 20px\),transparent 100%\)$/);
}
assert(!css.includes('.gskin2-columns .gskin2-context-vak::after {'), 'Linkerpaneel zonder schaduw/fade');
console.log('Scherpe linkerrand; kaartfade rechts: exact 25px uitloop, 20px volledig vrij, beide maskers en bestaande relatieve stopverdeling behouden');
