import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['lib/work-web-sam.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {leesSamWebAudio,leesSamWebAntwoord,korteSamWebContext,maakSamVraagWav,maakSamWebTurn}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const wav=Buffer.alloc(64);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVE',8);wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
const audio={mime:'audio/wav',base64:wav.toString('base64')};
assert.equal(leesSamWebAudio(audio).byteLength,wav.length);
for(const bad of [{...audio,mime:'text/html'},{...audio,base64:'https://example.invalid/audio'},{...audio,base64:Buffer.alloc(64).toString('base64')},{...audio,base64:'A'.repeat(8000004)}])assert.equal(leesSamWebAudio(bad),null);
assert.deepEqual(leesSamWebAntwoord({antwoord:' Een test. ',audio}),{antwoord:'Een test.',audio});
assert.deepEqual(leesSamWebAntwoord({antwoord:'Tekst alleen'}),{antwoord:'Tekst alleen',audio:null});
assert.equal(leesSamWebAntwoord({antwoord:'<'.repeat(4001)}),null);
assert.equal(korteSamWebContext(Array.from({length:5},(_,i)=>({vraag:'x'.repeat(2500),antwoord:String(i)}))).length,3);
const bounded=korteSamWebContext([{vraag:'a'.repeat(2400),antwoord:'b'.repeat(4000)}]);assert.equal(bounded[0].vraag.length,350);assert.equal(bounded[0].antwoord.length,650);
const opname=maakSamVraagWav([new Uint8Array(640)]);const canon=new DataView(leesSamWebAudio(opname));assert.equal(canon.byteLength,684);assert.equal(canon.getUint32(24,true),16000);assert.equal(canon.getUint16(22,true),1);assert.equal(canon.getUint16(34,true),16);assert.equal(canon.getUint32(40,true),640);assert.equal(maakSamVraagWav([]),null);assert.equal(maakSamVraagWav([new Uint8Array(639)]),null);assert.equal(maakSamVraagWav(Array(751).fill(new Uint8Array(640))),null);assert.equal(leesSamWebAudio(maakSamVraagWav(Array(750).fill(new Uint8Array(640)))).byteLength,480044);
const ui=readFileSync('components/WebSamLijnen.tsx','utf8'),portal=readFileSync('components/GskinBriefingSpraak.tsx','utf8'),shell=readFileSync('components/AppShell.tsx','utf8');
assert.match(shell,/const webSamAccount = !desktop && bredeInstellingen && documentNaastWeer && agendaKolom && pathname === "\/"/);
assert.match(shell,/<WebSamLijnen key=\{webSamAccount\} account=\{webSamAccount\} stemming="rust"/);
assert.match(shell,/BriefingLijnenPlek.Provider value=\{desktop \? briefingPlek : null\}/);
assert(!portal.includes('<WebSamLijnen'),'Web line must not depend on the native briefing mount');
assert.match(ui,/workBridgeRequest\(spraak\?\{capability:'hermes-audio'/);assert.match(ui,/capability:'hermes',vraag:tekst/);
assert.match(ui,/c\.signal/);assert.match(ui,/openSamWebAudio\(\)/);assert.match(ui,/visibilitychange/);assert.match(ui,/audio\?\.stop/);assert.match(ui,/autoTurn:true/);assert.match(ui,/spraak:wilAudio/);
assert(!/SpeechRecognition|speechSynthesis|\/native\/|WebSocket\(/.test(ui));
console.log('Sam web: bounded local WAV, text fallback, bounded history, explicit desktop bridge, cancel and no external speech route');


// Synthetic PCM frames only. Silence never uploads; short voiced turn is
// bounded, includes pre-roll, and ends without a manual send button.
const frame=(amp)=>{const a=new Uint8Array(640),d=new DataView(a.buffer);for(let n=0;n<320;n++)d.setInt16(n*2,Math.round(amp*Math.sin(n*.13)),true);return a;};
let turn=maakSamWebTurn(),res;for(let i=0;i<400;i++)res=turn.push(frame(0));assert.equal(res.end,true);assert.equal(res.audio,null);
turn=maakSamWebTurn();for(let i=0;i<10;i++)turn.push(frame(0));for(let i=0;i<30;i++)res=turn.push(frame(5000));assert.equal(res.spraak,true);for(let i=0;i<36;i++)res=turn.push(frame(0));assert.equal(res.end,true);assert(leesSamWebAudio(res.audio));
turn=maakSamWebTurn();for(let i=0;i<4;i++)turn.push(frame(6000));for(let i=0;i<36;i++)res=turn.push(frame(0));assert.equal(res.end,true);assert.equal(res.audio,null,'brief spike is not a question');
const map=leesSamWebAntwoord({antwoord:'Files',kaart:{laag:'verkeer'}});assert.deepEqual(map.kaart,{laag:'verkeer'});assert.equal(leesSamWebAntwoord({antwoord:'Test',kaart:{laag:'private'}}).kaart,undefined);
console.log('Automatic voice turn: no silence upload, short spike rejection, bounded speech/quiet end and browser-only map hint.');
