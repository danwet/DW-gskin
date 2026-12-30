//! Local deterministic layout choice for an already authorized memo. No
//! private content leaves for design, no model, no research, no mutations.
use serde_json::Value;

fn choose(subtitle:&str,blocks:&[Value],research:bool,instruction:&str)->&'static str{
    // The owner can explicitly request the compact preset in the role's
    // instruction. Otherwise use actual semantic blocks, never guessed facts.
    let rule=instruction.to_lowercase();
    if rule.contains("altijd compact")||rule.contains("alle memo's compact")||rule.contains("alle memo’s compact"){return "compact";}
    let heading=|text:&str|blocks.iter().any(|b|b["kind"]=="heading"&&b["text"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(text)));
    if heading("Ingrediënten")&&heading("Bereiding"){return "recept";}
    if subtitle.starts_with("Zevendaagse verwachting")&&heading("Verwachting voor zeven dagen")&&blocks.iter().filter(|b|b["kind"]=="subheading").count()==7{return "weer";}
    let sections=blocks.iter().filter(|b|matches!(b["kind"].as_str(),Some("heading"|"subheading"))).count();
    let chars:usize=blocks.iter().filter_map(|b|b["text"].as_str()).map(str::len).sum();
    if research||blocks.iter().any(|b|b["kind"]=="source")||sections>2||chars>1300{return "onderzoek";}
    "compact"
}
// Sam's independent layout contract: validate the memo's bounded structure,
// then derive the safe expected preset from objective evidence. The designer
// cannot introduce blocks, facts, URLs or any other content via its enum.
fn manager_expected(subtitle:&str,blocks:&[Value],research:bool,instruction:&str)->Option<&'static str>{
    if blocks.is_empty()||blocks.len()>110{return None}
    let mut chars=0usize;let mut sections=0usize;let mut subheadings=0usize;let mut ingredients=false;let mut preparation=false;let mut forecast=false;let mut sources=false;let mut body=false;
    for block in blocks{
        let kind=block["kind"].as_str()?;let text=block["text"].as_str()?;
        let len=text.encode_utf16().count();chars=chars.checked_add(text.len())?;
        if len>6000||text.contains(['\r','\n'])||chars>49_000{return None}
        if kind=="divider"{if !text.trim().is_empty(){return None}}else if text.trim().is_empty(){return None}
        match kind{
            "heading"=>{body=true;sections+=1;match text.to_lowercase().as_str(){"ingrediënten"=>ingredients=true,"bereiding"=>preparation=true,"verwachting voor zeven dagen"=>forecast=true,_=>{}}},
            "subheading"=>{sections+=1;subheadings+=1},"paragraph"=>body=true,"divider"=>{},
            "source"=>{let url=block["url"].as_str()?;let u=reqwest::Url::parse(url).ok()?;if url.len()>700||u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.fragment().is_some(){return None}sources=true},
            _=>return None,
        }
        if kind!="source"&&block["url"].as_str().is_some_and(|v|!v.is_empty()){return None}
    }
    if !body{return None}
    let rule=instruction.to_lowercase();let compact=rule.contains("altijd compact")||rule.contains("alle memo's compact")||rule.contains("alle memo’s compact");
    if compact{return Some("compact")}
    if ingredients&&preparation{return Some("recept")}
    if forecast&&subheadings==7&&subtitle.starts_with("Zevendaagse verwachting"){return Some("weer")}
    if research||sources||sections>2||chars>1300{return Some("onderzoek")}
    Some("compact")
}
fn manager_assess(subtitle:&str,blocks:&[Value],research:bool,instruction:&str,proposed:&str)->Option<(&'static str,&'static str)>{
    let expected=manager_expected(subtitle,blocks,research,instruction)?;
    Some((expected,if expected==proposed{"goedgekeurd"}else{"te_herzien"}))
}
/// Native owner and note-claim checks precede this function. Opening the job
/// creates actual office activity, and only the fixed preset travels onward.
pub(crate) fn prepare(owner:&str,subtitle:&str,blocks:&[Value],research:bool)->Option<&'static str>{
    let job=crate::office::begin(owner,"ontwerp")?;
    if !crate::verified_work_owner(owner){return None}
    let candidate=choose(subtitle,blocks,research,&job.instruction);
    // Sam runs the fixed layout QA locally, independent of the designer's
    // proposal, and lets one safe correction pass exactly the same check.
    let _sam=crate::office::begin(owner,"sam")?;
    let Some((mut design,status))=manager_assess(subtitle,blocks,research,&job.instruction,candidate)else{
        crate::office::record_designer_plan_review(owner,&job.instruction,"blijvende_afwijking");
        crate::office::log_event(owner,"ontwerp","design_failed","Memo-ontwerp niet bevestigd","Sam kon de documentopmaak niet veilig goedkeuren; bestaande opslagroute blijft intact.",true);
        return None;
    };
    if !crate::office::record_designer_plan_review(owner,&job.instruction,status){return None}
    if status=="te_herzien"{
        let Some((checked,reviewed))=manager_assess(subtitle,blocks,research,&job.instruction,design)else{return None};
        if reviewed!="goedgekeurd"||!crate::office::record_designer_plan_review(owner,&job.instruction,"gecorrigeerd"){return None};design=checked;
    }
    crate::office::log_event(owner,"ontwerp","design_prepared","Memo-ontwerp gereed",match design{"compact"=>"Compacte documentstijl door Sam gecontroleerd.","onderzoek"=>"Onderzoeksdocumentstijl door Sam gecontroleerd.","recept"=>"Receptdocumentstijl door Sam gecontroleerd.",_=>"Weersdocumentstijl door Sam gecontroleerd."},false);
    Some(design)
}
pub(crate) fn application(owner:&str,expected:Option<&str>,actual:Option<&str>){
    let Some(expected)=expected else{return};
    if !crate::verified_work_owner(owner){return}
    let Some(_sam)=crate::office::begin(owner,"sam")else{return};
    // The provider receipt is an independent final check, not a new edit.
    // Do not write a generic manager verdict here: a profile may have been
    // changed while the provider request was in flight. Its exact receipt
    // stays separate from the already instruction-bound plan review.
    let confirmed=matches!(expected,"compact"|"onderzoek"|"recept"|"weer")&&actual==Some(expected);
    crate::office::log_event(owner,"ontwerp",if confirmed{"design_applied"}else{"design_failed"},if confirmed{"Memo-ontwerp toegepast"}else{"Memo-ontwerp niet bevestigd"},if confirmed{"Sam controleerde de providerbevestiging van de gekozen documentstijl."}else{"Sam kon de toegepaste stijl niet afzonderlijk bevestigen; geen automatische herhaling."},!confirmed);
}

#[cfg(test)]mod tests{
    use super::*;use serde_json::json;
    #[test]fn designer_manager_checks_and_corrects_plan_only(){
        let b=vec![json!({"kind":"paragraph","text":"Fictieve tekst"})];let copy=b.clone();
        assert_eq!(manager_assess("Notitie",&b,false,"","compact"),Some(("compact","goedgekeurd")));
        let (correction,status)=manager_assess("Notitie",&b,false,"","weer").unwrap();assert_eq!(status,"te_herzien");assert_eq!(manager_assess("Notitie",&b,false,"",correction),Some(("compact","goedgekeurd")));assert_eq!(b,copy);
        assert_eq!(manager_assess("Onderzoek",&b,true,"Altijd compact","compact"),Some(("compact","goedgekeurd")));
        assert!(manager_assess("Notitie",&[json!({"kind":"image","text":"Fictief"})],false,"","compact").is_none());
        assert!(manager_assess("Notitie",&[json!({"kind":"paragraph","text":"Fictief"}),json!({"kind":"source","text":"Fictief","url":"file:///private"})],true,"","onderzoek").is_none());
    }
    #[test]fn designer_chooses_real_layout_without_changing_content(){
        let short=vec![json!({"kind":"paragraph","text":"Fictieve tekst"})];let copy=short.clone();assert_eq!(choose("Persoonlijke notitie",&short,false,""),"compact");assert_eq!(short,copy);
        let recipe=vec![json!({"kind":"heading","text":"Ingrediënten"}),json!({"kind":"paragraph","text":"Fictief ingrediënt"}),json!({"kind":"heading","text":"Bereiding"}),json!({"kind":"paragraph","text":"Fictieve stap"})];assert_eq!(choose("Recept",&recipe,true,""),"recept");assert_eq!(choose("Recept",&recipe,true,"Gebruik altijd compact"),"compact");
        let mut weather=vec![json!({"kind":"heading","text":"Verwachting voor zeven dagen"})];weather.extend((0..7).map(|i|json!({"kind":"subheading","text":format!("Fictieve dag {i}")})));assert_eq!(choose("Zevendaagse verwachting • Open-Meteo",&weather,true,""),"weer");
        assert_eq!(choose("Zevendaagse verwachting • Open-Meteo",&short,true,""),"onderzoek");assert_eq!(choose("Onderzoek",&short,true,""),"onderzoek");
        let source=vec![json!({"kind":"source","text":"Fictieve bron","url":"https://example.invalid/"})];let copy=source.clone();assert_eq!(choose("Samenvatting",&source,false,""),"onderzoek");assert_eq!(source,copy);
    }
}
