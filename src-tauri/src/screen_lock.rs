//! Guard spontaneous audio only, leaving explicit local and remote calls intact.
use std::sync::atomic::{AtomicU64,Ordering};use tauri::Manager;
// One atomic contains state and epoch. Initial unknown is conservatively locked.
static STATE:AtomicU64=AtomicU64::new(1);
// Independent from screen lock: mute only unsolicited output. Background
// specialists and explicit conversations retain their existing permissions.
static MUTE_STATE:AtomicU64=AtomicU64::new(0);
pub fn mute_epoch()->u64{MUTE_STATE.load(Ordering::Acquire)}
fn mute_permitted(automatic:bool,epoch:u64,current:u64)->bool{!automatic||(epoch&1==0&&current==epoch)}
pub fn speech_permitted(automatic:bool,screen_epoch:u64,mute_epoch:u64)->bool{
    permitted(automatic,screen_epoch)&&mute_permitted(automatic,mute_epoch,MUTE_STATE.load(Ordering::Acquire))
}
#[derive(serde::Deserialize)]pub struct SamMute{pub muted:bool}
pub fn set_mute(muted:bool){
    if !changed(&MUTE_STATE,muted){return}
    if muted{
        crate::fish_realtime::cancel_on_lock();
        // Immediately block pending audio via the atomic; stop the currently
        // playing automatic turn on the same AppKit thread as screen lock.
        if let Some(app)=crate::HOOFD_APP.get(){let _=app.run_on_main_thread(||{crate::phonic::stop_automatic_melding();crate::sam::stop_automatic();});}
        else{crate::phonic::stop_automatic_melding();crate::sam::stop_automatic();}
    }
}

extern "C"{fn focus_screen_lock_start();}
pub fn start(){unsafe{focus_screen_lock_start()}}
pub fn locked()->bool{STATE.load(Ordering::Acquire)&1==1}
pub fn epoch()->u64{STATE.load(Ordering::Acquire)}
pub fn permitted(automatic:bool,epoch:u64)->bool{!automatic||(epoch&1==0&&STATE.load(Ordering::Acquire)==epoch)}
fn changed(state:&AtomicU64,locked:bool)->bool{let bit=u64::from(locked);let mut old=state.load(Ordering::Acquire);loop{if old&1==bit{return false}let next=(old&!1).wrapping_add(2)|bit;match state.compare_exchange(old,next,Ordering::AcqRel,Ordering::Acquire){Ok(_)=>return true,Err(v)=>old=v}}}
#[no_mangle]pub extern "C" fn focus_screen_lock_changed(locked:bool){if !changed(&STATE,locked){return}if locked{crate::fish_realtime::cancel_on_lock();crate::phonic::stop_automatic_melding();crate::sam::stop_automatic();}else{crate::phonic::wake_current_research_continuation();}if let Some(window)=crate::HOOFD_APP.get().and_then(|app|app.get_webview_window("main")){let _=window.eval(format!("window.dispatchEvent(new CustomEvent('gskin:screen-lock',{{detail:{{locked:{locked}}}}}))"));}}
#[cfg(test)]mod tests{use super::*;#[test]fn manual_mute_is_only_for_automatic_output(){let s=AtomicU64::new(0);assert!(mute_permitted(true,0,0));assert!(changed(&s,true));assert!(!mute_permitted(true,0,s.load(Ordering::Acquire)));assert!(mute_permitted(false,0,s.load(Ordering::Acquire)));assert!(changed(&s,false));assert!(!mute_permitted(true,0,s.load(Ordering::Acquire)));assert!(mute_permitted(true,s.load(Ordering::Acquire),s.load(Ordering::Acquire)));}#[test]fn state_epoch_changes_only_on_transitions(){let s=AtomicU64::new(1);assert!(!changed(&s,true));assert!(changed(&s,false));let open=s.load(Ordering::Acquire);assert_eq!(open&1,0);assert!(changed(&s,true));assert!(changed(&s,false));assert_ne!(open,s.load(Ordering::Acquire));assert!(permitted(false,1));}}
