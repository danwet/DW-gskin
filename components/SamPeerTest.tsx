'use client';
import {useEffect,useRef,useState} from 'react';
import {nieuwPeerTestCode,startPeerTest} from '@/lib/sam-peer-test';
export function SamPeerTest({mac=false}:{mac?:boolean}){
 const [open,setOpen]=useState(mac),[code,setCode]=useState(''),[status,setStatus]=useState(''),[running,setRunning]=useState(false);
 const ctl=useRef<AbortController|null>(null);
 useEffect(()=>()=>ctl.current?.abort(),[]);
 function stop(){ctl.current?.abort();ctl.current=null;setRunning(false);setCode('');}
 function start(){stop();const secret=mac?nieuwPeerTestCode():code.trim();setCode(mac?secret:'');const c=new AbortController();ctl.current=c;setRunning(true);startPeerTest(mac?'mac':'phone',secret,c.signal,message=>{setStatus(message);if(/GESLAAGD|niet gelukt|niet gekoppeld|niet worden|niet beschikbaar|niet starten|gesloten|Geen gekoppelde/.test(message))setRunning(false)});}
 if(!open)return <button type="button" className="text-[12px] text-[var(--muted)] focus-ring rounded-lg px-2 py-1" onClick={()=>setOpen(true)}>Test directe verbinding (tijdelijk)</button>;
 return <div className="flex flex-col gap-2 text-[12px]" aria-label="Tijdelijke WebRTC-test"><p>Alleen een versleutelde ping, zonder microfoon, Phonic of nieuwe koppeling.</p>{mac?code&&<output aria-label="Eenmalige testcode" className="font-mono select-all">{code}</output>:<input type="text" inputMode="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Eenmalige testcode" placeholder="Eenmalige testcode van de Mac" value={code} disabled={running} onChange={e=>setCode(e.target.value)}/>}<button type="button" className="mobiele-sam-koppelknop glas-als-menubalk focus-ring" disabled={running||(!mac&&code.trim().length!==22)} onClick={start}>{mac?'Maak eenmalige testcode':'Test directe verbinding'}</button>{status&&<p role="status">{status}</p>}<button type="button" onClick={()=>{stop();setStatus('');if(!mac)setOpen(false)}} className="focus-ring">{mac?'Stop test':'Sluit test'}</button></div>;
}
