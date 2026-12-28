import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {maakYoutubeDemping}=createRequire(import.meta.url)("./youtube-duck.js");
function harness(){
 let now=0,id=0;const queue=new Map(),commands=[];
 const controller=maakYoutubeDemping({stuur:v=>commands.push(v),nu:()=>now,plan:fn=>{const key=++id;queue.set(key,{at:now+32,fn});return key;},annuleer:key=>queue.delete(key)});
 const advance=ms=>{const end=now+ms;while(queue.size){const entry=[...queue].sort((a,b)=>a[1].at-b[1].at)[0];if(entry[1].at>end)break;queue.delete(entry[0]);now=entry[1].at;entry[1].fn();}now=end;};
 return {controller,advance,commands};
}
{
 const h=harness();h.controller.leesVolume(80);h.controller.spreek(true);h.advance(700);
 assert.equal(h.controller.stand().volume,24);assert.equal(h.commands.at(-1),24);
 assert(h.commands.length>3&&h.commands.every((v,i)=>i===0||v<=h.commands[i-1]),"Fade is geleidelijk");
 h.controller.leesVolume(24);h.controller.leesVolume(41); // async echo's
 assert.equal(h.controller.stand().basis,80);
 h.controller.spreek(false);h.advance(1220);assert.equal(h.commands.at(-1),80);
 assert.equal(h.controller.stand().basis,80);
}
{
 const h=harness();h.controller.leesVolume(100);h.controller.spreek(true);h.advance(700);
 assert.equal(h.controller.gebruikersVolume(50),15);
 h.controller.leesVolume(15);
 h.controller.spreek(false);h.advance(1220);assert.equal(h.commands.at(-1),50);
}
{
 const h=harness();h.controller.spreek(true);h.advance(700);
 assert.equal(h.commands.length,0,"Zonder bronvolume niets gokken");
 h.controller.leesVolume(60);assert.equal(h.commands.at(-1),18);
 h.controller.spreek(false);h.advance(1220);assert.equal(h.commands.at(-1),60);
}
{
 const h=harness();h.controller.leesVolume(90);h.controller.spreek(true);h.advance(110);const v=h.commands.at(-1);
 h.controller.spreek(false);h.advance(160);assert.equal(h.commands.at(-1),v);h.advance(1200);assert.equal(h.commands.at(-1),90);
 h.controller.spreek(true);h.advance(80);h.controller.spreek(true);h.advance(620);assert.equal(h.commands.at(-1),27);
}
{
 const h=harness();h.controller.leesVolume(80);let gereed=0;
 h.controller.spreek(true,()=>{assert.equal(h.commands.at(-1),24);gereed++;});
 h.advance(500);assert.equal(gereed,0,"Geen start tijdens fade-down");
 h.advance(220);assert.equal(gereed,1,"Pas na de lagere volumestand volgt bevestiging");
 h.advance(10000);assert.equal(h.commands.at(-1),24,"Tijdens Sam-spraak constant gedempt");
 h.controller.spreek(false);h.advance(160);assert.equal(h.commands.at(-1),24,"Korte pauze na het laatste woord");
 h.advance(500);assert(h.commands.at(-1)>24&&h.commands.at(-1)<80,"Geleidelijk herstel");
 h.advance(600);assert.equal(h.commands.at(-1),80);
 h.controller.spreek(true,()=>{gereed++;});h.advance(200);h.controller.spreek(false);h.advance(1250);assert.equal(gereed,1,"Geannuleerde pre-roll bevestigt niet alsnog");
}
console.log("Volumefade 70% relatief, basisherstel, handmatige wijziging, starten tijdens spraak, vertraagde echo en snelle stop: OK");

// Uitvoeren zoals de native initialization_script, met een fictief iframe en
// de echte postMessage-integratie (geen website of video wordt geladen).
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
{
 let now=0,id=0;const rij=new Map(),events={},berichten=[],bediening=[],bevestigingen=[];
 const frame={postMessage:(data,origin)=>berichten.push({data:JSON.parse(data),origin})};
 const window={__gskinPopoutBediening:(opdracht,waarde)=>bediening.push({opdracht,waarde}),addEventListener:(naam,fn)=>events[naam]=fn};
 const env={window,location:{protocol:"http:",hostname:"localhost",pathname:"/api/youtube/player"},
   document:{readyState:"complete",getElementById:()=>({contentWindow:frame})},
   performance:{now:()=>now},setTimeout:(fn,delay)=>{const key=++id;rij.set(key,{at:now+delay,fn});return key;},clearTimeout:key=>rij.delete(key),
   setInterval:()=>1,clearInterval:()=>{},fetch:async(url,opt)=>{if(url==="/native/sam/demping-gereed")bevestigingen.push(JSON.parse(opt.body));return {ok:true,json:async()=>({spreekt:false})};}};
 runInNewContext(readFileSync(new URL("./youtube-duck.js",import.meta.url),"utf8"),env);
 await Promise.resolve();await Promise.resolve();await Promise.resolve();
 const advance=ms=>{const end=now+ms;while(rij.size){const entry=[...rij].sort((a,b)=>a[1].at-b[1].at)[0];if(entry[1].at>end)break;rij.delete(entry[0]);now=entry[1].at;entry[1].fn();}now=end;};
 events.message({origin:"https://www.youtube.com",source:frame,data:JSON.stringify({info:{volume:70}})});
 events.message({origin:"https://wrong.example",source:frame,data:JSON.stringify({info:{volume:100}})});
 window.__gskinSamDemping(true,"test-id");advance(400);assert.equal(bevestigingen.length,0);advance(300);assert.equal(bevestigingen[0].id,"test-id");
 assert.equal(berichten.at(-1).data.args[0],21);
 assert(berichten.every(b=>b.origin==="https://www.youtube.com"&&b.data.func==="setVolume"));
 window.__gskinPopoutBediening("mute");
 assert.equal(bediening.at(-1).opdracht,"mute");
 window.__gskinPopoutBediening("setVolume",60);
 assert.deepEqual(bediening.at(-1),{opdracht:"setVolume",waarde:18});
 window.__gskinSamDemping(false);advance(1220);
 assert.equal(berichten.at(-1).data.args[0],60);
}
console.log("Native speleradapter: alleen volumecommando's, origincontrole, bestaande mute-knop en nieuw gebruikersvolume behouden: OK");
