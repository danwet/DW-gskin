//! Weather reads are local, direct and bounded. No Focus backend or Supabase traffic.
use axum::{http::StatusCode,response::{IntoResponse,Response},Json};
use serde::Deserialize;
use serde_json::{json,Value};
use std::time::Duration;

#[derive(Deserialize,Default)]
pub struct WeerQuery{city:Option<String>,lat:Option<f64>,lon:Option<f64>}
struct Point{lat:f64,lon:f64,city:Option<String>,source:&'static str}
fn coords(lat:f64,lon:f64)->bool{lat.is_finite()&&lon.is_finite()&&(-90.0..=90.0).contains(&lat)&&(-180.0..=180.0).contains(&lon)&&!(lat==0.0&&lon==0.0)}
async fn locatie(client:&reqwest::Client,q:WeerQuery)->Option<Point>{
    if let Some(city)=q.city.map(|c|c.trim().to_owned()).filter(|c|!c.is_empty()){
        if city.chars().count()>100||city.chars().any(|c|c.is_control()) {return None;}
        let data=client.get("https://geocoding-api.open-meteo.com/v1/search").query(&[("name",city.as_str()),("count","1")]).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()?;
        let hit=data["results"].as_array()?.first()?;let lat=hit["latitude"].as_f64()?;let lon=hit["longitude"].as_f64()?;
        return coords(lat,lon).then(||Point{lat,lon,city:hit["name"].as_str().map(str::to_owned),source:"city"});
    }
    if let (Some(lat),Some(lon))=(q.lat,q.lon){if coords(lat,lon){return Some(Point{lat,lon,city:None,source:"gps"});}}
    // No new IP-location provider. If the owner has not chosen a city or allowed location, report unavailable.
    None
}
const DAILY:&str="weather_code,temperature_2m_min,temperature_2m_max,apparent_temperature_min,apparent_temperature_max,precipitation_probability_max,wind_speed_10m_max";
const HOURLY:&str="temperature_2m,precipitation_probability";
fn getnum(value:&Value)->Option<f64>{value.as_f64().filter(|v|v.is_finite())}
fn daily_index(v:&Value,key:&str,index:usize)->Option<f64>{getnum(v["daily"][key].as_array()?.get(index)?)}
fn daily(v:&Value,key:&str)->Option<f64>{daily_index(v,key,0)}
fn day_summary(data:&Value,i:usize)->Option<Value>{
    let datum=data["daily"]["time"].as_array()?.get(i)?.as_str()?;if datum.len()!=10{return None}
    let lo=daily_index(data,"temperature_2m_min",i)?;let hi=daily_index(data,"temperature_2m_max",i)?;let flo=daily_index(data,"apparent_temperature_min",i)?;let fhi=daily_index(data,"apparent_temperature_max",i)?;
    if lo>hi||flo>fhi{return None}
    Some(json!({"datum":datum,"conditieVerwachting":condition(daily_index(data,"weather_code",i)? as i64),"minimumCelsius":lo.round(),"maximumCelsius":hi.round(),"gevoelMinCelsius":flo.round(),"gevoelMaxCelsius":fhi.round(),"maxNeerslagkansProcent":daily_index(data,"precipitation_probability_max",i).filter(|v|(0.0..=100.0).contains(v))?.round(),"maxWindKmU":daily_index(data,"wind_speed_10m_max",i).filter(|v|*v>=0.0)?.round()}))
}
fn condition(n:i64)->&'static str{match n{0=>"Helder",1=>"Vrij helder",2=>"Half bewolkt",3=>"Bewolkt",45|48=>"Mistig",51|53|55=>"Motregen",56|57|66|67=>"IJzel",61|63|65=>"Regen",71|73|75|77|85|86=>"Sneeuw",80|81|82=>"Buien",95|96|99=>"Onweer",_=>"Onbekend"}}
fn maak_weer(p:&Point,data:&Value)->Option<Value>{
    let temp=getnum(&data["current"]["temperature_2m"])?;
    let code=data["current"]["weather_code"].as_i64()?;
    let datum=data["daily"]["time"].as_array()?.first()?.as_str()?;
    let tijd=data["current"]["time"].as_str()?;
    if datum.len()!=10||tijd.get(..10)!=Some(datum)||tijd.len()<13{return None;}
    let min=daily(data,"temperature_2m_min")?;let max=daily(data,"temperature_2m_max")?;
    let gevoel_min=daily(data,"apparent_temperature_min")?;let gevoel_max=daily(data,"apparent_temperature_max")?;
    let regen=daily(data,"precipitation_probability_max").filter(|v|(0.0..=100.0).contains(v))?;
    let wind=daily(data,"wind_speed_10m_max").filter(|v|*v>=0.0)?;
    let dagcode=daily(data,"weather_code")? as i64;
    if min>max||gevoel_min>gevoel_max{return None;}
    // Compact rest-of-day summary; no need to send twenty-four model rows into Sam's prompt.
    let mut toekomst:Vec<(f64,f64)>=Vec::new();
    if let Some(hours)=data["hourly"]["time"].as_array(){for (i,h) in hours.iter().enumerate(){let Some(h)=h.as_str() else{continue};
        if h.get(..10)!=Some(datum)||h.get(..13)<tijd.get(..13){continue;}
        if let (Some(t),Some(p))=(data["hourly"]["temperature_2m"].as_array().and_then(|a|a.get(i)).and_then(getnum),data["hourly"]["precipitation_probability"].as_array().and_then(|a|a.get(i)).and_then(getnum).filter(|v|(0.0..=100.0).contains(v))){toekomst.push((t,p));}
    }}
    let rest=if toekomst.is_empty(){Value::Null}else{json!({"minimumCelsius":toekomst.iter().map(|(t,_)|*t).fold(f64::INFINITY,f64::min).round(),"maximumCelsius":toekomst.iter().map(|(t,_)|*t).fold(f64::NEG_INFINITY,f64::max).round(),"maxNeerslagkansProcent":toekomst.iter().map(|(_,p)|*p).fold(0.0,f64::max).round()})};
    Some(json!({"celsius":temp,"condition":condition(code),"city":p.city,"source":p.source,"morgen":day_summary(data,1),"forecast":{
        "datum":datum,"tijd":tijd,"actueelCelsius":temp.round(),"gevoelCelsius":getnum(&data["current"]["apparent_temperature"]).map(f64::round),"conditieNu":condition(code),"conditieVandaag":condition(dagcode),"minimumCelsius":min.round(),"maximumCelsius":max.round(),"gevoelMinCelsius":gevoel_min.round(),"gevoelMaxCelsius":gevoel_max.round(),"maxNeerslagkansProcentVandaag":regen.round(),"maxWindKmU":wind.round(),"restVanDag":rest
    }}))
}
fn error(code:StatusCode,why:&str)->Response{(code,Json(json!({"error":why}))).into_response()}
async fn fetch_weather(client:&reqwest::Client,p:&Point)->Option<Value>{
    let lat=format!("{:.2}",p.lat);let lon=format!("{:.2}",p.lon);
    let query=[("latitude",lat.as_str()),("longitude",lon.as_str()),("current","temperature_2m,apparent_temperature,weather_code"),("daily",DAILY),("hourly",HOURLY),("timezone","Europe/Amsterdam"),("forecast_days","2")];
    client.get("https://api.open-meteo.com/v1/forecast").query(&query).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()
}
// A public place is resolved separately from the dashboard's private GPS or
// configured city. Country/region centroids must not masquerade as weather
// for an entire country. Known, verified representative capitals are clearly
// labelled; otherwise ask for an actual city instead of choosing a centroid.
fn weer_norm(s:&str)->String{s.to_lowercase().split(|c:char|!c.is_alphanumeric()).filter(|w|!w.is_empty()).collect::<Vec<_>>().join(" ")}
pub(crate) fn public_period(day:&str)->Option<&'static str>{
    if day.chars().count()>400||day.chars().any(char::is_control){return None}
    let normalized=weer_norm(day);
    match normalized.as_str(){
        "nu"=>Some("nu"),"vandaag"=>Some("vandaag"),"morgen"=>Some("morgen"),
        "zeven dagen"|"7 dagen"|"komende zeven dagen"|"komende 7 dagen"|"de komende zeven dagen"|"de komende 7 dagen"|"volgende zeven dagen"|"volgende 7 dagen"|"week"|"komende week"|"weekverwachting"|"7d"=>Some("zeven_dagen"),
        _=>{
            // A live tool may pass the full natural question instead of the
            // period token. Interpret only the explicit bounded time phrase;
            // no raw question ever leaves Focus for weather.
            let text=format!(" {normalized} ");
            if [" komende zeven dagen "," komende 7 dagen "," de volgende zeven dagen "," de volgende 7 dagen "," komende week "," zeven dagen vooruit "," 7 dagen vooruit "].iter().any(|q|text.contains(q)){Some("zeven_dagen")}else{None}
        }
    }
}
#[derive(Clone,Debug,PartialEq,Eq)]struct PublicNaam{stad:String,land:Option<String>}
fn naam_ok(s:&str)->bool{!s.trim().is_empty()&&s.chars().count()<=80&&s.chars().any(char::is_alphabetic)&&s.chars().all(|c|c.is_alphabetic()||matches!(c,' '|'-'|'\''|'’'))}
fn publieke_naam(raw:&str)->Option<PublicNaam>{
    let s=raw.trim();if s.chars().count()>80||s.chars().any(char::is_control){return None}
    // Explicit city/country qualifiers; preserve ordinary hyphenated city
    // names. Cuba-Havana and Havana-Cuba are both unambiguous in this request.
    let pair=s.split_once(',').or_else(||s.split_once(" / ")).or_else(||s.split_once(" - ")).or_else(||s.split_once(" in ")).or_else(||s.split_once(" In ")).or_else(||{
        let (a,b)=s.split_once('-')?;if a.eq_ignore_ascii_case("Cuba")||b.eq_ignore_ascii_case("Cuba"){Some((a,b))}else{None}
    }).or_else(||{let (a,b)=s.rsplit_once(' ')?;b.eq_ignore_ascii_case("Cuba").then_some((a,b))})
    .or_else(||{let (a,b)=s.split_once(' ')?;a.eq_ignore_ascii_case("Cuba").then_some((a,b))});
    if let Some((a,b))=pair{
        let (a,b)=(a.trim(),b.trim());if !naam_ok(a)||!naam_ok(b){return None}
        let (stad,land)=if a.eq_ignore_ascii_case("Cuba"){(b,a)}else{(a,b)};
        return Some(PublicNaam{stad:stad.into(),land:Some(land.into())})
    }
    naam_ok(s).then(||PublicNaam{stad:s.into(),land:None})
}
pub(crate) fn public_city_valid(city:&str,day:&str)->bool{public_period(day).is_some()&&publieke_naam(city).is_some()}
pub(crate) fn public_place_in_turn(query:&str,turn:&str)->bool{
    let Some(p)=publieke_naam(query)else{return false};let text=format!(" {} ",weer_norm(turn));
    let bevat=|s:&str|{let s=weer_norm(s);!s.is_empty()&&text.contains(&format!(" {s} "))};
    bevat(&p.stad)&&p.land.as_deref().map_or(true,bevat)
}
fn exacte_naam(v:&Value,naam:&str)->bool{v["name"].as_str().is_some_and(|s|s.trim().to_lowercase()==naam.trim().to_lowercase())}
fn code(v:&Value)->&str{v["feature_code"].as_str().unwrap_or("")}
fn plaats_punt(v:&Value)->Option<Point>{let lat=v["latitude"].as_f64()?;let lon=v["longitude"].as_f64()?;coords(lat,lon).then(||Point{lat,lon,city:v["name"].as_str().map(str::to_owned),source:"city"})}
async fn openbare_geocoder(client:&reqwest::Client,naam:&str)->Option<Vec<Value>>{
    let data=client.get("https://geocoding-api.open-meteo.com/v1/search").query(&[("name",naam),("count","8"),("language","nl")]).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?.json::<Value>().await.ok()?;
    Some(data["results"].as_array().cloned().unwrap_or_default())
}
fn unieke_stad<'a>(rows:&'a [Value],naam:&str)->Option<&'a Value>{
    let exact:Vec<&Value>=rows.iter().filter(|v|exacte_naam(v,naam)&&code(v).starts_with("PPL")&&plaats_punt(v).is_some()).collect();
    if exact.len()==1{return exact.first().copied()}
    // For a globally well-known capital (e.g. Havana) prefer the one
    // explicitly classified as a national capital, never an arbitrary town.
    let hoofdsteden:Vec<_>=exact.into_iter().filter(|v|code(v)=="PPLC").collect();
    (hoofdsteden.len()==1).then(||hoofdsteden[0])
}
fn voorbeeld_hoofdstad(land:&Value)->Option<&'static str>{
    // Only the representative capital explicitly verified for this request.
    // Other countries/regions ask for a city; no invented mapping/coordinates.
    match land["country_code"].as_str(){Some("CU")=>Some("Havana"),_=>None}
}
struct PublicPlaats{punt:Point,label:String,stad:String,land:String}
fn land_matches(v:&Value,land:&str)->bool{
    v["country"].as_str().is_some_and(|s|s.trim().eq_ignore_ascii_case(land))||v["country_code"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(land))
}
fn publieke_stad(hit:&Value,naam:&str,land_voorbeelden:Option<&str>)->Option<PublicPlaats>{
    let punt=plaats_punt(hit)?;let stad=punt.city.as_deref().unwrap_or(naam).to_owned();
    let land=hit["country"].as_str().or(land_voorbeelden)?.trim().to_owned();
    if !naam_ok(&stad)||!naam_ok(&land){return None}
    let label=if let Some(l)=land_voorbeelden{format!("{stad}, de hoofdstad van {l}")}else{format!("{stad}, {land}")};
    Some(PublicPlaats{punt,label,stad,land})
}
async fn openbare_plaats(client:&reqwest::Client,naam:&PublicNaam)->Result<PublicPlaats,&'static str>{
    let rows=openbare_geocoder(client,&naam.stad).await.ok_or("De openbare plaatsbron is tijdelijk niet beschikbaar.")?;
    if let Some(land)=naam.land.as_deref(){
        // Country qualification must match the real geocoder country, not
        // merely occur in the input or in a similarly named city.
        let exact:Vec<_>=rows.iter().filter(|v|exacte_naam(v,&naam.stad)&&code(v).starts_with("PPL")&&land_matches(v,land)&&plaats_punt(v).is_some()).collect();
        if exact.len()!=1{return Err("Ik kon geen eenduidige stad in dat land vinden. Welke plaats bedoel je?")}
        return publieke_stad(exact[0],&naam.stad,None).ok_or("Ik kon die stad niet betrouwbaar vinden.")
    }
    let landen:Vec<_>=rows.iter().filter(|v|exacte_naam(v,&naam.stad)&&code(v).starts_with("PCL")).collect();
    if landen.len()==1{
        let land=landen[0];let hoofdst=voorbeeld_hoofdstad(land).ok_or("Het weer verschilt per plaats in dat land. Welke stad bedoel je?")?;
        let rows=openbare_geocoder(client,hoofdst).await.ok_or("De openbare plaatsbron is tijdelijk niet beschikbaar.")?;
        let exact:Vec<_>=rows.iter().filter(|v|exacte_naam(v,hoofdst)&&code(v)=="PPLC"&&v["country_code"]==land["country_code"]&&plaats_punt(v).is_some()).collect();
        if exact.len()!=1{return Err("Ik kon geen betrouwbare voorbeeldplaats vinden. Welke stad bedoel je?")}
        return publieke_stad(exact[0],hoofdst,Some(land["name"].as_str().unwrap_or(&naam.stad))).ok_or("Ik kon geen betrouwbare voorbeeldplaats vinden.")
    }
    let hit=unieke_stad(&rows,&naam.stad).ok_or("Ik kon geen eenduidige stad vinden. Welke plaats bedoel je?")?;
    publieke_stad(hit,&naam.stad,None).ok_or("Ik kon die stad niet betrouwbaar vinden.")
}
fn openbare_weerzin(place:&str,day:&str,data:&Value)->Option<String>{
    // Today may be the fallback day argument for "wat is de temperatuur".
    // Include the current-temperature answer first, not just a daily range.
    let current=||getnum(&data["current"]["temperature_2m"]).filter(|v|(-100.0..=70.0).contains(v)).map(f64::round);
    if day=="nu"{return Some(format!("In {place} is het nu volgens Open-Meteo ongeveer {} graden.",current()?))}
    let r=day_summary(data,if day=="morgen"{1}else{0})?;
    let forecast=format!("Het wordt {day} {} tot {} graden, met maximaal {} procent neerslagkans en wind tot {} kilometer per uur.",r["minimumCelsius"],r["maximumCelsius"],r["maxNeerslagkansProcent"],r["maxWindKmU"]);
    if day=="vandaag"{return Some(format!("In {place} is het nu volgens Open-Meteo ongeveer {} graden. {forecast}",current()?))}
    Some(format!("Voor {place} verwacht Open-Meteo morgen {}. {forecast}",r["conditieVerwachting"].as_str().unwrap_or("onbekend weer").to_lowercase()))
}
fn datum_delen(s:&str)->Option<(u32,u32,u32)>{
    let b=s.as_bytes();if b.len()!=10||b[4]!=b'-'||b[7]!=b'-'||b.iter().enumerate().any(|(i,c)|i!=4&&i!=7&&!c.is_ascii_digit()){return None}
    let y=s[..4].parse().ok()?;let m=s[5..7].parse().ok()?;let d=s[8..].parse().ok()?;
    (y>=1970&&(1..=12).contains(&m)&&d>=1&&d<=maand_dagen(y,m)).then_some((y,m,d))
}
fn maand_dagen(y:u32,m:u32)->u32{match m{2 if y%4==0&&(y%100!=0||y%400==0)=>29,2=>28,4|6|9|11=>30,_=>31}}
fn volgende_dag((y,m,d):(u32,u32,u32))->(u32,u32,u32){if d<maand_dagen(y,m){(y,m,d+1)}else if m<12{(y,m+1,1)}else{(y+1,1,1)}}
fn publieke_dagen(data:&Value,start:usize,aantal:usize)->Option<Vec<Value>>{
    if !(1..=7).contains(&aantal){return None}let mut uit=Vec::new();let mut vorige=None;
    for i in start..start+aantal{
        let r=day_summary(data,i)?;let datum=r["datum"].as_str()?;let parsed=datum_delen(datum)?;
        if vorige.is_some_and(|p|volgende_dag(p)!=parsed){return None}vorige=Some(parsed);
        let min=r["minimumCelsius"].as_f64().filter(|v|(-100.0..=70.0).contains(v))?;let max=r["maximumCelsius"].as_f64().filter(|v|(-100.0..=70.0).contains(v))?;
        let rain=r["maxNeerslagkansProcent"].as_f64().filter(|v|(0.0..=100.0).contains(v))?;let wind=r["maxWindKmU"].as_f64().filter(|v|(0.0..=350.0).contains(v))?;
        uit.push(json!({"datum":datum,"condition":r["conditieVerwachting"],"min":min,"max":max,"neerslagkans":rain,"wind":wind}));
    }Some(uit)
}
fn datum_spraak(s:&str)->Option<String>{let (_,m,d)=datum_delen(s)?;let maanden=["januari","februari","maart","april","mei","juni","juli","augustus","september","oktober","november","december"];Some(format!("{d} {}",maanden[(m-1)as usize]))}
fn week_weerzin(plaats:&str,dagen:&[Value])->Option<String>{
    if dagen.len()!=7{return None}let mut parts=Vec::new();
    for d in dagen{let datum=datum_spraak(d["datum"].as_str()?)?;let condition=d["condition"].as_str()?.to_lowercase();let min=d["min"].as_f64()?.round();let max=d["max"].as_f64()?.round();let rain=d["neerslagkans"].as_f64()?.round();parts.push(format!("{datum}: {condition}, {min} tot {max} graden, {rain} procent kans op neerslag"));}
    Some(format!("Volgens Open-Meteo is de verwachting voor de komende zeven dagen in {plaats}: {}. Dit is een verwachting; die kan nog veranderen.",parts.join(". ")))
}
pub(crate) struct PublicWeer{pub antwoord:String,pub capture:Value}
pub(crate) async fn public_answer(city:&str,day:&str)->Result<PublicWeer,&'static str>{
    let day=public_period(day).ok_or("Noem nu, vandaag, morgen of de komende zeven dagen.")?;
    let naam=publieke_naam(city).ok_or("Noem een openbare plaatsnaam; stuur geen privé-adres.")?;
    let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().map_err(|_|"De weerbron is niet beschikbaar.")?;
    let p=openbare_plaats(&client,&naam).await?;let lat=format!("{:.2}",p.punt.lat);let lon=format!("{:.2}",p.punt.lon);
    // Forecast in the requested public place's local day, not the Mac timezone.
    // Exactly seven local dates when requested, no unnecessary hourly rows.
    let query=[("latitude",lat.as_str()),("longitude",lon.as_str()),("current","temperature_2m,apparent_temperature,weather_code"),("daily",DAILY),("timezone","auto"),("forecast_days",if day=="zeven_dagen"{"7"}else{"2"})];
    let data=client.get("https://api.open-meteo.com/v1/forecast").query(&query).timeout(Duration::from_secs(8)).send().await.map_err(|_|"Open-Meteo kon het weerbericht niet ophalen.")?.error_for_status().map_err(|_|"Open-Meteo kon het weerbericht niet ophalen.")?.json::<Value>().await.map_err(|_|"Open-Meteo gaf geen bruikbaar weerbericht.")?;
    let dagen=publieke_dagen(&data,if day=="morgen"{1}else{0},if day=="zeven_dagen"{7}else{1});
    let antwoord=if day=="zeven_dagen"{week_weerzin(&p.label,dagen.as_deref().ok_or("De gevraagde dagverwachting is niet volledig beschikbaar.")?)}else{openbare_weerzin(&p.label,day,&data)}.ok_or("De gevraagde temperatuur of dagverwachting is niet beschikbaar.")?;
    let Some(dagen)=dagen else{return Ok(PublicWeer{antwoord,capture:Value::Null})};
    // Only verified public facts for Scout's optional memo. No coordinates,
    // address, raw provider payload or second internet/model call.
    let capture=json!({"beschikbaar":true,"bron_type":"weer","soort":"weer","plaats":p.stad,"land":p.land,"periode":day,"dagen":dagen,"bron":"Open-Meteo","url":"https://open-meteo.com/","antwoord":antwoord});
    Ok(PublicWeer{antwoord,capture})
}
pub async fn haal(client:&reqwest::Client,q:WeerQuery)->Response{
    let Some(p)=locatie(client,q).await else{return error(StatusCode::NOT_FOUND,"location_unavailable")};
    // Existing privacy boundary: approximate GPS; no new fetch cadence.
    let Some(data)=fetch_weather(client,&p).await else{return error(StatusCode::BAD_GATEWAY,"forecast_unavailable")};
    maak_weer(&p,&data).map(|d|Json(d).into_response()).unwrap_or_else(||error(StatusCode::BAD_GATEWAY,"forecast_unavailable"))
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]fn compact_today_and_no_coords(){
        let p=Point{lat:52.1234,lon:4.1234,city:Some("Fictieve stad".into()),source:"city"};
        let data=json!({"current":{"time":"2026-12-29T15:15","temperature_2m":4.2,"apparent_temperature":0.6,"weather_code":3},"daily":{"time":["2026-12-29","2026-12-30"],"weather_code":[61,3],"temperature_2m_min":[1.2,2.0],"temperature_2m_max":[6.1,8.0],"apparent_temperature_min":[-1.6,0.0],"apparent_temperature_max":[3.5,6.0],"precipitation_probability_max":[80,10],"wind_speed_10m_max":[31.9,17.0]},"hourly":{"time":["2026-12-29T14:00","2026-12-29T15:00","2026-12-29T16:00"],"temperature_2m":[6,4,3],"precipitation_probability":[80,10,20]}});
        let r=maak_weer(&p,&data).unwrap();assert_eq!(r["city"],"Fictieve stad");assert_eq!(r["forecast"]["restVanDag"]["maxNeerslagkansProcent"],20.0);assert!(!r.to_string().contains("52.1234"));assert_eq!(r["forecast"]["conditieVandaag"],"Regen");assert_eq!(r["morgen"]["datum"],"2026-12-30");assert_eq!(r["morgen"]["maximumCelsius"],8.0);assert!(public_city_valid("Fixturestad","morgen"));assert!(!public_city_valid("Privéstraat 5","morgen"));
    }
    #[test]fn publieke_temperatuur_en_land_zijn_eenduidig(){
        let country=json!({"name":"Cuba","feature_code":"PCLI","country_code":"CU","latitude":21.5,"longitude":-80.0});
        let cap=json!({"name":"Havana","feature_code":"PPLC","country_code":"CU","latitude":23.1,"longitude":-82.4});
        let wrong=json!({"name":"Havana","feature_code":"PPL","country_code":"US","latitude":40.0,"longitude":-90.0});
        assert_eq!(voorbeeld_hoofdstad(&country),Some("Havana"));assert!(unieke_stad(&[country],"Cuba").is_none());
        assert_eq!(unieke_stad(&[wrong,cap],"Havana").unwrap()["country_code"],"CU");
        let d=json!({"current":{"temperature_2m":21.9},"daily":{"time":["2026-12-30","2026-12-31"],"weather_code":[3,2],"temperature_2m_min":[19.4,20.0],"temperature_2m_max":[22.3,25.0],"apparent_temperature_min":[19.0,20.0],"apparent_temperature_max":[22.0,25.0],"precipitation_probability_max":[10,20],"wind_speed_10m_max":[19.0,21.0]}});
        assert_eq!(openbare_weerzin("Havana, de hoofdstad van Cuba","nu",&d).unwrap(),"In Havana, de hoofdstad van Cuba is het nu volgens Open-Meteo ongeveer 22 graden.");
        assert!(openbare_weerzin("Havana","vandaag",&d).unwrap().contains("nu volgens Open-Meteo ongeveer 22 graden"));
        assert!(!openbare_weerzin("Havana","morgen",&d).unwrap().contains("is het nu"));
        assert!(public_city_valid("Cuba","nu"));assert!(!public_city_valid("Privéstraat 5","nu"));
    }
    #[tokio::test]#[ignore = "eenmalige publieke broncheck zonder privégegevens"]async fn live_openbare_temperatuur_cuba(){
        let r=public_answer("Cuba","nu").await.unwrap();assert!(r.antwoord.contains("Havana, de hoofdstad van Cuba")&&r.antwoord.contains("graden"));println!("{}",r.antwoord);
    }
    #[test]fn zevendaagse_weerperiode_en_exacte_kwalificatie(){
        for plaats in ["Cuba-Havana","Havana-Cuba","Havana, Cuba","Cuba, Havana","Havana in Cuba","Havana Cuba"]{
            let p=publieke_naam(plaats).unwrap();assert_eq!(p.stad,"Havana");assert_eq!(p.land.as_deref(),Some("Cuba"));
            assert!(public_city_valid(plaats,"komende zeven dagen"));
            assert!(public_place_in_turn(plaats,"Zoek de weersverwachting voor komende zeven dagen in Cuba-Havana en maak notitie en briefje"));
        }
        assert!(public_city_valid("Cuba-Havana","Zoek de weersverwachting voor komende zeven dagen in Cuba-Havana en maak notitie en briefje"));assert!(!public_place_in_turn("Havana, Cuba","Zoek het weer in Havana"));assert!(!public_city_valid("Privéstraat 5","zeven_dagen"));assert!(!public_city_valid("Havana","willekeurige opdracht"));
        let d=json!({"daily":{"time":["2026-12-30","2026-12-31","2027-01-01","2027-01-02","2027-01-03","2027-01-04","2027-01-05"],"weather_code":[3,2,3,2,3,2,3],"temperature_2m_min":[19,20,20,18,18,18,19],"temperature_2m_max":[22,22,23,25,26,27,27],"apparent_temperature_min":[19,20,20,18,18,18,19],"apparent_temperature_max":[22,22,23,25,26,27,27],"precipitation_probability_max":[38,77,33,10,0,6,17],"wind_speed_10m_max":[20,20,20,20,20,20,20]}});
        let rows=publieke_dagen(&d,0,7).unwrap();assert_eq!(rows.len(),7);assert_eq!(rows[2]["datum"],"2027-01-01");assert!(week_weerzin("Havana, Cuba",&rows).unwrap().contains("5 januari"));
        let mut bad=d;bad["daily"]["time"][2]=json!("2027-01-02");assert!(publieke_dagen(&bad,0,7).is_none());
    }
    #[tokio::test]#[ignore = "eenmalige publieke broncheck zonder privégegevens"]async fn live_openbare_week_havana(){
        let r=public_answer("Cuba-Havana","komende zeven dagen").await.unwrap();assert_eq!(r.capture["plaats"],"Havana");assert_eq!(r.capture["land"],"Cuba");assert_eq!(r.capture["dagen"].as_array().unwrap().len(),7);
    }
    #[test]fn absent_daily_is_not_invented(){let p=Point{lat:1.,lon:2.,city:None,source:"gps"};assert!(maak_weer(&p,&json!({"current":{"temperature_2m":12,"weather_code":0}})).is_none());}
    #[tokio::test]#[ignore = "openbare neutraliteitstest; geen automatische externe tests"]async fn live_alkmaar(){
        let client=reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).build().unwrap();
        let r=haal(&client,WeerQuery{city:Some("Alkmaar".into()),lat:None,lon:None}).await;
        assert_eq!(r.status(),StatusCode::OK);
        let body=axum::body::to_bytes(r.into_body(),8192).await.unwrap();let value:Value=serde_json::from_slice(&body).unwrap();
        assert_eq!(value["city"],"Alkmaar");assert!(value["forecast"]["actueelCelsius"].is_number());assert!(value["forecast"]["maxNeerslagkansProcentVandaag"].is_number());assert!(value["forecast"]["restVanDag"].is_object());
    }

}
