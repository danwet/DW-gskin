//! Strict mono 16kHz signed PCM16 WAV. No file, no remote server fallback.
use std::{ffi::{c_char,CStr},path::PathBuf,process::Stdio,time::Duration};
use tokio::{io::{AsyncReadExt,AsyncWriteExt},process::Command};
extern "C"{fn focus_work_web_stt_available()->i32;fn focus_work_web_stt(samples:*const i16,count:usize,out:*mut c_char,cap:usize)->i32;}
fn apple_available()->bool{unsafe{focus_work_web_stt_available()==1}}
// Existing offline V2 test venv and the verified multilingual MLX Whisper
// snapshot. It bundles its tokenizer/mel assets, unlike the newer HF loader.
// Cold local recognition under concurrent Mac load may exceed 30s. The
// enclosing broker still bounds the complete turn to 135s.
const WHISPER_TIMEOUT:Duration=Duration::from_secs(50);
const WHISPER_REVISION:&str="a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb";
fn whisper_install()->Option<(PathBuf,PathBuf,PathBuf)>{
    let home=PathBuf::from(std::env::var_os("HOME")?);
    let venv=home.join("Library/Application Support/Gskin/V2/venv");let python=venv.join("bin/python");
    let package=venv.join("lib/python3.12/site-packages/mlx_whisper");
    let hub=home.join(".cache/huggingface");let snapshot=hub.join("hub/models--mlx-community--whisper-large-v3-turbo/snapshots").join(WHISPER_REVISION);
    if !python.is_file()||!package.join("transcribe.py").is_file()||!package.join("assets/multilingual.tiktoken").is_file()||!package.join("assets/mel_filters.npz").is_file()||!snapshot.join("config.json").is_file()||std::fs::metadata(snapshot.join("weights.safetensors")).ok()?.len()!=1_613_977_612{return None}
    Some((python,snapshot,hub))
}
// The verified local Dutch Whisper snapshot is deterministic. Apple Speech's
// availability can be transient (authorized recognizer but no usable local
// Dutch asset); never choose that uncertain route ahead of the proven model.
#[derive(Debug,PartialEq,Eq)]enum Engine{Whisper,Apple}
fn select_engine(whisper:bool,apple:impl FnOnce()->bool)->Option<Engine>{if whisper{Some(Engine::Whisper)}else if apple(){Some(Engine::Apple)}else{None}}
pub(crate) fn available()->bool{select_engine(whisper_install().is_some(),apple_available).is_some()}
async fn whisper_recognize(samples:Vec<i16>)->Option<String>{
    let (python,snapshot,hub)=whisper_install()?;let mut raw=Vec::with_capacity(samples.len()*2);for sample in samples{raw.extend(sample.to_le_bytes());}
    let mut child=Command::new(python).env_clear().env("HOME",std::env::var_os("HOME")?).env("PATH","/opt/homebrew/bin:/usr/bin:/bin").env("HF_HOME",hub).env("HF_HUB_OFFLINE","1").env("TRANSFORMERS_OFFLINE","1").env("HF_HUB_DISABLE_TELEMETRY","1").env("PYTHONUNBUFFERED","1").args(["-I","-B","-c",include_str!("../../scripts/work-web-whisper.py")]).arg(snapshot).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().ok()?;
    let mut stdin=child.stdin.take()?;let stdout=child.stdout.take()?;
    let data=tokio::time::timeout(WHISPER_TIMEOUT,async{stdin.write_all(&raw).await.ok()?;drop(stdin);raw.fill(0);let mut output=Vec::new();stdout.take(16_385).read_to_end(&mut output).await.ok()?;if output.len()>16_384{return None}let status=child.wait().await.ok()?;status.success().then_some(output)}).await.ok().flatten()?;
    let value:serde_json::Value=serde_json::from_slice(&data).ok()?;let text=value["tekst"].as_str()?.trim();(!text.is_empty()&&text.encode_utf16().count()<=2400).then(||text.to_owned())
}
const MAX_PCM:usize=480_000;
fn wav_pcm(v:&[u8])->Option<Vec<i16>>{
    // The browser emits exactly this fixed 44-byte PCM WAV header; do not
    // accept arbitrary codecs, chunks, inflated lengths or odd samples.
    if v.len()<3244||v.len()>MAX_PCM+44||&v[..4]!=b"RIFF"||&v[8..16]!=b"WAVEfmt "||&v[36..40]!=b"data"{return None}
    let u32at=|n|u32::from_le_bytes(v[n..n+4].try_into().unwrap());let u16at=|n|u16::from_le_bytes(v[n..n+2].try_into().unwrap());
    if u32at(4) as usize+8!=v.len()||u32at(16)!=16||u16at(20)!=1||u16at(22)!=1||u32at(24)!=16000||u32at(28)!=32000||u16at(32)!=2||u16at(34)!=16||u32at(40) as usize+44!=v.len()||(v.len()-44)%2!=0{return None}
    Some(v[44..].chunks_exact(2).map(|p|i16::from_le_bytes([p[0],p[1]])).collect())
}
pub(crate) async fn recognize(bytes:Vec<u8>)->Option<String>{let samples=wav_pcm(&bytes)?;drop(bytes);match select_engine(whisper_install().is_some(),apple_available)?{Engine::Whisper=>return whisper_recognize(samples).await,Engine::Apple=>{}}let task=tokio::task::spawn_blocking(move||{let mut out=[0 as c_char;7201];if unsafe{focus_work_web_stt(samples.as_ptr(),samples.len(),out.as_mut_ptr(),out.len())}!=1{return None}let q=unsafe{CStr::from_ptr(out.as_ptr())}.to_str().ok()?.trim().to_owned();(!q.is_empty()&&q.encode_utf16().count()<=2400).then_some(q)});tokio::time::timeout(Duration::from_secs(22),task).await.ok()?.ok().flatten()}
#[cfg(test)]mod tests{use super::*;
#[test]fn verified_whisper_is_preferred_without_apple_lookup(){assert_eq!(WHISPER_TIMEOUT,Duration::from_secs(50));assert_eq!(select_engine(true,||panic!("must not query transient Apple availability")),Some(Engine::Whisper));assert_eq!(select_engine(false,||true),Some(Engine::Apple));assert_eq!(select_engine(false,||false),None);}
#[tokio::test]#[ignore = "Requires the coordinator's explicitly synthetic local WAV and already installed Whisper model; no real microphone"]async fn live_synthetic_whisper(){let raw=std::fs::read("/private/tmp/focus-work-bridge-synthetic.wav").expect("Only use the generated fictional test fixture");assert!(whisper_install().is_some());let text=recognize(raw).await.expect("offline Whisper should return the synthetic transcript");let lower=text.to_lowercase();assert!(lower.contains("blauwe fiets")&&lower.contains("stil"));println!("Verified synthetic Dutch transcript from Rust subprocess: {text}");}
#[test]fn exact_audio_format_only(){let mut b=Vec::new();b.extend(b"RIFF");b.extend(3236u32.to_le_bytes());b.extend(b"WAVEfmt ");b.extend(16u32.to_le_bytes());b.extend(1u16.to_le_bytes());b.extend(1u16.to_le_bytes());b.extend(16000u32.to_le_bytes());b.extend(32000u32.to_le_bytes());b.extend(2u16.to_le_bytes());b.extend(16u16.to_le_bytes());b.extend(b"data");b.extend(3200u32.to_le_bytes());b.resize(3244,0);assert_eq!(wav_pcm(&b).unwrap().len(),1600);b[22]=2;assert!(wav_pcm(&b).is_none());b[22]=1;b.pop();assert!(wav_pcm(&b).is_none());}}

// Framed private child; no file/recording. Only the exact installed snapshot
// remains warm for an explicitly authenticated call.
pub(crate) struct Worker {
    _child: tokio::process::Child,
    input: tokio::process::ChildStdin,
    output: tokio::process::ChildStdout,
}
impl Worker {
    async fn start() -> Option<Self> {
        let (python,snapshot,hub)=whisper_install()?;
        let mut child=Command::new(python).env_clear().env("HOME",std::env::var_os("HOME")?)
            .env("PATH","/opt/homebrew/bin:/usr/bin:/bin").env("HF_HOME",hub)
            .env("HF_HUB_OFFLINE","1").env("TRANSFORMERS_OFFLINE","1").env("HF_HUB_DISABLE_TELEMETRY","1")
            .env("PYTHONUNBUFFERED","1").args(["-I","-B","-c",include_str!("../../scripts/work-web-whisper.py")])
            .arg(snapshot).arg("--worker").stdin(Stdio::piped()).stdout(Stdio::piped())
            .stderr(Stdio::null()).kill_on_drop(true).spawn().ok()?;
        let input=child.stdin.take()?;let output=child.stdout.take()?;
        let mut worker=Self{_child:child,input,output};
        let ready=worker.read_frame().await?;
        (ready["ready"]==true).then_some(worker)
    }
    async fn read_frame(&mut self)->Option<serde_json::Value>{
        let len=self.output.read_u32_le().await.ok()? as usize;
        if !(1..=16_384).contains(&len){return None}
        let mut data=vec![0;len];self.output.read_exact(&mut data).await.ok()?;
        serde_json::from_slice(&data).ok()
    }
    async fn recognize(&mut self,samples:Vec<i16>)->Option<String>{
        let mut raw=Vec::with_capacity(samples.len()*2);
        for sample in samples{raw.extend(sample.to_le_bytes());}
        self.input.write_u32_le(raw.len() as u32).await.ok()?;
        self.input.write_all(&raw).await.ok()?;raw.fill(0);
        self.input.flush().await.ok()?;
        let value=self.read_frame().await?;
        let text=value["tekst"].as_str()?.trim();
        (!text.is_empty()&&text.encode_utf16().count()<=2400).then(||text.to_owned())
    }
}
pub(crate) async fn prewarm(slot:&tokio::sync::Mutex<Option<Worker>>){
    let mut slot=slot.lock().await;
    if slot.is_none(){
        if let Ok(Some(worker))=tokio::time::timeout(Duration::from_secs(40),Worker::start()).await{
            *slot=Some(worker);
        }
    }
}
pub(crate) async fn warm_recognize(slot:&tokio::sync::Mutex<Option<Worker>>,bytes:Vec<u8>)->Option<String>{
    if whisper_install().is_none(){return recognize(bytes).await}
    let samples=wav_pcm(&bytes)?;drop(bytes);
    tokio::time::timeout(WHISPER_TIMEOUT,async{
        let mut slot=slot.lock().await;
        // Hold the worker locally while processing; cancellation or malformed
        // framing drops the child, never leaves an out-of-sync reusable pipe.
        let mut worker=match slot.take(){Some(w)=>w,None=>Worker::start().await?};
        let text=worker.recognize(samples).await?;
        *slot=Some(worker);Some(text)
    }).await.ok().flatten()
}
