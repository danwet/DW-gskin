"use client";
import {Volume2,VolumeX} from 'lucide-react';
import {useWebSamMute,zetWebSamMute} from '@/lib/work-web-sam-mute';
import {useWorkBridgeStatusSnapshot} from '@/lib/work-web-bridge-client';
export function SamMuteKnop({muted,wacht,besluitWacht=false,onToggle,web=false}:{muted:boolean;wacht:boolean;besluitWacht?:boolean;onToggle:()=>void;web?:boolean}){
 const aandacht=wacht||besluitWacht;
 const besluitLabel=besluitWacht?(muted?"Opdracht wacht op mij · Sam is gemute":"Opdracht wacht op mij · klik om het signaal te bevestigen"):null;
 return <button type="button" data-sam-mute={web?'web':'native'} aria-pressed={muted} aria-label={besluitLabel??(muted?(wacht?"Sam is gemute · meldingen wachten":web?"Geluid inschakelen":"Sam mag weer spontaan spreken"):web?"Geluid dempen":wacht?"Terugkoppeling wacht · klik om het signaal te bevestigen":"Sam stilzetten")} title={besluitLabel??(muted?(wacht?"Sam is gemute · bewaarde meldingen wachten":"Sam is gemute · klik om geluid toe te laten"):!web&&wacht?"Terugkoppeling wacht · klik om het signaal te bevestigen":"Sam muten · geen spontane meldingen")} onClick={onToggle} className={"focus-ring mr-1 grid h-9 w-9 place-items-center rounded-full hover:bg-black/[0.06] "+(muted?"text-[var(--muted)] bg-black/[0.06]":"text-[var(--ink)]")}>{muted?<VolumeX size={19} strokeWidth={1.7} className={aandacht?"focus-mute-meldingen":""}/>:<Volume2 size={19} strokeWidth={1.7} className={!web&&aandacht?"focus-mute-meldingen":""}/>}</button>;
}
export function WebSamMuteKnop({account}:{account:string}){const muted=useWebSamMute(account);const status=useWorkBridgeStatusSnapshot(account);return <SamMuteKnop web muted={muted} wacht={status.online&&status.meldingenWachten===true} onToggle={()=>zetWebSamMute(account,!muted)}/>;}
