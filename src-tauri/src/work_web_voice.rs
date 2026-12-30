//! Local Chatterbox V3 synthesis only. Fixed installed model/reference, no
//! cloud fallback, no playback, no cache/logging of the remote answer.
use std::{path::PathBuf,process::Stdio,time::Duration};
use tokio::{io::{AsyncReadExt,AsyncWriteExt},process::Command,sync::Mutex};
use serde_json::json;
const MAX_WAV:usize=2_000_000;static SLOT:Mutex<()>=Mutex::const_new(());
fn root()->Option<PathBuf>{Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Gskin/Sam"))}
fn model_present(p:&std::path::Path,repo:&str,file:&str)->bool{let r=p.join("hf/hub").join(repo);let Ok(v)=std::fs::read_to_string(r.join("refs/main"))else{return false};let rev=v.trim();!rev.is_empty()&&rev.len()<=128&&rev.bytes().all(|c|c.is_ascii_hexdigit())&&r.join("snapshots").join(rev).join(file).is_file()}
pub(crate) fn available()->bool{root().is_some_and(|p|p.join("venv/bin/python").is_file()&&p.join("reference.wav").is_file()&&model_present(&p,"models--mlx-community--chatterbox-multilingual-v3","model.safetensors")&&model_present(&p,"models--mlx-community--S3TokenizerV2","model.safetensors"))}
fn valid_wav(data:&[u8])->bool{if data.len()<=44||data.len()>MAX_WAV||&data[..4]!=b"RIFF"||&data[8..16]!=b"WAVEfmt "||&data[36..40]!=b"data"{return false}let u32at=|n|u32::from_le_bytes(data[n..n+4].try_into().unwrap());let u16at=|n|u16::from_le_bytes(data[n..n+2].try_into().unwrap());u32at(4) as usize+8==data.len()&&u32at(16)==16&&u16at(20)==1&&u16at(22)==1&&(16000..=48000).contains(&u32at(24))&&u16at(32)==2&&u16at(34)==16&&u32at(28)==u32at(24)*2&&u32at(40) as usize+44==data.len()&&(data.len()-44)%2==0}
pub(crate) async fn synthesize(text:&str)->Option<Vec<u8>>{
    // Do not silently truncate an answer and present partial speech as complete.
    if text.trim().is_empty()||text.encode_utf16().count()>460||!available(){return None}
    let _slot=tokio::time::timeout(Duration::from_secs(1),SLOT.lock()).await.ok()?;let p=root()?;
    // Preserve the installed Sam V3 reference/model. Numerical normalisation
    // is the existing Focus helper, prepended to the standalone synth script.
    let script=format!("{}\n{}",include_str!("../../scripts/voice-text.py"),include_str!("../../scripts/sam-spraak.py").replace("tekstsegmenten(request[\"tekst\"])","tekstsegmenten(normaliseer_spraakwaarden(request[\"tekst\"]))"));
    let script=script.replace("from __future__ import annotations\n","");
    let input=json!({"tekst":text,"stem":{"expressie":0.4,"cfg":0.3,"temperatuur":0.45,"pauze":0.45,"seed":54,"herhalingsstraf":1.2,"minP":0.05,"topP":1.0}}).to_string();
    let mut child=Command::new(p.join("venv/bin/python")).env_clear().env("HOME",std::env::var_os("HOME")?).env("PATH","/opt/homebrew/bin:/usr/bin:/bin").env("HF_HOME",p.join("hf")).env("HF_HUB_OFFLINE","1").env("TRANSFORMERS_OFFLINE","1").env("HF_HUB_DISABLE_TELEMETRY","1").env("PYTHONUNBUFFERED","1").arg("-c").arg(script).current_dir(&p).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().ok()?;
    let mut stdin=child.stdin.take()?;let stdout=child.stdout.take()?;let bytes=tokio::time::timeout(Duration::from_secs(55),async{stdin.write_all(input.as_bytes()).await.ok()?;drop(stdin);let mut buffer=Vec::new();stdout.take((MAX_WAV+1) as u64).read_to_end(&mut buffer).await.ok()?;if !valid_wav(&buffer){return None}child.wait().await.ok()?.success().then_some(buffer)}).await.ok().flatten()?;Some(bytes)
}
#[cfg(test)]mod tests{use super::*;#[test]fn wav_is_bounded_and_complete(){let mut b=vec![0;46];b[..4].copy_from_slice(b"RIFF");b[4..8].copy_from_slice(&38u32.to_le_bytes());b[8..16].copy_from_slice(b"WAVEfmt ");b[16..20].copy_from_slice(&16u32.to_le_bytes());b[20..22].copy_from_slice(&1u16.to_le_bytes());b[22..24].copy_from_slice(&1u16.to_le_bytes());b[24..28].copy_from_slice(&24000u32.to_le_bytes());b[28..32].copy_from_slice(&48000u32.to_le_bytes());b[32..34].copy_from_slice(&2u16.to_le_bytes());b[34..36].copy_from_slice(&16u16.to_le_bytes());b[36..40].copy_from_slice(b"data");b[40..44].copy_from_slice(&2u32.to_le_bytes());assert!(valid_wav(&b));b.pop();assert!(!valid_wav(&b));assert!(!valid_wav(&[0;46]));}}
