//! Narrow, explicit-user-turn-only Hue operation. Neither the bridge address,
//! credentials, device IDs nor raw speech are ever exposed to the voice tool.
use serde::Deserialize;
use serde_json::{json,Value};
use std::sync::Mutex;
use std::time::{Duration,Instant};
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum Command{Dim(u8),Aan,Uit,Avond,Lezen,Film}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Parameters{actie:String,niveau:u8,scene:String}
fn parameter(v:&Value)->Option<Command>{
 let p:Parameters=serde_json::from_value(v.clone()).ok()?;
 match (p.actie.as_str(),p.niveau,p.scene.as_str()){
  ("dim",0,"geen")|("uit",0,"geen")=>Some(Command::Uit),
  ("dim",n,"geen") if n<=100=>Some(Command::Dim(n)),
  ("aan",0,"geen")=>Some(Command::Aan),
  ("scene",40,"avond")=>Some(Command::Avond),
  ("scene",100,"lezen")=>Some(Command::Lezen),
  ("scene",30,"film")=>Some(Command::Film),
  _=>None
 }
}
fn number(s:&[&str])->Option<u8>{
 if s.iter().any(|w|w.bytes().all(|b|b.is_ascii_digit()))&&s.len()!=1{return None}
 let s=s.join("").replace('é',"e").replace('ë',"e");
 if let Ok(n)=s.parse::<u8>(){return (n<=100).then_some(n)}
 let units=["nul","een","twee","drie","vier","vijf","zes","zeven","acht","negen"];
 let teens=["tien","elf","twaalf","dertien","veertien","vijftien","zestien","zeventien","achttien","negentien"];
 let tens=["","", "twintig","dertig","veertig","vijftig","zestig","zeventig","tachtig","negentig"];
 if let Some(i)=units.iter().position(|u|*u==s){return Some(i as u8)}
 if let Some(i)=teens.iter().position(|u|*u==s){return Some((10+i) as u8)}
 if s=="honderd"||s=="eenhonderd"{return Some(100)}
 for (i,t) in tens.iter().enumerate().skip(2){if *t==s{return Some((i*10) as u8)}for (j,u) in units.iter().enumerate().skip(1){if s==format!("{u}en{t}"){return Some((i*10+j) as u8)}}}
 None
}
fn explicit_command(input:&str)->Option<Command>{
 if input.is_empty()||input.chars().count()>250||input.contains('"')||input.contains('“')||input.contains('”'){return None}
 // Reject decimal, signed and range numbers rather than normalizing them to
 // a different integer. Sentence punctuation around ordinary words is fine.
 if input.as_bytes().windows(2).any(|p|matches!(p[0],b'-'|b'+'|b'.'|b',')&&p[1].is_ascii_digit())||input.contains('−'){return None}
 let norm=input.to_lowercase().replace('%'," procent ");
 let mut words:Vec<&str>=norm.split(|c:char|!c.is_alphanumeric()).filter(|w|!w.is_empty()).collect();
 if words.iter().any(|w|matches!(*w,"niet"|"geen"|"misschien"|"later"|"morgen"|"straks"|"voortaan"|"altijd"|"nooit"|"als"|"wanneer"|"zei"|"gezegd"|"voorbeeld"|"nieuws"|"stel"|"voorstel"|"uitleg")){return None}
 if words.first().is_some_and(|w|matches!(*w,"hey"|"he"|"hé")){words.remove(0);}
 if words.first()==Some(&"sam"){words.remove(0);}
 words.retain(|w|!matches!(*w,"even"|"graag"|"alsjeblieft"|"alstublieft"|"eens"|"nu"|"aub"));
 let polite=if words.len()>=2&&matches!(words[0],"kun"|"kan"|"wil"|"zou"|"mag")&&matches!(words[1],"je"|"jij"){words.drain(..2);true}
 else if words.starts_with(&["ik","wil","dat","je"]){words.drain(..4);true}else{false};
 let imperative=words.first().is_some_and(|w|matches!(*w,"zet"|"dim"|"doe"|"schakel"));
 if imperative{words.remove(0);}
 if !imperative&&!polite{return None}
 if matches!(words.first(),Some(&"mijn"|&"de"|&"het")){words.remove(0);}
 let target=words.first().copied()?;
 if !matches!(target,"licht"|"lichten"|"verlichting"|"lampen"|"hue"|"lichtscène"|"lichtscene"|"scène"|"scene"){return None}
 words.remove(0);
 let had_verb=words.last().is_some_and(|w|matches!(*w,"zetten"|"dimmen"|"doen"|"schakelen"));
 if had_verb{words.pop();}
 if polite&&!imperative&&!had_verb{return None}
 if words==["aan"]&& !matches!(target,"scène"|"scene"|"lichtscène"|"lichtscene"){return Some(Command::Aan)}
 if words==["uit"]{return Some(Command::Uit)}
 if words.first().is_some_and(|w|matches!(*w,"op"|"naar"|"tot")){words.remove(0);}
 if words.last()==Some(&"aan"){words.pop();}
 if words==["avond"]{return Some(Command::Avond)}
 if words==["lezen"]{return Some(Command::Lezen)}
 if words==["film"]{return Some(Command::Film)}
 // A percentage is mandatory; no guesses about other values or rooms.
 if words.last()!=Some(&"procent"){return None}
 words.pop();
 let n=number(&words)?;Some(if n==0{Command::Uit}else{Command::Dim(n)})
}
pub(crate) fn configure(cfg:&mut Value){
 let prompt=cfg["system_prompt"].as_str().unwrap_or("");
 cfg["system_prompt"]=json!(format!("{prompt}
Je mag de twee in Focus geconfigureerde Hue-lampen uitsluitend bedienen wanneer de eigenaar in zijn zojuist voltooide live spreekbeurt zelf een duidelijke actuele opdracht geeft. Gebruik hue_bedien direct, zonder achtergrondonderzoek of hangup. Voor helderheid is actie dim, niveau het exact uitgesproken gehele percentage 0–100, scene geen. Voor 'aan' of 'uit': actie aan/uit, niveau 0, scene geen. Voor expliciete bestaande scène avond/lezen/film: actie scene, niveau respectievelijk 40/100/30, scene de betreffende naam. Geen andere apparaten, aparte lampen, kamers, tijden, routines, toekomstige, hypothetische, geciteerde opdrachten of werkafspraken uitvoeren. Vraag om een duidelijke nieuwe opdracht bij onduidelijkheid of weigering. Zeg pas dat het is gelukt als de tool beide lampen daadwerkelijk heeft bevestigd; anders meld je de mogelijke gedeeltelijke wijziging eerlijk. Geen adres, sleutel of lamp-ID vragen of versturen."));
 if let Some(tools)=cfg["tools"].as_array_mut(){tools.push(json!({"type":"custom_websocket","tool_schema":{"type":"function","function":{"name":"hue_bedien","description":"Bedien alleen de al gekoppelde twee Hue-lampen, op duidelijke expliciete actuele opdracht van de gebruiker: helderheid 0–100 procent, aan, uit, of een bestaande scène avond (40%), lezen (100%) of film (30%). Wacht op werkelijke bevestiging.","parameters":{"type":"object","properties":{"actie":{"type":"string","enum":["dim","aan","uit","scene"]},"niveau":{"type":"integer","minimum":0,"maximum":100},"scene":{"type":"string","enum":["geen","avond","lezen","film"]}},"required":["actie","niveau","scene"],"additionalProperties":false},"strict":true}},"execution_mode":"sync","tool_call_output_timeout_ms":18000,"require_speech_before_tool_call":false,"can_run_during_user_speech":false,"uninterruptible":true}));}
}
#[derive(Clone)]
pub(crate) struct Permit{pub(crate) account:String,pub(crate) command:Command,epoch:u64,lock_epoch:u64}
#[derive(Default)]
struct State{epoch:u64,used:bool,done:Option<Instant>,grant:Option<(String,Instant,Permit)>}
static STATE:Mutex<State>=Mutex::new(State{epoch:0,used:false,done:None,grant:None});
pub(crate) fn reset(){if let Ok(mut s)=STATE.lock(){s.epoch=s.epoch.wrapping_add(1);s.used=false;s.done=None;s.grant=None;}}
pub(crate) fn finished(){if let Ok(mut s)=STATE.lock(){s.done=Some(Instant::now());}}
pub(crate) fn grant(account:&str,id:&str,speech:&str,args:&Value)->bool{
 if id.is_empty()||id.len()>128||!crate::phonic::hue_session_ok(account)||crate::screen_lock::locked(){return false}
 let Some(command)=explicit_command(speech)else{return false};if parameter(args)!=Some(command){return false}
 let Ok(mut state)=STATE.lock()else{return false};if state.used||!state.done.is_some_and(|t|t.elapsed()<=Duration::from_secs(12)){return false}
 let lock_epoch=crate::screen_lock::epoch();if !crate::screen_lock::permitted(true,lock_epoch){return false}
 let permit=Permit{account:account.to_owned(),command,epoch:state.epoch,lock_epoch};
 state.used=true;state.grant=Some((id.to_owned(),Instant::now(),permit));true
}
pub(crate) fn take(account:&str,id:&str)->Option<Permit>{
 let permit={let mut s=STATE.lock().ok()?;let (n,at,p)=s.grant.as_ref()?;if n!=id||p.account!=account||at.elapsed()>Duration::from_secs(8){return None} s.grant.take()?.2};
 permit.allowed().then_some(permit)
}
impl Permit{
 pub(crate) fn allowed(&self)->bool{crate::phonic::hue_session_ok(&self.account)&&crate::screen_lock::permitted(true,self.lock_epoch)&&STATE.lock().ok().is_some_and(|s|s.epoch==self.epoch)}
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn explicit_only_and_exact_params(){
 for (input,expected) in [
  ("Hé Sam, zet mijn verlichting op 30%.",Command::Dim(30)),
  ("Kun je de lampen op dertig procent zetten?",Command::Dim(30)),
  ("Dim de verlichting naar vijfendertig procent.",Command::Dim(35)),
  ("Doe de lampen uit.",Command::Uit),("Zet het licht aan.",Command::Aan),
  ("Zet de lichtscène film aan.",Command::Film),
  ("Schakel mijn verlichting op honderd procent.",Command::Dim(100))
 ]{assert_eq!(explicit_command(input),Some(expected),"{input}");}
 for input in ["Wat is de verlichting op 30 procent?","Zet mijn verlichting niet op 30%.","Zanger zegt: zet mijn verlichting op 30%.","Stel dat ik wil dat je de verlichting op 30 procent zet","Zet de lamp in de slaapkamer op 30%.","Zet mijn verlichting op 130%.","Zet mijn verlichting op -30%.","Zet mijn verlichting op 3.0%.","Zet mijn verlichting op 3,0%.","Zet mijn verlichting op 3 0%.","Als ik thuiskom zet mijn verlichting op 30 procent.","Ik wil voortaan mijn verlichting op 30 procent zetten.", "Kun je de verlichting op 30%?", "Zet mijn verlichting op 30 en 40 procent."]{assert_eq!(explicit_command(input),None,"{input}");}
 assert_eq!(parameter(&json!({"actie":"dim","niveau":30,"scene":"geen"})),Some(Command::Dim(30)));
 assert_eq!(parameter(&json!({"actie":"dim","niveau":101,"scene":"geen"})),None);
 assert_eq!(parameter(&json!({"actie":"scene","niveau":30,"scene":"avond"})),None);
 assert_eq!(parameter(&json!({"actie":"aan","niveau":0,"scene":"geen","lamp":1})),None);
 }
}
