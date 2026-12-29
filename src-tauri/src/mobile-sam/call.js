import { valideerSamKoppeling, leesSamKoppeling, bewaarSamKoppeling, startMobieleSam, testSamPriveverbinding } from '/sam/transport.js';
const $=id=>document.getElementById(id);
// Dedicated private origin. Never read or transmit the web-dashboard account
// data; the Mac validates the pairing against its own active account.
const owner='private-sam@local.invalid',origin=location.origin;
const labels={unlinked:'Mac nog niet gekoppeld',connecting:'Verbinding maken…',listening:'Sam luistert',thinking:'Sam denkt',speaking:'Sam spreekt',ended:'Gesprek beëindigd',error:'Verbinding niet beschikbaar'};
let control=null,conversation=null,muted=false,phase='ended',rms=-160,raf=0;
function render(state,message){phase=state;$('status').textContent=labels[state];$('detail').textContent=message||({ended:'Tik op de telefoon om Sam te spreken.',unlinked:'Koppel je iPhone eenmalig.',listening:'Privé verbonden met je eigen Sam.'}[state]||'');const live=['connecting','listening','thinking','speaking'].includes(state);$('call').hidden=live||state==='unlinked';$('stop').hidden=!live;$('mute').hidden=!live||state==='connecting';$('pair').hidden=state!=='unlinked';$('repair').hidden=live||state==='unlinked';$('probe').hidden=live;}
function stop(){control?.abort();control=null;conversation?.stop();conversation=null;muted=false;rms=-160;$('mute').setAttribute('aria-pressed','false');$('mute').textContent='Dempen';}
function begin(k){stop();const c=new AbortController();control=c;render('connecting');conversation=startMobieleSam(k,c.signal,(state,details)=>{if(!c.signal.aborted)render(state,details)},(value)=>{rms=value});}
$('call').addEventListener('click',()=>{const k=leesSamKoppeling(owner);if(k)begin(k);else render('unlinked')});
$('stop').addEventListener('click',()=>{stop();render('ended')});
$('mute').addEventListener('click',()=>{muted=!muted;conversation?.mute(muted);$('mute').setAttribute('aria-pressed',String(muted));$('mute').textContent=muted?'Microfoon aan':'Dempen'});
$('pair').addEventListener('submit',e=>{e.preventDefault();const k=valideerSamKoppeling(origin,$('code').value);if(!k){$('detail').textContent='Controleer de koppelcode.';return}try{bewaarSamKoppeling(owner,k)}catch{$('detail').textContent='Koppeling kon niet lokaal worden opgeslagen.';return}$('code').value='';begin(k)});
$('repair').addEventListener('click',()=>{stop();try{bewaarSamKoppeling(owner,null)}catch{}render('unlinked')});
$('probe').addEventListener('click',async()=>{const b=$('probe');b.disabled=true;$('diagnosis').textContent='Verbinding testen…';try{$('diagnosis').textContent=await testSamPriveverbinding(origin)}catch{$('diagnosis').textContent='De test kon niet worden uitgevoerd.'}finally{b.disabled=false}});
function wave(t){const active=['connecting','thinking','speaking','listening'].includes(phase);const a=phase==='speaking'?Math.min(23,Math.max(0,(rms+65)*.55)):phase==='thinking'||phase==='connecting'?5:0;let d='M0 35';for(let x=0;x<=360;x+=3){const fade=Math.sin(Math.PI*x/360)**2;const y=35+Math.sin(x*.09-t*.009)*a*fade;d+=`L${x} ${y.toFixed(2)}`}$('trace').setAttribute('d',d);$('wave').style.opacity=active?'0.85':'0.3';raf=requestAnimationFrame(wave)}
window.addEventListener('pagehide',()=>{stop();cancelAnimationFrame(raf)});window.addEventListener('pageshow',()=>{cancelAnimationFrame(raf);render(leesSamKoppeling(owner)?'ended':'unlinked');raf=requestAnimationFrame(wave)});render(leesSamKoppeling(owner)?'ended':'unlinked');
