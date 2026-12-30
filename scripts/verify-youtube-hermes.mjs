import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['lib/youtube-hermes-discovery.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {ontdekQuerySlot,schoonOntdekThema,valideerOntdekking,semantischeVolgorde}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
assert.equal(schoonOntdekThema('  acoustic jazz guitar  '),'acoustic jazz guitar');assert.equal(schoonOntdekThema('https://example.com'),'');assert.equal(schoonOntdekThema('single'),'');
assert.deepEqual(ontdekQuerySlot(['a','b','c'],'acoustic jazz guitar'),['a','b','acoustic jazz guitar']);assert.deepEqual(ontdekQuerySlot(['a'],'acoustic jazz guitar'),['a']);
assert.deepEqual(valideerOntdekking({ids:['known','made','known'],thema:'acoustic jazz guitar'},new Set(['known'])),{ids:['known'],thema:'acoustic jazz guitar'});
const rows=Array.from({length:20},(_,i)=>({youtube:String(i)}));const order=semantischeVolgorde(rows,['11','15','19'],new Set(['4','19']),new Set(['15']));assert.deepEqual(order.slice(0,4),rows.slice(0,4));assert.equal(order[4].youtube,'4');assert.equal(order[5].youtube,'11');assert.equal(order[15].youtube,'15');assert.equal(order[19].youtube,'19');assert.equal(new Set(order.map(x=>x.youtube)).size,rows.length);
console.log('YouTube-Hermes: 12 controles geslaagd');
