"use client";
import {useEffect,useRef} from "react";
import {useApp} from "./AppProvider";
import {useInbox} from "./AgentInbox";
import {bewaarPhonicBilling,leesPhonicBilling,parsePhonicBilling,phonicBillingCandidate} from "@/lib/phonic-billing";
import {PHONIC_CONFIG_EVENT} from "@/lib/phonic-live";

/** Piggyback on inbox changes; no polling and no assistant/model call.
 * The only optional extra read is one targeted text preview per relevant,
 * newly seen billing message lacking a cached text. */
export function usePhonicBillingBewaking(){
  const {desktop,account}=useApp();const inbox=useInbox();const owner=account?.email??"";
  const checked=useRef(new Set<string>());
  const pending=useRef(new Map<string,AbortController>());
  useEffect(()=>{
    if(!desktop||!owner)return;
    const run=()=>{
      if(inbox.loading||inbox.error)return;
      const seen=new Set(leesPhonicBilling(owner).map(n=>n.id));
      for(const item of inbox.items){
        if(!item.sourceMessageId||!phonicBillingCandidate(item)||item.mailbox==="fixtures"||Date.now()-Date.parse(item.receivedAt)>62*86400000)continue;
        const id=item.counterpartyMessageId||item.sourceMessageId;
        if(!id||seen.has(id)||checked.current.has(owner+id)||pending.current.has(owner+id))continue;
        const direct=parsePhonicBilling({...item,sourceMessageId:id});
        if(direct){bewaarPhonicBilling(owner,direct);checked.current.add(owner+id);continue;}
        checked.current.add(owner+id);
        if(item.body?.trim())continue;
        const c=new AbortController();pending.current.set(owner+id,c);
        void fetch("/api/inbox/preview?"+new URLSearchParams({id,tekst:"1"}),{cache:"no-store",signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])})
          .then(r=>r.ok?r.text():null).then(body=>{
            if(!body||c.signal.aborted)return;
            const notice=parsePhonicBilling({...item,sourceMessageId:id,body});
            if(notice)bewaarPhonicBilling(owner,notice);
          }).catch(()=>{}).finally(()=>pending.current.delete(owner+id));
      }
    };
    run();window.addEventListener(PHONIC_CONFIG_EVENT,run);
    return()=>window.removeEventListener(PHONIC_CONFIG_EVENT,run);
  },[desktop,owner,inbox.items,inbox.loading,inbox.error]);
  useEffect(()=>()=>{for(const c of pending.current.values())c.abort();pending.current.clear();checked.current.clear();},[owner]);
}
