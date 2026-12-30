//! A single short-lived, authenticated work-web call. The private model
//! processes own no conversation history; each Hermes turn remains isolated.
use std::sync::{Arc,atomic::{AtomicU64,Ordering}};
use std::time::Duration;
use tokio::sync::{Mutex,watch};
pub(crate) const IDLE:Duration=Duration::from_secs(60);
pub(crate) const PROCESSING:Duration=Duration::from_secs(145);
pub(crate) fn valid_id(id:&str)->bool{
    id.len()==32&&id.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))
}
pub(crate) struct Session{
    pub(crate) id:String,
    stopped:watch::Sender<bool>,
    generation:AtomicU64,
    stt:Mutex<Option<crate::work_web_stt::Worker>>,
    voice:Mutex<Option<crate::work_web_voice::Worker>>,
}
impl Session{
    pub(crate) fn new(id:String)->Arc<Self>{
        let (stopped,_)=watch::channel(false);
        Arc::new(Self{id,stopped,generation:AtomicU64::new(0),stt:Mutex::new(None),voice:Mutex::new(None)})
    }
    pub(crate) fn active(&self)->bool{!*self.stopped.borrow()}
    pub(crate) async fn cancelled(&self){
        let mut rx=self.stopped.subscribe();
        if *rx.borrow(){return}
        let _=rx.changed().await;
    }
    pub(crate) fn cancel(self:&Arc<Self>){
        if self.stopped.send_replace(true){return}
        // Kill idle children now. If a turn holds either lock, cancellation
        // drops its future/locally owned child; the async cleanup is a final
        // guard for a result that raced the cancellation.
        if let Ok(mut slot)=self.stt.try_lock(){slot.take();}
        if let Ok(mut slot)=self.voice.try_lock(){slot.take();}
        let session=self.clone();
        let cleanup=async move{
            session.stt.lock().await.take();
            session.voice.lock().await.take();
        };
        if let Ok(runtime)=tokio::runtime::Handle::try_current(){runtime.spawn(cleanup);}
        else{tauri::async_runtime::spawn(cleanup);}
    }
    pub(crate) fn touch(self:&Arc<Self>,duration:Duration){
        if !self.active(){return}
        let generation=self.generation.fetch_add(1,Ordering::AcqRel)+1;
        let weak=Arc::downgrade(self);
        tokio::spawn(async move{
            tokio::time::sleep(duration).await;
            if let Some(s)=weak.upgrade(){
                if s.generation.load(Ordering::Acquire)==generation{s.cancel();}
            }
        });
    }
    pub(crate) fn prewarm(self:&Arc<Self>){
        let session=self.clone();
        // Only called by explicit authenticated session start, never status.
        // TTS is deliberately lazy; don't prewarm two GPU models in parallel.
        tokio::spawn(async move{
            tokio::select!{
                _=session.cancelled()=>{},
                _=crate::work_web_stt::prewarm(&session.stt)=>{},
            }
        });
    }
    pub(crate) async fn recognize(&self,bytes:Vec<u8>)->Option<String>{
        if !self.active(){return None}
        crate::work_web_stt::warm_recognize(&self.stt,bytes).await
    }
    pub(crate) async fn synthesize(&self,text:&str)->Option<Vec<u8>>{
        if !self.active(){return None}
        crate::work_web_voice::warm_synthesize(&self.voice,text).await
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[tokio::test]
    async fn warm_session_id_expiry_and_cancel_without_models(){
        assert!(!valid_id("ABC"));let id="a".repeat(32);assert!(valid_id(&id));
        let s=Session::new(id);
        s.touch(Duration::from_secs(10));
        s.touch(Duration::from_millis(10));
        assert_eq!(s.generation.load(Ordering::Acquire),2);
        tokio::time::timeout(Duration::from_secs(1),s.cancelled()).await.unwrap();assert!(!s.active());
    }
}
