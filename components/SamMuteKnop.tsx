"use client";
import {Volume2,VolumeX} from 'lucide-react';
import {useWebSamMute,zetWebSamMute} from '@/lib/work-web-sam-mute';
import {useWorkBridgeStatusSnapshot} from '@/lib/work-web-bridge-client';
export function SamMuteKnop({muted,wacht,onToggle,web=false,besluitWacht=false}:{muted:boolean;wacht:boolean;onToggle:()=>void;web?:boolean;besluitWacht?:boolean}){
 const label=!web&&besluitWacht?(muted?"Sam is gemute · wacht op jouw antwoord":"Sam wacht op jouw antwoord"):web?(muted?(wacht?"Sam is gemute · meldingen wachten":"Geluid inschakelen"):"Geluid dempen"):wacht?(muted?"Sam is gemute · meldingen wachten · klik om het signaal te bevestigen":"Terugkoppeling wacht · klik om het signaal te bevestigen"):muted?"Sam mag weer spontaan spreken":"Sam stilzetten";
 return <button type="button" data-sam-mute={web?'web':'native'} aria-pressed={muted} aria-label={label} title={label} onClick={onToggle} className={"focus-ring mr-1 grid h-9 w-9 place-items-center rounded-full hover:bg-black/[0.06] "+(muted?"text-[var(--muted)] bg-black/[0.06]":"text-[var(--ink)]")}>{muted?<VolumeX size={19} strokeWidth={1.7} className={wacht?"focus-mute-meldingen":""}/>:<Volume2 size={19} strokeWidth={1.7} className={!web&&wacht?"focus-mute-meldingen":""}/>}</button>;
}
export function WebSamMuteKnop({account}:{account:string}){const muted=useWebSamMute(account);const status=useWorkBridgeStatusSnapshot(account);return <SamMuteKnop web muted={muted} wacht={status.online&&status.meldingenWachten===true} onToggle={()=>zetWebSamMute(account,!muted)}/>;}
