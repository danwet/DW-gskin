//! Public Kystverket data, narrowed to large, demonstrably civil commercial
//! vessel categories before caching or passing to the local viewer.
//! Source: https://www.kystverket.no/en/sea-transport-and-ports/ais/access-to-ais-data/
//! Licence: https://data.norge.no/nlod/en/1.0; regional open feed, not navigation.
use serde_json::{json,Value};
use std::collections::HashSet;
const MAX_SHIPS:usize=1600;
fn valid_imo(n:u64)->bool{
    if !(1_000_000..=9_999_999).contains(&n){return false}
    let s=n.to_string();let bytes=s.as_bytes();
    let sum:u32=bytes[..6].iter().enumerate().map(|(i,b)|u32::from(*b-b'0')*(7-i as u32)).sum();
    sum%10==u32::from(bytes[6]-b'0')
}
fn report_time(s:&str)->bool{
    // Kystdatahuset's date_time_utc omits the UTC suffix. Accept only the
    // documented ISO timestamp shape; never pass arbitrary strings through.
    let b=s.as_bytes();
    if !(19..=32).contains(&b.len()){return false}
    for (i,c) in b[..19].iter().enumerate(){
        if match i {4|7=>*c!=b'-',10=>*c!=b'T',13|16=>*c!=b':',_=>!c.is_ascii_digit()}{return false}
    }
    let rest=s.get(19..).unwrap_or("");
    rest.is_empty()||rest=="Z"||rest.strip_prefix('.').is_some_and(|x|{let a=x.strip_suffix('Z').unwrap_or(x);!a.is_empty()&&a.len()<=9&&a.bytes().all(|v|v.is_ascii_digit())})
}
pub(super) fn anonymiseer_ais(body:&[u8])->Option<Vec<u8>>{
    let data:Value=serde_json::from_slice(body).ok()?;
    if data["type"]!="FeatureCollection"{return None}
    let features=data["features"].as_array()?;
    if features.len()>10_000{return None}
    let mut punten=Vec::new();let mut seen=HashSet::new();
    for f in features{
        let p=&f["properties"];
        let (Some(t),Some(imo),Some(lengte))=(p["ship_type"].as_u64(),p["imo"].as_u64(),p["length"].as_f64())else{continue};
        // Explicit passenger, cargo and tanker types only. Unknown, military,
        // support craft, recreational craft and fisheries are all excluded.
        if !(60..=89).contains(&t)||!valid_imo(imo)||!lengte.is_finite()||!(45.0..=500.0).contains(&lengte){continue}
        let Some(tijd)=p["date_time_utc"].as_str().filter(|s|report_time(s))else{continue};
        if f["geometry"]["type"]!="LineString"{continue}
        // The source is a short time-ordered track; retain only the last
        // reported point, not the trajectory, vessel identity or destination.
        let Some(c)=f["geometry"]["coordinates"].as_array().and_then(|a|a.last()).and_then(|a|a.as_array()).filter(|a|a.len()==2)else{continue};
        let (Some(lon),Some(lat))=(c[0].as_f64(),c[1].as_f64())else{continue};
        // Broad conservative source region (not an exact EEZ boundary).
        if !lon.is_finite()||!lat.is_finite()||!(-20.0..=45.0).contains(&lon)||!(50.0..=83.0).contains(&lat){continue}
        if !seen.insert(imo){continue}
        let soort=if t<70{"passagier"}else if t<80{"vracht"}else{"tanker"};
        let snelheid=p["speed"].as_f64().filter(|s|s.is_finite()&&(0.0..=70.0).contains(s)).map(|s|(s*1.852).round());
        punten.push(json!({"lat":(lat*1000.0).round()/1000.0,"lon":(lon*1000.0).round()/1000.0,"soort":soort,"tijd":tijd,"snelheidKmh":snelheid}));
    }
    // ISO UTC form sorts newest first; cap the display cost, retaining an
    // honest source count. No stable vessel identifier leaves this module.
    punten.sort_by(|a,b|b["tijd"].as_str().cmp(&a["tijd"].as_str()));
    let aantal=punten.len();punten.truncate(MAX_SHIPS);
    serde_json::to_vec(&json!({"n":aantal,"punten":punten})).ok()
}
#[cfg(test)]mod tests{
    use super::*;
    fn feature(t:u64,imo:u64,length:u64,coords:Value)->Value{json!({"geometry":{"type":"LineString","coordinates":coords},"properties":{"ship_type":t,"imo":imo,"length":length,"date_time_utc":"2026-12-29T22:30:00","speed":12.5,"ship_name":"PRIVE NAAM","mmsi":123456789,"destination":"PRIVE HAVEN"}})}
    #[test]fn maritime_filter_anonymous_fresh_schema(){
        let valid=feature(70,1234567,80,json!([[5.0,60.0],[5.234567,60.123456]]));
        assert!(valid_imo(1234567));assert!(!valid_imo(1234568));
        let bad_type=feature(35,1234567,100,json!([[5.0,60.0]]));
        let small=feature(60,1234567,20,json!([[5.0,60.0]]));
        let bad_id=feature(80,1234568,120,json!([[5.0,60.0]]));
        let out=anonymiseer_ais(&serde_json::to_vec(&json!({"type":"FeatureCollection","features":[bad_type,small,bad_id,valid.clone(),valid]})).unwrap()).unwrap();
        let d:Value=serde_json::from_slice(&out).unwrap();assert_eq!(d["n"],1);assert_eq!(d["punten"][0]["lat"],60.123);assert_eq!(d["punten"][0]["lon"],5.235);assert_eq!(d["punten"][0]["soort"],"vracht");
        let s=String::from_utf8(out).unwrap();for term in ["PRIVE", "mmsi", "imo", "1234567", "destination", "coordinates"]{assert!(!s.contains(term));}
        assert!(report_time("2026-12-29T22:30:00.123Z"));assert!(!report_time("2026-12-29T22:30:00 PRIVÉ"));assert!(anonymiseer_ais(b"{}").is_none());
    }
}
