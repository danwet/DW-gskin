//! Mac-only live Notes tool. Registered only after an owner-bound, real Drive folder status succeeds.
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use std::{sync::{Mutex,atomic::{AtomicU64,Ordering}},time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
static READY:Mutex<Option<String>>=Mutex::new(None);
pub(crate) fn set_ready(owner:&str,enabled:bool){let active=enabled&&crate::verified_work_owner(owner);if let Ok(mut r)=READY.lock(){if active{*r=Some(owner.to_owned())}else if r.as_deref()==Some(owner){*r=None;CANCEL_GENERATION.fetch_add(1,Ordering::AcqRel);}}if !active{if let Ok(mut b)=BACKGROUND.lock(){if b.as_ref().is_some_and(|b|b.owner==owner){*b=None}}}}
// An explicit combined task survives the routine research handoff, but not a
// lock epoch change, account/capability loss, cancellation or expired job.
struct Background{owner:String,id:u64,epoch:u64,at:Instant,max_age:Duration,query:String,allow_partial:bool,replace:Option<ReplaceTarget>,claim:Option<(String,Job)>}
#[derive(Clone)]struct ReplaceTarget{title:String,known:Option<(String,String)>,variant:String,source:Option<Value>,assignment_ref:Option<String>,single_article:bool}
#[derive(Clone)]struct LastRecipe{owner:String,title:String,id:String,revision:String,at:Instant}
static LAST_RECIPE:Mutex<Option<LastRecipe>>=Mutex::new(None);
static BACKGROUND:Mutex<Option<Background>>=Mutex::new(None);
static CANCEL_GENERATION:AtomicU64=AtomicU64::new(0);
pub(crate) fn cancel_generation()->u64{CANCEL_GENERATION.load(Ordering::Acquire)}
pub(crate) fn combined_intent(t:&str)->bool{
    let n=norm(t);let words=n.split_whitespace().collect::<Vec<_>>();
    let compose=words.contains(&"stel")&&words.contains(&"samen")&&!n.contains("stel dat")&&!n.contains("stel je voor");
    let consent_text=if explicit_partial_authorization(t){n.replace("ook als je niet alles vindt","")}else{n.clone()};
    let memo_intent=if compose{intended(&consent_text.replace("stel ",""),false)}else{intended(&consent_text,false)};
    let memo_words=|w:&str|matches!(w,"memo"|"memos"|"notitie"|"notities"|"document"|"docs");
    let action=|w:&str|matches!(w,"maak"|"maken"|"zet"|"zetten"|"schrijf"|"schrijven"|"bewaar"|"bewaren"|"opslaan"|"sla"|"noteer"|"noteren");
    let direct=words.iter().enumerate().any(|(i,w)|memo_words(w)&&(
        words[i.saturating_sub(6)..i].iter().rposition(|w|action(w)).is_some_and(|j|!words[i.saturating_sub(6)+j+1..i].iter().any(|w|matches!(*w,"top"|"briefje"|"samen"|"hang"|"en")))||
        words[i+1..words.len().min(i+5)].iter().position(|w|action(w)).is_some_and(|j|!words[i+1..i+1+j].iter().any(|w|matches!(*w,"top"|"briefje"|"samen"|"hang"|"en")))));
    memo_intent&&direct&&!recipe_replace_intent(t)&&(compose||words.iter().any(|w|matches!(*w,"zoek"|"zoeken"|"onderzoek"|"onderzoeken"|"vind"|"vinden"|"opzoeken"|"uitzoeken"|"bekijk"|"bekijken"|"haal"|"ophalen"|"vergelijk"|"vergelijken"|"rangschik"|"rangschikken"|"beoordeel"|"beoordelen"|"weer"|"weerbericht"|"weersvoorspelling"|"weersverwachting"))||(words.contains(&"top")&&words.iter().any(|w|matches!(*w,"maak"|"maken"|"geef"|"geven"))))
}
pub(crate) fn cancel_background(){CANCEL_GENERATION.fetch_add(1,Ordering::AcqRel);if let Ok(mut b)=BACKGROUND.lock(){*b=None}}
// Release only the completed research slot after its exact retained memo has
// been queued durably. Do not revoke unrelated work or provider generations.
pub(crate) fn release_research_background(owner:&str,id:u64){if let Ok(mut b)=BACKGROUND.lock(){if b.as_ref().is_some_and(|b|b.owner==owner&&b.id==id&&b.claim.is_none()){*b=None}}}

fn explicit_partial_authorization(text:&str)->bool{
 let n=norm(text);["sla ook op wat je vindt","bewaar ook wat je vindt","ook als je niet alles vindt","ook als het onvolledig is","ook als de uitkomst onvolledig is","ook als er maar een deel is"].iter().any(|p|n.contains(p))&&!n.contains("niet opslaan")&&!n.contains("niet bewaren")&&!n.contains("geen memo")
}
fn fresh_partial_product_policy(text:&str)->bool{
    let n=norm(text);combined_intent(text)&&(n.split_whitespace().any(|w|w=="briefje")||n.contains("post it"))
}
fn partial_decision(text:&str)->Option<bool>{
 let n=norm(text);
 if ["laat maar zitten","laat deze opdracht maar zitten","annuleer de opdracht","annuleer deze opdracht","sluit deze opdracht af","sluit de kwaliteitscontrole af","sluit de controle af","stop dit onderzoek"].iter().any(|p|n==*p){return Some(false)}
 if n.contains("niet")||n.contains("geen")||n.contains("annuleer"){return None}
 let save=["sla op wat je gevonden hebt","sla op wat je hebt gevonden","bewaar wat je hebt gevonden","bewaar wat je gevonden hebt","sla het voorlopige resultaat op","sla de voorlopige memo op","ja sla maar op","sla maar op","ja bewaar het maar","sla de memo op zoals hij is","bewaar de memo zoals hij is","accepteer de memo zoals hij is","laat de memo zo","ja accepteer de memo"];
 save.iter().any(|p|n==*p).then_some(true)
}
pub(crate) fn begin_background(owner:&str,id:u64,query:&str)->bool{begin_background_product(owner,id,query,false)}
/// The standing default is applied only to the same actual completed
/// owner turn that the research classifier recognizes. Tool arguments
/// alone cannot authorize a note and quick facts never enter this path.
pub(crate) fn begin_background_research_default(owner:&str,id:u64,query:&str)->bool{begin_background_product(owner,id,query,true)}
fn begin_background_product(owner:&str,id:u64,query:&str,default_research:bool)->bool{
    if query.trim().is_empty()||query.chars().count()>180||query.chars().any(|c|c.is_control()){return false}
    let Ok(mut slot)=SLOT.lock()else{return false};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used&&if default_research{crate::public_info::default_research_memo_intent(&s.text)}else{combined_intent(&s.text)})else{return false};
    let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return false}
    let allow_partial=default_research||explicit_partial_authorization(&s.text)||fresh_partial_product_policy(&s.text);
    s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:clean_text(query,120),allow_partial,replace:None,claim:None});true
}
/// A new-memo authorization was durably captured on the original research
/// root before any provider dispatch. Retry is already explicitly authorized
/// by the live owner and the ledger guarantees no memo operation existed.
pub(crate) fn begin_background_retry(owner:&str,id:u64,retry:&crate::assignment_register::ResearchRetry)->bool{
    begin_background_retry_inner(owner,id,retry,false)
}
// Only the native Phonic completed-owner-turn teardown calls this, after
// checking its local sharing grant. It cannot grant a new memo: the same
// encrypted root must already have the original explicit create approval.
pub(crate) fn begin_background_retry_detached(owner:&str,id:u64,retry:&crate::assignment_register::ResearchRetry)->bool{
    begin_background_retry_inner(owner,id,retry,true)
}
fn begin_background_retry_inner(owner:&str,id:u64,retry:&crate::assignment_register::ResearchRetry,detached:bool)->bool{
    if retry.memo!=Some(true)||!retry.memo_create||!crate::phonic::notes_background_ok(owner)||!ready(owner)||
        retry.query.trim().is_empty()||retry.query.chars().count()>180||retry.query.chars().any(|c|c.is_control()){return false}
    // The central controller already persisted the exact owner-approved
    // output plan. Do not demand a second transient notes-tool authorization.
    let epoch=crate::screen_lock::epoch();if (!detached&&!crate::phonic::notes_session_ok(owner))||!crate::screen_lock::permitted(true,epoch)||!crate::assignment_register::fresh_memo_output(owner,&retry.root_id){return false}
    let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return false}
    *b=Some(Background{owner:owner.into(),id,epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:clean_text(&retry.query,120),allow_partial:true,replace:None,claim:None});true
}
fn recipe_replace_intent(turn:&str)->bool{
    let n=norm(turn);let w=n.split_whitespace().collect::<Vec<_>>();
    !w.iter().any(|w|matches!(*w,"geen"|"voorbeeld"|"bijvoorbeeld"|"misschien"|"annuleer"))&&!["niet vervangen","niet aanpassen","niet omzetten","niet wijzigen","niet veranderen","vervang niet","verander niet","wijzig niet","niet om"].iter().any(|v|n.contains(v))&&
    {
        let variant=w.iter().any(|w|matches!(*w,"vlees"|"gehakt"|"rundergehakt"|"bolognese"|"gewone"|"normale"|"klassieke"|"vegetarisch"|"vegetarische"|"vegan"|"veganistisch"));
        let explicit_edit=w.contains(&"werk")&&w.contains(&"bij")||n.contains("zet om")||w.contains(&"zet")&&w.contains(&"om")||w.iter().any(|w|matches!(*w,"vervang"|"vervangen"|"vervangt"|"verander"|"veranderen"|"verandert"|"wijzig"|"wijzigen"|"wijzigt"|"omzetten"|"aanpassen"|"aanpast"|"pas"|"bewerk"|"bewerken"|"doorvoeren"));
        let content=w.contains(&"recept")&&w.iter().any(|w|matches!(*w,"memo"|"memos"|"notitie"|"document"|"docs"));
        explicit_edit&&(variant||content)||(n.contains("maak van")||n.contains("maken van"))&&variant
    }
}
// A demonstrative points to the currently provider-confirmed document, not a
// title invented by the spoken model. Generic references need clear context.
fn current_memo_reference(turn:&str)->bool{let n=norm(turn);["deze memo","die memo","de geopende memo","de huidige memo","deze notitie","die notitie","de geopende notitie","de huidige notitie","het recept in de memo","het recept in de notitie"].iter().any(|v|n.contains(v))||(n.contains("het recept")&&(n.contains("in de memo")||n.contains("in de notitie")))}
pub(crate) fn same_memo_title(a:&str,b:&str)->bool{let key=|s:&str|{let n=norm(s);let mut words=n.split_whitespace().map(|w|match w{"vegetarische"=>"vegetarisch","veganistische"=>"veganistisch",_=>w}.to_owned()).collect::<Vec<_>>();words.sort();words};key(a)==key(b)&&!key(a).is_empty()}
fn replacement_target(turn:&str,title:&str,last:Option<&LastRecipe>,prior:Option<&Value>)->Option<ReplaceTarget>{
    if !recipe_replace_intent(turn)||!title_ok(title){return None}
    let n=norm(turn);let title_norm=norm(title);if title_norm.is_empty(){return None}
    let named=format!(" {n} ").contains(&format!(" {title_norm} "));
    let previous=last.filter(|l|norm(&l.title)==title_norm&&l.at.elapsed()<Duration::from_secs(3600));
    let refer=n.split_whitespace().any(|w|matches!(w,"die"|"dit"|"deze"|"daarvan"|"hiervan"|"memo"|"memos"|"notitie"|"recept"));
    if !named&&!(previous.is_some()&&refer&&current_memo_reference(turn)){return None}
    let prior=prior.filter(|d|crate::public_info::same_dish_recipe_source(title,d));
    // An old vegetarian title names the target, not the desired new variant.
    let desired_text=if named{format!(" {n} ").replace(&format!(" {title_norm} ")," ")}else{n.clone()};
    let literal=crate::public_info::replacement_variant(title,&desired_text);
    let referring=norm(turn).split_whitespace().any(|w|w=="recept")&&refer;
    let variant=literal.or_else(||prior.filter(|d|referring&&d["recept_variant"].as_str()!=crate::public_info::target_recipe_variant(title)).and_then(|d|d["recept_variant"].as_str()))?;
    let source=prior.filter(|d|d["recept_variant"].as_str()==Some(variant)).cloned();
    Some(ReplaceTarget{title:previous.map(|l|l.title.clone()).unwrap_or_else(||title.trim().into()),known:previous.map(|l|(l.id.clone(),l.revision.clone())),variant:variant.into(),source,assignment_ref:None,single_article:false})
}
pub(crate) fn begin_background_replace(owner:&str,id:u64,query:&str,title:&str)->bool{
    if query.trim().is_empty()||query.chars().count()>180||query.chars().any(|c|c.is_control()){return false}
    let Ok(mut slot)=SLOT.lock()else{return false};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)else{return false};
    let last=LAST_RECIPE.lock().ok().and_then(|l|l.as_ref().filter(|l|l.owner==owner).cloned());
    let prior=crate::public_info::prior_recipe_source(owner,title);let Some(target)=replacement_target(&s.text,title,last.as_ref(),prior.as_ref())else{note_background_problem(owner,"notes_target_unconfirmed");return false};
    let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return false}
    s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:clean_text(query,120),allow_partial:false,replace:Some(target),claim:None});true
}
/// Exact owner-approved revision of a completed assignment. The signed
/// ledger receipt, never a spoken memo label, identifies the old document.
/// The controller has already resolved the owner's explicit assignment
/// reference and selected the revision intent from the completed turn.
pub(crate) fn begin_assignment_editorial_revision(owner:&str,id:u64,reference:&str,scope:&str,root:&str)->Option<String>{begin_assignment_editorial_mode(owner,id,reference,scope,root,false)}
pub(crate) fn begin_assignment_design_revision(owner:&str,id:u64,reference:&str,scope:&str,root:&str)->Option<String>{begin_assignment_editorial_mode(owner,id,reference,scope,root,true)}
/// Trusted native owner UI / already completed owner turn only. Authority
/// is the exact durable design revision bound below, never a remote hint.
pub(crate) fn begin_assignment_design_revision_detached(owner:&str,id:u64,reference:&str,scope:&str,root:&str)->Option<String>{
 if scope.trim()!=scope||scope.is_empty()||scope.chars().count()>500||scope.chars().any(|c|c.is_control())||!crate::phonic::notes_background_ok(owner)||!ready(owner)||crate::screen_lock::locked(){return None}
 let epoch=crate::screen_lock::epoch();let known=crate::assignment_register::verified_memo_artifact(owner,reference)?;let mut b=BACKGROUND.lock().ok()?;
 if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age)||!crate::screen_lock::permitted(true,epoch){return None}
 let mut bytes=[0u8;16];getrandom::fill(&mut bytes).ok()?;let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
 let job=Job::Editorial{assignment_ref:reference.into(),known,scope:scope.into(),design_only:true};
 if !crate::assignment_register::bind_editorial_job(owner,root,&token,&job){return None}
 *b=Some(Background{owner:owner.into(),id,epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:String::new(),allow_partial:false,replace:None,claim:Some((token.clone(),job))});Some(token)
}
fn begin_assignment_editorial_mode(owner:&str,id:u64,reference:&str,scope:&str,root:&str,design_only:bool)->Option<String>{
 if scope.trim()!=scope||scope.is_empty()||scope.chars().count()>500||scope.chars().any(|c|c.is_control()){return None}
 let known=crate::assignment_register::verified_memo_artifact(owner,reference)?;
 let mut s=SLOT.lock().ok()?;let s=s.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)?;
 let mut b=BACKGROUND.lock().ok()?;if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return None}
 let mut bytes=[0u8;16];getrandom::fill(&mut bytes).ok()?;let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
 let job=Job::Editorial{assignment_ref:reference.into(),known,scope:scope.into(),design_only};
 if !crate::assignment_register::bind_editorial_job(owner,root,&token,&job){return None}
 s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:String::new(),allow_partial:false,replace:None,claim:Some((token.clone(),job))});Some(token)
}
pub(crate) fn begin_assignment_revision(owner:&str,id:u64,query:&str,reference:&str,single_article:bool)->bool{
 if query.trim().is_empty()||query.chars().count()>180||query.chars().any(|c|c.is_control()){return false}
 let Some(known)=crate::assignment_register::verified_memo_artifact(owner,reference)else{return false};
 let Ok(mut slot)=SLOT.lock()else{return false};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)else{return false};
 let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return false}
 let target=ReplaceTarget{title:String::new(),known:Some(known),variant:String::new(),source:None,assignment_ref:Some(reference.into()),single_article};
 s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:clean_text(query,120),allow_partial:false,replace:Some(target),claim:None});true
}
pub(crate) fn explicit_prior_target(owner:&str,turn:&str)->Option<String>{
    if !recipe_replace_intent(turn)||!norm(turn).split_whitespace().any(|w|matches!(w,"memo"|"memos"|"notitie"|"document"|"docs"|"briefje")){return None}
    let last=LAST_RECIPE.lock().ok().and_then(|l|l.as_ref().filter(|l|l.owner==owner&&l.at.elapsed()<Duration::from_secs(3600)).cloned())?;
    if !current_memo_reference(turn)&&!format!(" {} ",norm(turn)).contains(&format!(" {} ",norm(&last.title))){return None}
    let prior=crate::public_info::prior_recipe_source(owner,&last.title);
    replacement_target(turn,&last.title,Some(&last),prior.as_ref()).map(|t|t.title)
}
pub(crate) fn background_recipe_source(owner:&str,id:u64)->Option<Value>{
    // Lock order: read ACCOUNT before BACKGROUND. Account changes already
    // cancel BACKGROUND; never wait for ACCOUNT while holding it.
    if !crate::phonic::notes_background_ok(owner){return None}
    BACKGROUND.lock().ok().and_then(|s|s.as_ref().filter(|b|b.id==id&&background_valid(b,owner)).and_then(|b|b.replace.as_ref()?.source.clone()))
}
fn note_background_problem(owner:&str,code:&str){
    let detail=match code{"notes_owner_gate"=>"Actief account of eigenaarsmachtiging is niet meer geldig.","notes_target_unconfirmed"=>"Bestaande notitietitel of expliciete receptvervanging kon niet worden bevestigd.","notes_job_missing"=>"De oorspronkelijke onderzoekstaak ontbreekt of is geannuleerd.","notes_job_expired"=>"De bestaande onderzoekstaak is verlopen of het scherm is vergrendeld.","notes_source_unconfirmed"=>"Geen volledige bevestigde bron of documentblokstructuur.","notes_variant_mismatch"=>"De werkelijke bron bevat niet de uitdrukkelijk gevraagde receptvariant.",_=>"De bevestigde notitieopdracht kon niet veilig worden gekoppeld."};
    crate::office::log_event(owner,"sam",code,"Notitie niet voorbereid",detail,true)
}
pub(crate) fn record_saved(owner:&str,doc:&Value){
    if !crate::verified_work_owner(owner){return}
    let recipe=doc["blocks"].as_array().is_some_and(|b|b.iter().any(|v|v["kind"]=="heading"&&v["text"]=="Ingrediënten")&&b.iter().any(|v|v["kind"]=="heading"&&v["text"]=="Bereiding")&&b.iter().any(|v|v["kind"]=="source"&&v["url"].as_str().is_some_and(|u|u.starts_with("https://nl.wikibooks.org/")||u.starts_with("https://en.wikibooks.org/"))));
    if let Ok(mut l)=LAST_RECIPE.lock(){if recipe{if let (Some(id),Some(revision),Some(title))=(doc["id"].as_str(),doc["revisionId"].as_str(),doc["title"].as_str()){if !title_ok(title)||id.len()>200||id.is_empty()||revision.is_empty()||revision.len()>300||doc["url"]!=format!("https://docs.google.com/document/d/{id}/edit"){*l=None;return}*l=Some(LastRecipe{owner:owner.into(),title:title.into(),id:id.into(),revision:revision.into(),at:Instant::now()});return}}*l=None}
}
/// Only the actual accepted combined deep-research job gets an extended
/// pre-write window. Owner, lock epoch and cancellation remain unchanged.
pub(crate) fn extend_background_deep(owner:&str,id:u64)->bool{extend_background_deep_budget(owner,id,crate::public_info::DEEP_RESEARCH_MAX_SECS)}
pub(crate) fn extend_background_deep_budget(owner:&str,id:u64,budget:u64)->bool{
    let Ok(mut slot)=BACKGROUND.lock()else{return false};let Some(b)=slot.as_mut().filter(|b|b.id==id&&b.claim.is_none()&&background_valid(b,owner))else{return false};
    b.max_age=Duration::from_secs(budget.clamp(crate::public_info::DEEP_RESEARCH_MAX_SECS,crate::public_info::BROAD_COMPARISON_MAX_SECS)+120);true
}
fn background_valid(b:&Background,owner:&str)->bool{b.owner==owner&&b.at.elapsed()<b.max_age&&ready(owner)&&crate::screen_lock::permitted(true,b.epoch)}
fn clean_text(v:&str,max:usize)->String{v.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()}
/// The only subject a designer may request a public photo for. This context
/// originates from an already-authorized real public capture, never memo text
/// supplied by the voice model or a private manually-authored note.
#[derive(Clone,Debug,Serialize,Deserialize)]pub(crate) struct MediaContext{pub subject:String,pub source_url:String,pub recipe_variant:Option<String>}
fn media_context(subject:&str,source_url:&str,variant:Option<&str>)->Option<MediaContext>{let s=subject.trim();if s.is_empty()||s.chars().count()>90||!crate::public_info::public_parameters("web",s,"Openbare bron")||norm(s).split_whitespace().any(|w|matches!(w,"memo"|"notitie"|"briefje"|"maak"|"bewaar"|"opslaan"|"mijn"|"privé"|"prive"|"wachtwoord"|"huisadres")){return None}let u=reqwest::Url::parse(source_url).ok()?;if source_url.len()>700||u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some(){return None}if variant.is_some_and(|v|!matches!(v,"vlees"|"vegetarisch"|"vegan"|"")){return None}Some(MediaContext{subject:s.into(),source_url:source_url.into(),recipe_variant:variant.map(str::to_owned)})}
fn public_media_context(query:&str,data:&Value,items:&[Value])->Option<MediaContext>{
 if data["bron_type"]=="recept"{let first=items.first()?;let title=first["titel"].as_str()?;let url=first["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;if u.scheme()!="https"||u.host_str().is_none(){return None}return media_context(title,url,Some(data["recept_variant"].as_str().unwrap_or("")))}
 if !matches!(data["bron_type"].as_str(),Some("scout"|"encyclopedie")){return None}
 let subject=clean_text(query,90);if subject!=query.trim(){return None}let normalized=norm(&subject);let terms=normalized.split_whitespace().filter(|w|w.len()>=3&&!matches!(*w,"wat"|"wie"|"waar"|"hoe"|"een"|"het"|"voor"|"zoek"|"zoeken"|"over"|"waarom"|"zijn"|"deze"|"welke"));let terms=terms.collect::<Vec<_>>();if terms.is_empty(){return None}
 for source in items{if source["bronstatus"]!="gelezen"&&!(data["bron_type"]=="encyclopedie"&&source["broninhoud"].as_str().is_some_and(|s|!s.is_empty())){continue}let title=norm(source["titel"].as_str().unwrap_or(""));let words=title.split_whitespace().collect::<Vec<_>>();if terms.iter().filter(|w|words.contains(w)).count()<terms.len().min(2){continue}if let Some(ctx)=source["url"].as_str().and_then(|u|media_context(&subject,u,None)){return Some(ctx)}}None
}
// A deficiency stated in affirmative redesign feedback ("er ontbreekt een
// foto") is not a request to omit it. Explicit negative directives win.
pub(crate) fn recipe_columns_requested(scope:&str)->bool{
 let s=scope.to_lowercase();let recipe=(s.contains("ingrediënten")||s.contains("ingredienten"))&&(s.contains("bereiding")||s.contains("bereidingsstappen"));
 recipe&&["twee kolommen","2 kolommen","naast elkaar","links en","links,", "links;"].iter().any(|w|s.contains(w))&&!["geen kolommen","niet naast elkaar","niet in twee kolommen","onder elkaar","stop","annuleer","misschien"].iter().any(|w|s.contains(w))
}
fn numbered_recipe_step(s:&str)->bool{
 let s=s.trim_start();let n=s.bytes().take_while(|b|b.is_ascii_digit()).count();(1..=3).contains(&n)&&s.as_bytes().get(n).is_some_and(|b|matches!(*b,b'.'|b')'))&&s.as_bytes().get(n+1).is_some_and(|b|b.is_ascii_whitespace())
}
// Indices relative to exact original body (without the four header blocks).
// Preserve subgroup headings and any trailing note outside the table.
pub(crate) fn recipe_column_bounds(blocks:&[Value])->Option<(usize,usize,usize)>{
 let heading=|b:&Value,s:&str|b["kind"]=="heading"&&b["text"]==s;
 let i=blocks.iter().position(|b|heading(b,"Ingrediënten"))?;let j=blocks.iter().position(|b|heading(b,"Bereiding"))?;
 if j<=i+1||blocks.iter().filter(|b|heading(b,"Ingrediënten")).count()!=1||blocks.iter().filter(|b|heading(b,"Bereiding")).count()!=1{return None}
 let plain=|b:&Value|b.get("url").is_none()&&b.get("media").is_none()&&b["text"].as_str().is_some_and(|s|!s.trim().is_empty());
 let left=&blocks[i+1..j];if !left.iter().any(|b|b["kind"]=="paragraph")||left.iter().any(|b|!plain(b)||!matches!(b["kind"].as_str(),Some("paragraph"|"subheading"))||b["text"].as_str().is_some_and(|s|numbered_recipe_step(s)||["• ","– ","- "].iter().any(|p|s.trim_start().starts_with(p)))){return None}
 let end=j+1+blocks[j+1..].iter().take_while(|b|b["kind"]=="paragraph"&&plain(b)&&b["text"].as_str().is_some_and(numbered_recipe_step)).count();
 if end<=j+1||end>=blocks.len()||end-i>80||blocks[end..].iter().take_while(|b|!matches!(b["kind"].as_str(),Some("heading"|"source"))).any(|b|b["text"].as_str().is_some_and(numbered_recipe_step)){return None}
 Some((i,j,end))
}
pub(crate) fn redesign_photo_requested(scope:&str)->bool{
 let s=scope.to_lowercase();let has=["foto","afbeelding","illustratie","beeldmateriaal"].iter().any(|w|s.contains(w));
 let missing=["ontbreekt","ontbreken","ik mis","er is geen foto","er staat geen foto","ik zie geen foto","er zit geen foto"].iter().any(|w|s.contains(w));
 has&&(!["geen foto","geen afbeelding","geen illustratie","geen beeldmateriaal"].iter().any(|w|s.contains(w))||missing)&&!["zonder foto","zonder afbeelding","zonder illustratie","geen foto toevoegen","geen afbeelding toevoegen","geen illustratie toevoegen","geen nieuwe foto","geen beeldmateriaal toevoegen","foto weglaten","foto niet toevoegen"].iter().any(|w|s.contains(w))
}
pub(crate) fn redesign_intro_requested(scope:&str)->bool{
 let s=scope.to_lowercase();let missing=["ontbreekt","ontbreken","ik mis","er is geen intro","er staat geen intro","ik zie geen intro","er zit geen intro","er is geen inleiding","er staat geen inleiding"].iter().any(|w|s.contains(w));
 ["intro","inleiding","introductie"].iter().any(|w|s.contains(w))&&(!["geen intro","geen inleiding"].iter().any(|w|s.contains(w))||missing)&&!["zonder intro","zonder inleiding","geen intro toevoegen","geen inleiding toevoegen","geen nieuwe intro","geen nieuwe inleiding","intro weglaten","inleiding weglaten","intro niet toevoegen"].iter().any(|w|s.contains(w))
}
pub(crate) fn redesign_has_intro(blocks:&[Value])->bool{
 let first=blocks.iter().position(|b|b["kind"]=="heading").unwrap_or(blocks.len());
 blocks[..first].iter().any(|b|b["kind"]=="paragraph"&&b["text"].as_str().is_some_and(|s|!s.trim().is_empty()))
}
/// Actual source label and decoded public article path must identify the
/// same subject, never a private or unrelated title.
pub(crate) fn redesign_media_context(title:&str,blocks:&[Value],scope:&str)->Option<MediaContext>{
 if !redesign_photo_requested(scope)||blocks.iter().any(|b|b["kind"]=="image"){return None}
 let recipe=blocks.iter().any(|b|b["kind"]=="heading"&&norm(b["text"].as_str().unwrap_or(""))=="ingrediënten")&&blocks.iter().any(|b|b["kind"]=="heading"&&norm(b["text"].as_str().unwrap_or(""))=="bereiding");
 for b in blocks.iter().filter(|b|b["kind"]=="source"){
  let (Some(subject),Some(link))=(b["text"].as_str(),b["url"].as_str())else{continue};if norm(subject)!=norm(title){continue}
  let Ok(url)=reqwest::Url::parse(link)else{continue};if !matches!(url.host_str(),Some("nl.wikibooks.org"|"en.wikibooks.org"|"nl.wikipedia.org"|"en.wikipedia.org"))||!url.path().starts_with("/wiki/")||url.query().is_some(){continue}
  let exact=subject.replace(' ',"_");
  let matches_path=["","Kookboek/","Cookbook:"].iter().any(|prefix|reqwest::Url::parse(&format!("https://example.invalid/wiki/{prefix}{exact}")).ok().is_some_and(|candidate|candidate.path().eq_ignore_ascii_case(url.path())));
  if !matches_path{continue}
  if let Some(ctx)=media_context(subject,link,if recipe{Some(crate::public_info::target_recipe_variant(title).unwrap_or(""))}else{None}){return Some(ctx)}
 }None
}
// A redesign may resize only the exact existing licensed media, preserving
// every other media field and the proportions of the confirmed old image.
pub(crate) fn redesign_photo_size_matches(before:&Value,after:&Value,full:bool)->bool{
 let (Some(a),Some(b))=(recipe_media(before),recipe_media(after))else{return false};
 if a==b{return true}if !full{return false}
 let (Some(aw),Some(ah),Some(bw),Some(bh))=(a["width"].as_u64(),a["height"].as_u64(),b["width"].as_u64(),b["height"].as_u64())else{return false};
 if !(240..=600).contains(&bw)||bh!=(ah*bw+aw/2)/aw{return false}
 let mut normalized=b.clone();normalized["width"]=a["width"].clone();normalized["height"]=a["height"].clone();normalized==a
}
/// Only after a verified existing provider read; geometry is provider-derived.
pub(crate) fn redesign_existing_photo(blocks:&mut Vec<Value>,scope:&str,style:&Value,content_width:Option<u64>)->bool{
 let Some(i)=blocks.iter().position(|b|b["kind"]=="image")else{return style["imageWidth"]!="full"&&crate::memo_design::redesign_photo_placement(scope).is_none()};
 if blocks.iter().filter(|b|b["kind"]=="image").count()!=1{return false}
 let Some(old)=recipe_media(&blocks[i]["media"])else{return false};
 let Some(credit)=blocks.get(i+1)else{return false};let expected=format!("Foto: {} | {} | {}",old["creator"].as_str().unwrap_or(""),old["license"].as_str().unwrap_or(""),old["alt"].as_str().unwrap_or(""));
 if credit["kind"]!="source"||credit["text"]!=expected||credit["url"]!=old["sourcePage"]{return false}
 let mut candidate=old.clone();
 if style["imageWidth"]=="full"{
  let Some(w)=content_width.filter(|w|(240..=600).contains(w))else{return false};
  let (Some(ow),Some(oh))=(old["width"].as_u64(),old["height"].as_u64())else{return false};
  candidate["width"]=json!(w);candidate["height"]=json!((oh*w+ow/2)/ow);
  if !redesign_photo_size_matches(&old,&candidate,true){return false}
 }
 let move_to=crate::memo_design::redesign_photo_placement(scope);
 if move_to.is_some_and(|p|style["photoPlacement"]!=p){return false}
 if move_to.is_some(){
  let mut pair=blocks.drain(i..i+2).collect::<Vec<_>>();pair[0]["media"]=candidate;
  let index=crate::memo_design::photo_index(blocks,style);blocks.splice(index..index,pair);
 }else{blocks[i]["media"]=candidate;}
 true
}
/// Grounded opening counts actual existing ingredient rows and numbered
/// preparation steps, including steps grouped under subheadings.
pub(crate) fn redesign_intro_options(title:&str,blocks:&[Value],scope:&str)->Option<Vec<String>>{
 if !redesign_intro_requested(scope)||redesign_has_intro(blocks)||!title_ok(title)||!blocks.iter().any(|b|b["kind"]=="source"&&b["url"].as_str().is_some_and(|u|u.starts_with("https://"))){return None}
 let ingredients=blocks.iter().position(|b|b["kind"]=="heading"&&b["text"]=="Ingrediënten")?;let preparation=blocks.iter().position(|b|b["kind"]=="heading"&&b["text"]=="Bereiding")?;
 if ingredients>=preparation{return None}
 let ni=blocks[ingredients+1..preparation].iter().filter(|b|b["kind"]=="paragraph").count();
 let ns=blocks[preparation+1..].iter().take_while(|b|!matches!(b["kind"].as_str(),Some("heading"|"divider"|"source"))).filter(|b|b["kind"]=="paragraph"&&b["text"].as_str().is_some_and(|t|t.split_once(". ").is_some_and(|(n,_)|!n.is_empty()&&n.chars().all(|c|c.is_ascii_digit())))).count();
 if ni<2||ns<2{return None}
 Some(vec![format!("Aan de slag met {title}: {ni} ingrediënten en benodigdheden, met de bereiding in {ns} stappen."),format!("Voor {title} vind je hieronder {ni} ingrediënten en benodigdheden, gevolgd door {ns} bereidingsstappen."),format!("{title} bereiden? Hieronder staan {ni} ingrediënten en benodigdheden en {ns} stappen voor de bereiding.")])
}
pub(crate) fn redesign_intro_valid(title:&str,blocks:&[Value],scope:&str,lead:&Value)->bool{
 lead.as_object().is_some_and(|o|o.len()==2)&&lead["kind"]=="paragraph"&&redesign_intro_options(title,blocks,scope).is_some_and(|choices|lead["text"].as_str().is_some_and(|text|choices.iter().any(|c|c==text)))
}
#[cfg(test)]fn redesign_intro(title:&str,blocks:&[Value],scope:&str)->Option<Value>{Some(json!({"kind":"paragraph","text":redesign_intro_options(title,blocks,scope)?.first()?.clone()}))}
pub(crate) fn apply_designer_photo_at(blocks:&mut Vec<Value>,candidate:&Value,style:&Value)->bool{if blocks.iter().any(|b|b["kind"]=="image"){return false}let Some(media)=recipe_media(candidate)else{return false};let credit=format!("Foto: {} | {} | {}",media["creator"].as_str().unwrap_or(""),media["license"].as_str().unwrap_or(""),media["alt"].as_str().unwrap_or(""));let source=media["sourcePage"].as_str().unwrap_or("").to_owned();let i=crate::memo_design::photo_index(blocks,style);blocks.insert(i,json!({"kind":"source","text":credit,"url":source}));blocks.insert(i,json!({"kind":"image","text":"","media":media}));true}
#[cfg(test)]fn apply_designer_photo(blocks:&mut Vec<Value>,candidate:&Value)->bool{apply_designer_photo_at(blocks,candidate,&Value::Null)}
fn weather_memo(data:&Value)->Option<Job>{
    if data["beschikbaar"]!=true||data["bron_type"]!="weer"||data["soort"]!="weer"||data["bron"]!="Open-Meteo"||data["url"]!="https://open-meteo.com/"||data["periode"]!="zeven_dagen"{return None}
    let place=clean_text(data["plaats"].as_str()?,75);let country=clean_text(data["land"].as_str()?,40);if place.is_empty()||country.is_empty(){return None}
    let days=data["dagen"].as_array()?;if days.len()!=7{return None}let title=format!("Weersverwachting {place}, {country}");if !title_ok(&title){return None}
    let mut blocks=vec![json!({"kind":"heading","text":"Verwachting voor zeven dagen"})];let mut prev=String::new();
    for day in days{let date=day["datum"].as_str()?;if date.len()!=10||date.as_bytes()[4]!=b'-'||date.as_bytes()[7]!=b'-'||!date.bytes().enumerate().all(|(i,b)|i==4||i==7||b.is_ascii_digit())||date<=prev.as_str(){return None}prev=date.into();
        let condition=clean_text(day["condition"].as_str()?,80);if condition.is_empty(){return None}let numeric=|k:&str,lo:f64,hi:f64|->Option<Option<f64>>{let v=day.get(k)?;if v.is_null(){return Some(None)}let n=v.as_f64()?;if n.is_finite()&&n>=lo&&n<=hi{Some(Some(n))}else{None}};
        let min=numeric("min",-100.,70.)?;let max=numeric("max",-100.,70.)?;if min.zip(max).is_some_and(|(a,b)|a>b){return None}let rain=numeric("neerslagkans",0.,100.)?;let wind=numeric("wind",0.,500.)?;
        let val=|v:Option<f64>,unit:&str|v.map(|n|format!("{n:.0}{unit}")).unwrap_or_else(||"onbekend".into());
        blocks.push(json!({"kind":"subheading","text":date}));blocks.push(json!({"kind":"paragraph","text":format!("{condition}. Minimum {}, maximum {}; neerslagkans {}; wind {}.",val(min," °C"),val(max," °C"),val(rain,"%"),val(wind," km/u"))}));
    }
    blocks.push(json!({"kind":"paragraph","text":"Dit is een weersverwachting; de uitkomsten kunnen nog wijzigen."}));blocks.push(json!({"kind":"source","text":"Open-Meteo, openbare weergegevens","url":"https://open-meteo.com/"}));
    Some(Job::Create{authoring:false,title,label:label(&format!("Weer in {place}"),&place),subtitle:"Zevendaagse verwachting • Open-Meteo".into(),blocks,media_context:media_context(&place,"https://open-meteo.com/",None),research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
}
// A real licensed recipe photo can enter a memo only from Scout's verified
// recipe capture. Recheck the narrow Wikimedia Commons metadata boundary;
// the live model cannot invent image URLs, creators, licenses or captions.
fn recipe_media(v:&Value)->Option<Value>{
    let o=v.as_object()?;if o.len()!=8{return None}
    let file=v["fileUrl"].as_str()?;let page=v["sourcePage"].as_str()?;let creator=v["creator"].as_str()?;let license=v["license"].as_str()?;let license_url=v["licenseUrl"].as_str()?;let width=v["width"].as_u64()?;let height=v["height"].as_u64()?;let alt=v["alt"].as_str()?;
    if !(50..=600).contains(&width)||!(50..=700).contains(&height)||file.len()>700||page.len()>700||[creator,alt].iter().any(|s|s.trim()!=*s||s.is_empty()||s.chars().count()>160||s.contains('|')||s.chars().any(|c|c.is_control())){return None}
    let license_expected=match license{"CC BY 4.0"=>"https://creativecommons.org/licenses/by/4.0/","CC BY 3.0"=>"https://creativecommons.org/licenses/by/3.0/","CC BY 2.0"=>"https://creativecommons.org/licenses/by/2.0/","CC BY-SA 4.0"=>"https://creativecommons.org/licenses/by-sa/4.0/","CC BY-SA 3.0"=>"https://creativecommons.org/licenses/by-sa/3.0/","CC BY-SA 2.0"=>"https://creativecommons.org/licenses/by-sa/2.0/","CC0 1.0"=>"https://creativecommons.org/publicdomain/zero/1.0/","Public domain"=>"https://creativecommons.org/publicdomain/mark/1.0/",_=>return None};if license_url!=license_expected{return None}
    let f=reqwest::Url::parse(file).ok()?;let p=reqwest::Url::parse(page).ok()?;if f.scheme()!="https"||p.scheme()!="https"||f.host_str()!=Some("upload.wikimedia.org")||p.host_str()!=Some("commons.wikimedia.org")||[&f,&p].iter().any(|u|u.port().is_some()||!u.username().is_empty()||u.password().is_some()||u.query().is_some()||u.fragment().is_some()){return None}
    let parts=f.path().strip_prefix("/wikipedia/commons/")?.split('/').collect::<Vec<_>>();if parts.len()!=3||parts[0].len()!=1||parts[1].len()!=2||!parts[1].starts_with(parts[0])||!parts[1].bytes().all(|b|b.is_ascii_hexdigit())||parts[2].is_empty(){return None}
    let filename=parts[2];let lower=filename.to_ascii_lowercase();if ![".jpg",".jpeg",".png"].iter().any(|ext|lower.ends_with(ext))||["%2f","%5c","%00","%25"].iter().any(|bad|lower.contains(bad))||p.path().strip_prefix("/wiki/File:")!=Some(filename){return None}
    Some(json!({"fileUrl":file,"sourcePage":page,"creator":creator,"license":license,"licenseUrl":license_url,"width":width,"height":height,"alt":alt}))
}
// Preserve only actual source metadata and independently structured evidence.
// A partial source review is never represented as a definitive ranking.
fn partial_scout_memo(query:&str,data:&Value,_answer:&str)->Option<Job>{
    let rows=data["partial_evidence"].as_array().or_else(||data["items"].as_array())?;
    let subject=clean_text(query,106);if !title_ok(&subject){return None}
    let ranking=data["review_candidates"].as_array().is_some_and(|r|!r.is_empty());
    let limitation=if ranking{"De geraadpleegde bronnen geven geen volledig overzicht; dit is geen bevestigde ranglijst."}else{"Niet alle relevante bronnen konden volledig worden beoordeeld. De bevindingen vormen daarom geen definitieve conclusie."};
    let mut blocks=vec![json!({"kind":"heading","text":"Bevindingen"})];
    let mut seen=std::collections::HashSet::new();let mut verified=0;
    for row in rows.iter().take(10){
        let Some(url)=row["url"].as_str()else{continue};let Ok(u)=reqwest::Url::parse(url)else{continue};
        if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700||!seen.insert(url){continue}
        let title=clean_text(row["titel"].as_str().unwrap_or(""),180);if title.is_empty(){continue}
        let read=row["bronstatus"]=="gelezen";if !read{continue}
        let before=blocks.len();blocks.push(json!({"kind":"subheading","text":title}));
        if read{
            let summary=&data["partial_source_summary"];
            if summary["beoordeeld"]==true&&summary["url"].as_str()==Some(url){
                if let Some(text)=summary["samenvatting"].as_str().filter(|t|t.trim()==*t&&(30..=600).contains(&t.chars().count())&&!t.contains("http")&&!t.chars().any(|c|c.is_control())){
                    blocks.push(json!({"kind":"paragraph","text":format!("Uit het geraadpleegde gedeelte van de bron: {text}")}));
                }
            }
        }
        if read{for c in data["review_candidates"].as_array().into_iter().flatten().filter(|c|c["url"].as_str()==Some(url)).take(10){
            let name=clean_text(c["naam"].as_str().unwrap_or(""),100);let place=clean_text(c["plaats"].as_str().unwrap_or(""),80);let score=c["score"].as_f64();let count=c["aantal"].as_u64();let scale=c["schaal"].as_f64();
            if let (Some(score),Some(count),Some(scale))=(score,count,scale){if !name.is_empty()&&!place.is_empty()&&score.is_finite()&&scale==5.&&score>=0.&&score<=scale&&count>0{blocks.push(json!({"kind":"paragraph","text":format!("Bronvermelding: {name}, {place} — {score}/{scale} op basis van {count} beoordelingen. Niet onafhankelijk gecontroleerd.")}));}}
        }}
        // A heading/URL alone is not a deliverable. Only a source with
        // substantive verified factual evidence belongs in a partial memo.
        if blocks.len()==before+1{blocks.truncate(before);continue}
        verified+=1;
        blocks.push(json!({"kind":"paragraph","text":"Inhoudelijk bevestigde deelbevinding; geen volledige onafhankelijke controle."}));
        blocks.push(json!({"kind":"source","text":title,"url":url}));
    }
    if verified==0{return None}
    blocks.push(json!({"kind":"divider","text":""}));blocks.push(json!({"kind":"heading","text":"Bronnen en beperkingen"}));blocks.push(json!({"kind":"paragraph","text":limitation}));
    let title=crate::memo_writer::editorial_title(&subject);Some(Job::Create{authoring:false,label:label(&title,&title),title,subtitle:if ranking{"Beoordelingen en bronnen".into()}else{"Openbare bronnen en bevindingen".into()},blocks,media_context:None,research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
}
// A requested single article must be exactly one independently reviewed
// paraphrase of a genuinely read source, not a list or multi-source answer.
fn one_article_memo(query:&str,data:&Value)->Option<Job>{
 if data["beschikbaar"]!=true||data["bron_type"]!="scout"{return None}
 let summary=&data["partial_source_summary"];if summary["beoordeeld"]!=true{return None}
 let url=summary["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;
 if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700{return None}
 let source=data["partial_evidence"].as_array().into_iter().flatten().chain(data["items"].as_array().into_iter().flatten()).any(|row|row["url"]==url&&row["bronstatus"]=="gelezen");
 if !source{return None}
 let text=summary["samenvatting"].as_str()?.trim();if !(30..=600).contains(&text.chars().count())||text.contains("http")||text.chars().any(|c|c.is_control()){return None}
 let title=crate::memo_writer::editorial_title(query);if !title_ok(&title){return None}
 let blocks=vec![json!({"kind":"heading","text":"Kern van het artikel"}),json!({"kind":"paragraph","text":text}),json!({"kind":"divider","text":""}),json!({"kind":"heading","text":"Bron"}),json!({"kind":"source","text":format!("Geraadpleegde bron: {}",u.host_str()?),"url":url}),json!({"kind":"paragraph","text":"De samenvatting is gebaseerd op het daadwerkelijk geraadpleegde gedeelte van dit artikel."})];
 Some(Job::Create{authoring:false,label:label(&title,&title),title,subtitle:"Samenvatting van één artikel".into(),blocks,research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64),media_context:None})
}
// Turn the separately reviewed research answer into a readable memo rather
// than a source-status inventory. Never paraphrase raw pages or infer an
// attribution: only the already verified retained summaries may appear as
// additional evidence. Keep the approved answer in full, without cutting
// through a sentence or a word. Bibliography entries are actual read rows.
fn research_paragraphs(answer:&str)->Option<Vec<Value>>{
 let text=answer.split_whitespace().collect::<Vec<_>>().join(" ");
 if text.is_empty()||text.chars().count()>3600||text.contains("://")||text.contains('@')||text.chars().any(|c|c.is_control()){return None}
 let mut parts=Vec::new();let mut start=0;
 // A period inside ratings, dates or abbreviations followed by lowercase
 // text is not a paragraph break. The words/punctuation stay unchanged.
 for (i,c) in text.char_indices(){
  if !matches!(c,'.'|'!'|'?')||!text[i+c.len_utf8()..].starts_with(' '){continue}
  let rest=&text[i+c.len_utf8()+1..];if !rest.chars().next().is_some_and(char::is_uppercase){continue}
  let candidate=&text[start..i+c.len_utf8()];let target=if parts.is_empty(){140}else{300};
  if candidate.trim().chars().count()>=target{parts.push(json!({"kind":"paragraph","text":candidate.trim()}));start=i+c.len_utf8()+1;}
 }
 if !text[start..].trim().is_empty(){parts.push(json!({"kind":"paragraph","text":text[start..].trim()}));}
 (!parts.is_empty()).then_some(parts)
}
const MATRIX_HEADING:&str="Vergelijkingsmatrix (bronbewijs)";
fn exact_matrix_text(v:&Value,max:usize)->Option<&str>{let text=v.as_str()?.trim();(!text.is_empty()&&text.chars().count()<=max&&!text.chars().any(|c|c.is_control())&&!text.contains("://")&&!text.contains('@')).then_some(text)}
// Native verified comparison groups are evidence, not prose for the writer
// to summarize away. Preserve each exact numeric row, source scope, method
// and unit/metric label. Different sections never get merged into a score.
fn matrix_evidence_blocks(data:&Value,indices:&std::collections::BTreeMap<String,usize>)->Option<Vec<Value>>{
 if data["comparison_matrix_validated"]!=true{return Some(Vec::new())}let groups=data["comparison_matrix"].as_array()?;if groups.is_empty(){return None}
 let mut blocks=vec![json!({"kind":"heading","text":MATRIX_HEADING})];
 for g in groups{let url=g["source_url"].as_str()?;let n=*indices.get(url)?;let section=exact_matrix_text(&g["section"],500)?;let metrics=g["metrics"].as_array()?;if metrics.is_empty(){return None}let metrics=metrics.iter().map(|m|exact_matrix_text(m,240)).collect::<Option<Vec<_>>>()?.join(" | ");let methods=g["method"].as_array()?.iter().map(|m|exact_matrix_text(m,500)).collect::<Option<Vec<_>>>()?;let year=if g["measurement_year"].is_null(){"niet vermeld"}else{exact_matrix_text(&g["measurement_year"],30)?};let method=if methods.is_empty(){"niet vermeld".into()}else{methods.join(" | ")};let header=format!("{section}. Maatstaven (in deze volgorde): {metrics}. Methode: {method}. Meetjaar: {year}. ");let suffix=format!(" [{n}]");let rows=g["rows"].as_array()?;if rows.len()<2{return None}let mut text=header.clone();let mut count=0;
  for row in rows{let row=exact_matrix_text(row,2000)?;let separator=if count==0{""}else{"; "};if text.encode_utf16().count()+separator.len()+row.encode_utf16().count()+suffix.len()>3500{if count==0{return None}text.push_str(&suffix);blocks.push(json!({"kind":"paragraph","text":text}));text=header.clone();count=0;if text.encode_utf16().count()+row.encode_utf16().count()+suffix.len()>3500{return None}}
   if count>0{text.push_str("; ");}text.push_str(row);count+=1;
  }if count>0{text.push_str(&suffix);blocks.push(json!({"kind":"paragraph","text":text}));}
 }
 Some(blocks)
}
fn reviewed_scout_document(data:&Value,answer:&str,items:&[Value])->Option<Vec<Value>>{
 if data["bron_type"]!="scout"||data["review_status"]!="beoordeeld"||data["comparison_pending"]==true{return None}let answer=data["reviewed_memo_answer"].as_str().unwrap_or(answer);scout_source_document(data,items,Some(answer))
}
fn scout_source_document(data:&Value,items:&[Value],lead:Option<&str>)->Option<Vec<Value>>{scout_source_document_checked(data,items,lead).ok()}
fn scout_source_document_checked(data:&Value,items:&[Value],lead:Option<&str>)->Result<Vec<Value>,&'static str>{
 let mut blocks=if let Some(lead)=lead{research_paragraphs(lead).ok_or("invalid_lead")?}else{Vec::new()};let authoring=data["evidence_only"]==true&&data["editorial_approved"]==false;

 let mut links=Vec::new();let mut evidence=Vec::new();let mut seen=std::collections::BTreeSet::new();let mut indices=std::collections::BTreeMap::new();let mut remaining=3000usize;let matrix=data["comparison_matrix_validated"]==true;
 // The broad comparison pipeline already selects the final independently
 // reviewed evidence rows alongside its answer. Other search memos use only
 // actually consulted pages, never a search snippet as an evidential link.
 let retained_only=items.iter().any(|v|v["retained_evidence"]==true);
 for item in items.iter().filter(|v|v["bronstatus"]=="gelezen"&&(!retained_only||v["retained_evidence"]==true)).take(if matrix||authoring{usize::MAX}else{10}){
  let Some(url)=item["url"].as_str()else{continue};let Ok(u)=reqwest::Url::parse(url)else{continue};
  if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700{continue}let normalized=u.to_string();if authoring{if let Some(n)=indices.get(&normalized).copied(){indices.insert(url.to_owned(),n);continue}}else if !seen.insert(url){continue}
  let source_title=clean_text(item["titel"].as_str().unwrap_or(""),180);let source_title=if source_title.is_empty()&&authoring{"Openbare bron".into()}else if source_title.is_empty(){continue}else{source_title};
  let n=links.len()+1;indices.insert(url.to_owned(),n);if authoring{indices.insert(normalized,n);}links.push(json!({"kind":"source","text":format!("[{n}] {source_title}"),"url":url}));
  // Retained paraphrases have already gone through the source and local
  // independent review. This flag is native capture data, not a model hint.
  let summary=if item["retained_evidence"]==true{item["broninhoud"].as_str()}else{None};
  if !authoring{if let Some(summary)=summary.filter(|s|!s.contains("://")&&!s.contains('@')&&!s.chars().any(|c|c.is_control())){
   let summary=summary.split_whitespace().collect::<Vec<_>>().join(" ");let len=summary.chars().count();
   // Whole source summaries only, to avoid losing limitations mid-sentence.
   if len>=30&&len<=1000&&len<=remaining{remaining-=len;
    let summary=summary.replace(" (official):", " (informatie van de aanbieder):").replace(" (review):", " (onafhankelijke beoordeling):");
    evidence.push(json!({"kind":"paragraph","text":format!("{summary} [{n}]") }));}
  }}
 }
 if authoring{let verified=data["verified_facts"].as_array().ok_or("missing_verified_facts")?;if verified.is_empty()&&data["comparison_matrix_validated"]!=true{return Err("empty_verified_facts")}let mut chunk=String::new();for fact in verified{let url=fact["source_url"].as_str().ok_or("missing_fact_url")?;let n=*indices.get(url).ok_or("unmatched_fact_citation")?;let candidate=exact_matrix_text(&fact["candidate"],160).ok_or("invalid_fact_candidate")?;let claim=exact_matrix_text(&fact["claim"],1200).ok_or("invalid_fact_claim")?;let kind=match fact["kind"].as_str(){Some("official")=>"informatie aanbieder",Some("review")=>"onafhankelijke beoordeling",Some("provider_context")=>"achtergrond aanbieder",_=>return Err("invalid_fact_role")};let country=fact["country"].as_str().filter(|v|v.len()==2).unwrap_or("");let location=if country.is_empty(){String::new()}else{format!(" [{country}]")};let line=format!("{candidate}{location} ({kind}): {claim} [{n}]");if line.encode_utf16().count()>3500{return Err("fact_exceeds_paragraph_capacity")}if !chunk.is_empty()&&chunk.encode_utf16().count()+3+line.encode_utf16().count()>3500{evidence.push(json!({"kind":"paragraph","text":std::mem::take(&mut chunk)}));}if !chunk.is_empty(){chunk.push_str(" • ");}chunk.push_str(&line);}if !chunk.is_empty(){evidence.push(json!({"kind":"paragraph","text":chunk}));}}
 if links.is_empty(){return Err("missing_source_links")}
 if !evidence.is_empty(){blocks.push(json!({"kind":"heading","text":"Onderbouwing"}));blocks.extend(evidence);}
 blocks.extend(matrix_evidence_blocks(data,&indices).ok_or("invalid_matrix_shape_or_citation")?);
 blocks.push(json!({"kind":"heading","text":"Bronverantwoording"}));blocks.push(json!({"kind":"paragraph","text":"De bevindingen zijn gebaseerd op werkelijk geraadpleegde openbare bronfragmenten. Informatie van aanbieders en onafhankelijke ervaringen hebben elk hun eigen context; volledigheid van elke publicatie is niet gegarandeerd."}));
 if authoring{for key in ["scope_note","criteria_note"]{if let Some(note)=data.get(key){let note=exact_matrix_text(note,1200).ok_or("invalid_scope_note")?;blocks.push(json!({"kind":"paragraph","text":note}));}}if let Some(gaps)=data["country_gaps"].as_array(){let gaps=gaps.iter().map(|g|g.as_str().filter(|v|v.len()==2&&v.chars().all(|c|c.is_ascii_uppercase()))).collect::<Option<Vec<_>>>().ok_or("invalid_country_gap")?;if !gaps.is_empty(){blocks.push(json!({"kind":"paragraph","text":format!("Nog niet onafhankelijk bevestigd voor de gevraagde landen: {}. Dit is geen bewijs dat een optie daar niet bestaat.",gaps.join(", "))}));}}}
 blocks.extend(links);if blocks.len()>60{return Err("prepared_block_capacity")}if blocks.iter().filter_map(|b|b["text"].as_str()).map(|s|s.encode_utf16().count()).sum::<usize>()>49_000{return Err("prepared_text_capacity")}Ok(blocks)
}
fn research_job(query:&str,data:&Value,answer:&str)->Option<Job>{
    if crate::public_info::research_evidence_ready(Some(data)){
      let items=data["items"].as_array()?;let title=crate::memo_writer::editorial_title(query);if !title_ok(&title){return None}let blocks=scout_source_document(data,items,None)?;if blocks.is_empty()||!blocks.iter().any(|b|b["kind"]=="source"){return None}
      return Some(Job::Create{authoring:true,title:title.clone(),label:label(&title,&title),subtitle:"Vergelijking en advies".into(),blocks,media_context:None,research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
    }

    if data["comparison_pending"]==true{return None}
    if data["beschikbaar"]!=true{return None}
    if data["bron_type"]=="weer"{return weather_memo(data)}
    let items=data["items"].as_array()?;if items.is_empty(){return None}
    if data["bron_type"]=="newsy"||data["bron"].as_str().is_some_and(|v|v.starts_with("NOS RSS")){return news_job(data,query,"Maak een notitie van het nieuws");}
    if data["bron_type"]=="scout"&&data["review_status"]=="gedeeltelijk"{return partial_scout_memo(query,data,answer)}
    let first=items.first()?;let recipe=data["bron_type"]=="recept";let scout=data["bron_type"]=="scout";
    let title=if recipe{generated_title(&clean_text(first["titel"].as_str()?,120),true)}else{crate::memo_writer::editorial_title(query)};if !title_ok(&title){return None}
    let mut blocks=Vec::new();
    if scout&&data["review_status"]=="beoordeeld"{
        let blocks=reviewed_scout_document(data,answer,items)?;
        let subtitle=if data["review_comparison"]==true{"Vergelijking en advies"}else{"Onderzoeksbevindingen"};
        return Some(Job::Create{authoring:false,title:title.clone(),label:label(&title,&title),subtitle:subtitle.into(),blocks,media_context:public_media_context(query,data,items),research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
    }
    if recipe{
        let ingredients=first["ingrediënten"].as_array()?;let instructions=first["bereiding"].as_array()?;
        let count=|items:&Vec<Value>|items.iter().filter(|v|v.as_str().is_some_and(|t|!t.trim_end().ends_with(':'))).count();
        let (ni,ns)=(count(ingredients),count(instructions));
        if ni>=2&&ns>=2{let lead=format!("Aan de slag met {title}: {ni} ingrediënten en benodigdheden, met de bereiding in {ns} stappen.");blocks.push(json!({"kind":"paragraph","text":lead}));}
        for (key,heading) in [("ingrediënten","Ingrediënten"),("bereiding","Bereiding")]{
            let parts=first[key].as_array()?;if parts.is_empty()||parts.len()>60{return None}
            blocks.push(json!({"kind":"heading","text":heading}));
            let mut step=0;for p in parts{let t=clean_text(p.as_str()?,4000);if t.is_empty(){return None}if t.ends_with(':')&&t.len()<80{blocks.push(json!({"kind":"subheading","text":t.trim_end_matches(':')}));continue}let text=if key=="bereiding"{step+=1;format!("{}. {}",step,t)}else{t};blocks.push(json!({"kind":"paragraph","text":text}));}
        }
        let source_url=reqwest::Url::parse(first["url"].as_str()?).ok()?;let host=source_url.host_str()?;
        let credit=if matches!(host,"nl.wikibooks.org"|"en.wikibooks.org")&&first["licentie"]=="CC BY-SA"{"Recept uit Wikibooks Kookboek (CC BY-SA).".to_owned()}else{format!("Recept op basis van {host}; bereidingsstappen in eigen woorden gecontroleerd.")};
        blocks.push(json!({"kind":"paragraph","text":credit}));
    }else{
        blocks.push(json!({"kind":"heading","text":"Onderzoeksuitkomst"}));
        let answer=clean_text(answer,1200);if !answer.is_empty(){blocks.push(json!({"kind":"paragraph","text":answer}));}
        blocks.push(json!({"kind":"heading","text":"Gevonden bronnen"}));
        for item in items.iter().take(if scout{10}else{5}){let t=clean_text(item["titel"].as_str().unwrap_or(""),180);if t.is_empty(){continue}blocks.push(json!({"kind":"subheading","text":t}));
            if scout{let status=if item["bronstatus"]=="gelezen"{"Bronpagina gedeeltelijk geraadpleegd"}else{"Alleen zoekfragment"};let ervaring=if item["brontype"]=="ervaringsbericht"{" · persoonlijke ervaring, geen feitelijke autoriteit"}else{""};blocks.push(json!({"kind":"paragraph","text":format!("{status}{ervaring}")}));}
            else{let p=clean_text(item["samenvatting_zoekresultaat"].as_str().or_else(||item["broninhoud"].as_str()).unwrap_or(""),300);if !p.is_empty(){blocks.push(json!({"kind":"paragraph","text":p}));}}}
        blocks.push(json!({"kind":"paragraph","text":if scout{"Scout beoordeelt openbare bronnen; geen garantie op volledige artikelen of onafhankelijke bevestiging van ieder feit."}else{"Openbare zoekresultaten zijn geen volledig gecontroleerde artikelen."}}));
    }
    let links:Vec<_>=items.iter().take(if scout{10}else{5}).filter_map(|v|{let url=v["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700{return None}let t=clean_text(v["titel"].as_str().unwrap_or("Openbare bron"),180);Some(json!({"kind":"source","text":t,"url":url}))}).collect();
    if links.is_empty(){return None}
    blocks.push(json!({"kind":"divider","text":""}));blocks.push(json!({"kind":"heading","text":"Bronnen"}));blocks.extend(links);
    Some(Job::Create{authoring:false,title:title.clone(),label:if recipe{label(&format!("Recept {title}"),&title)}else{label(&title,&title)},subtitle:if recipe{"Recept • ingrediënten en bereiding".into()}else{"Openbare bronnen en bevindingen".into()},blocks,media_context:public_media_context(query,data,items),research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
}
/// Retain only an already composed and verified Scout document structure,
/// never page extracts or the user's transient speech. The ledger verifies the
/// actual owner/root/effective child, result receipt and bounded lifetime.
pub(crate) fn retain_prepared_research(owner:&str,root:&str,child:&str,query:&str,data:&Value,answer:&str)->bool{
    if !crate::verified_work_owner(owner)||crate::screen_lock::locked()||data["bron_type"]!="scout"||data["beschikbaar"]!=true||!matches!(data["review_status"].as_str(),Some("beoordeeld"|"gedeeltelijk"|"bewijs_gereed")){return false}
    let diagnose=|code:&str,blocks:usize,bytes:usize|{if data["evidence_only"]==true{let count=|key:&str|data[key].as_array().map(Vec::len).unwrap_or(0);crate::assignment_register::log_event(owner,child,"evidence_packaging", "Overdracht bronbewijs gecontroleerd",&format!("{code}; feiten={}; groepen={}; bronlinks={}; blokken={blocks}; bytes={bytes}",count("verified_facts"),count("comparison_matrix"),count("items")),code!="retained");}};
    if crate::public_info::research_evidence_ready(Some(data)){if let Some(items)=data["items"].as_array(){if let Err(code)=scout_source_document_checked(data,items,None){diagnose(code,0,0);return false}}}
    let Some(job)=research_job(query,data,answer)else{diagnose("job_shape",0,0);return false};
    let Job::Create{blocks,..}=&job else{return false};let bytes=serde_json::to_vec(&job).map(|v|v.len()).unwrap_or(0);
    if blocks.is_empty()||blocks.len()>80||!blocks.iter().all(|b|block_ok(b,false)){diagnose("invalid_document_block",blocks.len(),bytes);return false}
    let stored=crate::assignment_register::store_prepared(owner,root,child,&job);diagnose(if stored{"retained"}else{"register_rejected_prepared"},blocks.len(),bytes);stored
}
pub(crate) enum RetainedMemoClaim{Ready{token:String,partial:bool},Missing,Blocked}
/// The exact product choice is already durably authorized by the owner.
/// Reserve the existing local note-claim slot BEFORE consuming encrypted
/// prepared blocks and binding the one future operation. No dispatch here.
pub(crate) fn claim_retained_memo(owner:&str,id:u64,reference:&str,root:&str,voice:bool)->RetainedMemoClaim{
    if !crate::assignment_register::prepared_available(owner,reference,root){return RetainedMemoClaim::Missing}
    if !ready(owner)||!crate::phonic::notes_background_ok(owner)||crate::screen_lock::locked()||voice&&!crate::phonic::notes_session_ok(owner){return RetainedMemoClaim::Blocked}
    let epoch=crate::screen_lock::epoch();let Ok(mut slot)=BACKGROUND.lock()else{return RetainedMemoClaim::Blocked};
    if slot.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return RetainedMemoClaim::Blocked}
    let mut bytes=[0u8;16];if getrandom::fill(&mut bytes).is_err(){return RetainedMemoClaim::Blocked}
    let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
    if !crate::screen_lock::permitted(true,epoch){return RetainedMemoClaim::Blocked}
    let Some((job,partial))=crate::assignment_register::take_prepared_for_explicit_output(owner,reference,root,&token)else{return RetainedMemoClaim::Blocked};
    if !matches!(&job,Job::Create{..}){return RetainedMemoClaim::Blocked}
    *slot=Some(Background{owner:owner.into(),id,epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:String::new(),allow_partial:partial,replace:None,claim:Some((token.clone(),job))});
    RetainedMemoClaim::Ready{token,partial}
}
/// Resume only a known pre-dispatch job with its original operation ID.
/// The separate temporary claim token is not a new provider operation.
pub(crate) fn claim_recovered_operation(owner:&str,id:u64,root:&str,operation:&str,voice:bool)->RetainedMemoClaim{
    if !ready(owner)||!crate::phonic::notes_background_ok(owner)||crate::screen_lock::locked()||voice&&!crate::phonic::notes_session_ok(owner){return RetainedMemoClaim::Blocked}
    let epoch=crate::screen_lock::epoch();let Ok(mut slot)=BACKGROUND.lock()else{return RetainedMemoClaim::Blocked};
    if slot.as_ref().is_some_and(|b|b.at.elapsed()<b.max_age){return RetainedMemoClaim::Blocked}
    let mut bytes=[0u8;16];if getrandom::fill(&mut bytes).is_err(){return RetainedMemoClaim::Blocked}
    let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
    if !crate::screen_lock::permitted(true,epoch){return RetainedMemoClaim::Blocked}
    let Some(job)=crate::assignment_register::recover_prepared_operation(owner,root,operation)else{return RetainedMemoClaim::Missing};
    let partial=crate::assignment_register::operation_authorized_partial(owner,operation);
    *slot=Some(Background{owner:owner.into(),id,epoch,at:Instant::now(),max_age:Duration::from_secs(180),query:String::new(),allow_partial:partial,replace:None,claim:Some((token.clone(),Job::Retry{request_id:operation.into(),job:Box::new(job)}))});
    RetainedMemoClaim::Ready{token,partial}
}
pub(crate) fn finish_background(owner:&str,id:u64,data:Option<&Value>,answer:&str,root_id:Option<&str>)->Option<(String,bool)>{
    if !crate::phonic::notes_background_ok(owner){note_background_problem(owner,"notes_owner_gate");return None}
    let mut slot=BACKGROUND.lock().ok()?;
    if !slot.as_ref().is_some_and(|b|b.id==id&&b.owner==owner){drop(slot);note_background_problem(owner,"notes_job_missing");return None}
    if !slot.as_ref().is_some_and(|b|background_valid(b,owner)){*slot=None;drop(slot);note_background_problem(owner,"notes_job_expired");return None}
    if data.is_some_and(|d|d["comparison_pending"]==true){*slot=None;drop(slot);return None}
    let b=slot.as_mut()?;
    // A generic factual correction must be verified against the actual
    // clarified public identity by Scout, not merely a plausible search hit.
    if b.replace.as_ref().is_some_and(|r|r.assignment_ref.is_some()&&!r.single_article)&&!data.is_some_and(|d|d["review_status"]=="beoordeeld"&&d["revision_scope_verified"]==true){*slot=None;drop(slot);note_background_problem(owner,"notes_source_unconfirmed");return None}
    let Some(mut job)=data.and_then(|d|if b.replace.as_ref().is_some_and(|r|r.single_article){one_article_memo(&b.query,d)}else{research_job(&b.query,d,answer)})else{*slot=None;drop(slot);note_background_problem(owner,"notes_source_unconfirmed");return None};
    if let Some(target)=b.replace.clone(){
        if target.assignment_ref.is_none()&&!data.is_some_and(|d|d["bron_type"]=="recept"&&d["recept_variant"].as_str()==Some(target.variant.as_str())){*slot=None;drop(slot);note_background_problem(owner,"notes_variant_mismatch");return None}
        job=match job{Job::Create{authoring:false,title,label,subtitle,blocks,research_at,media_context}=>Job::Replace{target_title:target.title,known:target.known,assignment_ref:target.assignment_ref,title,label,subtitle,blocks,research_at,media_context},_=>{*slot=None;drop(slot);note_background_problem(owner,"notes_source_unconfirmed");return None}};
    }
    let approved_research_memo=matches!(&job,Job::Create{..})&&root_id.is_some_and(|root|crate::assignment_register::fresh_memo_output(owner,root));
    if data.is_some_and(|d|d["review_status"]=="gedeeltelijk")&&!approved_research_memo&&!b.allow_partial&&!b.replace.as_ref().is_some_and(|r|r.single_article&&r.assignment_ref.is_some()){
        let held=crate::memo_retry::hold(owner,&job,root_id);*slot=None;drop(slot);
        if held{crate::office::log_event(owner,"sam","notes_waiting_decision","Voorlopig onderzoek wacht op besluit","Geen document opgeslagen; gebruiker moet kiezen voor voorlopig opslaan of afsluiten.",false);return Some((String::new(),true))}
        note_background_problem(owner,"notes_job_missing");return None
    }
    let mut bytes=[0u8;16];getrandom::fill(&mut bytes).ok()?;let token=bytes.iter().map(|v|format!("{v:02x}")).collect::<String>();if let Some(root)=root_id{
        let partial=data.is_some_and(|d|d["review_status"]=="gedeeltelijk");
        if matches!(&job,Job::Create{..}|Job::Replace{assignment_ref:Some(_),..})&&crate::assignment_register::fresh_memo_output(owner,root){
            // Durable exact job and operation are reserved together, before
            // the volatile WebView claim. A restart can safely recover this
            // same prepared operation without a new provider create.
            if !crate::assignment_register::bind_fresh_memo_job(owner,root,&token,&job,partial){return None}
            if partial{crate::office::log_event(owner,"sam","notes_verified_partial_authorized","Voorlopige memo voorbereid","De uitdrukkelijk gewenste memo bevat alleen controleerbare deelbevindingen; de definitieve conclusie is niet bevestigd.",false);}
        }else if partial&&b.allow_partial{
            // No fresh product proof means no implicit partial create.
            return None
        }else if !crate::assignment_register::bind_operation(owner,root,&token){return None}
    }b.claim=Some((token.clone(),job));Some((token,false))
}
// Only the already reserved exact owner-local authoring token can expose
// its remaining transport wait. This is not a new product authorization.
fn authoring_claim_operation(token:&str,job:&Job)->Option<String>{match job{Job::Create{authoring:true,..}=>Some(token.to_owned()),Job::Retry{request_id,job}if matches!(job.as_ref(),Job::Create{authoring:true,..})=>Some(request_id.clone()),_=>None}}
pub(crate) fn authoring_claim_remaining(owner:&str,token:&str)->Option<u64>{if !crate::phonic::notes_background_ok(owner){return None}let operation={let slot=BACKGROUND.lock().ok()?;let b=slot.as_ref().filter(|b|background_valid(b,owner))?;let (t,job)=b.claim.as_ref()?;if t!=token{return None}authoring_claim_operation(token,job)?};crate::assignment_register::authoring_product_remaining(owner,&operation).filter(|n|*n>0&&*n<=3600)}
pub(crate) fn take_background(owner:&str,token:&str)->Option<(Job,u64)>{
    if !crate::phonic::notes_background_ok(owner){note_background_problem(owner,"notes_owner_gate");return None}
    let mut slot=BACKGROUND.lock().ok()?;let b=slot.as_mut().filter(|b|background_valid(b,owner)&&b.claim.as_ref().is_some_and(|(t,_)|t==token))?;
    let (_,job)=b.claim.take()?;let epoch=b.epoch;*slot=None;Some((job,epoch))
}
pub(crate) fn invalidate(){if let Ok(mut r)=READY.lock(){*r=None}cancel_background();if let Ok(mut l)=LAST_RECIPE.lock(){*l=None}crate::public_info::clear_recipe_context();if let Ok(mut r)=RESEARCH.lock(){*r=None}if let Ok(mut n)=NEWS_READ.lock(){*n=None}}
pub(crate) fn validated_grant_status(status:u16,data:&Value)->Option<bool>{
    if status==200{return Some(data["configured"]==true&&data["connected"]==true&&data["folder"]["id"].as_str().is_some_and(|id|!id.is_empty()));}
    if matches!(status,401|403|404){return Some(false)}None
}
pub(crate) fn ready(owner:&str)->bool{crate::verified_work_owner(owner)&&READY.lock().ok().is_some_and(|r|r.as_deref()==Some(owner))}
struct Research{owner:String,at:u64,age:Instant,sources:Vec<Value>}
static RESEARCH:Mutex<Option<Research>>=Mutex::new(None);
struct NewsRead{owner:String,at:Instant,data:Value}
static NEWS_READ:Mutex<Option<NewsRead>>=Mutex::new(None);
pub(crate) fn record_news(owner:&str,data:&Value){
    if !ready(owner)||data["beschikbaar"]!=true||!data["items"].as_array().is_some_and(|a|!a.is_empty()){return}
    if let Ok(mut r)=RESEARCH.lock(){*r=None}if let Ok(mut n)=NEWS_READ.lock(){*n=Some(NewsRead{owner:owner.into(),at:Instant::now(),data:data.clone()})}
}
fn explicit_news(t:&str)->bool{norm(t).split_whitespace().any(|w|matches!(w,"newsy"|"nieuws"|"nieuwsbericht"|"nieuwsberichten"|"bericht"|"berichten"))}
fn news_related(t:&str,research:bool)->bool{explicit_news(t)||research&&norm(t).split_whitespace().any(|w|matches!(w,"hiervan"|"daarvan"|"hier"|"daar"|"dit"|"dat"|"uitkomst"))}
fn news_job(data:&Value,proposed_title:&str,turn:&str)->Option<Job>{
    let items=data["items"].as_array()?;if items.is_empty(){return None}
    let normalized=norm(proposed_title);let terms=normalized.split_whitespace().filter(|w|w.len()>4&&!matches!(*w,"nieuws"|"memo"|"memos"|"notitie"|"bericht"|"overzicht"|"actueel"|"samenvatting")).collect::<Vec<_>>();
    let candidates=items.iter().filter(|i|{let title=norm(i["titel"].as_str().unwrap_or(""));let title_words=title.split_whitespace().collect::<Vec<_>>();!terms.is_empty()&&terms.iter().all(|w|title_words.contains(w))}).collect::<Vec<_>>();
    let singular=norm(turn).contains("dit bericht")||norm(turn).contains("dit nieuwsbericht")||norm(turn).contains("dat bericht")||norm(turn).contains("dat nieuwsbericht");
    let selected=if candidates.len()==1{vec![candidates[0].clone()]}else if singular&&items.len()!=1{return None}else{items.iter().take(7).cloned().collect()};
    let title=if selected.len()==1{clean_text(selected[0]["titel"].as_str()?,120)}else{"Nieuws van de afgelopen uren".into()};let media_context=if selected.len()==1{let item=&selected[0];item["titel"].as_str().zip(item["url"].as_str()).and_then(|(t,u)|media_context(t,u,None))}else{None};
    let mut blocks=Vec::new();let mut links=Vec::new();
    for row in selected{
        let heading=clean_text(row["titel"].as_str()?,180);if heading.is_empty(){continue}
        blocks.push(json!({"kind":"heading","text":heading}));
        if let Some(t)=row["datum_lokaal"].as_str().filter(|v|!v.is_empty()){blocks.push(json!({"kind":"paragraph","text":format!("NOS • {}",clean_text(t,32))}));}
        let summary=clean_text(row["samenvatting_zoekresultaat"].as_str().unwrap_or(""),500);
        if !summary.is_empty(){blocks.push(json!({"kind":"paragraph","text":summary}));}
        else{blocks.push(json!({"kind":"paragraph","text":"Newsy heeft voor dit bericht alleen de kop bevestigd; verdere details zijn nog niet beschikbaar."}));}
        if let Some(url)=row["url"].as_str().and_then(|u|reqwest::Url::parse(u).ok()).filter(|u|u.scheme()=="https"&&matches!(u.host_str(),Some("nos.nl"|"www.nos.nl"))&&u.username().is_empty()&&u.password().is_none()&&u.fragment().is_none()){links.push(json!({"kind":"source","text":heading,"url":url.as_str()}));}
    }
    if blocks.is_empty(){return None}
    blocks.push(json!({"kind":"paragraph","text":"Broninformatie: de door Newsy gelezen NOS-koppen en beschikbare feedbeschrijvingen. Dit is geen volledige artikeltekst."}));
    if !links.is_empty(){blocks.push(json!({"kind":"divider","text":""}));blocks.push(json!({"kind":"heading","text":"Bronnen"}));blocks.extend(links);}
    let research_at=data["opgehaald_epoch"].as_u64().map(|t|t*1000).or_else(||Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64));
    Some(Job::Create{authoring:false,title:title.clone(),label:label(if items.len()==1{&title}else{"Laatste nieuws"},&title),subtitle:"Newsy • bevestigd nieuws".into(),blocks,research_at,media_context})
}

pub(crate) fn record_research(owner:&str,items:&Value){if !ready(owner){return}if let Ok(mut n)=NEWS_READ.lock(){*n=None;}let sources=items.as_array().into_iter().flatten().filter_map(|v|{let url=v["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700{return None}let title=v["titel"].as_str().unwrap_or("Openbare bron").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(180).collect::<String>();Some(json!({"kind":"source","text":title,"url":url}))}).take(5).collect();if let Ok(mut r)=RESEARCH.lock(){*r=Some(Research{owner:owner.into(),at:SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,age:Instant::now(),sources})}}
#[derive(Clone,Deserialize)]#[serde(deny_unknown_fields)]struct Input{actie:String,titel:String,subtitel:String,#[serde(rename="reminderLabel")]label:String,onderzoek:bool,blocks:Vec<Value>}
fn false_bool(v:&bool)->bool{!*v}
#[derive(Clone,Serialize,Deserialize)]pub(crate) enum Job{Editorial{assignment_ref:String,known:(String,String),scope:String,#[serde(default,skip_serializing_if="false_bool")]design_only:bool},Retry{request_id:String,job:Box<Job>},Resolve{title:String},Create{#[serde(default,skip_serializing_if="false_bool")]authoring:bool,title:String,label:String,subtitle:String,blocks:Vec<Value>,research_at:Option<u64>,media_context:Option<MediaContext>},Edit{id:String,revision:String,blocks:Vec<Value>},Replace{target_title:String,known:Option<(String,String)>,#[serde(default,skip_serializing_if="Option::is_none")]assignment_ref:Option<String>,title:String,label:String,subtitle:String,blocks:Vec<Value>,research_at:Option<u64>,media_context:Option<MediaContext>}}
#[derive(Default)]struct State{owner:String,epoch:u64,turn:u64,text:String,done:bool,used:bool,target:Option<(String,String,String,Vec<Value>,u64)>,proposal:Option<(Job,u64,Instant)>,claim:Option<(String,Job,Instant)>}
static SLOT:Mutex<Option<State>>=Mutex::new(None);
pub(crate) fn reset(owner:Option<&str>){if let Ok(mut slot)=SLOT.lock(){*slot=owner.map(|owner|State{owner:owner.into(),epoch:crate::screen_lock::epoch(),..Default::default()})}}
fn valid(s:&State,owner:&str)->bool{s.owner==owner&&ready(owner)&&crate::screen_lock::permitted(true,s.epoch)&&crate::phonic::notes_session_ok(owner)}
fn norm(t:&str)->String{t.to_lowercase().split(|c:char|!c.is_alphanumeric()).filter(|v|!v.is_empty()).collect::<Vec<_>>().join(" ")}
fn intended(t:&str,edit:bool)->bool{let v=norm(t);let words=v.split_whitespace().collect::<Vec<_>>();!words.iter().any(|w|matches!(*w,"niet"|"geen"|"voorbeeld"|"bijvoorbeeld"|"stel"|"misschien"))&&words.iter().any(|w|matches!(*w,"memo"|"memos"|"notitie"|"notities"|"document"|"docs"))&&(edit&&words.contains(&"werk")&&words.contains(&"bij")||words.iter().any(|w|if edit{matches!(*w,"bewerk"|"bewerken"|"wijzig"|"wijzigen"|"verander"|"veranderen"|"pas"|"aanpassen"|"voeg"|"toevoegen")}else{matches!(*w,"maak"|"maken"|"zet"|"zetten"|"schrijf"|"schrijven"|"bewaar"|"bewaren"|"opslaan"|"sla"|"noteer"|"noteren")}))}
fn confirms(t:&str)->bool{matches!(norm(t).as_str(),"ja"|"ja graag"|"ja doe maar"|"ja is goed"|"ja dat klopt"|"doe maar"|"is goed"|"akkoord"|"klopt"|"ja sla maar op"|"ja bevestig"|"helemaal goed")}
// Sentence capitalization, not title case. Explicit owner-given title and
// intentional mixed-case brand words remain exactly as provided.
fn generated_title(title:&str,explicit:bool)->String{
 let title=title.trim();if explicit{return title.into()}
 let Some((idx,first))=title.char_indices().find(|(_,c)|c.is_alphabetic())else{return title.into()};
 if !first.is_lowercase(){return title.into()}
 let word=title[idx..].split(|c:char|!c.is_alphanumeric()).next().unwrap_or("");
 if word.chars().skip(1).any(char::is_uppercase){return title.into()}
 let rest=&title[idx+first.len_utf8()..];let mut out=title[..idx].to_owned();if first=='i'&&rest.starts_with('j'){out.push_str("IJ");out.push_str(&rest[1..]);}else{out.extend(first.to_uppercase());out.push_str(rest);}if title_ok(&out){out}else{title.into()}
}
fn explicitly_named_title(turn:&str,title:&str)->bool{
 let n=norm(turn);let t=norm(title);!t.is_empty()&&n.contains(&t)&&["titel","getiteld","noem het","noem de memo","noem de notitie","onder de naam"].iter().any(|phrase|n.contains(phrase))
}
fn title_ok(s:&str)->bool{!s.trim().is_empty()&&s.chars().count()<=120&&!s.chars().any(|c|c.is_control())}
// Same compact card-text budget as mail/invoice action labels: at most
// five whole words, at most 50 characters, no punctuation tail. The memo
// title remains separate; a short topic is sufficient without inventing
// a new obligation for the user.
pub(crate) fn label(s:&str,fallback:&str)->String{
 let compact=|t:&str|{
  let subject=crate::memo_writer::editorial_title(t);
  let mut words=subject.split_whitespace().filter(|w|!w.contains('@')&&!w.contains("://")&&!w.chars().any(|c|c.is_control())).peekable();
  if words.peek().is_some_and(|w|matches!(w.to_lowercase().as_str(),"de"|"het"|"een"))&&subject.split_whitespace().count()>2{words.next();}
  let mut out:Vec<&str>=Vec::new();let mut size=0;
  let compared=words.clone().any(|w|matches!(w.to_lowercase().trim_end_matches(['.',':']),"versus"|"vs"|"vergeleken"));
  let truncated=words.clone().count()>5;for w in words.take(5){
   if matches!(w.to_lowercase().trim_end_matches(['.',':']),"versus"|"vs"|"vergeleken"){break}
   let w=w.trim_end_matches(['.',',',';',':','!','?']);if w.is_empty(){continue}
   let next=size+usize::from(!out.is_empty())+w.chars().count();if next>50{break}size=next;out.push(w);
  }
  if compared{
   // In a comparison, the primary recognizable entity typically suffices.
   // Remove only generic trailing category descriptors, never a named term.
   while out.len()>1&&out.last().is_some_and(|w|matches!(w.to_lowercase().as_str(),"website"|"websites"|"ontwikkeltool"|"software"|"platform"|"applicatie"|"app"|"product"|"dienst"|"systeem"|"oplossing"|"programma"|"tool"|"vergelijking")){out.pop();}
  }
  if truncated{if let Some(i)=out.iter().enumerate().rev().find_map(|(i,w)|if i>=3&&matches!(w.to_lowercase().as_str(),"met"|"en"|"of"|"zoals"|"waarbij"|"voor"){Some(i)}else{None}){out.truncate(i);}}
  while out.len()>1&&out.last().is_some_and(|w|matches!(w.to_lowercase().as_str(),"de"|"het"|"een"|"van"|"voor"|"over"|"in"|"op"|"bij"|"naar"|"met"|"en"|"of"|"te")){out.pop();}
  generated_title(&out.join(" "),false)
 };
 let v=compact(s);let other=compact(fallback);
 let subject=if !v.is_empty()&&v!="Openbare bronnen"{v}else{other};
 if !subject.is_empty()&&subject.chars().count()<=50&&(1..=5).contains(&subject.split_whitespace().count()){subject}else{"Openbare bronnen".into()}
}
/// Receipt metadata is separate from the provider document title. Only
/// a confirmed research memo gets the purple research-post-it prefix.
pub(crate) fn research_postit_label(subject:&str,research:bool)->String{
 if !research{return subject.into()}
 let mut topic=subject.trim();while let Some(rest)=topic.strip_prefix("Uitgezocht:"){topic=rest.trim_start()}
 let topic=label(topic,topic);format!("Uitgezocht: {topic}")
}
#[cfg(test)]#[test]fn research_postit_prefix_exact_and_idempotent(){
 assert_eq!(research_postit_label("Fictief Merk",true),"Uitgezocht: Fictief Merk");
 assert_eq!(research_postit_label("Uitgezocht: Fictief Merk",true),"Uitgezocht: Fictief Merk");
 assert_eq!(research_postit_label("Uitgezocht: Uitgezocht: Bibliotheek",true),"Uitgezocht: Bibliotheek");
 assert_eq!(research_postit_label("Gewone notitie",false),"Gewone notitie");
 assert_eq!(research_postit_label("Fictief Merk Website Ontwikkeltool versus Ander systeem",true),"Uitgezocht: Fictief Merk");
}
fn block_ok(v:&Value,creation:bool)->bool{let Some(kind)=v["kind"].as_str()else{return false};let Some(t)=v["text"].as_str()else{return false};if kind=="image"{return !creation&&t.is_empty()&&recipe_media(&v["media"]).is_some()}t.chars().count()<=4000&&!t.chars().any(|c|c.is_control())&&(kind=="divider"&&t.trim().is_empty()||!t.trim().is_empty())&&if creation{matches!(kind,"heading"|"subheading"|"paragraph"|"divider")&&v.get("url").is_none_or(|u|u.as_str()==Some("")||u.is_null())}else{matches!(kind,"title"|"subtitle"|"date"|"heading"|"subheading"|"paragraph"|"divider"|"source")}}
fn clean_blocks(b:&[Value],creation:bool)->Option<Vec<Value>>{if b.is_empty()||b.len()>60||b.iter().any(|v|!block_ok(v,creation))||b.iter().map(|v|v["text"].as_str().unwrap_or("").chars().count()).sum::<usize>()>16000{return None}Some(b.iter().map(|v|if v["kind"]=="image"&&!creation{json!({"kind":"image","text":"","media":recipe_media(&v["media"]).unwrap()})}else if v["kind"]=="source"&&!creation{json!({"kind":v["kind"],"text":v["text"],"url":v["url"]})}else{json!({"kind":v["kind"],"text":v["text"]})}).collect())}
pub(crate) fn input(kind:&str,text:Option<&str>){if let Ok(mut slot)=SLOT.lock(){if let Some(s)=slot.as_mut(){match kind{"brain_input_start"=>{s.turn=s.turn.wrapping_add(1);s.text.clear();s.done=false;s.used=false;s.claim=None;s.target=None},"brain_input_cancel"=>{s.text.clear();s.done=false;s.proposal=None;s.claim=None;s.target=None},"brain_input_text"=>{if let Some(t)=text{if s.text.len()+t.len()<4000{s.text.push(' ');s.text.push_str(t)}else{s.text.clear();s.done=false;s.used=true}}},"brain_input_done"=>{s.done=true;let n=norm(&s.text);if n.contains("annuleer")&&(n.contains("memo")||n.contains("notitie")||n.contains("onderzoek")||n.contains("opdracht"))&&!matches!(crate::memo_retry::lookup(&s.owner),crate::memo_retry::Retry::DecisionPending(_)|crate::memo_retry::Retry::SavedDecisionPending(_)){crate::memo_retry::clear(&s.owner);cancel_background();}if s.proposal.is_some()&&!confirms(&s.text){s.proposal=None}},_=>{}}}}}
fn retry_intent(t:&str)->bool{let n=norm(t);let words=n.split_whitespace().collect::<Vec<_>>();!words.iter().any(|w|matches!(*w,"niet"|"geen"|"voorbeeld"|"misschien"|"annuleer"))&&words.iter().any(|w|matches!(*w,"laatste"|"vorige"|"die"|"dezelfde"|"nogmaals"))&&words.iter().any(|w|matches!(*w,"opnieuw"|"herhaal"|"herhalen"|"nogmaals"|"proberen"|"probeer"))&&words.iter().any(|w|matches!(*w,"opdracht"|"memo"|"notitie"|"taak"))}
fn reject()->Value{json!({"beschikbaar":false,"reden":"Geen duidelijke actuele notitieopdracht of bevestiging. Vraag kort om verduidelijking."})}
pub(crate) enum Decision{Reply(Value),Execute(String)}
fn claim(s:&mut State,job:Job)->Decision{let mut b=[0u8;16];if getrandom::fill(&mut b).is_err(){return Decision::Reply(reject())}let token=b.iter().map(|v|format!("{v:02x}")).collect::<String>();s.used=true;s.claim=Some((token.clone(),job,Instant::now()));Decision::Execute(token)}
fn proposal(s:&mut State,job:Job,title:&str)->Decision{s.used=true;s.proposal=Some((job,s.turn,Instant::now()));Decision::Reply(json!({"beschikbaar":true,"status":"bevestiging_nodig","titel":title,"instructie":"Vraag eenmaal kort of je deze notitie zo mag opslaan; nog niets opgeslagen."}))}
pub(crate) fn decide(owner:&str,args:&Value)->Decision{let Ok(mut slot)=SLOT.lock()else{return Decision::Reply(reject())};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)else{return Decision::Reply(reject())};let Ok(input)=serde_json::from_value::<Input>(args.clone())else{return Decision::Reply(reject())};match input.actie.as_str(){
    "beslis" if partial_decision(&s.text).is_some()=>{let save=partial_decision(&s.text).unwrap();if save&&crate::memo_retry::hard_quality_pending(owner){return Decision::Reply(json!({"beschikbaar":false,"status":"besluit_nodig","reden":"De inhoudelijke afwijking is nog niet opgelost. Ik schrijf geen onbevestigde feiten weg. Verduidelijk de opdracht of sluit haar af."}))}let Some((job,id,title,already_saved))=crate::memo_retry::decide_partial(owner,save)else{return Decision::Reply(json!({"beschikbaar":false,"reden":"Er is geen voorlopig resultaat meer beschikbaar dat op jouw besluit wacht."}))};
        crate::office::log_event(owner,"sam",if save{"notes_decision_approved"}else{"notes_decision_cancelled"},"Besluit over voorlopig onderzoek",if save{"Gebruiker keurt bewaren van het echte voorlopige resultaat goed; opslag moet nog bevestigd worden."}else{"Gebruiker sluit de opdracht expliciet af zonder opslag."},false);
        if already_saved{s.used=true;return Decision::Reply(json!({"beschikbaar":true,"status":if save{"al_opgeslagen"}else{"afgesloten"},"titel":title,"instructie":if save{"De eerder opgeslagen memo blijft hetzelfde. Meld kort dat de gebruiker de resterende kwaliteitsbeperking heeft geaccepteerd; niets opnieuw opgeslagen."}else{"Meld kort dat de kwaliteitscontrole is afgesloten; de eerder opgeslagen memo blijft bestaan. Niets verwijderd."}}))}if let Some(job)=job{claim(s,Job::Retry{request_id:id,job:Box::new(job)})}else{s.used=true;Decision::Reply(json!({"beschikbaar":true,"status":"afgesloten","titel":title,"instructie":"Bevestig kort dat de opdracht is afgesloten en niets is opgeslagen."}))}},
    "herhaal" if retry_intent(&s.text)=>{match crate::memo_retry::lookup(owner){crate::memo_retry::Retry::Ready(job,id,title)=>{s.used=true;s.proposal=Some((Job::Retry{request_id:id,job:Box::new(job)},s.turn,Instant::now()));Decision::Reply(json!({"beschikbaar":true,"status":"bevestiging_nodig","titel":title,"instructie":"De vorige memo-opdracht is aantoonbaar nog niet verzonden. Vraag eenmaal kort of de gebruiker bedoelt deze exacte memo opnieuw te proberen. Gebruik na ja bevestig; bewaar dezelfde eerdere opdracht, zoek niet automatisch opnieuw."}))},crate::memo_retry::Retry::SavedDecisionPending(title)=>Decision::Reply(json!({"beschikbaar":true,"status":"besluit_nodig","titel":title,"instructie":"De memo is al daadwerkelijk opgeslagen. Alleen de kwaliteitscontrole wacht op een besluit. Vraag of de gebruiker de bestaande memo zo accepteert of de controle afsluit, gebruik beslis bij diens expliciete antwoord. Maak of wijzig niets opnieuw."})),crate::memo_retry::Retry::DecisionPending(title)=>Decision::Reply(json!({"beschikbaar":true,"status":"besluit_nodig","titel":title,"instructie":"Het voorlopige resultaat wacht op een besluit. Vraag of de gebruiker wil opslaan wat al is gevonden of wil afsluiten; gebruik beslis bij diens expliciete antwoord. Maak niets opnieuw."})),crate::memo_retry::Retry::Waiting(title)=>Decision::Reply(json!({"beschikbaar":true,"status":"werkt_nog","titel":title,"instructie":"De eerdere memo-opdracht is nog in voorbereiding; start geen dubbele opdracht."})),crate::memo_retry::Retry::Dispatched(title)=>Decision::Reply(json!({"beschikbaar":true,"status":"controleer_bestaand","titel":title,"instructie":"De eerdere opdracht is al naar Google gestuurd. De uitkomst is niet volledig bevestigd. Laat de gebruiker de bestaande memo controleren; maak geen tweede document."})),crate::memo_retry::Retry::Confirmed(title)=>Decision::Reply(json!({"beschikbaar":true,"status":"al_opgeslagen","titel":title,"instructie":"De eerdere memo is door Google bevestigd. Maak geen tweede memo; laat de gebruiker haar openen, of vraag welke wijziging hij wil."})),crate::memo_retry::Retry::Missing=>Decision::Reply(json!({"beschikbaar":false,"reden":"Ik heb geen eerdere bevestigde memo-opdracht meer beschikbaar. Zeg kort welke opdracht je opnieuw wilt proberen."}))}},
    "maak" if intended(&s.text,false)&&title_ok(&input.titel)&&input.subtitel.chars().count()<=160&&!input.subtitel.chars().any(|c|c.is_control())=>{
        if news_related(&s.text,input.onderzoek)&&(explicit_news(&s.text)||NEWS_READ.lock().ok().is_some_and(|n|n.as_ref().is_some_and(|n|n.owner==owner&&n.at.elapsed()<Duration::from_secs(3600)))){
            let historic=norm(&s.text).split_whitespace().any(|w|matches!(w,"eerder"|"gisteren"|"vorige"|"archief"|"eergisteren"));let archived=if historic{crate::specialist_monitor::archived_news(owner,&input.titel)}else{Value::Null};let news=(archived["beschikbaar"]==true).then_some(archived).or_else(||if historic{None}else{NEWS_READ.lock().ok().and_then(|n|n.as_ref().filter(|n|n.owner==owner&&n.at.elapsed()<Duration::from_secs(3600)).map(|n|n.data.clone()))}).or_else(||{if historic{return None}let n=crate::specialist_monitor::cached_news(owner);(n["beschikbaar"]==true).then_some(n)});
            if let Some(data)=news{if let Some(job)=news_job(&data,&input.titel,&s.text){let title=match &job{Job::Create{title,..}=>title.clone(),_=>unreachable!()};crate::office::log_event(owner,"nieuws","notes_cache_reused","Newsy-bron gebruikt voor notitie","Geen nieuw internetonderzoek; werkelijke cached bron.",false);return proposal(s,job,&title)}else{return Decision::Reply(json!({"beschikbaar":false,"reden":"Welk concreet nieuwsbericht bedoel je? Newsy heeft meerdere berichten klaargelegd."}))}}
            return Decision::Reply(json!({"beschikbaar":false,"reden":"Newsy heeft nog geen bevestigde recente nieuwsstand voor die notitie. Vraag welke bron of welk bericht de gebruiker wil bewaren."}))
        }
        let Some(mut blocks)=clean_blocks(&input.blocks,true)else{return Decision::Reply(reject())};let research_at=if input.onderzoek{RESEARCH.lock().ok().and_then(|r|r.as_ref().filter(|r|r.owner==owner&&r.age.elapsed()<Duration::from_secs(3600)).map(|r|{if !r.sources.is_empty(){blocks.push(json!({"kind":"heading","text":"Bronnen"}));blocks.extend(r.sources.clone())}r.at}))}else{None};
        let title=generated_title(&input.titel,explicitly_named_title(&s.text,&input.titel));proposal(s,Job::Create{authoring:false,title:title.clone(),label:label(&input.label,&title),subtitle:input.subtitel.trim().into(),blocks,research_at,media_context:None},&title)
    },
    "lees_wijzig" if intended(&s.text,true)&&title_ok(&input.titel)&&norm(&s.text).contains(&norm(&input.titel))=>claim(s,Job::Resolve{title:input.titel.trim().into()}),
    "bewerk" if intended(&s.text,true)=>{let Some((id,rev,title,old,turn))=s.target.take()else{return Decision::Reply(reject())};if turn!=s.turn||title!=input.titel{return Decision::Reply(reject())}let Some(blocks)=clean_blocks(&input.blocks,false)else{return Decision::Reply(reject())};if blocks.len()!=old.len()||blocks.iter().zip(&old).any(|(b,a)|b["kind"]!=a["kind"]||b["url"]!=a["url"]||matches!(b["kind"].as_str(),Some("title"|"date"|"divider"))&&b["text"]!=a["text"]){return Decision::Reply(json!({"beschikbaar":false,"reden":"Behoud de bestaande blokken, titel, datum en bronlinks; verander alleen tekst in de wijzigbare blokken."}))}proposal(s,Job::Edit{id,revision:rev,blocks},&title)},
    "bevestig" if confirms(&s.text)=>{let Some((job,turn,at))=s.proposal.take()else{return Decision::Reply(reject())};if s.turn!=turn.wrapping_add(1)||at.elapsed()>Duration::from_secs(90){return Decision::Reply(reject())}claim(s,job)},_=>Decision::Reply(reject())}}
pub(crate) fn take(owner:&str,token:&str)->Option<(Job,u64,u64)>{let mut slot=SLOT.lock().ok()?;let s=slot.as_mut().filter(|s|valid(s,owner))?;if !s.claim.as_ref().is_some_and(|(t,_,at)|t==token&&at.elapsed()<Duration::from_secs(8)){return None}let (_,job,_)=s.claim.take()?;Some((job,s.epoch,s.turn))}
pub(crate) fn resolved(owner:&str,turn:u64,doc:&Value)->Value{let Ok(mut slot)=SLOT.lock()else{return reject()};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.turn==turn&&s.done&&s.used)else{return reject()};let (Some(id),Some(rev),Some(title),Some(blocks))=(doc["id"].as_str(),doc["revisionId"].as_str(),doc["title"].as_str(),doc["blocks"].as_array())else{return reject()};if id.is_empty()||rev.is_empty()||!title_ok(title)||blocks.len()>120||blocks.iter().any(|v|!block_ok(v,false)){return reject()}record_saved(owner,doc);let recipe=LAST_RECIPE.lock().ok().is_some_and(|r|r.as_ref().is_some_and(|l|l.owner==owner&&l.id==id));if recipe&&recipe_replace_intent(&s.text){s.used=false;return json!({"beschikbaar":true,"status":"receptnotitie_gevonden","titel":title,"instructie":"De exacte bestaande notitie is bevestigd. Voor het vervangen van het recept gebruik internet_zoek met deze exacte notitie_titel; Focus gebruikt het vorige geverifieerde recept indien passend. Geen tweede document."})}if blocks.iter().map(|b|b.to_string().len()).sum::<usize>()>3500||blocks.len()>60{return json!({"beschikbaar":false,"reden":"Deze notitie is te uitgebreid om in één spraakbeurt veilig te bewerken. Open haar in de A4-notitie."})}s.target=Some((id.into(),rev.into(),title.into(),blocks.clone(),turn));s.used=false;json!({"beschikbaar":true,"status":"notitie_gelezen","titel":title,"blocks":blocks,"instructie":"Voer uitsluitend de expliciet gevraagde tekstwijziging uit, behoud blokstructuur, titel, datum en bronnen; gebruik bewerk en vraag daarna één keer bevestiging."})}
pub(crate) fn configure(cfg:&mut Value){let p=cfg["system_prompt"].as_str().unwrap_or("");cfg["system_prompt"]=json!(format!("{p}\nAlleen op expliciet actueel verzoek mag je een eigen Google Docs-notitie maken of bewerken in de gekozen Focus-map via focus_notitie. Memo, memo’s en notitie betekenen in Focus een door Sam opgesteld Google Docs-document in de gekozen map (Memo’s-tab); persoonlijke Apple Notes vallen hier niet onder. Een opdracht om een memo bij te werken gebruikt dezelfde gecontroleerde bewerkroute. Gebruik in gesproken bevestigingen bij voorkeur memo. Een los verzoek om een briefje op te hangen betekent alleen een dashboardpost-it, geen nieuw Google-document; gebruik focus_notitie niet uitsluitend daarvoor. Vraag je team eerst om informatie die het al heeft: bij een verzoek om recent verteld nieuws te bewaren of Newsy een notitie te laten maken, gebruik focus_notitie actie maak met onderzoek=true en de exacte bedoelde kop als titel; Focus gebruikt de daadwerkelijk klaargelegde Newsy-bron, zonder nieuw internetonderzoek. Maak geen details op die niet in de opgeslagen bron staan; voor verdere details benoem de beperking. Bij expliciet omzetten of vervangen van een bestaande receptnotitie door een andere receptvariant, of bij het verzoek om het zojuist opgezochte recept in de bestaande notitie en het briefje door te voeren, gebruik internet_zoek modus web. Focus gebruikt de eerder werkelijk bevestigde bron voor hetzelfde gerecht indien beschikbaar; zoek niet opnieuw op internet als dat niet nodig is. Stuur zoekterm uitsluitend het nieuwe publieke gerecht en notitie_titel exact de bestaande, door de gebruiker genoemde notitietitel of de laatst bevestigde receptnotitie waar hij eenduidig naar verwijst; vraag welke bestaande notitie als dat onduidelijk is. Maak geen tweede document. Bij een gewone zoekvraag of nieuw document laat notitie_titel leeg. Bij één expliciete opdracht om publiek iets op te zoeken én daarvan een notitie te maken of bewaren, gebruik uitsluitend internet_zoek; Focus neemt die bevestigde opdracht mee bij de achtergrondafhandeling en koppelt de echte opslag kort terug. Als de gebruiker alleen om notitie en briefje vraagt, lees nooit het hele onderzoek of recept voor; meld uitsluitend kort de bevestigde opslag en het briefje, of de concrete fout. Gebruik niet daarnaast focus_notitie. Bij eerder opgezocht nieuws of publieke informatie gebruik onderzoek=true alleen wanneer de gebruiker die onderzoeksuitkomst wil bewaren; gebruik bevestigde feiten uit dat onderzoek, geen nieuwe verzonnen feiten of links. Maak een mooie, leesbare notitie: duidelijke titel, relevante subtitel, overzichtelijke HEADING_1/2-koppen en korte paragrafen, zo nodig scheidingslijnen. Geen Markdowntekens, HTML, zelf verzonnen onderzoeksdatum, losse bron-URL's of ruwe transcripties; Focus voegt echte datum en bevestigde links toe. reminderLabel is een apart, kort Nederlands onderwerp op het briefje, in dezelfde beknopte stijl als e-mail- en factuurkaartjes: zo kort mogelijk, één tot drie woorden liefst, maximaal vijf woorden en 50 tekens; geen opvulling, punt of opdrachttekst, bijvoorbeeld ‘Treinen naar regio’. Alleen het concrete onderwerp, geen volledige documenttitel of verzonnen actie. Gebruik maak voor nieuwe notitie; vraag kort één bevestiging van de titel. Een onvolledig onderzoek of een kwaliteitscontrole met status wacht_op_besluit wacht op de keuze van de gebruiker: niets opslaan voor akkoord, geen harde bron- of inhoudsafwijking omzeilen. Als opslag bevestigd is maar qualityPending=true, meld dat de memo al echt opgeslagen is en de eindcontrole nog niet rond is; vraag acceptatie van de bestaande memo of afsluiting van de controle. Maak nooit een tweede memo bij dit besluit. Als hij zegt ‘sla op wat je gevonden hebt’ of ‘laat maar zitten’, gebruik actie beslis met lege overige velden; lees de echte uitslag. Vraag bij een onduidelijk ja: wil je het voorlopige resultaat opslaan of de opdracht afsluiten? Als de gebruiker uitdrukkelijk de laatste opdracht/memo opnieuw wil proberen, gebruik herhaal met lege velden. De tool kan uitsluitend de echte laatst bevestigde lokale memo-opdracht terughalen. Vraag bij veilige herhaling één korte bevestiging van de exacte titel; maak nooit een duplicaat van een reeds verzonden of opgeslagen memo. Als de eerdere opdracht niet beschikbaar is, vraag welke opdracht bedoeld wordt. Voor bewerken: gebruik lees_wijzig met het onderwerp dat de gebruiker al gaf. Vraag alleen bij een onduidelijke keuze welk document hij bedoelt; een kort onderwerp volstaat. Gebruik daarna bewerk met volledige blokken in dezelfde volgorde, behoud titel, datum, dividers, bron-URL's en ongewijzigde teksten. Bevestig pas na nieuwe duidelijke ja met actie bevestig; vul andere velden lege waarden. Zeg alleen opgeslagen als de Google-provider dit daadwerkelijk bevestigt. Geen andere Drive-bestanden, geen delen, geen verwijdering."));if let Some(t)=cfg["tools"].as_array_mut(){if let Some(search)=t.iter_mut().find(|x|x["tool_schema"]["function"]["name"]=="internet_zoek"){let params=&mut search["tool_schema"]["function"]["parameters"];params["properties"]["notitie_titel"]=json!({"type":"string","maxLength":120,"description":"Alleen bij uitdrukkelijk vervangen van een bestaande receptnotitie: exacte reeds bestaande titel; anders leeg."});if let Some(r)=params["required"].as_array_mut(){r.push(json!("notitie_titel"));}}t.push(json!({"type":"custom_websocket","tool_schema":{"type":"function","function":{"name":"focus_notitie","description":"Maak of bewerk alleen expliciet gevraagde eigen Focus-memo (notitie) in geselecteerde Google Drive-map. Eerst voorstel, daarna afzonderlijk bevestig. Geen delen/verwijderen.","parameters":{"type":"object","properties":{"actie":{"type":"string","enum":["maak","lees_wijzig","bewerk","bevestig","herhaal","beslis"]},"titel":{"type":"string","maxLength":120},"subtitel":{"type":"string","maxLength":160},"reminderLabel":{"type":"string","maxLength":70},"onderzoek":{"type":"boolean"},"blocks":{"type":"array","maxItems":60,"items":{"type":"object","properties":{"kind":{"type":"string","enum":["title","subtitle","date","heading","subheading","paragraph","divider","source"]},"text":{"type":"string","maxLength":4000},"url":{"type":"string","maxLength":700}},"required":["kind","text","url"],"additionalProperties":false}}},"required":["actie","titel","subtitel","reminderLabel","onderzoek","blocks"],"additionalProperties":false},"strict":true}},"execution_mode":"sync","tool_call_output_timeout_ms":55000,"require_speech_before_tool_call":false,"can_run_during_user_speech":false,"uninterruptible":true}));}}
#[test]fn note_voice_pure(){assert!(intended("Maak hiervan een notitie",false));assert!(intended("Maak een memo",false));assert!(intended("Werk die memo bij",true));assert!(!intended("Maak geen memo",false));assert!(!intended("Hang een briefje op",false));assert!(!intended("Vertel over mijn memo",true));assert!(intended("Bewerk document test",true));assert!(!intended("Maak bijvoorbeeld een notitie",false));assert_eq!(label("Treinen naar regio","Onderzoek over de trein"),"Treinen naar regio");assert_eq!(label("De treinen naar regio met uitgebreide dienstregeling","Treinen naar regio"),"Treinen naar regio");let short=label("Zoek naar de treinen naar regio en maak een memo","Treinen naar regio");assert!(!short.to_lowercase().starts_with("zoek"));assert!(short.split_whitespace().count()<=5&&short.chars().count()<=50);assert!(!short.ends_with('.'));assert!((1..=5).contains(&short.split_whitespace().count()));assert_eq!(label("Lasagne Bolognese","Lasagne Bolognese"),"Lasagne Bolognese");assert_eq!(label("Fictief Merk Website Ontwikkeltool versus Ander systeem","Fictief Merk"),"Fictief Merk");assert_eq!(label("Bibliotheek","Bibliotheek"),"Bibliotheek");assert!(!confirms("ja maar nog niet"));assert!(clean_blocks(&[json!({"kind":"paragraph","text":"Fixture","url":""})],true).is_some());assert!(clean_blocks(&[json!({"kind":"source","text":"Onbevestigde bron","url":"https://example.invalid"})],true).is_none());}

#[test]fn combined_notes_pure(){assert!(combined_intent("Zoek een lasagnerecept op en maak daarvan een notitie"));assert!(combined_intent("Zoek treinen naar Eindhoven op en maak daarvan een memo"));assert!(!combined_intent("Zoek treinen naar Eindhoven op en maak geen memo"));assert!(!combined_intent("Zoek treinen naar Eindhoven op en hang een briefje op"));assert!(combined_intent("Zoek een recept op en maak van het recept een notitie"));assert!(!combined_intent("Zoek een recept op"));assert!(combined_intent("Wil je treinen naar Eindhoven opzoeken en daarvan een notitie maken"));assert!(!combined_intent("Zoek treinen naar Eindhoven, maak geen notitie"));assert!(!combined_intent("Zoek een recept, niet bewaren als notitie"));assert!(!combined_intent("Zoek een recept en hang een briefje op"));assert!(!explicit_news("Maak hiervan een notitie"));assert!(!combined_intent("Zoek een recept maar maak geen notitie"));assert!(research_job("Lasagne",&json!({"beschikbaar":false}),"onbeschikbaar").is_none());let d=json!({"beschikbaar":true,"bron_type":"recept","items":[{"titel":"Test recept","url":"https://example.invalid/recept","ingrediënten":["test"],"bereiding":["test stap"]}]});assert!(matches!(research_job("recept",&d,"test"),Some(Job::Create{..})));}

#[test]fn news_note_uses_actual_cache(){let n=json!({"beschikbaar":true,"opgehaald_epoch":1798649000,"items":[{"titel":"Teststad heeft een nieuw station","bron":"NOS","url":"https://nos.nl/artikel/123-test","datum_lokaal":"2026-12-30 16:00","samenvatting_zoekresultaat":"De opening wordt gemeld."},{"titel":"Ander bericht","bron":"NOS","url":"https://nos.nl/artikel/456-test"}]});let Some(Job::Create{title,blocks,..})=news_job(&n,"Teststad nieuw station","Maak van dit nieuwsbericht een notitie")else{panic!("missing")};assert_eq!(title,"Teststad heeft een nieuw station");assert!(blocks.iter().any(|v|v["text"]=="De opening wordt gemeld."));assert!(!blocks.iter().any(|v|v["text"]=="Ander bericht"));assert!(news_job(&n,"Onbekend","Maak van dit bericht een notitie").is_none());}

#[cfg(test)]#[test]fn scout_note_preserves_summary_and_source_quality_only(){
    let data=json!({"beschikbaar":true,"bron_type":"scout","items":[{"titel":"Fictieve openbare bron","url":"https://example.invalid/bron","bronstatus":"gelezen","broninhoud":"RAW_EXCERPT_FIXTURE"},{"titel":"Fictieve ervaring","url":"https://example.invalid/ervaren","bronstatus":"zoekfragment","brontype":"ervaringsbericht","samenvatting_zoekresultaat":"RAW_SNIPPET_FIXTURE"}]});
    let Some(Job::Create{blocks,..})=research_job("Fictief onderzoek",&data,"Gecontroleerde samenvatting")else{panic!("Geen onderzoeksnotitie")};
    let out=json!(blocks).to_string();assert!(out.contains("Gecontroleerde samenvatting"));assert!(out.contains("Bronpagina gedeeltelijk geraadpleegd"));assert!(out.contains("Alleen zoekfragment"));assert!(out.contains("persoonlijke ervaring"));assert!(!out.contains("RAW_EXCERPT_FIXTURE"));assert!(!out.contains("RAW_SNIPPET_FIXTURE"));assert_eq!(blocks.iter().filter(|b|b["kind"]=="source").count(),2);
}
#[test]fn large_verified_packet_preserves_every_fact_and_matrix_row_in_prepared_capacity(){let mut items=Vec::new();let mut facts=Vec::new();let mut groups=Vec::new();for i in 0..18{items.push(json!({"titel":format!("Bron {i}"),"url":format!("https://fixture.invalid/{i}"),"bronstatus":"gelezen","retained_evidence":true}));}for i in 0..60{facts.push(json!({"candidate":format!("Optie {}",i%14),"country":"NL","kind":"official","claim":format!("UNIEKFEIT{i:03}: {0}", "Fictieve bevestigde voorziening met specifieke gegevens en omstandigheden. ".repeat(2)),"source_url":format!("https://fixture.invalid/{}",i%18)}));}for group in 0..13{let n=if group<11{7}else{6};let rows=(0..n).map(|i|format!("UNIEKRIJ{group:02}{i:02} [NL]: {} | {}",80+i,100+i)).collect::<Vec<_>>();groups.push(json!({"source_url":format!("https://fixture.invalid/{}",group%2),"section":format!("Onderdeel {group}"),"metrics":["Beoordeling","Aantal"],"method":["Fictieve bezoekersenquête"],"measurement_year":"2026","rows":rows}));}let data=json!({"beschikbaar":true,"bron_type":"scout","review_status":"bewijs_gereed","evidence_only":true,"editorial_approved":false,"comparison_matrix_validated":true,"verified_facts":facts,"items":items,"comparison_matrix":groups});let job=research_job("Fictieve vergelijking",&data,"geen advies").expect("lossless prepared packet");let Job::Create{blocks,..}=&job else{panic!()};let all=json!(blocks).to_string();assert!(blocks.len()<60&&blocks.iter().all(|b|block_ok(b,false)));assert!(serde_json::to_vec(&job).unwrap().len()<64*1024);for i in 0..60{assert!(all.contains(&format!("UNIEKFEIT{i:03}:")));}for g in 0..13{for i in 0..if g<11{7}else{6}{assert!(all.contains(&format!("UNIEKRIJ{g:02}{i:02}")));}}assert_eq!(blocks.iter().filter(|b|b["kind"]=="source").count(),18);assert!(all.len()<28_000);}
#[test]fn authoring_transport_budget_only_exact_typed_new_or_same_recovered_operation(){let token="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";let op="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";let job=Job::Create{authoring:true,title:"Fictief".into(),label:"Fictief".into(),subtitle:"Onderzoek".into(),blocks:vec![],research_at:Some(1),media_context:None};assert_eq!(authoring_claim_operation(token,&job).as_deref(),Some(token));assert_eq!(authoring_claim_operation(token,&Job::Retry{request_id:op.into(),job:Box::new(job.clone())}).as_deref(),Some(op));let mut ordinary=job;if let Job::Create{authoring,..}=&mut ordinary{*authoring=false;}assert!(authoring_claim_operation(token,&ordinary).is_none());assert!(authoring_claim_operation(token,&Job::Retry{request_id:op.into(),job:Box::new(ordinary)}).is_none());}
#[test]fn evidence_only_packet_creates_authoring_job_not_approved_prose(){let url="https://fixture.invalid/a";let data=json!({"beschikbaar":true,"bron_type":"scout","review_status":"bewijs_gereed","evidence_only":true,"editorial_approved":false,"review_comparison":true,"comparison_matrix_validated":true,"paired_final_evidence":false,"verified_facts":[{"candidate":"Atlas A","country":"NL","kind":"official","claim":"Bevestigde fictieve voorziening.","source_url":url}],"items":[{"titel":"Fictieve vergelijking","url":url,"bronstatus":"gelezen","retained_evidence":true}],"comparison_matrix":[{"source_url":url,"section":"Bezoekers","metrics":["Beoordeling"],"method":[],"measurement_year":null,"rows":["Atlas A [NL]: 8,6","Atlas B [NL]: 8,2"]}]});let Some(Job::Create{authoring:true,blocks,..})=research_job("Atlas opties",&data,"VERZONNEN ADVIES")else{panic!("evidence only job")};assert_eq!(blocks[0]["kind"],"heading");assert!(!json!(blocks).to_string().contains("VERZONNEN ADVIES"));assert!(json!(blocks).to_string().contains("8,6"));}
#[test]fn matrix_memo_preserves_exact_metrics_method_year_and_source_links(){
 let first="https://fixture.invalid/nl";let second="https://fixture.invalid/be";let mut data=json!({"beschikbaar":true,"bron_type":"scout","review_status":"beoordeeld","review_comparison":true,"comparison_matrix_validated":true,"items":[{"titel":"Fictieve vergelijking","url":first,"bronstatus":"gelezen","retained_evidence":true},{"titel":"Fictieve vergelijking","url":second,"bronstatus":"gelezen","retained_evidence":true}],"comparison_matrix":[{"source_url":first,"section":"Bezoekers","metrics":["Beoordeling","Aantal"],"method":["Bezoekersmeting"],"measurement_year":"2026","rows":["Alpha [NL]: 8,6 | 107","Beta [NL]: 8,2 | 93"]},{"source_url":second,"section":"Andere meting","metrics":["Beoordeling"],"method":[],"measurement_year":null,"rows":["Gamma [BE]: 86%","Delta [BE]: 72%"]}]});
 let Some(Job::Create{blocks,..})=research_job("Fictieve opties",&data,"De cijfers hebben een verschillende herkomst; deze vergelijking houdt de maatstaven afzonderlijk.")else{panic!("missing matrix memo")};let matrix=blocks.iter().position(|b|b["text"]==MATRIX_HEADING).unwrap();assert_eq!(blocks[matrix+1]["text"],"Bezoekers. Maatstaven (in deze volgorde): Beoordeling | Aantal. Methode: Bezoekersmeting. Meetjaar: 2026. Alpha [NL]: 8,6 | 107; Beta [NL]: 8,2 | 93 [1]");assert_eq!(blocks[matrix+2]["text"],"Andere meting. Maatstaven (in deze volgorde): Beoordeling. Methode: niet vermeld. Meetjaar: niet vermeld. Gamma [BE]: 86%; Delta [BE]: 72% [2]");let links=blocks.iter().filter(|b|b["kind"]=="source").collect::<Vec<_>>();assert_eq!(links[0]["url"],first);assert_eq!(links[1]["url"],second);assert_eq!(matrix_evidence_blocks(&data,&std::collections::BTreeMap::new()),None);data["comparison_matrix"][1]["source_url"]=json!("https://unknown.invalid/");assert!(research_job("Fictieve opties",&data,"De cijfers hebben een verschillende herkomst; deze vergelijking houdt de maatstaven afzonderlijk.").is_none());
}
#[test]fn reviewed_scout_memo_has_prose_and_read_evidence_not_a_link_inventory(){
 let answer="Voor een weekend met een jongvolwassene past een fictief park met actieve recreatie en een rustige verblijfsomgeving beter bij het doel. De bevestigde voorzieningen verschillen per park en de ervaringen van bezoekers zijn niet allemaal positief. Daarom verdient het park met het passende aanbod een voorkeur, zonder een garantie over de actuele beschikbaarheid. Deze afweging is een aanbeveling op basis van de geraadpleegde gegevens, niet een algemene ranglijst.";
 let d=json!({"beschikbaar":true,"bron_type":"scout","review_status":"beoordeeld","review_comparison":true,"items":[{"titel":"Fictieve aanbieder","url":"https://fixture.invalid/a","bronstatus":"gelezen","retained_evidence":true,"broninhoud":"Park A (official): Het gecontroleerde aanbod bevat een sportvoorziening."},{"titel":"Fictieve onafhankelijke beoordeling","url":"https://reviews.invalid/a","bronstatus":"gelezen","retained_evidence":true,"broninhoud":"Park A (review): Bezoekers meldden wisselende ervaringen met de rust in het park."},{"titel":"Onbeoordeeld fragment","url":"https://fixture.invalid/snippet","bronstatus":"zoekfragment","broninhoud":"UNAPPROVED_RAW"},{"titel":"Onbeoordeelde ruwe pagina","url":"https://fixture.invalid/raw","bronstatus":"gelezen","broninhoud":"UNAPPROVED_PAGE"}]});
 let Some(Job::Create{blocks,subtitle,..})=research_job("Fictieve parken",&d,answer)else{panic!("missing reviewed memo")};
 assert_eq!(subtitle,"Vergelijking en advies");assert_eq!(blocks[0]["kind"],"paragraph");
 let paragraphs=blocks.iter().take_while(|b|b["kind"]=="paragraph").map(|b|b["text"].as_str().unwrap()).collect::<Vec<_>>();assert!(paragraphs.len()>=2);assert_eq!(paragraphs.join(" "),answer);
 let out=json!(blocks).to_string();assert!(out.contains("sportvoorziening")&&out.contains("onafhankelijke beoordeling")&&out.contains("wisselende ervaringen"));assert!(!out.contains("UNAPPROVED")&&!out.contains("Gevonden bronnen")&&!out.contains("Alleen zoekfragment")&&!out.contains("Bronpagina gedeeltelijk geraadpleegd"));
 assert_eq!(blocks.iter().filter(|b|b["kind"]=="source").count(),2);assert!(blocks.iter().all(|b|block_ok(b,false)));
 let mut pending=d.clone();pending["comparison_pending"]=json!(true);assert!(research_job("Fictieve parken",&pending,answer).is_none());
 let mut full=d.clone();full["reviewed_memo_answer"]=json!(answer);let Job::Create{blocks:full_blocks,..}=research_job("Fictieve parken",&full,"Korte spraakweergave.").unwrap()else{panic!()};assert_eq!(full_blocks,blocks);
}
#[cfg(test)]pub(crate) fn verify_combined_recipe_fixture(phrase:&str,data:&Value){assert!(combined_intent(phrase));let Some(Job::Create{title,blocks,..})=research_job(phrase,data,data["recept_spraak"].as_str().unwrap_or(""))else{panic!("no note shape from actual source")};assert!(title.to_lowercase().contains("lasagne"));assert!(blocks.iter().any(|b|b["kind"]=="heading"&&b["text"]=="Ingrediënten"));assert!(blocks.iter().any(|b|b["kind"]=="heading"&&b["text"]=="Bereiding"));assert!(blocks.iter().any(|b|b["kind"]=="source"&&b["url"].as_str().is_some_and(|u|u.starts_with("https://"))));println!("Isolated Docs payload verified: {} body blocks; no Google write",blocks.len());}

#[test]fn restart_existing_notes_grant(){let owner="fixture@example.invalid";let cookie="fixture=session";crate::bind_work_owner(cookie,Some(owner));invalidate();assert!(!ready(owner));let mock_status=json!({"configured":true,"connected":true,"folder":{"id":"fixture-folder"}});let confirmed=validated_grant_status(200,&mock_status).unwrap();set_ready(owner,confirmed);assert!(ready(owner));let mut cfg=json!({"tools":[],"system_prompt":""});if ready(owner){configure(&mut cfg);}assert_eq!(cfg["tools"][0]["tool_schema"]["function"]["name"],"focus_notitie");assert!(!ready("other@example.invalid"));crate::bind_work_owner("different=session",Some("other@example.invalid"));assert!(!ready(owner));crate::bind_work_owner(cookie,Some(owner));set_ready(owner,validated_grant_status(403,&json!({})).unwrap());assert!(!ready(owner));assert!(validated_grant_status(503,&json!({})).is_none());crate::clear_work_owner();}

#[cfg(test)]pub(crate) fn verify_replacement_recipe_fixture(data:&Value){let Some(Job::Create{title,blocks,..})=research_job("recept lasagne",data,"fixture")else{panic!("no complete payload")};assert_eq!(title,"Lasagne Bolognese");assert!(blocks.iter().any(|b|b["text"].as_str().is_some_and(|v|v.contains("rundergehakt"))));assert!(blocks.iter().any(|b|b["kind"]=="subheading"));assert!(replacement_target("Maak van de notitie Vegetarische lasagne een gewone lasagne","Vegetarische lasagne",None,None).is_some());assert_eq!(replacement_target("Zet de vegetarische lasagne om naar een gewone lasagne","Vegetarische lasagne",None,None).unwrap().variant,"vlees");assert!(replacement_target("Zet de vegetarische lasagne niet om naar een gewone lasagne","Vegetarische lasagne",None,None).is_none());assert!(replacement_target("Zoek gewone lasagne op","Vegetarische lasagne",None,None).is_none());assert!(replacement_target("Maak van die notitie een gewone lasagne","Onbekende notitie",None,None).is_none());let prior_note=LastRecipe{owner:"fixture@example.invalid".into(),title:"Vegetarische lasagne".into(),id:"fixture-id".into(),revision:"fixture-rev".into(),at:Instant::now()};let phrase="Ik vroeg of ze het recept wilde wijzigen in de notitie en of ze de wijziging wilde doorvoeren in de titel van het briefje.";let requested=replacement_target(phrase,"Vegetarische lasagne",Some(&prior_note),Some(data)).expect("deictic verified source and exact owner note");assert_eq!(requested.variant,"vlees");assert_eq!(requested.known,Some(("fixture-id".into(),"fixture-rev".into())));assert!(requested.source.is_some());assert_eq!(replacement_target("Wijzig het recept in de notitie Vegetarische lasagne en pas de titel van het briefje aan","Vegetarische lasagne",Some(&prior_note),Some(data)).unwrap().variant,"vlees");assert!(replacement_target(phrase,"Vegetarische lasagne",Some(&prior_note),None).is_none());assert!(replacement_target(phrase,"Onbekende notitie",Some(&prior_note),Some(data)).is_none());println!("complete same-note replacement payload shape {} blocks, exact deictic explicit note+briefje, owner/revision, variant, ambiguity guards",blocks.len());}

#[test]fn opened_memo_replacement_target(){let opened=LastRecipe{owner:"fixture@example.invalid".into(),title:"Vegetarische lasagne".into(),id:"fixture-opened-id".into(),revision:"fixture-rev".into(),at:Instant::now()};let turn="Zet deze memo om naar Lasagne Bolognese en pas het briefje aan";let t=replacement_target(turn,&opened.title,Some(&opened),None).unwrap();assert_eq!(t.title,opened.title);assert_eq!(t.known,Some((opened.id.clone(),opened.revision.clone())));assert_eq!(t.variant,"vlees");assert!(replacement_target(turn,&opened.title,None,None).is_none());assert!(replacement_target("Wijzig de memo tomatensoep naar Bolognese",&opened.title,Some(&opened),None).is_none());assert!(same_memo_title("Lasagne vegetarisch",&opened.title));assert!(!same_memo_title("Lasagne Bolognese",&opened.title));}

#[test]fn weather_combined_memo_fixture(){let turn="Wil je het weerbericht voor de komende zeven dagen in Havana Cuba opzoeken, maak daar een memo van en hang een briefje op";assert!(combined_intent(turn));assert!(!recipe_replace_intent(turn));assert!(combined_intent("Geef me het weerbericht voor de komende zeven dagen in Havana en maak een memo"));assert!(!combined_intent("Zoek het weer op en maak geen memo"));let mut weather=json!({"beschikbaar":true,"bron_type":"weer","soort":"weer","plaats":"Fixturestad","land":"Fixtureland","periode":"zeven_dagen","bron":"Open-Meteo","url":"https://open-meteo.com/","dagen":(1..=7).map(|i|json!({"datum":format!("2027-01-0{i}"),"condition":"Zonnig","min":18,"max":24,"neerslagkans":10,"wind":13})).collect::<Vec<_>>()});let Some(Job::Create{title,blocks,..})=research_job("Fixturestad",&weather,"unused")else{panic!("weather memo should use typed capture")};assert_eq!(title,"Weersverwachting Fixturestad, Fixtureland");assert_eq!(blocks.iter().filter(|b|b["kind"]=="subheading").count(),7);assert!(blocks.iter().any(|b|b["text"].as_str().is_some_and(|v|v.contains("24 °C"))));weather["dagen"][1]["neerslagkans"]=json!(101);assert!(research_job("Fixturestad",&weather,"unused").is_none());}

#[test]fn redesign_additions_require_exact_existing_public_proof(){
 let blocks=vec![json!({"kind":"heading","text":"Ingrediënten"}),json!({"kind":"paragraph","text":"200 g bloem"}),json!({"kind":"paragraph","text":"100 ml melk"}),json!({"kind":"heading","text":"Bereiding"}),json!({"kind":"paragraph","text":"1. Meng de ingrediënten."}),json!({"kind":"paragraph","text":"2. Laat rusten."}),json!({"kind":"source","text":"Fictief gerecht","url":"https://nl.wikibooks.org/wiki/Kookboek/Fictief_gerecht"})];
 assert!(redesign_intro("Fictief gerecht",&blocks,"Maak mooier").is_none());assert_eq!(redesign_intro("Fictief gerecht",&blocks,"Maak een intro").unwrap()["text"],"Aan de slag met Fictief gerecht: 2 ingrediënten en benodigdheden, met de bereiding in 2 stappen.");assert!(redesign_media_context("Fictief gerecht",&blocks,"Zonder foto").is_none());assert!(redesign_media_context("Privé titel",&blocks,"Voeg foto toe").is_none());assert_eq!(redesign_media_context("Fictief gerecht",&blocks,"Voeg foto toe").unwrap().subject,"Fictief gerecht");let mut bad=blocks.clone();bad[6]["url"]=json!("https://nl.wikibooks.org/wiki/Kookboek/Andere");assert!(redesign_media_context("Fictief gerecht",&bad,"Voeg foto toe").is_none());
}
#[test]fn redesign_confirmed_photo_geometry_and_order(){
 let media=json!({"fileUrl":"https://upload.wikimedia.org/wikipedia/commons/a/ab/Fixture.jpg","sourcePage":"https://commons.wikimedia.org/wiki/File:Fixture.jpg","creator":"Fixture fotograaf","license":"CC BY 4.0","licenseUrl":"https://creativecommons.org/licenses/by/4.0/","width":280,"height":210,"alt":"Fixture foto"});
 let photo=json!({"kind":"image","text":"","media":media});let credit=json!({"kind":"source","text":"Foto: Fixture fotograaf | CC BY 4.0 | Fixture foto","url":"https://commons.wikimedia.org/wiki/File:Fixture.jpg"});
 let lead=json!({"kind":"paragraph","text":"Fictieve intro."});let body=json!({"kind":"heading","text":"Fictieve bereiding"});
 let old=vec![lead.clone(),photo.clone(),credit.clone(),body.clone()];let style=json!({"imageWidth":"full","photoPlacement":"opening"});
 let scope="Foto vóór de intro over de volle breedte.";
 let mut b=old.clone();assert!(redesign_existing_photo(&mut b,scope,&style,Some(468)));assert_eq!(b[0]["media"]["width"],468);assert_eq!(b[0]["media"]["height"],351);assert_eq!(b[1],credit);assert_eq!(b[2],lead);assert_eq!(b[3],body);assert!(redesign_photo_size_matches(&photo["media"],&b[0]["media"],true));assert!(!redesign_photo_size_matches(&photo["media"],&b[0]["media"],false));
 let mut bad=b[0]["media"].clone();bad["height"]=json!(300);assert!(!redesign_photo_size_matches(&photo["media"],&bad,true));bad=b[0]["media"].clone();bad["creator"]=json!("Anders");assert!(!redesign_photo_size_matches(&photo["media"],&bad,true));
 let mut missing=old.clone();assert!(!redesign_existing_photo(&mut missing,scope,&style,None));assert_eq!(missing,old);
}
#[test]fn redesign_explicit_enrichment_uses_preserved_content(){
 let title="Fictief gerecht";
 let source=json!({"kind":"source","text":title,"url":"https://nl.wikibooks.org/wiki/Kookboek/Fictief_gerecht"});
 let blocks=vec![json!({"kind":"heading","text":"Ingrediënten"}),json!({"kind":"paragraph","text":"200 g bloem"}),json!({"kind":"paragraph","text":"100 ml melk"}),json!({"kind":"heading","text":"Bereiding"}),json!({"kind":"subheading","text":"Voorbereiden"}),json!({"kind":"paragraph","text":"1. Meng de ingrediënten."}),json!({"kind":"subheading","text":"Afronden"}),json!({"kind":"paragraph","text":"2. Laat rusten."}),source];
 let scope="Verzorg de opmaak, er ontbreekt een inleiding en foto.";
 let options=redesign_intro_options(title,&blocks,scope).unwrap();assert_eq!(options.len(),3);
 for text in options{let lead=json!({"kind":"paragraph","text":text});assert!(redesign_intro_valid(title,&blocks,scope,&lead));let mut enriched=blocks.clone();enriched.insert(0,lead);assert!(redesign_has_intro(&enriched));assert!(redesign_intro_options(title,&enriched,scope).is_none());}
 assert!(!redesign_intro_valid(title,&blocks,scope,&json!({"kind":"paragraph","text":"Heeft 9 ingrediënten."})));
 assert!(redesign_media_context(title,&blocks,scope).is_some());assert!(!redesign_photo_requested("Maak de opmaak mooi, geen foto"));assert!(!redesign_intro_requested("Maak de opmaak mooi, geen inleiding"));
 assert!(redesign_photo_requested("Er is geen foto, maak het ontwerp compleet"));
 assert!(redesign_intro_requested("Ik zie geen intro, maak die graag"));
}
#[test]fn recipe_media_capture_fixture(){let media=json!({"fileUrl":"https://upload.wikimedia.org/wikipedia/commons/a/ab/Lasagna.jpg","sourcePage":"https://commons.wikimedia.org/wiki/File:Lasagna.jpg","creator":"Fixture photographer","license":"CC BY-SA 4.0","licenseUrl":"https://creativecommons.org/licenses/by-sa/4.0/","width":350,"height":200,"alt":"Lasagna"});assert!(recipe_media(&media).is_some());let data=json!({"beschikbaar":true,"bron_type":"recept","items":[{"titel":"Lasagna","url":"https://nl.wikibooks.org/wiki/Kookboek/Lasagna","ingrediënten":["test"],"bereiding":["test stap"],"media":media}]});let Some(Job::Create{mut blocks,media_context,..})=research_job("lasagna",&data,"fixture")else{panic!("fixture")};assert!(!blocks.iter().any(|b|b["kind"]=="image"));assert_eq!(media_context.unwrap().subject,"Lasagna");assert!(apply_designer_photo(&mut blocks,&data["items"][0]["media"]));assert_eq!(blocks[0]["kind"],"image");assert_eq!(blocks[1]["kind"],"source");assert_eq!(blocks[1]["text"],"Foto: Fixture photographer | CC BY-SA 4.0 | Lasagna");assert!(block_ok(&blocks[0],false));assert!(!block_ok(&blocks[0],true));let mut wrong=data.clone();wrong["items"][0]["media"]["sourcePage"]=json!("https://commons.wikimedia.org/wiki/File:Other.jpg");assert!(recipe_media(&wrong["items"][0]["media"]).is_none());let Some(Job::Create{blocks,..})=research_job("lasagna",&wrong,"fixture")else{panic!("text-only fallback")};assert!(!blocks.iter().any(|b|b["kind"]=="image"));}

#[test]fn designer_photo_provenance_fixture(){let d=json!({"beschikbaar":true,"bron_type":"scout","items":[{"titel":"James Webb Space Telescope","bronstatus":"gelezen","url":"https://science.nasa.gov/webb/"}]});let Some(Job::Create{media_context:Some(ctx),blocks,..})=research_job("James Webb Telescope",&d,"fixture")else{panic!("public captured subject")};assert_eq!(ctx.subject,"James Webb Telescope");assert_eq!(ctx.source_url,"https://science.nasa.gov/webb/");assert_eq!(ctx.recipe_variant,None);assert!(!blocks.iter().any(|b|b["kind"]=="image"));assert!(public_media_context("mijn huisadres",&d,d["items"].as_array().unwrap()).is_none());let mut snippet=d.clone();snippet["items"][0]["bronstatus"]=json!("zoekfragment");assert!(public_media_context("James Webb Telescope",&snippet,snippet["items"].as_array().unwrap()).is_none());assert!(public_media_context("onverwant onderwerp",&d,d["items"].as_array().unwrap()).is_none());}

#[test]fn explicit_last_memo_retry_intent(){assert!(retry_intent("Wil je de laatste opdracht nog een keer opnieuw proberen"));assert!(retry_intent("Herhaal de vorige memo"));assert!(!retry_intent("Vertel over mijn vorige memo"));assert!(!retry_intent("De laatste opdracht niet opnieuw proberen"));assert!(!retry_intent("Maak een nieuwe memo"));}

#[cfg(test)]#[test]fn partial_review_memo_fixture(){
 assert_eq!(partial_decision("Sla op wat je gevonden hebt"),Some(true));assert_eq!(partial_decision("Laat maar zitten"),Some(false));assert_eq!(partial_decision("ja"),None);assert_eq!(partial_decision("niet opslaan"),None);assert!(explicit_partial_authorization("Bewaar ook wat je vindt"));assert!(combined_intent("Stel een top vijf kappers in Alkmaar samen en maak een memo"));assert!(fresh_partial_product_policy("Zoek naar openbare bronnen en maak een memo met briefje"));assert!(!fresh_partial_product_policy("Zoek naar openbare bronnen en maak een memo"));
 assert!(combined_intent("Vergelijk kappers in Alkmaar op basis van reviews en zet het in een memo"));
 assert!(!combined_intent("Maak een top 5 kappers in Alkmaar en hang een briefje op bij de memo"));
 assert!(!combined_intent("Stel dat we een top vijf kappers maken en een memo opslaan"));
 assert!(!combined_intent("Vergelijk kappers in Alkmaar maar maak geen memo"));
 assert!(!combined_intent("Vergelijk kappers in Alkmaar"));
 let a=json!({"titel":"Fictieve kapper A","url":"https://example.invalid/a","bronstatus":"gelezen","broninhoud":"RAW_FIXTURE"});
 let b=json!({"titel":"Fictieve kapper B","url":"https://example.invalid/b","bronstatus":"zoekfragment"});
 let data=json!({"beschikbaar":true,"bron_type":"scout","review_status":"gedeeltelijk","items":[a,b],"partial_evidence":[a,b],"review_candidates":[{"naam":"Fictieve kapper A","plaats":"Alkmaar","score":4.3,"aantal":10,"schaal":5,"url":"https://example.invalid/a"},{"naam":"Fictieve kapper B","plaats":"Alkmaar","score":5,"aantal":123,"schaal":5,"url":"https://example.invalid/b"}]});
 let Some(Job::Create{title,subtitle,label,blocks,..})=research_job("Top vijf kappers Alkmaar",&data,"VERZONNEN TOP")else{panic!("missing partial")};
 assert!(!title.contains("Voorlopig:"));assert!(title.contains("Alkmaar"));assert!(!title.to_lowercase().starts_with("top"));assert_eq!(subtitle,"Beoordelingen en bronnen");assert!(!label.to_lowercase().starts_with("top"));assert_eq!(blocks[0]["text"],"Bevindingen");assert_eq!(blocks[blocks.len()-2]["text"],"Bronnen en beperkingen");assert!(blocks.last().unwrap()["text"].as_str().unwrap().contains("geen bevestigde ranglijst"));let out=json!(blocks).to_string();
 assert!(out.contains("4.3/5"));assert!(out.contains("10 beoordelingen"));assert!(out.contains("geen bevestigde ranglijst"));assert!(!out.contains("Fictieve kapper B"));assert!(!out.contains("RAW_FIXTURE"));assert!(!out.contains("123 beoordelingen"));assert!(!out.contains("VERZONNEN TOP"));
 let mut only=data.clone();only["partial_evidence"]=json!([b]);assert!(research_job("Top vijf kappers Alkmaar",&only,"Geen gelezen bron").is_none());let mut index_only=data.clone();index_only["review_candidates"]=json!([]);assert!(research_job("Openbare feiten",&index_only,"Geen inhoudelijk onderbouwde bevinding").is_none());
 let mut summary=data.clone();summary["partial_source_summary"]=json!({"url":"https://example.invalid/a","beoordeeld":true,"samenvatting":"De fictieve bron vermeldt dat de beoordeling gebaseerd is op tien gepubliceerde recensies."});
 let job=research_job("Fictief onderwerp",&summary,"ONBEVESTIGDE TEKST").unwrap();let rendered=serde_json::to_string(&job).unwrap();assert!(rendered.contains("Uit het geraadpleegde gedeelte van de bron")&&!rendered.contains("ONBEVESTIGDE TEKST"));
 summary["partial_source_summary"]["url"]=json!("https://example.invalid/b");let job=research_job("Fictief onderwerp",&summary,"ONBEVESTIGDE TEKST").unwrap();assert!(!serde_json::to_string(&job).unwrap().contains("Uit het geraadpleegde gedeelte van de bron"));

}

#[cfg(test)]#[test]fn one_article_assignment_revision_fixture(){
 let one=json!({"titel":"Fictief artikel over de bibliotheek","url":"https://example.invalid/a","bronstatus":"gelezen"});
 let two=json!({"titel":"Tweede artikel","url":"https://example.invalid/b","bronstatus":"gelezen"});
 let text="De fictieve bibliotheek beschrijft in het gelezen artikel een plan voor ruimere openingstijden.";
 let mut data=json!({"beschikbaar":true,"bron_type":"scout","review_status":"gedeeltelijk","items":[one,two],"partial_source_summary":{"beoordeeld":true,"url":"https://example.invalid/a","samenvatting":text}});
 let Some(Job::Create{title,subtitle,blocks,..})=one_article_memo("Zoek naar de bibliotheek",&data)else{panic!("one exact reviewed article")};
 assert!(!title.to_lowercase().starts_with("zoek"));assert_eq!(subtitle,"Samenvatting van één artikel");
 assert_eq!(blocks.iter().filter(|b|b["kind"]=="source").count(),1);
 assert!(blocks.iter().any(|b|b["text"]==text));assert!(!json!(blocks).to_string().contains("https://example.invalid/b"));
 data["partial_source_summary"]["beoordeeld"]=json!(false);assert!(one_article_memo("Bibliotheek",&data).is_none());
 data["partial_source_summary"]["beoordeeld"]=json!(true);data["items"][0]["bronstatus"]=json!("zoekfragment");assert!(one_article_memo("Bibliotheek",&data).is_none());
}

#[cfg(test)]#[test]fn generated_memo_title_sentence_case(){assert_eq!(generated_title("branden in de nacht",false),"Branden in de nacht");assert_eq!(generated_title("ijsvorming",false),"IJsvorming");assert_eq!(generated_title("iPhone als werktelefoon",false),"iPhone als werktelefoon");assert_eq!(generated_title("mijn eigen titel",true),"mijn eigen titel");assert!(explicitly_named_title("Maak een memo met de titel mijn eigen titel","mijn eigen titel"));}
