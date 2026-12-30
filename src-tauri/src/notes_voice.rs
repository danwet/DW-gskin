//! Mac-only live Notes tool. Registered only after an owner-bound, real Drive folder status succeeds.
use serde::Deserialize;
use serde_json::{json,Value};
use std::{sync::Mutex,time::{Duration,Instant,SystemTime,UNIX_EPOCH}};
static READY:Mutex<Option<String>>=Mutex::new(None);
pub(crate) fn set_ready(owner:&str,enabled:bool){let active=enabled&&crate::verified_work_owner(owner);if let Ok(mut r)=READY.lock(){if active{*r=Some(owner.to_owned())}else if r.as_deref()==Some(owner){*r=None}}if !active{if let Ok(mut b)=BACKGROUND.lock(){if b.as_ref().is_some_and(|b|b.owner==owner){*b=None}}}}
// An explicit combined task survives the routine research handoff, but not a
// lock epoch change, account/capability loss, cancellation or expired job.
struct Background{owner:String,id:u64,epoch:u64,at:Instant,query:String,replace:Option<ReplaceTarget>,claim:Option<(String,Job)>}
#[derive(Clone)]struct ReplaceTarget{title:String,known:Option<(String,String)>,variant:String,source:Option<Value>}
#[derive(Clone)]struct LastRecipe{owner:String,title:String,id:String,revision:String,at:Instant}
static LAST_RECIPE:Mutex<Option<LastRecipe>>=Mutex::new(None);
static BACKGROUND:Mutex<Option<Background>>=Mutex::new(None);
pub(crate) fn combined_intent(t:&str)->bool{
    let n=norm(t);let words=n.split_whitespace().collect::<Vec<_>>();
    intended(t,false)&&!recipe_replace_intent(t)&&words.iter().any(|w|matches!(*w,"zoek"|"zoeken"|"onderzoek"|"onderzoeken"|"vind"|"vinden"|"opzoeken"|"uitzoeken"|"bekijk"|"bekijken"|"haal"|"ophalen"|"weer"|"weerbericht"|"weersvoorspelling"|"weersverwachting"))
}
pub(crate) fn cancel_background(){if let Ok(mut b)=BACKGROUND.lock(){*b=None}}
pub(crate) fn begin_background(owner:&str,id:u64,query:&str)->bool{
    if query.trim().is_empty()||query.chars().count()>180||query.chars().any(|c|c.is_control()){return false}
    let Ok(mut slot)=SLOT.lock()else{return false};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used&&combined_intent(&s.text))else{return false};
    let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<Duration::from_secs(180)){return false}
    s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),query:clean_text(query,120),replace:None,claim:None});true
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
    Some(ReplaceTarget{title:previous.map(|l|l.title.clone()).unwrap_or_else(||title.trim().into()),known:previous.map(|l|(l.id.clone(),l.revision.clone())),variant:variant.into(),source})
}
pub(crate) fn begin_background_replace(owner:&str,id:u64,query:&str,title:&str)->bool{
    if query.trim().is_empty()||query.chars().count()>180||query.chars().any(|c|c.is_control()){return false}
    let Ok(mut slot)=SLOT.lock()else{return false};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)else{return false};
    let last=LAST_RECIPE.lock().ok().and_then(|l|l.as_ref().filter(|l|l.owner==owner).cloned());
    let prior=crate::public_info::prior_recipe_source(owner,title);let Some(target)=replacement_target(&s.text,title,last.as_ref(),prior.as_ref())else{note_background_problem(owner,"notes_target_unconfirmed");return false};
    let Ok(mut b)=BACKGROUND.lock()else{return false};if b.as_ref().is_some_and(|b|b.at.elapsed()<Duration::from_secs(180)){return false}
    s.used=true;*b=Some(Background{owner:owner.into(),id,epoch:s.epoch,at:Instant::now(),query:clean_text(query,120),replace:Some(target),claim:None});true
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
fn background_valid(b:&Background,owner:&str)->bool{b.owner==owner&&b.at.elapsed()<Duration::from_secs(180)&&ready(owner)&&crate::screen_lock::permitted(true,b.epoch)}
fn clean_text(v:&str,max:usize)->String{v.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()}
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
    Some(Job::Create{title,label:label(&format!("Weer {place}"),&place),subtitle:"Zevendaagse verwachting • Open-Meteo".into(),blocks,research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
}
fn research_job(query:&str,data:&Value,answer:&str)->Option<Job>{
    if data["beschikbaar"]!=true{return None}
    if data["bron_type"]=="weer"{return weather_memo(data)}
    let items=data["items"].as_array()?;if items.is_empty(){return None}
    if data["bron_type"]=="newsy"||data["bron"].as_str().is_some_and(|v|v.starts_with("NOS RSS")){return news_job(data,query,"Maak een notitie van het nieuws");}
    let first=items.first()?;let recipe=data["bron_type"]=="recept";let scout=data["bron_type"]=="scout";
    let title=clean_text(if recipe{first["titel"].as_str()?}else{query},120);if !title_ok(&title){return None}
    let mut blocks=Vec::new();
    if recipe{
        for (key,heading) in [("ingrediënten","Ingrediënten"),("bereiding","Bereiding")]{
            let parts=first[key].as_array()?;if parts.is_empty()||parts.len()>60{return None}
            blocks.push(json!({"kind":"heading","text":heading}));
            let mut step=0;for p in parts{let t=clean_text(p.as_str()?,4000);if t.is_empty(){return None}if t.ends_with(':')&&t.len()<80{blocks.push(json!({"kind":"subheading","text":t.trim_end_matches(':')}));continue}let text=if key=="bereiding"{step+=1;format!("{}. {}",step,t)}else{t};blocks.push(json!({"kind":"paragraph","text":text}));}
        }
        blocks.push(json!({"kind":"paragraph","text":"Recept uit Wikibooks Kookboek (CC BY-SA)."}));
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
    Some(Job::Create{title:title.clone(),label:label(&title,&title),subtitle:if recipe{"Recept • ingrediënten en bereiding".into()}else{"Onderzoeksnotitie".into()},blocks,research_at:Some(SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)})
}
pub(crate) fn finish_background(owner:&str,id:u64,data:Option<&Value>,answer:&str)->Option<String>{
    if !crate::phonic::notes_background_ok(owner){note_background_problem(owner,"notes_owner_gate");return None}
    let mut slot=BACKGROUND.lock().ok()?;
    if !slot.as_ref().is_some_and(|b|b.id==id&&b.owner==owner){drop(slot);note_background_problem(owner,"notes_job_missing");return None}
    if !slot.as_ref().is_some_and(|b|background_valid(b,owner)){*slot=None;drop(slot);note_background_problem(owner,"notes_job_expired");return None}
    let b=slot.as_mut()?;
    let Some(mut job)=data.and_then(|d|research_job(&b.query,d,answer))else{*slot=None;drop(slot);note_background_problem(owner,"notes_source_unconfirmed");return None};
    if let Some(target)=b.replace.clone(){
        if !data.is_some_and(|d|d["bron_type"]=="recept"&&d["recept_variant"].as_str()==Some(target.variant.as_str())){*slot=None;drop(slot);note_background_problem(owner,"notes_variant_mismatch");return None}
        job=match job{Job::Create{title,label,subtitle,blocks,research_at}=>Job::Replace{target_title:target.title,known:target.known,title,label,subtitle,blocks,research_at},_=>{*slot=None;drop(slot);note_background_problem(owner,"notes_source_unconfirmed");return None}};
    }
    let mut bytes=[0u8;16];getrandom::fill(&mut bytes).ok()?;let token=bytes.iter().map(|v|format!("{v:02x}")).collect::<String>();b.claim=Some((token.clone(),job));Some(token)
}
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
    let title=if selected.len()==1{clean_text(selected[0]["titel"].as_str()?,120)}else{"Nieuws van de afgelopen uren".into()};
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
    Some(Job::Create{title:title.clone(),label:label(if items.len()==1{&title}else{"Laatste nieuws"},&title),subtitle:"Newsy • bevestigd nieuws".into(),blocks,research_at})
}

pub(crate) fn record_research(owner:&str,items:&Value){if !ready(owner){return}if let Ok(mut n)=NEWS_READ.lock(){*n=None;}let sources=items.as_array().into_iter().flatten().filter_map(|v|{let url=v["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;if u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some()||url.len()>700{return None}let title=v["titel"].as_str().unwrap_or("Openbare bron").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(180).collect::<String>();Some(json!({"kind":"source","text":title,"url":url}))}).take(5).collect();if let Ok(mut r)=RESEARCH.lock(){*r=Some(Research{owner:owner.into(),at:SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64,age:Instant::now(),sources})}}
#[derive(Clone,Deserialize)]#[serde(deny_unknown_fields)]struct Input{actie:String,titel:String,subtitel:String,#[serde(rename="reminderLabel")]label:String,onderzoek:bool,blocks:Vec<Value>}
#[derive(Clone)]pub(crate) enum Job{Resolve{title:String},Create{title:String,label:String,subtitle:String,blocks:Vec<Value>,research_at:Option<u64>},Edit{id:String,revision:String,blocks:Vec<Value>},Replace{target_title:String,known:Option<(String,String)>,title:String,label:String,subtitle:String,blocks:Vec<Value>,research_at:Option<u64>}}
#[derive(Default)]struct State{owner:String,epoch:u64,turn:u64,text:String,done:bool,used:bool,target:Option<(String,String,String,Vec<Value>,u64)>,proposal:Option<(Job,u64,Instant)>,claim:Option<(String,Job,Instant)>}
static SLOT:Mutex<Option<State>>=Mutex::new(None);
pub(crate) fn reset(owner:Option<&str>){if let Ok(mut slot)=SLOT.lock(){*slot=owner.map(|owner|State{owner:owner.into(),epoch:crate::screen_lock::epoch(),..Default::default()})}}
fn valid(s:&State,owner:&str)->bool{s.owner==owner&&ready(owner)&&crate::screen_lock::permitted(true,s.epoch)&&crate::phonic::notes_session_ok(owner)}
fn norm(t:&str)->String{t.to_lowercase().split(|c:char|!c.is_alphanumeric()).filter(|v|!v.is_empty()).collect::<Vec<_>>().join(" ")}
fn intended(t:&str,edit:bool)->bool{let v=norm(t);let words=v.split_whitespace().collect::<Vec<_>>();!words.iter().any(|w|matches!(*w,"niet"|"geen"|"voorbeeld"|"bijvoorbeeld"|"stel"|"misschien"))&&words.iter().any(|w|matches!(*w,"memo"|"memos"|"notitie"|"notities"|"document"|"docs"))&&(edit&&words.contains(&"werk")&&words.contains(&"bij")||words.iter().any(|w|if edit{matches!(*w,"bewerk"|"bewerken"|"wijzig"|"wijzigen"|"verander"|"veranderen"|"pas"|"aanpassen"|"voeg"|"toevoegen")}else{matches!(*w,"maak"|"maken"|"zet"|"zetten"|"schrijf"|"schrijven"|"bewaar"|"bewaren"|"opslaan"|"sla"|"noteer"|"noteren")}))}
fn confirms(t:&str)->bool{matches!(norm(t).as_str(),"ja"|"ja graag"|"ja doe maar"|"ja is goed"|"ja dat klopt"|"doe maar"|"is goed"|"akkoord"|"klopt"|"ja sla maar op"|"ja bevestig"|"helemaal goed")}
fn title_ok(s:&str)->bool{!s.trim().is_empty()&&s.chars().count()<=120&&!s.chars().any(|c|c.is_control())}
fn label(s:&str,fallback:&str)->String{let clean=|t:&str|t.split_whitespace().filter(|w|!w.contains('@')&&!w.contains("://")&&!w.chars().any(|c|c.is_control())).take(6).collect::<Vec<_>>().join(" ").chars().take(50).collect::<String>();let v=clean(s);if v.split_whitespace().count()>=2{v}else{clean(fallback)}}
fn block_ok(v:&Value,creation:bool)->bool{let Some(kind)=v["kind"].as_str()else{return false};let Some(t)=v["text"].as_str()else{return false};t.chars().count()<=4000&&!t.chars().any(|c|c.is_control())&&(kind=="divider"&&t.trim().is_empty()||!t.trim().is_empty())&&if creation{matches!(kind,"heading"|"subheading"|"paragraph"|"divider")&&v.get("url").is_none_or(|u|u.as_str()==Some("")||u.is_null())}else{matches!(kind,"title"|"subtitle"|"date"|"heading"|"subheading"|"paragraph"|"divider"|"source")}}
fn clean_blocks(b:&[Value],creation:bool)->Option<Vec<Value>>{if b.is_empty()||b.len()>60||b.iter().any(|v|!block_ok(v,creation))||b.iter().map(|v|v["text"].as_str().unwrap_or("").chars().count()).sum::<usize>()>16000{return None}Some(b.iter().map(|v|if v["kind"]=="source"&&!creation{json!({"kind":v["kind"],"text":v["text"],"url":v["url"]})}else{json!({"kind":v["kind"],"text":v["text"]})}).collect())}
pub(crate) fn input(kind:&str,text:Option<&str>){if let Ok(mut slot)=SLOT.lock(){if let Some(s)=slot.as_mut(){match kind{"brain_input_start"=>{s.turn=s.turn.wrapping_add(1);s.text.clear();s.done=false;s.used=false;s.claim=None;s.target=None},"brain_input_cancel"=>{s.text.clear();s.done=false;s.proposal=None;s.claim=None;s.target=None},"brain_input_text"=>{if let Some(t)=text{if s.text.len()+t.len()<4000{s.text.push(' ');s.text.push_str(t)}else{s.text.clear();s.done=false;s.used=true}}},"brain_input_done"=>{s.done=true;let n=norm(&s.text);if n.contains("annuleer")&&(n.contains("memo")||n.contains("notitie")||n.contains("onderzoek")){cancel_background();}if s.proposal.is_some()&&!confirms(&s.text){s.proposal=None}},_=>{}}}}}
fn reject()->Value{json!({"beschikbaar":false,"reden":"Geen duidelijke actuele notitieopdracht of bevestiging. Vraag kort om verduidelijking."})}
pub(crate) enum Decision{Reply(Value),Execute(String)}
fn claim(s:&mut State,job:Job)->Decision{let mut b=[0u8;16];if getrandom::fill(&mut b).is_err(){return Decision::Reply(reject())}let token=b.iter().map(|v|format!("{v:02x}")).collect::<String>();s.used=true;s.claim=Some((token.clone(),job,Instant::now()));Decision::Execute(token)}
fn proposal(s:&mut State,job:Job,title:&str)->Decision{s.used=true;s.proposal=Some((job,s.turn,Instant::now()));Decision::Reply(json!({"beschikbaar":true,"status":"bevestiging_nodig","titel":title,"instructie":"Vraag eenmaal kort of je deze notitie zo mag opslaan; nog niets opgeslagen."}))}
pub(crate) fn decide(owner:&str,args:&Value)->Decision{let Ok(mut slot)=SLOT.lock()else{return Decision::Reply(reject())};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.done&&!s.used)else{return Decision::Reply(reject())};let Ok(input)=serde_json::from_value::<Input>(args.clone())else{return Decision::Reply(reject())};match input.actie.as_str(){
    "maak" if intended(&s.text,false)&&title_ok(&input.titel)&&input.subtitel.chars().count()<=160&&!input.subtitel.chars().any(|c|c.is_control())=>{
        if news_related(&s.text,input.onderzoek)&&(explicit_news(&s.text)||NEWS_READ.lock().ok().is_some_and(|n|n.as_ref().is_some_and(|n|n.owner==owner&&n.at.elapsed()<Duration::from_secs(3600)))){
            let historic=norm(&s.text).split_whitespace().any(|w|matches!(w,"eerder"|"gisteren"|"vorige"|"archief"|"eergisteren"));let archived=if historic{crate::specialist_monitor::archived_news(owner,&input.titel)}else{Value::Null};let news=(archived["beschikbaar"]==true).then_some(archived).or_else(||if historic{None}else{NEWS_READ.lock().ok().and_then(|n|n.as_ref().filter(|n|n.owner==owner&&n.at.elapsed()<Duration::from_secs(3600)).map(|n|n.data.clone()))}).or_else(||{if historic{return None}let n=crate::specialist_monitor::cached_news(owner);(n["beschikbaar"]==true).then_some(n)});
            if let Some(data)=news{if let Some(job)=news_job(&data,&input.titel,&s.text){let title=match &job{Job::Create{title,..}=>title.clone(),_=>unreachable!()};crate::office::log_event(owner,"nieuws","notes_cache_reused","Newsy-bron gebruikt voor notitie","Geen nieuw internetonderzoek; werkelijke cached bron.",false);return proposal(s,job,&title)}else{return Decision::Reply(json!({"beschikbaar":false,"reden":"Welk concreet nieuwsbericht bedoel je? Newsy heeft meerdere berichten klaargelegd."}))}}
            return Decision::Reply(json!({"beschikbaar":false,"reden":"Newsy heeft nog geen bevestigde recente nieuwsstand voor die notitie. Vraag welke bron of welk bericht de gebruiker wil bewaren."}))
        }
        let Some(mut blocks)=clean_blocks(&input.blocks,true)else{return Decision::Reply(reject())};let research_at=if input.onderzoek{RESEARCH.lock().ok().and_then(|r|r.as_ref().filter(|r|r.owner==owner&&r.age.elapsed()<Duration::from_secs(3600)).map(|r|{if !r.sources.is_empty(){blocks.push(json!({"kind":"heading","text":"Bronnen"}));blocks.extend(r.sources.clone())}r.at}))}else{None};
        let title=input.titel.trim().to_owned();proposal(s,Job::Create{title:title.clone(),label:label(&input.label,&title),subtitle:input.subtitel.trim().into(),blocks,research_at},&title)
    },
    "lees_wijzig" if intended(&s.text,true)&&title_ok(&input.titel)&&norm(&s.text).contains(&norm(&input.titel))=>claim(s,Job::Resolve{title:input.titel.trim().into()}),
    "bewerk" if intended(&s.text,true)=>{let Some((id,rev,title,old,turn))=s.target.take()else{return Decision::Reply(reject())};if turn!=s.turn||title!=input.titel{return Decision::Reply(reject())}let Some(blocks)=clean_blocks(&input.blocks,false)else{return Decision::Reply(reject())};if blocks.len()!=old.len()||blocks.iter().zip(&old).any(|(b,a)|b["kind"]!=a["kind"]||b["url"]!=a["url"]||matches!(b["kind"].as_str(),Some("title"|"date"|"divider"))&&b["text"]!=a["text"]){return Decision::Reply(json!({"beschikbaar":false,"reden":"Behoud de bestaande blokken, titel, datum en bronlinks; verander alleen tekst in de wijzigbare blokken."}))}proposal(s,Job::Edit{id,revision:rev,blocks},&title)},
    "bevestig" if confirms(&s.text)=>{let Some((job,turn,at))=s.proposal.take()else{return Decision::Reply(reject())};if s.turn!=turn.wrapping_add(1)||at.elapsed()>Duration::from_secs(90){return Decision::Reply(reject())}claim(s,job)},_=>Decision::Reply(reject())}}
pub(crate) fn take(owner:&str,token:&str)->Option<(Job,u64,u64)>{let mut slot=SLOT.lock().ok()?;let s=slot.as_mut().filter(|s|valid(s,owner))?;if !s.claim.as_ref().is_some_and(|(t,_,at)|t==token&&at.elapsed()<Duration::from_secs(8)){return None}let (_,job,_)=s.claim.take()?;Some((job,s.epoch,s.turn))}
pub(crate) fn resolved(owner:&str,turn:u64,doc:&Value)->Value{let Ok(mut slot)=SLOT.lock()else{return reject()};let Some(s)=slot.as_mut().filter(|s|valid(s,owner)&&s.turn==turn&&s.done&&s.used)else{return reject()};let (Some(id),Some(rev),Some(title),Some(blocks))=(doc["id"].as_str(),doc["revisionId"].as_str(),doc["title"].as_str(),doc["blocks"].as_array())else{return reject()};if id.is_empty()||rev.is_empty()||!title_ok(title)||blocks.len()>120||blocks.iter().any(|v|!block_ok(v,false)){return reject()}record_saved(owner,doc);let recipe=LAST_RECIPE.lock().ok().is_some_and(|r|r.as_ref().is_some_and(|l|l.owner==owner&&l.id==id));if recipe&&recipe_replace_intent(&s.text){s.used=false;return json!({"beschikbaar":true,"status":"receptnotitie_gevonden","titel":title,"instructie":"De exacte bestaande notitie is bevestigd. Voor het vervangen van het recept gebruik internet_zoek met deze exacte notitie_titel; Focus gebruikt het vorige geverifieerde recept indien passend. Geen tweede document."})}if blocks.iter().map(|b|b.to_string().len()).sum::<usize>()>3500||blocks.len()>60{return json!({"beschikbaar":false,"reden":"Deze notitie is te uitgebreid om in één spraakbeurt veilig te bewerken. Open haar in de A4-notitie."})}s.target=Some((id.into(),rev.into(),title.into(),blocks.clone(),turn));s.used=false;json!({"beschikbaar":true,"status":"notitie_gelezen","titel":title,"blocks":blocks,"instructie":"Voer uitsluitend de expliciet gevraagde tekstwijziging uit, behoud blokstructuur, titel, datum en bronnen; gebruik bewerk en vraag daarna één keer bevestiging."})}
pub(crate) fn configure(cfg:&mut Value){let p=cfg["system_prompt"].as_str().unwrap_or("");cfg["system_prompt"]=json!(format!("{p}\nAlleen op expliciet actueel verzoek mag je een eigen Google Docs-notitie maken of bewerken in de gekozen Focus-map via focus_notitie. Memo, memo’s en notitie betekenen in Focus een door Sam opgesteld Google Docs-document in de gekozen map (Memo’s-tab); persoonlijke Apple Notes vallen hier niet onder. Een opdracht om een memo bij te werken gebruikt dezelfde gecontroleerde bewerkroute. Gebruik in gesproken bevestigingen bij voorkeur memo. Een los verzoek om een briefje op te hangen betekent alleen een dashboardpost-it, geen nieuw Google-document; gebruik focus_notitie niet uitsluitend daarvoor. Vraag je team eerst om informatie die het al heeft: bij een verzoek om recent verteld nieuws te bewaren of Newsy een notitie te laten maken, gebruik focus_notitie actie maak met onderzoek=true en de exacte bedoelde kop als titel; Focus gebruikt de daadwerkelijk klaargelegde Newsy-bron, zonder nieuw internetonderzoek. Maak geen details op die niet in de opgeslagen bron staan; voor verdere details benoem de beperking. Bij expliciet omzetten of vervangen van een bestaande receptnotitie door een andere receptvariant, of bij het verzoek om het zojuist opgezochte recept in de bestaande notitie en het briefje door te voeren, gebruik internet_zoek modus web. Focus gebruikt de eerder werkelijk bevestigde bron voor hetzelfde gerecht indien beschikbaar; zoek niet opnieuw op internet als dat niet nodig is. Stuur zoekterm uitsluitend het nieuwe publieke gerecht en notitie_titel exact de bestaande, door de gebruiker genoemde notitietitel of de laatst bevestigde receptnotitie waar hij eenduidig naar verwijst; vraag welke bestaande notitie als dat onduidelijk is. Maak geen tweede document. Bij een gewone zoekvraag of nieuw document laat notitie_titel leeg. Bij één expliciete opdracht om publiek iets op te zoeken én daarvan een notitie te maken of bewaren, gebruik uitsluitend internet_zoek; Focus neemt die bevestigde opdracht mee bij de achtergrondafhandeling en koppelt de echte opslag kort terug. Als de gebruiker alleen om notitie en briefje vraagt, lees nooit het hele onderzoek of recept voor; meld uitsluitend kort de bevestigde opslag en het briefje, of de concrete fout. Gebruik niet daarnaast focus_notitie. Bij eerder opgezocht nieuws of publieke informatie gebruik onderzoek=true alleen wanneer de gebruiker die onderzoeksuitkomst wil bewaren; gebruik bevestigde feiten uit dat onderzoek, geen nieuwe verzonnen feiten of links. Maak een mooie, leesbare notitie: duidelijke titel, relevante subtitel, overzichtelijke HEADING_1/2-koppen en korte paragrafen, zo nodig scheidingslijnen. Geen Markdowntekens, HTML, zelf verzonnen onderzoeksdatum, losse bron-URL's of ruwe transcripties; Focus voegt echte datum en bevestigde links toe. reminderLabel is een aparte natuurlijke Nederlandse kerntekst van 2–6 woorden, niet de volledige titel; bijvoorbeeld ‘Treinen naar regio’. Gebruik maak voor nieuwe notitie; vraag kort één bevestiging van de titel. Voor bewerken: vraag exacte titel, lees_wijzig haalt de bestaande notitie op, daarna bewerk met volledige blokken in dezelfde volgorde, behoud titel, datum, dividers, bron-URL's en ongewijzigde teksten. Bevestig pas na nieuwe duidelijke ja met actie bevestig; vul andere velden lege waarden. Zeg alleen opgeslagen als de Google-provider dit daadwerkelijk bevestigt. Geen andere Drive-bestanden, geen delen, geen verwijdering."));if let Some(t)=cfg["tools"].as_array_mut(){if let Some(search)=t.iter_mut().find(|x|x["tool_schema"]["function"]["name"]=="internet_zoek"){let params=&mut search["tool_schema"]["function"]["parameters"];params["properties"]["notitie_titel"]=json!({"type":"string","maxLength":120,"description":"Alleen bij uitdrukkelijk vervangen van een bestaande receptnotitie: exacte reeds bestaande titel; anders leeg."});if let Some(r)=params["required"].as_array_mut(){r.push(json!("notitie_titel"));}}t.push(json!({"type":"custom_websocket","tool_schema":{"type":"function","function":{"name":"focus_notitie","description":"Maak of bewerk alleen expliciet gevraagde eigen Focus-memo (notitie) in geselecteerde Google Drive-map. Eerst voorstel, daarna afzonderlijk bevestig. Geen delen/verwijderen.","parameters":{"type":"object","properties":{"actie":{"type":"string","enum":["maak","lees_wijzig","bewerk","bevestig"]},"titel":{"type":"string","maxLength":120},"subtitel":{"type":"string","maxLength":160},"reminderLabel":{"type":"string","maxLength":70},"onderzoek":{"type":"boolean"},"blocks":{"type":"array","maxItems":60,"items":{"type":"object","properties":{"kind":{"type":"string","enum":["title","subtitle","date","heading","subheading","paragraph","divider","source"]},"text":{"type":"string","maxLength":4000},"url":{"type":"string","maxLength":700}},"required":["kind","text","url"],"additionalProperties":false}}},"required":["actie","titel","subtitel","reminderLabel","onderzoek","blocks"],"additionalProperties":false},"strict":true}},"execution_mode":"sync","tool_call_output_timeout_ms":55000,"require_speech_before_tool_call":false,"can_run_during_user_speech":false,"uninterruptible":true}));}}
#[test]fn note_voice_pure(){assert!(intended("Maak hiervan een notitie",false));assert!(intended("Maak een memo",false));assert!(intended("Werk die memo bij",true));assert!(!intended("Maak geen memo",false));assert!(!intended("Hang een briefje op",false));assert!(!intended("Vertel over mijn memo",true));assert!(intended("Bewerk document test",true));assert!(!intended("Maak bijvoorbeeld een notitie",false));assert_eq!(label("Treinen naar regio","Onderzoek over de trein"),"Treinen naar regio");assert!(!confirms("ja maar nog niet"));assert!(clean_blocks(&[json!({"kind":"paragraph","text":"Fixture","url":""})],true).is_some());assert!(clean_blocks(&[json!({"kind":"source","text":"Onbevestigde bron","url":"https://example.invalid"})],true).is_none());}

#[test]fn combined_notes_pure(){assert!(combined_intent("Zoek een lasagnerecept op en maak daarvan een notitie"));assert!(combined_intent("Zoek treinen naar Eindhoven op en maak daarvan een memo"));assert!(!combined_intent("Zoek treinen naar Eindhoven op en maak geen memo"));assert!(!combined_intent("Zoek treinen naar Eindhoven op en hang een briefje op"));assert!(combined_intent("Zoek een recept op en maak van het recept een notitie"));assert!(!combined_intent("Zoek een recept op"));assert!(combined_intent("Wil je treinen naar Eindhoven opzoeken en daarvan een notitie maken"));assert!(!combined_intent("Zoek treinen naar Eindhoven, maak geen notitie"));assert!(!combined_intent("Zoek een recept, niet bewaren als notitie"));assert!(!combined_intent("Zoek een recept en hang een briefje op"));assert!(!explicit_news("Maak hiervan een notitie"));assert!(!combined_intent("Zoek een recept maar maak geen notitie"));assert!(research_job("Lasagne",&json!({"beschikbaar":false}),"onbeschikbaar").is_none());let d=json!({"beschikbaar":true,"bron_type":"recept","items":[{"titel":"Test recept","url":"https://example.invalid/recept","ingrediënten":["test"],"bereiding":["test stap"]}]});assert!(matches!(research_job("recept",&d,"test"),Some(Job::Create{..})));}

#[test]fn news_note_uses_actual_cache(){let n=json!({"beschikbaar":true,"opgehaald_epoch":1798649000,"items":[{"titel":"Teststad heeft een nieuw station","bron":"NOS","url":"https://nos.nl/artikel/123-test","datum_lokaal":"2026-12-30 16:00","samenvatting_zoekresultaat":"De opening wordt gemeld."},{"titel":"Ander bericht","bron":"NOS","url":"https://nos.nl/artikel/456-test"}]});let Some(Job::Create{title,blocks,..})=news_job(&n,"Teststad nieuw station","Maak van dit nieuwsbericht een notitie")else{panic!("missing")};assert_eq!(title,"Teststad heeft een nieuw station");assert!(blocks.iter().any(|v|v["text"]=="De opening wordt gemeld."));assert!(!blocks.iter().any(|v|v["text"]=="Ander bericht"));assert!(news_job(&n,"Onbekend","Maak van dit bericht een notitie").is_none());}

#[cfg(test)]#[test]fn scout_note_preserves_summary_and_source_quality_only(){
    let data=json!({"beschikbaar":true,"bron_type":"scout","items":[{"titel":"Fictieve openbare bron","url":"https://example.invalid/bron","bronstatus":"gelezen","broninhoud":"RAW_EXCERPT_FIXTURE"},{"titel":"Fictieve ervaring","url":"https://example.invalid/ervaren","bronstatus":"zoekfragment","brontype":"ervaringsbericht","samenvatting_zoekresultaat":"RAW_SNIPPET_FIXTURE"}]});
    let Some(Job::Create{blocks,..})=research_job("Fictief onderzoek",&data,"Gecontroleerde samenvatting")else{panic!("Geen onderzoeksnotitie")};
    let out=json!(blocks).to_string();assert!(out.contains("Gecontroleerde samenvatting"));assert!(out.contains("Bronpagina gedeeltelijk geraadpleegd"));assert!(out.contains("Alleen zoekfragment"));assert!(out.contains("persoonlijke ervaring"));assert!(!out.contains("RAW_EXCERPT_FIXTURE"));assert!(!out.contains("RAW_SNIPPET_FIXTURE"));assert_eq!(blocks.iter().filter(|b|b["kind"]=="source").count(),2);
}
#[cfg(test)]pub(crate) fn verify_combined_recipe_fixture(phrase:&str,data:&Value){assert!(combined_intent(phrase));let Some(Job::Create{title,blocks,..})=research_job(phrase,data,data["recept_spraak"].as_str().unwrap_or(""))else{panic!("no note shape from actual source")};assert!(title.to_lowercase().contains("lasagne"));assert!(blocks.iter().any(|b|b["kind"]=="heading"&&b["text"]=="Ingrediënten"));assert!(blocks.iter().any(|b|b["kind"]=="heading"&&b["text"]=="Bereiding"));assert!(blocks.iter().any(|b|b["kind"]=="source"&&b["url"].as_str().is_some_and(|u|u.starts_with("https://"))));println!("Isolated Docs payload verified: {} body blocks; no Google write",blocks.len());}

#[test]fn restart_existing_notes_grant(){let owner="fixture@example.invalid";let cookie="fixture=session";crate::bind_work_owner(cookie,Some(owner));invalidate();assert!(!ready(owner));let mock_status=json!({"configured":true,"connected":true,"folder":{"id":"fixture-folder"}});let confirmed=validated_grant_status(200,&mock_status).unwrap();set_ready(owner,confirmed);assert!(ready(owner));let mut cfg=json!({"tools":[],"system_prompt":""});if ready(owner){configure(&mut cfg);}assert_eq!(cfg["tools"][0]["tool_schema"]["function"]["name"],"focus_notitie");assert!(!ready("other@example.invalid"));crate::bind_work_owner("different=session",Some("other@example.invalid"));assert!(!ready(owner));crate::bind_work_owner(cookie,Some(owner));set_ready(owner,validated_grant_status(403,&json!({})).unwrap());assert!(!ready(owner));assert!(validated_grant_status(503,&json!({})).is_none());crate::clear_work_owner();}

#[cfg(test)]pub(crate) fn verify_replacement_recipe_fixture(data:&Value){let Some(Job::Create{title,blocks,..})=research_job("recept lasagne",data,"fixture")else{panic!("no complete payload")};assert_eq!(title,"Lasagne Bolognese");assert!(blocks.iter().any(|b|b["text"].as_str().is_some_and(|v|v.contains("rundergehakt"))));assert!(blocks.iter().any(|b|b["kind"]=="subheading"));assert!(replacement_target("Maak van de notitie Vegetarische lasagne een gewone lasagne","Vegetarische lasagne",None,None).is_some());assert_eq!(replacement_target("Zet de vegetarische lasagne om naar een gewone lasagne","Vegetarische lasagne",None,None).unwrap().variant,"vlees");assert!(replacement_target("Zet de vegetarische lasagne niet om naar een gewone lasagne","Vegetarische lasagne",None,None).is_none());assert!(replacement_target("Zoek gewone lasagne op","Vegetarische lasagne",None,None).is_none());assert!(replacement_target("Maak van die notitie een gewone lasagne","Onbekende notitie",None,None).is_none());let prior_note=LastRecipe{owner:"fixture@example.invalid".into(),title:"Vegetarische lasagne".into(),id:"fixture-id".into(),revision:"fixture-rev".into(),at:Instant::now()};let phrase="Ik vroeg of ze het recept wilde wijzigen in de notitie en of ze de wijziging wilde doorvoeren in de titel van het briefje.";let requested=replacement_target(phrase,"Vegetarische lasagne",Some(&prior_note),Some(data)).expect("deictic verified source and exact owner note");assert_eq!(requested.variant,"vlees");assert_eq!(requested.known,Some(("fixture-id".into(),"fixture-rev".into())));assert!(requested.source.is_some());assert_eq!(replacement_target("Wijzig het recept in de notitie Vegetarische lasagne en pas de titel van het briefje aan","Vegetarische lasagne",Some(&prior_note),Some(data)).unwrap().variant,"vlees");assert!(replacement_target(phrase,"Vegetarische lasagne",Some(&prior_note),None).is_none());assert!(replacement_target(phrase,"Onbekende notitie",Some(&prior_note),Some(data)).is_none());println!("complete same-note replacement payload shape {} blocks, exact deictic explicit note+briefje, owner/revision, variant, ambiguity guards",blocks.len());}

#[test]fn opened_memo_replacement_target(){let opened=LastRecipe{owner:"fixture@example.invalid".into(),title:"Vegetarische lasagne".into(),id:"fixture-opened-id".into(),revision:"fixture-rev".into(),at:Instant::now()};let turn="Zet deze memo om naar Lasagne Bolognese en pas het briefje aan";let t=replacement_target(turn,&opened.title,Some(&opened),None).unwrap();assert_eq!(t.title,opened.title);assert_eq!(t.known,Some((opened.id.clone(),opened.revision.clone())));assert_eq!(t.variant,"vlees");assert!(replacement_target(turn,&opened.title,None,None).is_none());assert!(replacement_target("Wijzig de memo tomatensoep naar Bolognese",&opened.title,Some(&opened),None).is_none());assert!(same_memo_title("Lasagne vegetarisch",&opened.title));assert!(!same_memo_title("Lasagne Bolognese",&opened.title));}

#[test]fn weather_combined_memo_fixture(){let turn="Wil je het weerbericht voor de komende zeven dagen in Havana Cuba opzoeken, maak daar een memo van en hang een briefje op";assert!(combined_intent(turn));assert!(!recipe_replace_intent(turn));assert!(combined_intent("Geef me het weerbericht voor de komende zeven dagen in Havana en maak een memo"));assert!(!combined_intent("Zoek het weer op en maak geen memo"));let mut weather=json!({"beschikbaar":true,"bron_type":"weer","soort":"weer","plaats":"Fixturestad","land":"Fixtureland","periode":"zeven_dagen","bron":"Open-Meteo","url":"https://open-meteo.com/","dagen":(1..=7).map(|i|json!({"datum":format!("2027-01-0{i}"),"condition":"Zonnig","min":18,"max":24,"neerslagkans":10,"wind":13})).collect::<Vec<_>>()});let Some(Job::Create{title,blocks,..})=research_job("Fixturestad",&weather,"unused")else{panic!("weather memo should use typed capture")};assert_eq!(title,"Weersverwachting Fixturestad, Fixtureland");assert_eq!(blocks.iter().filter(|b|b["kind"]=="subheading").count(),7);assert!(blocks.iter().any(|b|b["text"].as_str().is_some_and(|v|v.contains("24 °C"))));weather["dagen"][1]["neerslagkans"]=json!(101);assert!(research_job("Fixturestad",&weather,"unused").is_none());}
