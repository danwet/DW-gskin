"""Public, read-only sources. Only explicitly requested queries; no account or private context."""
import datetime as dt
from zoneinfo import ZoneInfo
import gzip, hashlib, html, io, json, pathlib, re, struct, sys, time, unicodedata, urllib.parse, urllib.request, xml.etree.ElementTree as ET, zipfile

CACHE = pathlib.Path.home()/".cache/focus/web-search"
NDW = "https://opendata.ndw.nu/"
UTC = dt.timezone.utc

def now(): return dt.datetime.now(UTC)
def local(stamp): return stamp.astimezone(ZoneInfo("Europe/Amsterdam")).strftime("%Y-%m-%d %H:%M")
def failed(reason): return {"beschikbaar":False,"reden":reason}
def text(value, limit): return " ".join(str(value or "").split())[:limit]
def public_url(value):
    p=urllib.parse.urlsplit(str(value or ""))
    return text(value,400) if p.scheme in ("https","http") and p.hostname and not p.username and not p.password else ""
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
def get(url, maximum=1024*1024, timeout=7, user_agent="Focus Studio personal assistant/3.0"):
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(urllib.request.Request(url,headers={"User-Agent":user_agent,"Accept":"*/*"}),timeout=timeout) as r:
        data=r.read(maximum+1)
        if len(data)>maximum: raise ValueError("bron te groot")
        return data
def parse_date(s):
    try:return dt.datetime.fromisoformat(s.replace("Z","+00:00"))
    except (ValueError,TypeError,AttributeError):return None
def safe_query(q):
    if not isinstance(q,str) or len(q)>180 or any(ord(c)<32 for c in q): return False
    if re.search(r"@|https?://|\b(?:api[- ]?key|wachtwoord|password|bearer|iban|bsn|pincode)\b|(?:ph_|sk-)[A-Za-z0-9_-]+|\d{7,}",q,re.I):return False
    return True
# Publisher-controlled feeds only. No article scraping, paid search or personal data.
NEWS_SOURCES = (
 ("NOS", "https://feeds.nos.nl/nosnieuwsalgemeen", ("nos.nl","www.nos.nl"), ("images.cdn.nos.nl",)),
 ("NOS", "https://feeds.nos.nl/nosnieuwsbuitenland", ("nos.nl","www.nos.nl"), ("images.cdn.nos.nl",)),
 ("NU.nl", "https://www.nu.nl/rss/Algemeen", ("www.nu.nl","nu.nl"), ("images.nu.nl",)),
 ("De Telegraaf", "https://www.telegraaf.nl/rss/", ("www.telegraaf.nl","telegraaf.nl"), ("prod-img.telegraaf.nl",)),
 ("The Guardian", "https://www.theguardian.com/world/rss", ("www.theguardian.com","theguardian.com"), ("i.guim.co.uk",)),
 ("Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml", ("www.aljazeera.com","aljazeera.com"), ()),
 ("Follow the Money", "https://www.ftm.nl/feed/", ("www.ftm.nl","ftm.nl"), ("www.ftm.nl",)),
 ("Bellingcat", "https://www.bellingcat.com/feed/", ("www.bellingcat.com","bellingcat.com"), ()),
 ("TPO", "https://tpo.nl/feed/", ("tpo.nl","www.tpo.nl"), ()),
 ("Wynia’s Week", "https://www.wyniasweek.nl/feed/", ("www.wyniasweek.nl","wyniasweek.nl"), ("www.wyniasweek.nl",)),
 ("De Andere Krant", "https://deanderekrant.nl/feed/", ("deanderekrant.nl","www.deanderekrant.nl"), ()),
 # Separate affirmative open-text licenses; third-party visuals excluded.
 ("Global Voices", "https://globalvoices.org/feed/", ("globalvoices.org",), ()),
 ("Europese Commissie", "https://commission.europa.eu/node/29665/rss_en", ("commission.europa.eu",), ()),
 ("CBS", "https://www.cbs.nl/nl-nl/rss-feeds/alle-nieuwsberichten", ("www.cbs.nl",), ()),
 ("Rijksoverheid", "https://www.rijksoverheid.nl/api/rss?query=%7B%22filters%22%3A%5B%7B%22field%22%3A%22content_type%22%2C%22values%22%3A%5B%22pro%3AnewsDocument%22%5D%2C%22type%22%3A%22all%22%7D%5D%2C%22resultSearchTerm%22%3A%22%22%2C%22pageTitle%22%3A%22Nieuws%22%7D", ("www.rijksoverheid.nl",), ()),
 ("KNMI", "https://cdn.knmi.nl/knmi/xml/rss/rss_KNMInieuwsberichten.xml", ("www.knmi.nl",), ()),
 ("KNMI", "https://cdn.knmi.nl/knmi/xml/rss/rss_KNMIklimaatberichten.xml", ("www.knmi.nl",), ()),
 ("GOV.UK", "https://www.gov.uk/search/news-and-communications.atom", ("www.gov.uk",), ()),
)
NEWS_ROW_LIMIT=256  # explicit structural safety bound, not a reading quota
NEWS_ARCHIVE_CAP=1200
NEWS_OUTPUT_BYTES=2_500_000
NEWS_BYTES=512*1024

def news_url(raw,hosts,photo=False):
    try:
        p=urllib.parse.urlsplit(raw or "")
        if p.scheme!="https" or p.hostname not in hosts or p.port or p.username or p.password or not 1<=len(p.path)<=500 or len(raw)>600: return None
        if photo and (p.query or p.fragment):return None
        return urllib.parse.urlunsplit((p.scheme,p.netloc,p.path,"",""))
    except (ValueError,TypeError):return None

def news_enclosure(item,hosts=("images.cdn.nos.nl",)):
    for node in item.iter():
        tag=node.tag.rsplit("}",1)[-1]
        if tag not in ("enclosure","content","thumbnail"):continue
        mime=node.get("type","")
        image=mime.startswith("image/") or node.get("medium")=="image" or tag=="thumbnail" or (tag=="content" and node.tag.startswith("{http://search.yahoo.com/mrss/}") and node.get("width") and node.get("height"))
        if not image:continue
        url=news_url(node.get("url"),hosts,True)
        if url and (hosts!=("images.cdn.nos.nl",) or re.search(r"\.(?:webp|jpe?g|png)$",urllib.parse.urlsplit(url).path,re.I)):return url
    return None

def news_row(item,source):
    from email.utils import parsedate_to_datetime
    label,_,hosts,photo_hosts=source
    try:
        atom="{http://www.w3.org/2005/Atom}"
        if label=="GOV.UK" and item.tag==atom+"entry":
            links=[n.get("href") for n in item.findall(atom+"link") if n.get("rel")=="alternate" and n.get("type")=="text/html"]
            title=text(item.findtext(atom+"title"),180);link=news_url(links[0],hosts) if len(links)==1 else None
            published=dt.datetime.fromisoformat(item.findtext(atom+"updated").replace("Z","+00:00")).astimezone(UTC)
            description=item.findtext(atom+"summary") or ""
        else:
            title=text(item.findtext("title"),180);link=news_url(item.findtext("link"),hosts)
            published=parsedate_to_datetime(item.findtext("pubDate") or "").astimezone(UTC)
            description=item.findtext("description") or ""
        if not title or not link or not dt.timedelta(hours=-1)<=now()-published<=dt.timedelta(days=30):return None
        if label=="Rijksoverheid" and not re.fullmatch(r"/actueel/nieuws/20\d\d/\d\d/\d\d/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",urllib.parse.urlsplit(link).path):return None
        if label=="KNMI" and not re.fullmatch(r"/over-het-knmi/nieuws/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",urllib.parse.urlsplit(link).path):return None
        if label=="GOV.UK" and not re.fullmatch(r"/government/news/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",urllib.parse.urlsplit(link).path):return None
        desc=text(html.unescape(re.sub(r"<[^>]*>"," ",description)),350)
        tags={text(c.text,40).lower() for c in item.findall("category")}
        kind="opinie" if tags & {"opinie","opinion","column","editorial","comment"} else "analyse" if tags & {"analyse","analysis"} else "bericht"
        return {"titel":title,"bron":label,"url":link,"samenvatting_zoekresultaat":desc,"datum_lokaal":local(published),"gepubliceerd":published.isoformat(),"gepubliceerd_epoch":int(published.timestamp()),"foto":news_enclosure(item,photo_hosts),"soort":kind}
    except (ValueError,TypeError,AttributeError):return None

def news_feed(source):
    import hashlib, os, tempfile, urllib.error
    label,url,_,_=source
    base=CACHE/"newsy-rss-v2";path=base/(hashlib.sha256(url.encode()).hexdigest()+".json");old={}
    try:
        if path.is_file() and not path.is_symlink() and path.stat().st_size<=1024*1024:
            old=json.loads(path.read_text());old=old if isinstance(old,dict) and old.get("complete") is True else {}
    except (OSError,ValueError):pass
    headers={"User-Agent":"Focus Studio personal RSS reader/3.0","Accept":"application/rss+xml, application/xml, text/xml;q=0.9"}
    for key,header in (("etag","If-None-Match"),("modified","If-Modified-Since")):
        v=old.get(key)
        if isinstance(v,str) and len(v)<=300 and not any(ord(c)<32 for c in v):headers[header]=v
    rows=[];state="fout";etag=modified=None;reason=None
    try:
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
        with opener.open(urllib.request.Request(url,headers=headers),timeout=5) as r:
            parser=ET.XMLPullParser(["end"]);size=0;seen=set();complete=False;deadline=time.monotonic()+5
            while size<NEWS_BYTES and time.monotonic()<deadline and reason is None:
                chunk=r.read(min(16384,NEWS_BYTES-size));size+=len(chunk)
                if not chunk:parser.close();complete=True;break
                parser.feed(chunk)
                for _,item in parser.read_events():
                    if item.tag=="item" or label=="GOV.UK" and item.tag=="{http://www.w3.org/2005/Atom}entry":
                        row=news_row(item,source)
                        if row and row["url"] not in seen:
                            if len(rows)>=NEWS_ROW_LIMIT:reason="feed_itemlimiet";break
                            rows.append(row);seen.add(row["url"])
                        item.clear()
            if not complete and reason is None:reason="feed_bytelimiet" if size>=NEWS_BYTES else "feed_tijdslimiet"
            state="opgehaald" if complete else "gedeeltelijk" if rows else "fout"
            etag=r.headers.get("ETag");modified=r.headers.get("Last-Modified")
    except urllib.error.HTTPError as e:
        if e.code==304 and isinstance(old.get("rows"),list) and len(old["rows"])<=NEWS_ROW_LIMIT:rows=old["rows"];state="ongewijzigd"
    except (OSError,ValueError,ET.ParseError):
        if rows:state="gedeeltelijk";reason="feed_onvolledig"
    if state=="opgehaald":
        try:
            base.mkdir(parents=True,exist_ok=True)
            if not base.is_symlink() and not path.is_symlink():
                with tempfile.NamedTemporaryFile(mode="w",dir=base,prefix=".feed-",delete=False) as f:json.dump({"complete":True,"etag":etag,"modified":modified,"rows":rows},f);temp=f.name
                os.replace(temp,path)
        except OSError:pass
    return rows,{"bron":label,"status":state,"aantal":len(rows),"tijd":int(now().timestamp()),**({"reden":reason} if reason else {})}

def headlines():
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=6) as pool: results=list(pool.map(news_feed,NEWS_SOURCES))
    rows=[];seen=set();receipts=[receipt for _,receipt in results];size=0
    # Keep one fair round per feed before accepting extra rows. If the
    # archive/output resource bound actually hits, report that explicitly.
    delivered=[0]*len(results);omitted=[0]*len(results)
    for i in range(max((len(items) for items,_ in results),default=0)):
        for j,(items,_) in enumerate(results):
            if i>=len(items):continue
            row=items[i];url=row.get("url")
            if url in seen:continue
            n=len(json.dumps(row,ensure_ascii=False).encode())+2
            if len(rows)>=NEWS_ARCHIVE_CAP or size+n>NEWS_OUTPUT_BYTES:omitted[j]+=1;continue
            seen.add(url);rows.append(row);size+=n;delivered[j]+=1
    for j,n in enumerate(omitted):
        if n:receipts[j].update(status="gedeeltelijk",reden="archief_invoerlimiet",afgeleverd=delivered[j])
    rows.sort(key=lambda r:r.get("gepubliceerd_epoch",0),reverse=True)
    ok=sum(r["status"]!="fout" for r in receipts)
    if ok:return {"beschikbaar":bool(rows),"monitor_beschikbaar":True,"bron":"Newsy, openbare uitgeversfeeds","opgehaald":now().isoformat(),"opgehaald_epoch":int(now().timestamp()),"items":rows[:7],"monitor_items":rows,"bronnen_beschikbaar":ok,"bronrondes":receipts}
    result=failed("De actuele nieuwsfeeds waren niet beschikbaar.");result["bronrondes"]=receipts;return result
# Independent, documented public API; no general private-page crawling,
# credentials, search-engine access-control bypass, or paid provider.
WIKI_HOSTS={"nl.wikibooks.org","en.wikibooks.org","nl.wikipedia.org","en.wikipedia.org"}
WIKI_UA="FocusPublicLookup/1.0 (personal desktop app; https://dw-gskin.vercel.app)"
RECIPE_WORDS={"recept","recepten","receptje","recipe","recipes","bereidingswijze","ingrediënten","ingredienten","ingredients"}
SEARCH_FILLERS=RECIPE_WORDS|{"zoek","zoekterm","op","voor","een","het","de","van","maak","maken","hoe","ik","je","me","geef","graag","lekker","makkelijk","eenvoudig","for","a","the","how","to","make","please","find"}
def words(value):
    n=unicodedata.normalize("NFKD",str(value).casefold())
    return re.findall(r"[^\W_]+","".join(c for c in n if not unicodedata.combining(c)),re.UNICODE)
def recipe_compound(word):
    return next((word[:-len(suffix)] for suffix in ("recepten","receptje","recept") if word.endswith(suffix) and len(word)-len(suffix)>=3),None)
def recipe_query(query):return any(w in RECIPE_WORDS or recipe_compound(w) for w in words(query))
def close_word(a,b):
    if a==b:return True
    if min(len(a),len(b))<5 or abs(len(a)-len(b))>1:return False
    if len(a)==len(b):return sum(x!=y for x,y in zip(a,b))<=1
    if len(a)>len(b):a,b=b,a
    return any(b[:i]+b[i+1:]==a for i in range(len(b)))
def relevant(title,subject):
    target=words(title);terms=[w for w in words(subject) if len(w)>=3 and w not in SEARCH_FILLERS]
    return bool(terms) and all(any(close_word(w,v) for v in target) for w in terms)
def wiki(host,params,deadline):
    if host not in WIKI_HOSTS:raise ValueError("ongeldige bron")
    left=deadline-time.monotonic()
    if left<=.4:raise TimeoutError("zoektermijn")
    endpoint="https://"+host+"/w/api.php?"+urllib.parse.urlencode({**params,"format":"json","utf8":"1"})
    return json.loads(get(endpoint,300_000,min(3.0,left),WIKI_UA))
def wiki_candidates(host,subject,deadline,recipe=False):
    title_prefix="Kookboek/" if host=="nl.wikibooks.org" else "Cookbook:"
    term=subject if host.startswith("nl.") or not recipe else "Cookbook:"+subject
    queries=[term]
    parts=words(subject)
    # A generic title-prefix fallback for ordinary one-character spelling
    # variants, not a hardcoded dish or fabricated recipe.
    if recipe and len(parts)==1 and len(parts[0])>=6 and host.startswith("nl."):
        queries.append("intitle:"+parts[0][:-1]+"*")
    for q in queries:
        data=wiki(host,{"action":"query","list":"search","srsearch":q,"srlimit":5},deadline)
        candidates=[r for r in data.get("query",{}).get("search",[]) if isinstance(r.get("pageid"),int) and (not recipe or str(r.get("title","")).startswith(title_prefix)) and relevant(r.get("title",""),subject)]
        if candidates:return candidates[:3]
    return []
def wiki_extracts(host,candidates,deadline):
    if not candidates:return []
    data=wiki(host,{"action":"query","prop":"extracts","pageids":"|".join(str(c["pageid"]) for c in candidates),"explaintext":"1","exchars":"4500","exlimit":"3"},deadline)
    pages=data.get("query",{}).get("pages",{})
    return [pages.get(str(c["pageid"]),{}) for c in candidates]
def recipe_parts(raw):
    section=None; ingredients=[];steps=[];quality=0
    for line in raw.splitlines():
        line=line.strip()
        if not line:continue
        heading=re.fullmatch(r"(={2,6})\s*(.*?)\s*\1",line)
        if heading:
            h=heading.group(2).strip();n=" ".join(words(h));level=len(heading.group(1))
            if level==2:
                if any(w in n for w in ("ingredient","benodigdheden","benodigd")):section="ingredients"
                elif any(w in n for w in ("bereiding","bereidingswijze","procedure","direction","instruction","methode","method","recept","preparation")):
                    section="steps";quality=2 if n!="recept" else 1
                else:section=None
            elif section and h:
                (ingredients if section=="ingredients" else steps).append(h+":")
            continue
        if section:
            clean=re.sub(r"^[*#;:\-]+\s*","",line).strip()
            if clean:(ingredients if section=="ingredients" else steps).append(clean)
    if not ingredients or not steps or sum(map(len,ingredients))<25 or sum(map(len,steps))<70:return None
    return ingredients,steps,quality
# Keep the requested dish separate from conversational and save-to-Docs
# instructions; only public recipe keywords go to either external provider.
# Relative preparation timing belongs to the task, not the name of a
# stable recipe. Restrict this normalization to recipe search and keep
# ingredient/variant terms and all generic live-search timing untouched.
RECIPE_PREP_TIMING={"vandaag","vanavond","vanmiddag","vanochtend","vannacht","morgen","overmorgen","straks","tonight","today","tomorrow","oudjaar","oudjaarsdag","oudjaarsavond","nieuwjaarsdag","oudejaarsdag","oudejaarsavond"}
RECIPE_CHAT_FILLERS=SEARCH_FILLERS|RECIPE_PREP_TIMING|{"he","hey","hoi","hallo","sam","zou","jij","u","even","internet","online","willen","wil","wilt","kun","kunt","kan","kunnen","opzoeken","zoeken","uitzoeken","vind","vinden","mij","alsjeblieft","alstublieft","daar","daarvan","hier","hiervan","dan","en","receptuur","bereiden","bereiding","memo","memos","notitie","notities","document","docs","briefje","briefjes","post","it","ophangen","hangen","opslaan","bewaren","schrijf","schrijven"}
def recipe_subject(query):
    tokens=words(query)
    # This is task metadata, not part of the dish. Do not copy it to a
    # search engine, and do not strip a real ingredient before the clause.
    end=next((i for i,w in enumerate(tokens) if w in {"memo","memos","notitie","notities","document","docs","briefje","briefjes","opslaan","bewaren","ophangen"} or w=="post" and i+1<len(tokens) and tokens[i+1]=="it"),len(tokens))
    return " ".join(recipe_compound(w) or w for w in tokens[:end] if w not in RECIPE_CHAT_FILLERS)[:110].strip()
# Resolve the dish separately from variant qualifiers. A vegetarian result
# must never satisfy an explicit meat request, and vice versa.
MEAT_TERMS={"vlees","gehakt","rundergehakt","rundvlees","varkensvlees","pancetta","spek","bacon","beef","pork","meat","kip","chicken","bolognese"}
VEG_TERMS={"vegetarisch","vegetarische","vegetarian","vleesvrij","vleesvrije"}
VEGAN_TERMS={"vegan","veganistisch","veganistische","plantaardig","plantaardige"}
VARIANT_FILLERS=MEAT_TERMS|VEG_TERMS|VEGAN_TERMS|{"gewone","normale","klassieke","traditionele","met","zonder","niet"}
def recipe_variant(query):
    q=words(query)
    if any(w in VEGAN_TERMS for w in q):return "vegan"
    if "zonder" in q and any(w in MEAT_TERMS for w in q):return "vegetarisch"
    if "niet" in q and any(w in VEG_TERMS for w in q):return "vlees"
    if any(w in MEAT_TERMS for w in q):return "vlees"
    if any(w in VEG_TERMS for w in q):return "vegetarisch"
    return ""
def recipe_variant_matches(requested,title,ingredients):
    tokens=set(words(" ".join(ingredients)));n=set(words(title))
    meat=any(w in MEAT_TERMS-{"bolognese"} or w.endswith("gehakt") for w in tokens)
    if n & (VEG_TERMS|VEGAN_TERMS):meat=False
    actual="vlees" if meat else "vegan" if n&VEGAN_TERMS else "vegetarisch" if n&VEG_TERMS else ""
    return actual if not requested or actual==requested or requested=="vegetarisch" and actual=="vegan" else None
def recipe_page(host,pageid,deadline):
    # TextExtracts multi-page results can omit or truncate non-lead sections.
    # An individual bounded full extraction returns the real complete recipe.
    data=wiki(host,{"action":"query","prop":"extracts","pageids":str(pageid),"explaintext":"1"},deadline)
    page=data.get("query",{}).get("pages",{}).get(str(pageid),{})
    raw=page.get("extract","")
    return page if 0<len(raw)<=18000 and not raw.rstrip().endswith(("…","...")) else {}
# Source-bound recipe photo: no model-supplied URL.
RECIPE_IMAGE_LICENSES={**{f"CC BY {v}":f"https://creativecommons.org/licenses/by/{v}/" for v in ("2.0","3.0","4.0")},**{f"CC BY-SA {v}":f"https://creativecommons.org/licenses/by-sa/{v}/" for v in ("2.0","3.0","4.0")},"CC0 1.0":"https://creativecommons.org/publicdomain/zero/1.0/","Public domain":"https://creativecommons.org/publicdomain/mark/1.0/"}
def verified_commons_photo(page,subject,variant,deadline,existing=None):
    try:
        name=page.get("pageimage","")
        if not isinstance(name,str) or not re.fullmatch(r"[^/\\?#|<>]{1,180}\.(?:jpg|jpeg|png)",name,re.I) or deadline-time.monotonic()<.8:return None
        fn="File:"+name.replace(" ","_")
        endpoint="https://commons.wikimedia.org/w/api.php?"+urllib.parse.urlencode({"action":"query","format":"json","titles":fn,"prop":"imageinfo","iiprop":"url|size|mime|extmetadata","iiextmetadatafilter":"Artist|LicenseShortName|LicenseUrl|ImageDescription","iiextmetadatalanguage":"en"})
        data=json.loads(get(endpoint,100_000,min(3.,deadline-time.monotonic()),WIKI_UA)) if existing is None else {"query":{"pages":{"exact":existing}}};pages=list(data.get("query",{}).get("pages",{}).values())
        if len(pages)!=1 or pages[0].get("title","").replace(" ","_")!=fn:return None
        info=pages[0].get("imageinfo",[])
        if len(info)!=1:return None
        i=info[0];meta=i.get("extmetadata",{});clean=lambda v:html.unescape(re.sub(r"<[^>]*>"," ",str(meta.get(v,{}).get("value","")))).strip()
        license=clean("LicenseShortName");license_url=RECIPE_IMAGE_LICENSES.get(license)
        if not license_url:return None
        if license!="Public domain" and clean("LicenseUrl").replace("http://","https://").rstrip("/")!=license_url.rstrip("/"):return None
        creator=" ".join(clean("Artist").split());alt=" ".join(page["title"].split("/",1)[-1].split(":",1)[-1].split())
        if not creator or len(creator)>120 or not alt or len(alt)>120 or any(c in "|\r\n" or ord(c)<32 for c in creator+alt):return None
        evidence=set(words(name+" "+clean("ImageDescription")))
        required=[w for w in words(subject) if len(w)>=3 and w not in SEARCH_FILLERS]
        if not required or not all(any(close_word(w,v) for v in evidence) for w in required):return None
        if variant=="vlees" and not evidence&MEAT_TERMS:return None
        if variant=="vegetarisch" and (not evidence&VEG_TERMS or evidence&MEAT_TERMS):return None
        if variant=="vegan" and (not evidence&VEGAN_TERMS or evidence&MEAT_TERMS):return None
        if variant=="" and evidence&(VEG_TERMS|VEGAN_TERMS|MEAT_TERMS):return None
        url=i.get("url","");src=i.get("descriptionurl","");u=urllib.parse.urlsplit(url);d=urllib.parse.urlsplit(src)
        # Commons imageinfo now appends this exact public analytics tuple.
        # Remove only these known values; reject any other query parameters.
        if u.query and sorted(urllib.parse.parse_qsl(u.query,keep_blank_values=True))==sorted([("utm_source","commons.wikimedia.org"),("utm_campaign","imageinfo"),("utm_content","original")]):
            u=u._replace(query="");url=urllib.parse.urlunsplit(u)
        if u.scheme!="https" or u.netloc!="upload.wikimedia.org" or u.query or u.fragment or not re.fullmatch(r"/wikipedia/commons/[a-f0-9]/[a-f0-9]{2}/[^/]+\.(?:jpg|jpeg|png)",u.path,re.I):return None
        if d.scheme!="https" or d.netloc!="commons.wikimedia.org" or d.query or d.fragment or urllib.parse.unquote(d.path)!="/wiki/"+fn or urllib.parse.unquote(u.path.rsplit("/",1)[-1])!=fn[5:]:return None
        if i.get("mime") not in ("image/jpeg","image/png") or not 1<=i.get("size",0)<=3_000_000:return None
        width,height=i.get("width",0),i.get("height",0)
        if not isinstance(width,int) or not isinstance(height,int) or min(width,height)<100 or width*height>12_000_000:return None
        scale=min(470/width,210/height,0.75);w,h=round(width*scale),round(height*scale)
        if min(w,h)<50:return None
        return {"fileUrl":url,"sourcePage":src,"creator":creator,"license":license,"licenseUrl":license_url,"width":w,"height":h,"alt":alt}
    except Exception:return None
def exact_commons_alternative(subject,variant,deadline):
    # Source-bound fallback: only exact subject-title files, not unrelated
    # search hits (people, advertisements, other recipes, etc.). Keep a
    # single bounded Wikimedia request and the same strict license/creator.
    if deadline-time.monotonic()<.8:return None
    try:
        # Query exact filename variants in one call. Commons title-search
        # rankings often return unrelated photos of persons and shops.
        titles="|".join("File:"+subject+ext for ext in (".jpg",".JPG",".jpeg",".png"))
        params={"action":"query","format":"json","titles":titles,"prop":"imageinfo","iiprop":"url|size|mime|extmetadata","iiextmetadatafilter":"Artist|LicenseShortName|LicenseUrl|ImageDescription","iiextmetadatalanguage":"en"}
        data=json.loads(get("https://commons.wikimedia.org/w/api.php?"+urllib.parse.urlencode(params),300_000,min(3.,deadline-time.monotonic()),WIKI_UA))
        pages=list(data.get("query",{}).get("pages",{}).values())
        for entry in pages[:8]:
            name=entry.get("title","").removeprefix("File:")
            stem=re.sub(r"\.(?:jpg|jpeg|png)$","",name,flags=re.I)
            if stem==name or words(stem)!=words(subject):continue
            media=verified_commons_photo({"title":subject,"pageimage":name},subject,variant,deadline,existing=entry)
            if media:return media
    except Exception:pass
    return None

def public_memo_photo(subject,source_url,variant,deadline):
    # The caller binds the short public subject to an actual research capture.
    # We never request the passed arbitrary source URL or send private memo text.
    if not safe_query(subject) or not re.fullmatch(r"[\wÀ-ÿ -]{2,100}",subject,re.UNICODE) or len(words(subject))>8:return None
    if variant not in (None,"","vlees","vegetarisch","vegan"):return None
    src=urllib.parse.urlsplit(str(source_url))
    if src.scheme!="https" or not src.hostname or src.username or src.password or src.query or src.fragment:return None
    direct=src.hostname in WIKI_HOSTS and src.path.startswith("/wiki/")
    attempts=[(src.hostname,urllib.parse.unquote(src.path[6:]).replace("_"," "),True)] if direct else []
    # Same exact confirmed public subject, never a keyword image search or
    # unrelated free image. The Commons actual variant check still applies.
    attempts.extend((host,subject,False) for host in ("nl.wikipedia.org","en.wikipedia.org") if not direct or host!=src.hostname)
    alternative_checked=False
    for host,title,from_source in attempts:
        if deadline-time.monotonic()<(.8 if from_source else (1.0 if alternative_checked else 3.2)):break
        try:
            if len(title)>180 or any(ord(c)<32 for c in title):continue
            data=wiki(host,{"action":"query","prop":"pageimages","titles":title,"piprop":"name","pilicense":"free","redirects":"1"},deadline)
            pages=list(data.get("query",{}).get("pages",{}).values())
            if len(pages)!=1:continue
            page=pages[0];actual=page.get("title","")
            if page.get("missing") is not None or not page.get("pageimage"):continue
            # Only exact normalized public topic/title or the already-selected
            # recipe source. No loose search-result ranking, unknown subjects,
            # or redirects to another entity.
            evidence_subject=subject
            if from_source:
                if words(actual)!=words(title) or not relevant(actual,subject):continue
            elif words(actual)!=words(subject):
                # A singular/plural or renamed exact article can be a verified
                # Wikipedia redirect. Require one literal from→to mapping;
                # no search ranking or guessed image subject.
                redirects=data.get("query",{}).get("redirects",[])
                if len(redirects)!=1 or words(redirects[0].get("from",""))!=words(subject) or words(redirects[0].get("to",""))!=words(actual):continue
                if not safe_query(actual) or len(words(actual))>8:continue
                evidence_subject=actual
            media=verified_commons_photo(page,evidence_subject,variant,deadline)
            if media:
                if variant is None:media["alt"]="Illustratie: "+subject
                return media
        except Exception:pass
        if from_source:
            alternative_checked=True
            media=exact_commons_alternative(subject,variant,deadline)
            if media:
                if variant is None:media["alt"]="Illustratie: "+subject
                return media
    media=None if alternative_checked else exact_commons_alternative(subject,variant,deadline)
    if media and variant is None:media["alt"]="Illustratie: "+subject
    return media

def recipe_unsafe_heated_fat(steps):
    # Reject explicitly unsafe directions that tell the reader to heat oil or
    # fat until it smokes. Not smoking-food recipes or a warning not to smoke.
    for step in steps:
        value=" ".join(words(step))
        if re.search(r"\b(?:niet|geen|not|never|avoid|voorkom)\b.{0,45}\b(?:rook|roken|smok\w*)\b",value):continue
        if re.search(r"\b(?:olie|vet|oil|fat|frituurvet)\b",value) and re.search(r"\b(?:tot(?:dat)?|until|wanneer|zodra)\b.{0,70}\b(?:rook|roken|rookt|smok\w*)\b",value):return True
    return False

def recipe_source(query,deadline):
    subject=recipe_subject(query)
    if not subject:return None
    requested=recipe_variant(subject)
    base=" ".join(w for w in words(subject) if w not in VARIANT_FILLERS).strip() if requested else subject
    if not base:return None
    for host in ("nl.wikibooks.org","en.wikibooks.org"):
        if deadline-time.monotonic()<1:break
        try:
            candidates=wiki_candidates(host,base,deadline,True)
            complete=[]
            # Explicitly named variant titles come first. Do not fetch a batch
            # of truncated multi-page extracts or accept an incompatible dish.
            candidates.sort(key=lambda c:(0 if requested=="vlees" and set(words(c["title"]))&MEAT_TERMS or requested in ("vegetarisch","vegan") and set(words(c["title"]))&(VEG_TERMS|VEGAN_TERMS) else 1))
            for c in candidates:
                if deadline-time.monotonic()<.5:break
                p=recipe_page(host,c["pageid"],deadline)
                raw=p.get("extract","");parts=recipe_parts(raw)
                if not parts or recipe_unsafe_heated_fat(parts[1]):continue
                variant=recipe_variant_matches(requested,p["title"],parts[0])
                if variant is None:continue
                complete.append((parts[2],p,parts,variant))
                if requested:break
            if not complete:continue
            # Prefer a complete explicit preparation section for generic
            # recipes; for a requested variant preserve the source match.
            _,page,(ingredients,steps,_),variant=max(complete,key=lambda x:x[0]);title=page["title"].split("/",1)[-1].split(":",1)[-1]
            link="https://"+host+"/wiki/"+urllib.parse.quote(page["title"].replace(" ","_"),safe="/:")
            combined="Ingrediënten: "+"; ".join(ingredients)+". Bereiding: "+" ".join(steps)
            answer="Ik vond "+title+" bij Wikibooks Kookboek. "+combined
            # Direct Dutch readback only when the complete bounded source fits;
            # longer/English recipes go to the existing local source analysis.
            if host.startswith("nl."):
                if len(answer)<=1180:spoken=answer
                else:
                    # No model timeout for a complete long Dutch recipe. Keep
                    # the complete source data; only spoken feedback is short.
                    meat_line=next((x for x in ingredients if not x.endswith(":") and any(w in MEAT_TERMS-{"bolognese"} or w.endswith("gehakt") for w in words(x))),"")
                    oven_line=next((x for x in reversed(steps) if "°C" in x or "graden" in x.lower() or "oven" in x.lower()),"")
                    spoken="Ik vond een volledig recept voor "+title+" bij Wikibooks Kookboek."+(" Bij de ingrediënten staat "+meat_line+"." if meat_line else "")+(" De bron geeft als bereidingsstap: "+oven_line+"." if oven_line else "")+" Alle ingrediënten en bereidingsstappen komen uit het kookboek."
                    spoken=spoken[:1180]
            else:spoken=None
            return {"beschikbaar":True,"bron":"Wikibooks Kookboek (openbare receptbron, CC BY-SA)","bron_type":"recept","recept_onderwerp":base,"recept_variant":variant,"opgehaald":now().isoformat(),"recept_spraak":spoken,"items":[{"titel":title,"bron":host,"url":link,"licentie":"CC BY-SA","broninhoud":combined[:4300],"ingrediënten":ingredients,"bereiding":steps}],"beperking":"De ingrediënten en stappen komen uit het genoemde recept. Voeg geen ontbrekende hoeveelheden, oventijden of temperaturen toe."}
        except Exception:continue
    return None
def stable_fact_query(q):return not any(w in words(q) for w in ("nieuws","laatste","actueel","vandaag","morgen","nu","live","openingstijden","prijs","prijzen","kosten","beschikbaar","weer","vertrektijd","dienstregeling","vacature","vacatures","uitslag","koers","recept","recipe","tickets"))
def encyclopedia(query,deadline):
    if not stable_fact_query(query):return None
    # Only use a relevant public encyclopedia as background, never represent
    # it as live news, schedules, prices or a full web-search replacement.
    subject=" ".join(w for w in words(query) if w not in SEARCH_FILLERS and w not in {"wat","is","zijn","wie","waar","waarom","welke","betekent","vertel","over"})[:140]
    if not subject:return None
    for host in ("nl.wikipedia.org","en.wikipedia.org"):
        if deadline-time.monotonic()<1:break
        try:
            rows=wiki_candidates(host,subject,deadline);pages=wiki_extracts(host,rows,deadline);items=[]
            for p in pages:
                extract=p.get("extract","")
                if not extract.strip():continue
                title=p["title"];items.append({"titel":title,"bron":host,"url":"https://"+host+"/wiki/"+urllib.parse.quote(title.replace(" ","_"),safe=":"),"broninhoud":text(extract,1800)})
            if items:return {"beschikbaar":True,"bron":"Wikipedia; openbare achtergrondinformatie","bron_type":"encyclopedie","opgehaald":now().isoformat(),"items":items,"beperking":"De gewone webzoekdienst antwoordde niet; deze encyclopedische achtergrondinformatie is geen actuele live bevestiging."}
        except Exception:continue
    return None
def research_query(query):
    # Separate a trailing dashboard/document action from the search itself.
    # Require explicit action language: a title containing "notitie" alone is
    # not a reason to truncate the public subject. Preserve dates/times, names,
    # destinations, punctuation and qualifiers in the remaining query.
    action=re.compile(r"\s+(?:en|dan)\s+(?:(?:maak|maken|zet|zetten|schrijf|schrijven|bewaar|bewaren|hang|ophangen|sla|opslaan)\s+(?:(?:daar(?:van)?|hier(?:van)?|dit|dat)\s+)?(?:een\s+)?(?:memo(?:[’']?s)?|notitie|document|briefje|post[- ]?it)\b|(?:daar(?:van)?|hier(?:van)?)\s+(?:een\s+)?(?:memo(?:[’']?s)?|notitie|document|briefje|post[- ]?it)\b.*?\b(?:maak|maken|schrijf|schrijven|zet|zetten|bewaar|bewaren|ophangen|opslaan)\b)",re.I)
    match=action.search(query)
    if match:query=query[:match.start()]
    query=re.sub(r"^\s*(?:h[eé]y?|hoi|hallo)\s+sam[,:]?\s*","",query,flags=re.I)
    query=re.sub(r"^\s*(?:zou|kun|kan|wil|wilt|kunt)\s+(?:jij|je|u)\s+(?:(?:even|alsjeblieft|graag)\s+)*(?:(?:op\s+internet|online)\s+)?","",query,flags=re.I)
    query=re.sub(r"^\s*(?:zoek|zoek\s+op|vind|onderzoek)\s+(?:(?:even|graag|voor\s+mij|op\s+internet|online)\s+)*","",query,flags=re.I)
    query=re.sub(r"\s+(?:(?:willen|kunnen)\s+)?(?:opzoeken|uitzoeken|zoeken|vinden|op)[?.,!]*\s*$","",query,flags=re.I)
    return query.strip(" ,")
# Scout: one explicitly requested public search and a bounded selection of
# source pages. Search snippets and actual inspected text remain distinct.
SCOUT_PRIMARY={"rijksoverheid.nl","overheid.nl","cbs.nl","knmi.nl","rivm.nl","nasa.gov","noaa.gov","esa.int","europa.eu","who.int","un.org","ns.nl"}
SCOUT_SOCIAL={"reddit.com","quora.com","facebook.com","instagram.com","tiktok.com","x.com","twitter.com"}
SCOUT_SUFFIX={"co.uk","org.uk","ac.uk","gov.uk","com.au","net.au","org.au","co.nz","co.jp","com.br"}
SCOUT_NOISE={"wat","wie","waar","waarom","welke","wanneer","hoe","hoeveel","over","met","naar","voor","kan","kun","zijn","wordt","heb","heeft","meer","informatie","zoek","uit","online","internet","ervaring","ervaringen","reviews","review","meningen","mening","gebruikers"}
def scout_domain(link):
    host=(urllib.parse.urlsplit(link).hostname or "").lower().rstrip(".");parts=host.split(".")
    suffix=".".join(parts[-2:]);return ".".join(parts[-3:]) if suffix in SCOUT_SUFFIX and len(parts)>2 else suffix
def scout_type(link):
    host=(urllib.parse.urlsplit(link).hostname or "").lower().rstrip(".");domain=scout_domain(link)
    if domain in SCOUT_SOCIAL:return "ervaringsbericht"
    if any(host==x or host.endswith("."+x) for x in SCOUT_PRIMARY) or host.endswith((".gov",".gov.uk",".gc.ca")):return "primaire_bron"
    return "publicatie"
def scout_candidates(results,query,check,local_review=None,sustained=False):
    terms={w for w in words(query) if len(w)>=3 and w not in SEARCH_FILLERS and w not in SCOUT_NOISE}
    experience=bool(set(words(query))&{"ervaring","ervaringen","review","reviews","reddit","mening","meningen","gebruikers","praktijkervaring","forum"})
    rows=[]
    for position,r in enumerate(results[:20]):
        if not isinstance(r,dict):continue
        raw=r.get("url") or r.get("href");title=text(r.get("title"),180);snippet=text(r.get("body"),360)
        if not isinstance(raw,str) or not title:continue
        try:
            # Never follow query-bearing result links: avoid trackers and action
            # parameters. Public article paths and fragments are safe to inspect.
            u=urllib.parse.urlsplit(raw);link=check(urllib.parse.urlunsplit((u.scheme,u.netloc,u.path,"","")),initial=True).geturl()
        except Exception:continue
        # Query-bearing result URLs are not automatically equivalent to the
        # path-only page (e.g. parameterized news/search endpoints); omit them.
        if u.query and any(not re.match(r"^(?:utm_[a-z_]+|gclid|fbclid)$",k,re.I) for k,_ in urllib.parse.parse_qsl(u.query,keep_blank_values=True)):continue
        kind=scout_type(link)
        if kind=="ervaringsbericht" and not experience:continue
        domain=scout_domain(link);available=set(words(title+" "+snippet));matches=len(terms&available)
        if terms and matches==0:continue
        if local_review and not all(w in available for w in words(local_review.get("plaats",""))):continue
        date=text(r.get("date"),40) or None
        rank=(matches/max(1,len(terms)),kind=="primaire_bron",-position)
        rows.append((rank,domain,{"titel":title,"bron":text(urllib.parse.urlsplit(link).hostname,100),"url":link,"datum":date,"samenvatting_zoekresultaat":snippet,"bronstatus":"zoekfragment","brontype":kind}))
    rows.sort(key=lambda x:x[0],reverse=True);out=[];domains={};signatures=[]
    if sustained:
        # Distinct park pages can share a provider and syndicated/overlapping
        # reports can have useful differences. Only canonical URL duplicates
        # are safely recognizable at discovery; diversify before filling.
        first=[];rest=[];seen_urls=set();seen_domains=set()
        for _,domain,row in rows:
            if row["url"] in seen_urls:continue
            seen_urls.add(row["url"])
            (rest if domain in seen_domains else first).append(row)
            seen_domains.add(domain)
        return (first+rest)[:10]
    for _,domain,row in rows:
        signature=set(words(row["titel"]+" "+row["samenvatting_zoekresultaat"]))
        if domains.get(domain,0)>=(2 if local_review else 1) or any(len(signature&old)/max(1,len(signature|old))>.76 for old in signatures):continue
        domains[domain]=domains.get(domain,0)+1;signatures.append(signature);out.append(row)
        if len(out)==10:break
    return out

def local_review_rows(raw,scope):
    # Read only public aggregate ratings attached to a schema.org business,
    # after normal robots/paywall checks. Never extract individual reviews.
    if not isinstance(scope,dict) or set(scope)!={"plaats","categorie"}:return []
    place=scope.get("plaats");category=scope.get("categorie")
    if not isinstance(place,str) or not safe_query(place) or category not in ("HairSalon","Restaurant","Dentist","AutoRepair"):return []
    accepted={category}|({"BarberShop"} if category=="HairSalon" else set())
    rows=[];seen=set()
    def visit(o,level=0):
        if level>5 or len(rows)>=5:return
        if isinstance(o,list):
            for v in o[:30]:visit(v,level+1)
        elif isinstance(o,dict):
            typ=o.get("@type",[]);typ=[typ] if isinstance(typ,str) else typ
            if isinstance(typ,list) and any(str(t).rsplit("/",1)[-1] in accepted for t in typ):
                name=text(o.get("name"),100);address=o.get("address");rating=o.get("aggregateRating")
                if isinstance(address,dict) and isinstance(rating,dict) and words(address.get("addressLocality",""))==words(place) and name and not any(c in name for c in ("<",">","@")):
                    try:
                        score=float(str(rating.get("ratingValue")).replace(",","."));scale=float(rating.get("bestRating",5));count=float(rating.get("reviewCount",rating.get("ratingCount",0)));worst=float(rating.get("worstRating",1))
                        key=" ".join(words(name))
                        if scale==5 and worst in (0,1) and 1<=score<=5 and count.is_integer() and 1<=count<=1_000_000 and key not in seen:
                            seen.add(key);rows.append({"naam":name,"plaats":place,"score":score,"schaal":5,"aantal":int(count)})
                    except (TypeError,ValueError,OverflowError):pass
            for key in ("@graph","mainEntity","itemListElement","item"):
                if key in o:visit(o[key],level+1)
    for match in re.finditer(r'<script\b[^>]*\btype\s*=\s*["\']application/ld\+json["\'][^>]*>(.*?)</script\s*>',raw,re.I|re.S):
        if len(match.group(1))>100_000:continue
        try:visit(json.loads(match.group(1)))
        except (ValueError,TypeError):continue
        if len(rows)>=5:break
    return rows

def structured_recipe(raw,subject,source_url):
    # Only complete, coherent schema.org Recipe objects on the actually
    # accessible page. Never join ingredients from one recipe to another.
    import html
    candidates=[]
    def clean(value,limit):
        if not isinstance(value,str):return None
        value=html.unescape(value)
        if re.search(r"<[^>]*>|https?://|[\x00-\x08]",value):return None
        value=" ".join(value.split())
        return value if 2<=len(value)<=limit else None
    def steps(value,depth=0):
        if depth>4:return None
        if isinstance(value,str):
            v=clean(value,350);return [v] if v else None
        if isinstance(value,list):
            if not 1<=len(value)<=24:return None
            out=[]
            for x in value:
                item=steps(x,depth+1)
                if not item:return None
                out.extend(item)
            return out if len(out)<=24 else None
        if not isinstance(value,dict):return None
        kind=value.get("@type")
        if kind in ("HowToStep","https://schema.org/HowToStep"):return steps(value.get("text"),depth+1)
        if kind in ("HowToSection","https://schema.org/HowToSection"):return steps(value.get("itemListElement"),depth+1)
        return None
    def visit(value,depth=0):
        if depth>5 or len(candidates)>4:return
        if isinstance(value,list):
            for item in value[:60]:visit(item,depth+1)
        elif isinstance(value,dict):
            kind=value.get("@type",[]);kind=[kind] if isinstance(kind,str) else kind
            if isinstance(kind,list) and any(t in ("Recipe","https://schema.org/Recipe") for t in kind):
                name=clean(value.get("name"),140);ingredients=value.get("recipeIngredient");instructions=steps(value.get("recipeInstructions"))
                if not name or not isinstance(ingredients,list) or not 2<=len(ingredients)<=30 or not instructions or not 2<=len(instructions)<=24:return
                ingredients=[clean(i,180) for i in ingredients]
                if any(i is None for i in ingredients) or sum(map(len,ingredients))+sum(map(len,instructions))>5000 or recipe_unsafe_heated_fat(instructions):return
                # Explicit ingredient amounts and multiple real steps; no
                # teaser or abstract without the factual recipe.
                if not any(re.search(r"\d|[¼½¾⅓⅔]",i) for i in ingredients):return
                requested=recipe_variant(subject);base=[w for w in words(subject) if len(w)>=3 and w not in VARIANT_FILLERS and w not in SEARCH_FILLERS]
                if not base or not all(w in words(name) for w in base):return
                variant=recipe_variant_matches(requested,name,ingredients)
                if variant is None:return
                if value.get("isAccessibleForFree") in (False,"false"):return
                packet={"titel":name,"bron":urllib.parse.urlsplit(source_url).hostname,"url":source_url,"ingrediënten":ingredients,"bronstappen":instructions,"recept_variant":variant}
                if packet not in candidates:candidates.append(packet)
            for key in ("@graph","mainEntity"):
                if key in value:visit(value[key],depth+1)
    for match in re.finditer(r'<script\b[^>]*\btype\s*=\s*["\']application/ld\+json["\'][^>]*>(.*?)</script\s*>',raw,re.I|re.S):
        if len(match.group(1))>150_000:continue
        try:visit(json.loads(match.group(1)))
        except (ValueError,TypeError):continue
    return candidates[0] if len(candidates)==1 else None

def scout_page(url,deadline,fetch=None,local_review=None,recipe_subject=None,inventory=False,matrix_candidates=None):
    """Never bypass site robots, redirects, logins, paywalls, or private DNS."""
    import public_form as f
    import urllib.robotparser
    from html.parser import HTMLParser
    fetch=fetch or f.fetch_page
    p=f.check_url(url,initial=True)
    _,robots=fetch("https://"+p.netloc+"/robots.txt",p.netloc,deadline=deadline,robots=True)
    robot=urllib.robotparser.RobotFileParser();robot.parse(robots.splitlines())
    if inventory and not robots.strip():return None
    if not robots.strip():matrix_candidates=None
    if robots.strip() and not robot.can_fetch("FocusPublicLookup",url):return None
    if deadline-time.monotonic()<.2:return None
    # Follow only safe same-origin redirects whose new public path is also
    # permitted by the same robots rules. No alternate paywall or login path.
    final,raw=fetch(url,p.netloc,deadline=deadline,redirects=True,redirect_check=lambda target:robot.can_fetch("FocusPublicLookup",target),maximum=1_200_000,timeout_limit=7)
    if (inventory or matrix_candidates) and (final.rstrip("/")!=url.rstrip("/") or re.search(r"[\"'](?:tdm-reservation|tdm:reservation)[\"']\s*:\s*(?:1|true|[\"']1[\"'])|<meta[^>]+(?:noai|no-?ml|no-?tdm|nosnippet|no-?archive)",raw,re.I)):return None
    if re.search(r""""isAccessibleForFree"\s*:\s*(?:false|"false")|class=["'][^"']*\b(?:paywall|subscription-wall|captcha-container)\b""",raw,re.I):return None
    class Reader(HTMLParser):
        def __init__(self):super().__init__(convert_charrefs=True);self.stack=[];self.lines=[];self.main=[];self.part=[];self.date=None;self.blocked=False;self.page_title="";self.title_parts=[];self.headings=[];self.site_name="";self.link=None;self.links=[]
        def handle_starttag(self,tag,attrs):
            a=dict(attrs);hidden=tag in {"script","style","nav","footer","aside","header","form","noscript","svg","iframe","button","input","template"} or "hidden" in a or a.get("aria-hidden")=="true" or bool(re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style") or "",re.I))
            if tag=="meta" and a.get("property")=="og:site_name" and not self.site_name:self.site_name=text(a.get("content"),100) or ""
            if tag=="title":self.title_parts=[]
            if tag=="a" and not hidden and not (self.stack and self.stack[-1][1]) and any(t in {"main","article"} for t,_ in self.stack):self.link=(a.get("href",""),[])
            if tag=="meta" and (a.get("property") in {"article:published_time","article:modified_time"} or a.get("name") in {"date","pubdate","publication_date"}) and a.get("content") and not self.date:self.date=text(a["content"],40)
            if tag not in {"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}:self.stack.append((tag,hidden or bool(self.stack and self.stack[-1][1])))
            if tag in {"p","h1","h2","h3","li"}:self.part=[]
        def handle_endtag(self,tag):
            if tag=="title" and not self.page_title:self.page_title=text(" ".join(self.title_parts),180) or ""
            if tag=="a" and self.link:
                href,parts=self.link;self.link=None
                anchor=text(" ".join(parts),100)
                if anchor and len(anchor)>=5 and len(self.links)<(160 if inventory else 48):self.links.append((href,anchor))
            if tag in {"p","h1","h2","h3","li"} and self.stack and not self.stack[-1][1]:
                line=text(" ".join(self.part),480)
                if tag=="h1" and 3<=len(line)<=180 and len(self.headings)<4:self.headings.append(line)
                if len(line)>=40:
                    if len(self.lines)<36:self.lines.append(line)
                    if any(t in {"main","article"} for t,_ in self.stack) and len(self.main)<36:self.main.append(line)
                self.part=[]
            for i in range(len(self.stack)-1,-1,-1):
                if self.stack[i][0]==tag:self.stack=self.stack[:i];break
        def handle_data(self,data):
            if self.stack and self.stack[-1][0]=="title":self.title_parts.append(data)
            if self.link and self.stack and not self.stack[-1][1]:self.link[1].append(data)
            if self.stack and not self.stack[-1][1] and any(t in {"p","h1","h2","h3","li"} for t,_ in self.stack):self.part.append(data)
    reader=Reader();reader.feed(raw);lines=list(dict.fromkeys(reader.lines));body=" ".join(lines)
    main=" ".join(dict.fromkeys(reader.main))
    # Keep actual content rather than navigation/promotional paragraphs at
    # the top of a heavy document. Paywall checks still cover the whole page.
    blocked=r"verify (?:that )?you are human|access denied|enable javascript to continue|sign in to continue reading|subscribe to continue reading|log in om verder te lezen|abonneer.*verder te lezen"
    if re.search(blocked,body[:2200],re.I) or re.search(blocked,main[:2200],re.I):return None
    if len(main)>=180:body=main
    if recipe_subject:
        packet=structured_recipe(raw,recipe_subject,final)
        if packet:return {"bronstatus":"gelezen","geraadpleegd":now().isoformat(),"recipe_evidence":packet}
    if len(body)<180 and not inventory and not matrix_candidates:return None
    # Bounded source extract, not the whole article. The local model must
    # summarize factual evidence, not repeat passage text or instructions.
    # Actual page identity, never inferred from search snippets. The fetch
    # already validates same-origin redirects; fail closed if identity differs.
    try:
        actual=f.check_url(final,initial=True)
        if actual.scheme!="https" or actual.hostname!=p.hostname or actual.port!=p.port:return None
    except Exception:return None
    related=[];seen_links=set()
    for href,anchor in reader.links:
        try:
            u=f.check_url(urllib.parse.urljoin(final,href),initial=True)
            if u.scheme!="https" or u.hostname!=actual.hostname or u.port!=actual.port or u.query or u.fragment or u.geturl()==actual.geturl() or u.geturl() in seen_links:continue
            if re.search(r"(?:^|[/_-])(?:login|account|checkout|cart|basket|booking|book|reserveren|payment|contact|privacy|cookies|terms|inloggen)(?:$|[/_-])",u.path,re.I):continue
            if robots.strip() and not robot.can_fetch("FocusPublicLookup",u.geturl()):continue
            seen_links.add(u.geturl());related.append({"url":u.geturl(),"title":anchor})
            if len(related)>=(100 if inventory else 12):break
        except Exception:continue
    identity={"title":reader.page_title,"headings":reader.headings,"site_name":reader.site_name,"host":actual.hostname}
    if inventory:
        return {"page_identity":identity,"inventory":catalogue_inventory(raw,related,actual.geturl(),identity)}
    matrix=comparison_observations(raw,matrix_candidates) if matrix_candidates else []
    return {"broninhoud":body[:2400],"bronstatus":"gelezen","geraadpleegd":now().isoformat(),"page_identity":identity,"related_links":related,**({"comparison_observations":matrix} if matrix else {}),**({"datum":reader.date} if reader.date else {}),**({"review_candidates":local_review_rows(raw,local_review)} if local_review else {})}

def comparison_observations(raw,candidates):
    """Generic numeric comparison rows. Visible source structure only; exact
    candidate names and numeric cells, section provenance, no prose retention,
    ranking or inferred metric semantics. A list's value order is preserved."""
    from html.parser import HTMLParser
    import unicodedata
    if not isinstance(candidates,list) or not 2<=len(candidates)<=80:return []
    def key(s):return " ".join(re.findall(r"[^\W_]+","".join(c for c in unicodedata.normalize("NFKD",str(s).lower()) if not unicodedata.combining(c)),re.UNICODE))
    known=[(str(c.get("name","")),key(c.get("name",""))) for c in candidates if isinstance(c,dict) and len(key(c.get("name","")))>=4]
    def exact_name(s):
        w=" "+key(s)+" ";found=[]
        for n,k in known:
            alias=re.sub(r"^(?:de|het|the|le|la) ","",k)
            if " "+k+" " in w or (alias!=k and len(alias)>=5 and " "+alias+" " in w):found.append(n)
        return found[0] if len(found)==1 else None
    def clean(s,maxlen=120):return " ".join(str(s).replace("\u200b","").split())[:maxlen]
    numeric=re.compile(r"(?<![\w.,])\d{1,5}(?:[.,]\d{1,3})?(?:\s*/\s*\d{1,3}(?:[.,]\d{1,3})?|\s*%|\s+[A-Za-zÀ-ÿ]{2,22}(?=\s|$|[,.:;)]))?",re.I)
    def values(s):return [clean(m.group(),38) for m in numeric.finditer(s)][:10]
    class Rows(HTMLParser):
        def __init__(self):super().__init__(convert_charrefs=True);self.stack=[];self.heading=None;self.section="";self.li=None;self.table=None;self.row=None;self.cell=None;self.groups=[];self.years={}
        def handle_starttag(self,t,attrs):
            a=dict(attrs);hidden=t in {"nav","footer","aside","header","script","style","form","template","noscript","svg","iframe","button","input"} or "hidden" in a or a.get("aria-hidden")=="true" or bool(re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style") or "",re.I));hidden=hidden or bool(self.stack and self.stack[-1][1])
            if t not in {"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}:self.stack.append((t,hidden))
            if hidden:return
            if t in {"h1","h2","h3","h4"}:self.heading=(t,[])
            if t=="li":self.li=[]
            if t=="table":self.table=[]
            if t=="tr" and self.table is not None:self.row=[]
            if t in {"th","td"} and self.row is not None:self.cell=[]
        def handle_data(self,d):
            if self.stack and self.stack[-1][1]:return
            if self.heading:self.heading[1].append(d)
            if self.li is not None:self.li.append(d)
            if self.cell is not None:self.cell.append(d)
            if self.section and re.search(r"\b(?:gecontroleerd|bijgewerkt|checked|updated|verified|last reviewed)\b",d,re.I):
                yrs=re.findall(r"\b20[0-9]{2}\b",d);self.years.setdefault(self.section,set()).update(yrs)
        def handle_endtag(self,t):
            if self.heading and t==self.heading[0]:self.section=clean(" ".join(self.heading[1]));self.heading=None
            if t=="li" and self.li is not None:
                value=clean(" ".join(self.li),480);self.li=None
                name=exact_name(value);nums=values(value);labels=[clean(x,40) for x in re.findall(r"\d(?:[.,]\d+)?(?:\s*/\s*\d+(?:[.,]\d+)?)?\s*\(([^()]{2,40})\)",value) if re.fullmatch(r"[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .&-]{1,39}",x)]
                if name and nums and self.section and len(self.groups)<240:self.groups.append({"name":name,"section":self.section,"kind":"list","fields":[{"label":self.section,"values":nums}],"method_labels":labels})
            if t in {"th","td"} and self.cell is not None:self.row.append(clean(" ".join(self.cell),180));self.cell=None
            if t=="tr" and self.row is not None:self.table.append(self.row);self.row=None
            if t=="table" and self.table is not None:
                tab=self.table;self.table=None
                if len(tab)>=3 and self.section and 2<=len(tab[0])<=16 and not exact_name(tab[0][0]):
                    for row in tab[1:]:
                        if len(row)!=len(tab[0]):continue
                        name=exact_name(row[0]);fields=[]
                        if not name:continue
                        for h,c in zip(tab[0][1:],row[1:]):
                            hs=[clean(x,80) for x in h.split("|")];cs=[clean(x,80) for x in c.split("|")]
                            if len(hs)!=len(cs):continue
                            for label,cell in zip(hs,cs):
                                if label and re.fullmatch(r"\d{1,5}(?:[.,]\d{1,3})?(?:\s*/\s*\d{1,3}(?:[.,]\d{1,3})?|\s*%)?",cell):fields.append({"label":label,"values":[cell]})
                        if fields and len(self.groups)<240:self.groups.append({"name":name,"section":self.section,"kind":"table","fields":fields,"method_labels":[]})
            for i in range(len(self.stack)-1,-1,-1):
                if self.stack[i][0]==t:self.stack=self.stack[:i];break
    p=Rows();p.feed(raw)
    # Require at least two distinct exact candidates in a given section;
    # isolated numeric anecdotes are not comparative source rows.
    sections={}
    for r in p.groups:sections.setdefault((r["section"],r["kind"]),set()).add(r["name"])
    labels={}
    for r in p.groups:
        if r["method_labels"]:labels.setdefault((r["section"],r["kind"],len(r["fields"][0]["values"])),set()).add(tuple(r["method_labels"]))
    out=[];seen=set()
    for r in p.groups:
        if len(sections[(r["section"],r["kind"])])<2:continue
        proposed=labels.get((r["section"],r["kind"],len(r["fields"][0]["values"])),set())
        if not r["method_labels"] and len(proposed)==1:r["method_labels"]=list(next(iter(proposed)))
        ys=p.years.get(r["section"],set());r["measurement_year"]=next(iter(ys)) if len(ys)==1 else None
        fingerprint=json.dumps(r,sort_keys=True,ensure_ascii=False)
        if fingerprint not in seen:seen.add(fingerprint);out.append(r)
    return out

def catalogue_inventory(raw,visible,source_url,identity=None):
    """Public provider directory, metadata only. Never return page prose or
    infer country/complete catalogue from URLs. Exact visible anchor + URL
    is required for every structured ItemList entry; other links are hints."""
    from html.parser import HTMLParser
    def key(v):
        import unicodedata
        v="".join(c for c in unicodedata.normalize("NFKD",str(v).lower()) if not unicodedata.combining(c))
        return " ".join(re.findall(r"[^\W_]+",v,re.UNICODE))
    by_url={x["url"]:x["title"] for x in visible}
    directory_re=r"\b(?:alle|all|our|onze|overzicht|overview|destinations|bestemmingen|vakantieparken|vakantiehuizen|holiday parks|resorts|locations|locaties)\b"
    dirs=[]; hints=[]
    for link in visible:
        anchor=link["title"]; path=urllib.parse.urlsplit(link["url"]).path
        if re.search(directory_re,key(anchor)) and not re.search(r"\b(?:boeken|booking|contact|faq|voorwaarden|privacy|aanbiedingen|offers)\b",key(anchor)):
            if len(dirs)<12:dirs.append(link)
        elif 3<=len(anchor)<=90 and len(key(anchor).split())<=8 and not re.search(r"\b(?:lees meer|bekijk|discover|view|meer informatie|boek|booking|contact|faq|voorwaarden|privacy|aanbieding|offers|home|terug|back)\b",key(anchor)):
            # Unverified catalogue hints only, never provider inventory proof.
            if len(hints)<60:hints.append({"name":anchor,"url":link["url"],"country":""})
    country_aliases={"nl":"NL","nederland":"NL","netherlands":"NL","the netherlands":"NL","niederlande":"NL","pays bas":"NL","be":"BE","belgie":"BE","belgië":"BE","belgium":"BE","belgique":"BE","belgien":"BE","lu":"LU","luxemburg":"LU","luxembourg":"LU","de":"DE","duitsland":"DE","germany":"DE","deutschland":"DE","allemagne":"DE","fr":"FR","frankrijk":"FR","france":"FR","frankreich":"FR"}
    # Exact visible country navigation on a genuine catalogue page is only
    # a directory lead, never evidence that a property is in that country.
    if re.search(directory_re,key((identity or {}).get("title",""))) or any(re.search(directory_re,key(h)) for h in (identity or {}).get("headings",[])):
        for link in visible:
            name=key(link["title"]);code=country_aliases.get(name)
            if code and len(name)>2 and len(dirs)<12 and not any(x["url"]==link["url"] for x in dirs):
                dirs.append({**link,"country":code})
    # A country heading is explicit visible content, never a URL suffix. It
    # associates only exact visible links in its own heading section.
    class Countries(HTMLParser):
        def __init__(self):super().__init__(convert_charrefs=True);self.stack=[];self.heading=None;self.sections=[];self.links=[];self.anchor=None;self.country_h1=None;self.declared_counts=set();self.h1_text="";self.after_h1=0;self.geographic_urls=set()
        def handle_starttag(self,t,attrs):
            a=dict(attrs);hidden=t in {"nav","footer","aside","header","script","style","form","template","noscript","svg","iframe"} or "hidden" in a or a.get("aria-hidden")=="true" or bool(re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style") or "",re.I))
            if t not in {"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}:self.stack.append((t,hidden or bool(self.stack and self.stack[-1][1])))
            if not self.stack or self.stack[-1][1] or not any(tag in {"main","article"} for tag,_ in self.stack):return
            if re.fullmatch(r"h[1-6]",t):self.heading=(int(t[1]),[])
            if t=="a":
                url=urllib.parse.urljoin(source_url,a.get("href") or "")
                # Explicit geographic links in property cards point to the
                # surrounding town/region, not another property.
                if any(re.search(r"(?:^|[-_])geo(?:graphic)?[-_]?link$",c,re.I) for c in (a.get("class") or "").split()):self.geographic_urls.add(url)
                self.anchor=(url,[])
        def handle_data(self,d):
            if not self.stack or self.stack[-1][1]:return
            if self.heading:self.heading[1].append(d)
            if self.anchor:self.anchor[1].append(d)
            if self.country_h1 and not self.heading and self.after_h1<500:
                self.after_h1+=len(d);match=re.fullmatch(r"\s*(\d{1,2})\s+(?:vakantie)?parken\s*",d,re.I)
                if match:self.declared_counts.add(int(match.group(1)))
        def handle_endtag(self,t):
            if self.heading and t=="h"+str(self.heading[0]):
                level,parts=self.heading;self.heading=None;heading=key(" ".join(parts));self.sections=[(n,c) for n,c in self.sections if n<level]
                for name,c in country_aliases.items():
                    if len(name)<=2:continue
                    if heading in (name,"vakantieparken in "+name,"vakantieparken "+name,"holiday parks in "+name,"holiday parks "+name,"parken in "+name,"parken "+name,"parks in "+name,"onze vakantieparken in "+name):
                        self.sections.append((level,c))
                        if level==1:self.country_h1=c;self.h1_text=text(" ".join(parts),100);self.after_h1=0
                        break
            if t=="a" and self.anchor:
                url,parts=self.anchor;self.anchor=None;name=text(" ".join(parts),90)
                if self.sections and name and url in by_url and key(name)==key(by_url[url]):self.links.append((url,name,self.sections[-1][1],self.sections[-1][0]))
            for i in range(len(self.stack)-1,-1,-1):
                if self.stack[i][0]==t:self.stack=self.stack[:i];break
    countries=Countries();countries.feed(raw);heading_countries={};section_countries={}
    for url,name,country,level in countries.links:
        heading_countries.setdefault(url,set()).add(country)
        if level>=2:section_countries.setdefault(url,set()).add(country)
        wanted={"NL":{"ontdek de nederlandse parken","ontdek de vakantieparken in nederland"},"BE":{"ontdek de belgische parken","ontdek de vakantieparken in belgië","ontdek de vakantieparken in belgie"},"DE":{"ontdek de duitse parken"},"FR":{"ontdek de franse parken"},"LU":{"ontdek de luxemburgse parken"}}.get(country,set())
        if key(name) in wanted and len(dirs)<12 and not any(x["url"]==url for x in dirs):dirs.append({"url":url,"title":name})
    for hint in hints:
        found=section_countries.get(hint["url"],set())
        if len(found)==1:hint["country"]=next(iter(found))
    class LD(HTMLParser):
        def __init__(self):super().__init__();self.active=False;self.parts=[];self.data=[]
        def handle_starttag(self,t,a):
            if t=="script" and dict(a).get("type")=="application/ld+json":self.active=True;self.parts=[]
        def handle_data(self,d):
            if self.active and sum(map(len,self.parts))<250000:self.parts.append(d)
        def handle_endtag(self,t):
            if t=="script" and self.active:
                self.active=False
                try:self.data.append(json.loads("".join(self.parts)))
                except ValueError:pass
    ld=LD();ld.feed(raw);lists=[];locations=[]
    def walk(v,depth=0):
        if depth>9:return
        if isinstance(v,list):
            for x in v[:100]:walk(x,depth+1)
        elif isinstance(v,dict):
            typ=v.get("@type",[]);typ=[typ] if isinstance(typ,str) else typ
            if isinstance(typ,list) and "ItemList" in typ and isinstance(v.get("itemListElement"),list):lists.append(v)
            if isinstance(typ,list) and set(typ)&{"Hotel","Resort","LodgingBusiness","TouristAccommodation","Place","LocalBusiness"}:
                name=text(v.get("name"),90);address=v.get("address");country=country_aliases.get(key(address.get("addressCountry"))) if isinstance(address,dict) and isinstance(address.get("addressCountry"),str) else None
                url=urllib.parse.urljoin(source_url,v.get("url") or "") if isinstance(v.get("url"),str) else None
                visible_names=[(identity or {}).get("title","")]+(identity or {}).get("headings",[])
                if url==source_url and name and country and any(re.search(r"(?:^| )"+re.escape(key(name))+r"(?: |$)",key(x)) for x in visible_names):locations.append({"name":name,"country":country})
            if "@graph" in v:walk(v["@graph"],depth+1)
            if "mainEntity" in v:walk(v["mainEntity"],depth+1)
    walk(ld.data)
    found=[]
    for value in lists:
        arr=value["itemListElement"];n=value.get("numberOfItems");label=text(value.get("name"),100) or ""
        if type(n) is not int or n!=len(arr) or not 2<=n<=60:continue
        entries=[];seen=set()
        for entry in arr:
            if not isinstance(entry,dict):break
            item=entry.get("item",entry)
            if isinstance(item,str):item={"url":item,"name":entry.get("name")}
            if not isinstance(item,dict):break
            url=urllib.parse.urljoin(source_url,str(item.get("url") or entry.get("url") or ""));name=text(item.get("name") or entry.get("name"),90)
            if not name or url not in by_url or key(name)!=key(by_url[url]) or url in seen:break
            address=item.get("address");country=text(address.get("addressCountry"),40) if isinstance(address,dict) and isinstance(address.get("addressCountry"),str) else ""
            heading=section_countries.get(url,set());inferred=next(iter(heading)) if len(heading)==1 else "";code=country_aliases.get(key(country),"");entries.append({"name":name,"url":url,"country":code or inferred if not(code and inferred and code!=inferred) else ""});seen.add(url)
        if len(entries)==n:found.append({"entries":entries,"label":label})
    if countries.country_h1:
        # Actual document title supplies a count only if it explicitly names
        # the same country as the visible H1; it cannot alone prove coverage.
        title=key((identity or {}).get("title",""))
        match=re.match(r"^(\d{1,2}) (?:vakantieparken|holiday parks|parken) (?:in )?(.+)$",title)
        if match and any(code==countries.country_h1 and len(name)>2 and (match.group(2)==name or match.group(2).startswith(name+" ")) for name,code in country_aliases.items()):countries.declared_counts.add(int(match.group(1)))
    if not found and countries.country_h1 and len(countries.declared_counts)==1:
        declared=next(iter(countries.declared_counts));entries=[];seen=set()
        for hint in hints:
            url=hint["url"];name=hint["name"];path=key(urllib.parse.urlsplit(url).path.replace("_"," "));n=key(name)
            if heading_countries.get(url,set())!={countries.country_h1} or url in seen or url in countries.geographic_urls or not re.search(r"\b(?:vakantiepark|park|resort|hotel|camping|ferienpark)\b",path) or not re.search(r"(?:^| )"+re.escape(n)+r"(?: |$)",path):continue
            entries.append({"name":name,"url":url,"country":countries.country_h1});seen.add(url)
        if 2<=declared<=60 and len(entries)==declared:found.append({"entries":entries,"label":countries.h1_text})
    if countries.country_h1:
        hints=[h for h in hints if h["url"] not in countries.geographic_urls]
    hints=[h for h in hints if not any(d["url"]==h["url"] for d in dirs)]
    # Ambiguous multiple lists are not a complete inventory. Directory
    # completeness and geographic scope are reviewed separately by native.
    unique_locations={ (x["name"],x["country"]) for x in locations };location=locations[0] if len(unique_locations)==1 else None
    return {"entries":found[0]["entries"] if len(found)==1 else [],"label":found[0]["label"] if len(found)==1 else "","hints":hints,"directory_links":dirs,"location":location}

# DDGS 9.16.3 ships engines that are explicitly disabled by its maintainers.
# Never pass unavailable names: absent names silently activate randomized
# "auto" search, which misstates provenance and may hit unrelated providers.
SEARCH_ENGINES={"text":("brave","bing","duckduckgo","startpage","mojeek","yahoo"),"news":("duckduckgo","bing","yahoo")}
SEARCH_PROVIDER_KEYS={"brave","bing","google","mojeek"}
def enabled_search_engines(registry,category,limit=2):
    rows=[];providers=set()
    for name in SEARCH_ENGINES.get(category,()):
        engine=registry.get(category,{}).get(name)
        provider=getattr(engine,"provider",None)
        if engine is None or getattr(engine,"disabled",True) or provider not in SEARCH_PROVIDER_KEYS or provider in providers:continue
        providers.add(provider);rows.append((name,provider))
    return rows[:limit]

def search_error(exc):
    # The installed wrapper may nest an exception or discard an HTTP response.
    # A wrapper "No results found" is NOT proof the provider returned zero.
    seen=set();current=exc;parts=[];retry=None
    for _ in range(4):
        if not isinstance(current,BaseException) or id(current) in seen:break
        seen.add(id(current));parts.append(type(current).__name__.lower()+" "+str(current).lower())
        headers=getattr(getattr(current,"response",None),"headers",None) or getattr(current,"headers",None)
        if headers:
            try:
                raw=headers.get("Retry-After");seconds=int(raw)
                if seconds>=0:retry=max(retry or 0,seconds)
            except Exception:
                try:
                    from email.utils import parsedate_to_datetime
                    when=parsedate_to_datetime(raw);retry=max(retry or 0,int((when-now()).total_seconds()))
                except Exception:pass
        current=next((x for x in getattr(current,"args",()) if isinstance(x,BaseException)),None) or current.__cause__
    t=" ".join(parts)
    if any(w in t for w in ("429","rate limit","ratelimitexception","too many requests")):return "zoekdienst_beperking",max(900,retry or 0)
    if any(w in t for w in ("403","captcha","forbidden","access denied")):return "zoekdienst_geblokkeerd",max(1800,retry or 0)
    if any(w in t for w in ("timeout","timed out")):return "zoekdienst_timeout",max(60,retry or 0)
    if "no results found" in t:return "zoekdienst_leeg_onbevestigd",max(120,retry or 0)
    return "zoekdienst_onbereikbaar",max(60,retry or 0)

def provider_backoff(provider,seconds=0,clock=time.time,*,remaining=False):
    # Small local cache contains ONLY provider name and next permissible time,
    # no search words, account, result, raw exception or access token.
    if provider not in SEARCH_PROVIDER_KEYS:return None if remaining else True
    p=CACHE/"scout-provider-backoff.json";lock=CACHE/"scout-provider-backoff.lock"
    try:
        import fcntl,os,tempfile
        CACHE.mkdir(parents=True,exist_ok=True)
        if p.is_symlink() or lock.is_symlink():return None if remaining else True
        fd=os.open(lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,"r+") as guard:
            fcntl.flock(guard,fcntl.LOCK_EX)
            data={}
            if p.exists() and p.stat().st_size<=2048:
                try:data=json.loads(p.read_text())
                except Exception:data={}
            at=clock();data={k:v for k,v in data.items() if k in SEARCH_PROVIDER_KEYS and type(v) in (float,int) and at<v<=at+30*86400} if isinstance(data,dict) else {}
            if seconds:
                data[provider]=max(data.get(provider,0),at+min(30*86400,max(0,seconds)))
                out=tempfile.NamedTemporaryFile(mode="w",dir=CACHE,prefix=".scout-backoff-",delete=False)
                try:
                    with out:json.dump(data,out,separators=(",",":"))
                    os.replace(out.name,p)
                finally:
                    if os.path.exists(out.name):os.unlink(out.name)
            wait=max(0,data.get(provider,0)-at)
            return wait if remaining else wait>0
    except Exception:return None if remaining else True

def bounded_ddgs_search(query,category,deadline,local_review=None,client_class=None,registry=None,cooldown=provider_backoff,filter_results=None):
    if client_class is None or registry is None:
        try:
            from ddgs import DDGS
            from ddgs.engines import ENGINES
            client_class=DDGS;registry=ENGINES
        except ImportError:return [],[],["zoekbibliotheek_ontbreekt"]
    engines=enabled_search_engines(registry,category)
    if not engines:return [],[],["zoekdienst_geen_ingeschakelde"]
    results=[];used=[];issues=[]
    for name,provider in engines:
        if deadline-time.monotonic()<1:break
        if cooldown(provider):
            issues.append("zoekdienst_wachttijd");continue
        try:
            # One request per independent enabled provider, no automatic
            # retries, no alternate alias for the same provider.
            with client_class(timeout=min(5,max(1,int(deadline-time.monotonic())))) as client:
                raw=client.news(query,region="nl-nl",timelimit="w",max_results=5,backend=name) if category=="news" else client.text(query,region="nl-nl",max_results=10,backend=name)
            if not isinstance(raw,list):raise ValueError("unusable provider response")
            if raw:
                used.append(name);results.extend(raw[:10])
                usable=filter_results(results) if filter_results else results
                # One provider often suffices; broaden once when the first
                # result set lacks enough relevant independent sources.
                if len(usable)>=(6 if local_review else 4):break
            else:issues.append("geen_zoekresultaat")
        except Exception as exc:
            code,wait=search_error(exc);issues.append(code);cooldown(provider,wait)
    return results[:20],used,issues

def targeted_discovery(query,lens,deadline,known_fingerprints,known_urls,attempt_hook,discovery_hook,client_class=None,registry=None,cooldown=provider_backoff,checker=None):
    """One purposeful metadata query, no paid provider or article retrieval.
    Authorize and persist each provider fingerprint before dispatch. Stop as
    soon as this query supplies actual new candidate metadata; no quota."""
    if not safe_query(query) or lens not in ("official","reviews","general"):return {"count":0,"attempts":0}
    if client_class is None or registry is None:
        try:
            from ddgs import DDGS
            from ddgs.engines import ENGINES
            client_class=DDGS;registry=ENGINES
        except ImportError:return {"count":0,"attempts":0}
    if checker is None:
        import public_form as f
        checker=f.check_url
    known=set(x for x in (known_fingerprints or []) if isinstance(x,str) and re.fullmatch(r"[a-f0-9]{64}",x));urls=set(x for x in (known_urls or []) if isinstance(x,str))
    count=0;attempts=0
    for name,provider in enabled_search_engines(registry,"text",2):
        if deadline-time.monotonic()<1:break
        fp=hashlib.sha256((provider+"\x1f1\x1f"+" ".join(query.lower().split())).encode()).hexdigest()
        if fp in known or cooldown(provider):continue
        if not attempt_hook(fp):continue
        known.add(fp);attempts+=1
        try:
            with client_class(timeout=min(8,max(1,int(deadline-time.monotonic())))) as client:raw=client.text(query,region="nl-nl",max_results=10,backend=name,page=1)
            if not isinstance(raw,list):raise ValueError("unusable provider result")
            rows=scout_candidates(raw,query,checker,sustained=True)
        except Exception as exc:
            _,wait=search_error(exc);cooldown(provider,wait);continue
        fresh=[]
        for row in rows:
            if row["url"] in urls:continue
            urls.add(row["url"]);fresh.append({**{k:row.get(k) for k in ("url","titel","bron","brontype","datum","bronstatus")},"research_lens":lens})
        if fresh:
            if not discovery_hook(fresh):break
            count+=len(fresh);break
    return {"count":count,"attempts":attempts}

def scout_failure(issues):
    # Prefer the actually observed transport/block status over ambiguous
    # empty wrapper results; never infer a rate limit without evidence.
    precedence=("zoekdienst_beperking","zoekdienst_geblokkeerd","zoekdienst_timeout","zoekdienst_onbereikbaar","zoekdienst_wachttijd","zoekdienst_leeg_onbevestigd","zoekbibliotheek_ontbreekt","zoekdienst_geen_ingeschakelde","geen_zoekresultaat")
    code=next((k for k in precedence if k in issues),"geen_zoekresultaat")
    message={"zoekdienst_beperking":"Een openbare zoekprovider beperkt verzoeken. Ik wacht de providertermijn af.","zoekdienst_geblokkeerd":"Een openbare zoekprovider wees de aanvraag af; ik omzeil die beperking niet.","zoekdienst_timeout":"De openbare zoekprovider reageerde niet op tijd.","zoekdienst_onbereikbaar":"De openbare zoekprovider gaf geen bruikbaar antwoord.","zoekdienst_wachttijd":"De openbare zoekprovider heeft nog een wachttijd.","zoekdienst_leeg_onbevestigd":"De zoekbibliotheek gaf geen resultaat, maar kon een lege zoekuitkomst niet onderscheiden van een providerfout.","zoekbibliotheek_ontbreekt":"De lokale zoekbibliotheek is niet beschikbaar.","zoekdienst_geen_ingeschakelde":"Er is geen ondersteunde ingeschakelde algemene zoekprovider.","geen_zoekresultaat":"Er kwamen geen bruikbare relevante zoekresultaten terug."}[code]
    return {**failed(message),"foutcode":code,"bronpogingen":list(dict.fromkeys(issues))[:8]}

def scout_search(query,deadline,local_review=None):
    import queue,threading
    try:import public_form as f
    except ImportError:return {**failed("De beveiligde openbare bronlezer is niet beschikbaar."),"foutcode":"zoekbibliotheek_ontbreekt"}
    results,providers,issues=bounded_ddgs_search(query,"text",deadline,local_review,filter_results=lambda values:scout_candidates(values,query,f.check_url,local_review))
    rows=scout_candidates(results,query,f.check_url,local_review)
    if not rows:return scout_failure(issues or ["geen_zoekresultaat"])
    # The existing short candidate batch and deadline bound this pass. Read
    # eligible candidates with three concurrent slots; don't discard valid
    # proof merely because another candidate finished first. Never read
    # social posts as verified facts.
    targets=[(i,r) for i,r in enumerate(rows) if r["brontype"]!="ervaringsbericht"];q=queue.Queue();slots=threading.Semaphore(3)
    def work(i,r):
        with slots:
            try:
                left=min(deadline,time.monotonic()+7.5);value=scout_page(r["url"],left,local_review=local_review) if left>time.monotonic()+.2 else None
                q.put((i,value))
            except Exception:q.put((i,None))
    for i,r in targets:threading.Thread(target=work,args=(i,r),daemon=True).start()
    count=0
    for _ in targets:
        try:i,value=q.get(timeout=max(.01,deadline-time.monotonic()))
        except queue.Empty:break
        if value:rows[i].update(value);count+=1
    return {"beschikbaar":True,"bron":"Scout: openbare webzoekresultaten via "+", ".join(providers),"bronpogingen":list(dict.fromkeys(issues))[:8],"bron_type":"scout","opgehaald":now().isoformat(),"bronnen_gevonden":len(rows),"bronnen_gelezen":count,"items":rows,"beperking":f"{count} van {len(rows)} unieke bronnen hadden leesbare gecontroleerde openbare pagina-inhoud. Overige zijn alleen zoekfragmenten; institutionele herkomst is geen garantie van juistheid. Vergelijk onafhankelijke feiten en datums, benoem tegenspraak, onzekerheid en ervaringsberichten; citeer geen lange passages."}

DEEP_MAX_BATCHES=7
DEEP_MAX_CANDIDATES=60
DEEP_MAX_READS=32
def deep_rephrase(query,scope):
    # Rephrase only from explicit public terms; retain every geographic or
    # dietary qualifier. No conversational utterance or model-generated URL.
    if scope:
        category={"HairSalon":"kapsalons","Restaurant":"restaurants","Dentist":"tandartsen","AutoRepair":"autogarages"}.get(scope.get("categorie"))
        place=scope.get("plaats","")
        if category and safe_query(place):return f"{category} in {place} klantbeoordelingen reviews"
    if recipe_query(query):
        subject=recipe_subject(query)
        variant=recipe_variant(query)
        if subject and (not variant or recipe_variant(subject)==variant):
            candidate=f"{subject} recept ingrediënten bereiding"
            if safe_query(candidate):return candidate
    value=research_query(query)
    # Remove request phrasing from an alternative, keeping names, dates,
    # topic-specific terms and negations in their original order.
    reduced=re.sub(r"\b(?:kun je|zoek voor mij|graag even|informatie over|meer informatie|kunnen vinden|zou je)\b"," ",value,flags=re.I)
    reduced=" ".join(reduced.split())
    if reduced and safe_query(reduced) and reduced.casefold()!=query.casefold():return reduced
    return query

def deep_scope(scope):
    if not isinstance(scope,dict) or not safe_query(scope.get("plaats")) or scope.get("categorie") not in ("HairSalon","Restaurant","Dentist","AutoRepair"):return None
    return {"plaats":scope["plaats"],"categorie":scope["categorie"]}

def deep_sufficient(rows,scope,desired=5,comparison=False):
    # A local comparison stops early only when exact confirmed businesses
    # already meet the requested count; result titles alone never qualify.
    if comparison and not scope:
        # Unstructured comparison has no typed candidate/review coverage yet.
        # Page/domain counts alone never prove a recommendation. Finish the
        # bounded diverse plan, then let actual local source QA judge it.
        return False
    if not scope:
        read=[r for r in rows if r.get("bronstatus")=="gelezen"]
        # Retrieval is not approval. One relevant read may be enough for
        # the native independent content review; no arbitrary domain quorum.
        return any(isinstance(r.get("broninhoud"),str) and r["broninhoud"].strip() for r in read)
    names=set()
    for row in rows:
        if row.get("bronstatus")!="gelezen":continue
        for r in row.get("review_candidates",[]):
            if r.get("plaats")==scope["plaats"] and r.get("aantal",0)>0:names.add(" ".join(words(r.get("naam",""))))
    return len(names)>=desired

def deep_scout_search(query,deadline,local_review=None,desired=5,progress=lambda *_:None,client_class=None,registry=None,cooldown=provider_backoff,read_page=None,pause=time.sleep,checker=None,tavily_count=0,ask_tavily=None,recipe=False,comparison=False,comparison_attempt=0,known_fingerprints=None,verified_urls=None,refinements=None,tavily_fingerprints=None,attempt_hook=None,discovery_hook=None,known_discovered=None,prior_candidates=None,read_hook=None,sustained=False,pipeline=False):
    """Search independent enabled providers, then try distinct query variants
    and more results from healthy providers within the same assignment budget.
    Retain verified evidence across rounds and respect all provider backoffs."""
    import queue,threading
    try:
        if checker is None:
            import public_form as f
            checker=f.check_url
        if client_class is None or registry is None:
            from ddgs import DDGS
            from ddgs.engines import ENGINES
            client_class=DDGS;registry=ENGINES
    except ImportError:
        if not ask_tavily and not prior_candidates:return scout_failure(["zoekbibliotheek_ontbreekt"])
        if checker is None:return scout_failure(["zoekbibliotheek_ontbreekt"])
        registry={};client_class=None
    local_review=deep_scope(local_review)
    comparison=comparison is True and not local_review and not recipe
    sustained=(sustained is True or comparison) and not local_review and not recipe
    prior_fingerprints={v for v in (known_fingerprints or [])[:600] if isinstance(v,str) and re.fullmatch(r"[a-f0-9]{64}",v)} if sustained and isinstance(known_fingerprints,list) else set()
    known_urls={v for v in (verified_urls or [])[:300] if isinstance(v,str) and len(v)<=700} if sustained and isinstance(verified_urls,list) else set()
    known_discovered={v for v in (known_discovered or [])[:300] if isinstance(v,str) and len(v)<=700} if sustained and isinstance(known_discovered,list) else set()
    broad_pending=comparison and len(known_discovered)<150
    max_batches=24 if sustained else DEEP_MAX_BATCHES
    max_candidates=180 if sustained else DEEP_MAX_CANDIDATES
    max_reads=max_candidates if sustained else DEEP_MAX_READS
    def receipt(rows):
        if not sustained or not discovery_hook or not rows:return True
        metadata=[{k:r.get(k) for k in ("url","titel","bron","brontype","research_lens","datum","bronstatus","read_outcome")} for r in rows]
        return all(discovery_hook(metadata[i:i+10]) for i in range(0,len(metadata),10))
    used_fingerprints=[];provider_failures={};provider_skips={}
    def failure(provider,code):
        key=provider+":"+code;provider_failures[key]=provider_failures.get(key,0)+1
    subject=recipe_subject(query) if recipe else None
    if recipe and not subject:return failed("Geen exact receptonderwerp.")
    if recipe:query="recept "+subject
    desired=max(1,min(10,int(desired))) if isinstance(desired,int) else 5
    reader=read_page or scout_page
    engines=enabled_search_engines(registry,"text",4)
    tavily_count=max(0,min(3,tavily_count)) if type(tavily_count) is int and ask_tavily else 0
    if not engines and not tavily_count and not prior_candidates:return scout_failure(["zoekdienst_geen_ingeschakelde"])
    # One official keyed Tavily batch first when configured, then supported
    # independent providers, with additional distinct Tavily query variants
    # if evidence is still insufficient. No secret crosses into this process.
    first=[(name,provider,1,query) for name,provider in engines]
    alternate=deep_rephrase(query,local_review)
    rephrased=[(name,provider,1,alternate) for name,provider in engines] if alternate!=query else []
    pages=[(name,provider,2,query) for name,provider in engines]
    tavily=[("tavily","tavily",i,query) for i in range(tavily_count)]
    plans=tavily[:1]+first+tavily[1:2]+rephrased+tavily[2:]+pages
    lens_queries={}
    if comparison:
        # Retrieval intent is not source authority: these are distinct public
        # query strategies only, not a claim that the result is official.
        comparison_attempt=max(0,min(255,comparison_attempt)) if type(comparison_attempt) is int else 0
        strategies=[("officiële voorzieningen kenmerken","onafhankelijke bezoekersrecensies beoordelingen","ervaringen voor- en nadelen vergelijking"),("aanbieder officiële faciliteiten overzicht locaties","onafhankelijke actuele ervaringen gasten verschillen","recensies praktische pluspunten en minpunten"),("officiële locaties activiteiten voorwaarden","klantbeoordelingen gedateerde ervaringen vergelijking","vergelijkende bezoekersverslagen onderbouwing"),("aanbieder locatiebeschrijving mogelijkheden","onafhankelijke reisverslagen bezoekerservaringen","beoordelingen per locatie faciliteiten"),("officiële locaties en kenmerken overzicht alternatieven","onafhankelijke vergelijkingssites gebruikerservaring","voorbeelden ervaringen bezoekers verschillen"),("aanbieder actuele informatie per locatie","beoordelingen berichten verschillende uitgevers","praktische ervaringen vergelijking locatie"),("officiële informatie activiteiten bereikbaarheid","onafhankelijke reviews verschillende locaties","vergelijking voor en nadelen bezoek"),("aanbieder aanbod voorwaarden voorzieningen","onafhankelijke recensies verslagen ervaringen","onderzoek bezoekerservaringen relevante opties")]
        tails=strategies[comparison_attempt%len(strategies)]
        for lens,tail in zip(("official","reviews","experiences"),tails):
            v=f"{query} {tail}"
            if safe_query(v):lens_queries[v]=lens
        gap_queries=[]
        if isinstance(refinements,list):
            # Exact public candidate names and uncovered dimensions supplied
            # by native verified evidence, no guessed targets or paid call.
            for q in refinements[:24]:
                if not isinstance(q,str) or not safe_query(q):continue
                if q.endswith((" officiële voorzieningen kenmerken"," officiële locatie aanbieder voorzieningen")):lens_queries[q]="official";gap_queries.append(q)
                elif q.endswith((" onafhankelijke bezoekersrecensies beoordelingen"," onafhankelijke gastenreviews ervaringen")):lens_queries[q]="reviews";gap_queries.append(q)
        def untried(name,provider,page,q):
            fingerprint=hashlib.sha256((provider+"\x1f"+str(page)+"\x1f"+" ".join(q.lower().split())).encode()).hexdigest()
            return fingerprint not in prior_fingerprints
        # All enabled providers get a first untried exact gap query in
        # rotated order; a fully used oldest gap cannot hide a new one.
        focused=[]
        for page in (1,2,3,4,5):
            for shift in range(len(engines)):
                for i,q in enumerate(gap_queries):
                    name,provider=engines[(i+shift+comparison_attempt)%len(engines)]
                    if untried(name,provider,page,q):focused.append((name,provider,page,q))
        for number,(q,lens) in enumerate(lens_queries.items()):
            if q in gap_queries or not engines:continue
            name,provider=engines[(number+comparison_attempt)%len(engines)]
            if untried(name,provider,1,q):focused.append((name,provider,1,q))
        if comparison_attempt>0 and lens_queries:
            query_lens=[q for q in lens_queries if q not in gap_queries] or list(lens_queries)
            q=query_lens[comparison_attempt%len(query_lens)];first=[(name,provider,1,q) for name,provider in engines];pages=[(name,provider,2+(comparison_attempt//4)%4,q) for name,provider in engines];rephrased=[]
        plans=tavily[:1]+focused[:1]+tavily[1:2]+focused[1:2]+first[:1]+tavily[2:]+focused[2:]+first[1:]+rephrased+pages
        if broad_pending:
            # Broaden the public topic across genuine distinct query/page
            # combinations, without increasing the credit-bearing cap.
            extra=[]
            for page in (1,2,3,4,5):
                for q in lens_queries:
                    for name,provider in engines:
                        extra.append((name,provider,page,q))
            # Prioritize the original broad topic as well, not only reviews.
            extra += [(name,provider,page,query) for page in (2,3,4,5) for name,provider in engines]
            plans+=extra
        plans=list(dict.fromkeys(plans))
    if sustained and not comparison:
        # Broad generic/editorial queries retain their exact topic/date. No
        # review-park vocabulary is injected. Only genuine additional pages
        # of enabled providers are tried, fingerprint-deduplicated by root.
        plans+= [(name,provider,page,q) for page in (2,3,4,5) for q in dict.fromkeys((query,alternate)) for name,provider in engines]
        plans=list(dict.fromkeys(plans))
    planned_batches=min(max_batches,len(plans))
    rows=[];seen=set();issues=[];used=[];blocked=set();batches=0;successful=0;attempted=0;inspected=0;domain_counts={};stop_reason="planning_uitgeput";attempted_urls=set();lens_attempts={};reused_count=0
    def append_prior(limit):
        nonlocal reused_count
        if not sustained or not isinstance(prior_candidates,list):return
        for row in prior_candidates[:180]:
            if reused_count>=limit or len(rows)>=max_candidates:break
            if not isinstance(row,dict):continue
            u=row.get("url")
            if not isinstance(u,str) or u not in known_discovered or u in known_urls or u in seen:continue
            try:
                if checker(u,initial=True).geturl()!=u or urllib.parse.urlsplit(u).hostname!=row.get("bron"):continue
            except Exception:continue
            if row.get("brontype") not in ("primaire_bron","publicatie","ervaringsbericht") or row.get("research_lens") not in ("official","reviews","experiences","provider","general") or not text(row.get("titel"),180):continue
            domain=scout_domain(u)
            if not sustained and domain_counts.get(domain,0)>=4:continue
            r={k:row.get(k) for k in ("url","titel","bron","brontype","research_lens","datum")};r["bronstatus"]="zoekfragment"
            if row.get("focused_entity_gap") is True:r["focused_entity_gap"]=True
            rows.append(r);seen.add(u);domain_counts[domain]=domain_counts.get(domain,0)+1;reused_count+=1
    def read_candidates(limit=6):
        nonlocal attempted,inspected
        # First use already received, not-yet-attempted independent candidates
        # before spending more queries. Preserve candidate relevance order.
        eligible=[r for r in rows if (sustained or r["brontype"]!="ervaringsbericht") and r["url"] not in attempted_urls and r["url"] not in known_urls]
        if sustained:
            # A real diverse shortlist, not first-host saturation.
            first=[];rest=[];domains=set()
            for r in eligible:
                host=scout_domain(r["url"])
                if host not in domains:domains.add(host);first.append(r)
                else:rest.append(r)
            eligible=first+rest
            eligible.sort(key=lambda r:r.get("focused_entity_gap") is not True)
        if pipeline and sustained and deadline-time.monotonic()<145:return False
        targets=eligible[:min(limit,(2 if comparison else 3) if pipeline and sustained else 3 if sustained else limit,max_reads-attempted)]
        if not targets or deadline-time.monotonic()<.5:return False
        attempted_urls.update(r["url"] for r in targets);out=queue.Queue();slots=threading.Semaphore(3)
        if sustained:
            # Three actual read jobs at a time; write a metadata-only attempt
            # receipt before starting each bounded public-page worker.
            for r in targets:r["read_outcome"]="attempted"
            if not receipt(targets):return False
            attempted+=len(targets)
        finished=[]
        def work(r):
            with slots:
                try:
                    left=min(deadline,time.monotonic()+22);started=left>time.monotonic()+.2
                    value=reader(r["url"],left,local_review=local_review,**({"recipe_subject":subject} if recipe else {})) if started else None
                    out.put((r,value,started))
                except Exception:out.put((r,None,True))
        for r in targets:threading.Thread(target=work,args=(r,),daemon=True).start()
        for _ in targets:
            try:r,value,started=out.get(timeout=max(.01,deadline-time.monotonic()))
            except queue.Empty:break
            if not started:continue
            if not sustained:attempted+=1
            if value and value.get("bronstatus")=="gelezen":r.update(value);inspected+=1;r["read_outcome"]="read"
            else:r["read_outcome"]="unavailable"
            finished.append(r)
        if not receipt(finished):return False
        if sustained and read_hook:
            actual=[r for r in finished if r.get("bronstatus")=="gelezen"]
            if any(not read_hook(actual[i:i+2]) for i in range(0,len(actual),2)):return False
        if sustained:
            linked=[];topic_words={w for w in words(query) if len(w)>=3 and w not in SEARCH_FILLERS and w not in SCOUT_NOISE}
            for r in targets:
                if r.get("bronstatus")!="gelezen":continue
                identity=r.get("page_identity",{})
                if not isinstance(identity,dict):continue
                site=text(identity.get("site_name"),100) or "";host=identity.get("host")
                if host!=r.get("bron"):continue
                for item in r.get("related_links",[])[:12]:
                    if not isinstance(item,dict) or len(rows)>=max_candidates:break
                    try:
                        url=item["url"];anchor=item["title"];u=checker(url,initial=True)
                        if u.hostname!=host or u.geturl()!=url or u.query or u.fragment or url in seen or url in known_discovered:continue
                        if not topic_words.intersection(words(anchor+" "+u.path)):continue
                        d=scout_domain(url)
                        if domain_counts.get(d,0)>=12:continue
                        fresh={"url":url,"titel":text(anchor,180),"bron":host,"brontype":scout_type(url),"research_lens":r.get("research_lens","general"),"datum":None,"bronstatus":"zoekfragment"}
                        if not fresh["titel"]:continue
                        seen.add(url);domain_counts[d]=domain_counts.get(d,0)+1;rows.append(fresh);linked.append(fresh)
                    except Exception:continue
            if not receipt(linked):return False
        progress("sources",batches,len(rows),inspected)
        return True
    def sufficient():
        if sustained and comparison:return False
        return any(r.get("recipe_evidence") for r in rows) if recipe else deep_sufficient(rows,local_review,desired,comparison)
    if sustained and not broad_pending:
        if pipeline and refinements and plans:
            # A matching known candidate is cheaper than another query.
            # Only use a small focused prefix; leave time for fresh gaps.
            if isinstance(prior_candidates,list) and any(isinstance(r,dict) and r.get("focused_entity_gap") is True for r in prior_candidates):
                append_prior(2)
                if any(r.get("focused_entity_gap") is True for r in rows):read_candidates(2)
        else:
            append_prior(12)
            # Use the already discovered candidates first, without another search.
            while not sufficient() and read_candidates():pass
    deferred={}
    waited=False
    while plans or (deferred and not waited):
        if not plans:
            # Try independent sources and query variants first. If only a
            # brief real provider cooldown remains, wait once inside this
            # assignment and recheck it before sending any request.
            waited=True
            choices=[(provider_backoff(provider,remaining=True),plan) for provider,plan in deferred.items()]
            choices=[(wait,plan) for wait,plan in choices if wait is not None and wait<=75 and wait+10<deadline-time.monotonic()]
            if not choices or sufficient() or batches>=max_batches:break
            wait,plan=min(choices,key=lambda c:c[0])
            if wait:pause(wait+.1)
            blocked.discard(plan[1])
            plans.append(plan)
        name,provider,page,q=plans.pop(0)
        if batches>=max_batches:stop_reason="batchlimiet";break
        if deadline-time.monotonic()<(145 if pipeline and sustained else 2):stop_reason="tijdslimiet";break
        if len(rows)>=max_candidates:stop_reason="kandidaatlimiet";break
        if sufficient():stop_reason="bevestigde_selectie";break
        if provider in blocked or (provider!="tavily" and cooldown(provider)):
            provider_skips[provider]=provider_skips.get(provider,0)+1
            if not waited and provider!="tavily" and cooldown is provider_backoff:
                deferred.setdefault(provider,(name,provider,page,q))
            issues.append("zoekdienst_wachttijd")
            continue
        if page>1 and provider!="tavily" and name not in used and not (sustained and prior_fingerprints):continue
        if sustained:
            if provider=="tavily" and isinstance(tavily_fingerprints,list) and page<len(tavily_fingerprints) and isinstance(tavily_fingerprints[page],str) and re.fullmatch(r"[a-f0-9]{64}",tavily_fingerprints[page]):fingerprint=tavily_fingerprints[page]
            else:fingerprint=hashlib.sha256((provider+"\x1f"+str(page)+"\x1f"+" ".join(q.lower().split())).encode()).hexdigest()
            if fingerprint in prior_fingerprints or fingerprint in used_fingerprints:continue
        if batches:pause(min(2,max(0,deadline-time.monotonic()-1)))
        if deadline-time.monotonic()<1:stop_reason="tijdslimiet";break
        if sustained:
            if attempt_hook and not attempt_hook(fingerprint):break
            used_fingerprints.append(fingerprint)
        batches+=1
        if comparison:
            lens=lens_queries.get(q,"provider" if provider=="tavily" else "general");lens_attempts[lens]=lens_attempts.get(lens,0)+1
        try:
            if provider=="tavily":
                response=ask_tavily(page)
                if not isinstance(response,dict) or response.get("ok") is not True:
                    code=response.get("error") if isinstance(response,dict) else None
                    if code not in ("zoekdienst_quotum","zoekdienst_beperking","zoekdienst_geblokkeerd","zoekdienst_onbereikbaar"):code="zoekdienst_onbereikbaar"
                    issues.append(code);failure(provider,code);blocked.add(provider);progress("batch",batches,len(rows),inspected);continue
                got=response.get("results",[])
                raw=[{"title":r.get("title"),"url":r.get("url"),"body":r.get("content")} for r in got[:10] if isinstance(r,dict)] if isinstance(got,list) else []
            else:
                with client_class(timeout=min(8,max(1,int(deadline-time.monotonic())))) as client:
                    raw=client.text(q,region="nl-nl",max_results=10,backend=name,page=page)
            if not isinstance(raw,list):raise ValueError("unusable provider response")
            successful+=1
            if raw:used.append(name)
            else:issues.append("geen_zoekresultaat");failure(provider,"geen_zoekresultaat")
            candidates=scout_candidates(raw[:10],q if comparison and isinstance(refinements,list) and q in refinements else query,checker,local_review,sustained=sustained)
        except Exception as exc:
            code,wait=search_error(exc);issues.append(code);failure(provider,code);blocked.add(provider);
            if provider!="tavily":cooldown(provider,wait)
            progress("batch",batches,len(rows),inspected);continue
        fresh=[]
        for r in candidates:
            domain=scout_domain(r["url"])
            if r["url"] in seen or not sustained and domain_counts.get(domain,0)>=(4 if local_review else 2):continue
            if len(rows)>=max_candidates:break
            seen.add(r["url"]);domain_counts[domain]=domain_counts.get(domain,0)+1
            if sustained:
                r["research_lens"]=lens_queries.get(q,"provider" if provider=="tavily" else "general")
                if isinstance(refinements,list) and q in refinements and provider!="tavily":r["focused_entity_gap"]=True
            rows.append(r);fresh.append(r)
        if not receipt(fresh):return {**failed("De bronontvangst kon niet veilig worden vastgelegd."),"research_metrics":{"planned_batches":planned_batches,"attempted_batches":batches}}
        progress("batch",batches,len(rows),inspected)
        if broad_pending:
            if len(known_discovered|seen)>=150:break
        elif not sustained or not comparison:read_candidates()
    # A provider cooldown or exhausted search plan must not discard already
    # received valid candidates. Finish their reads within the existing task
    # deadline and cap, with no new search request and no repeated URL.
    if sustained:append_prior(180)
    while not sufficient() and read_candidates():pass
    if sufficient():stop_reason="bevestigde_selectie"
    elif deadline-time.monotonic()<(145 if pipeline and sustained else .5):stop_reason="tijdslimiet"
    read_domains={scout_domain(r["url"]) for r in rows if r["bronstatus"]=="gelezen"}
    metrics={"planned_batches":planned_batches,"attempted_batches":batches,"successful_batches":successful,"candidates":len(rows),"read_attempts":attempted,"read_pages":inspected,"candidate_domains":len(domain_counts),"read_domains":len(read_domains),"primary_read":sum(r["bronstatus"]=="gelezen" and r["brontype"]=="primaire_bron" for r in rows),"stop_reason":stop_reason,**({"comparison_lens_attempts":lens_attempts,"reused_candidates":reused_count,"unattempted_candidates":sum(r["url"] not in attempted_urls and r["url"] not in known_urls for r in rows),"new_unique_candidates":len(seen-known_discovered),"provider_failures":provider_failures,"provider_skips":provider_skips} if sustained else {})}
    if recipe:
        hit=next((r["recipe_evidence"] for r in rows if r.get("recipe_evidence")),None)
        if not hit:return {**failed("Geen volledig gecontroleerd recept met ingrediënten en bereidingsstappen gevonden."),"research_metrics":metrics}
        return {"beschikbaar":True,"bron_type":"recept_bewijs","bron":"Openbare receptpagina","recept_onderwerp":subject,"recept_variant":hit["recept_variant"],"items":[hit],"research_metrics":metrics,"opgehaald":now().isoformat()}
    if not rows:return {**scout_failure(issues or ["geen_zoekresultaat"]),"research_metrics":metrics}
    # Prioritize actual source text in the bounded subprocess response. Keep
    # original metrics, but omit surplus snippets rather than losing all
    # good work to the native 128KB output boundary.
    ordered=[r for r in rows if r["bronstatus"]=="gelezen"]+[r for r in rows if r["bronstatus"]!="gelezen"]
    if comparison:
        first_lenses=[];remaining=[];lenses=set()
        for r in ordered:
            lens=r.get("research_lens","general")
            if r["bronstatus"]=="gelezen" and lens not in lenses:lenses.add(lens);first_lenses.append(r)
            else:remaining.append(r)
        ordered=first_lenses+remaining
    selected=[];wire=0
    for r in ordered:
        size=len(json.dumps(r,ensure_ascii=False).encode())
        if len(selected)>=22 or wire+size>(65_000 if comparison else 100_000):break
        selected.append({k:v for k,v in r.items() if k!="read_outcome"} if sustained and discovery_hook else r);wire+=size
    receipts=[{k:r.get(k) for k in ("url","titel","bron","brontype","research_lens","datum","bronstatus","read_outcome")} for r in rows] if sustained and not discovery_hook else []
    return {"research_metrics":metrics,"review_comparison":comparison,"sustained_search":sustained,**({"discovery_receipts":receipts,"query_fingerprints":used_fingerprints} if sustained else {}),"beschikbaar":True,"bron":"Scout: openbare webzoekresultaten via "+", ".join(dict.fromkeys(used)),"bron_type":"scout","opgehaald":now().isoformat(),"bronnen_gevonden":len(rows),"bronnen_gelezen":inspected,"batches":batches,"bronpogingen":list(dict.fromkeys(issues))[:8],"items":selected,"beperking":f"{inspected} van {len(rows)} unieke bronkandidaten hadden leesbare gecontroleerde openbare pagina-inhoud. Overige zijn alleen zoekfragmenten. Een bronkandidaat is geen bevestiging van een feit; noem onzekerheid, datum en bron, geen lange passages."}

def deep_search(query,local_review=None,desired=5,progress=lambda *_:None,budget=360,tavily_count=0,ask_tavily=None,recipe=False,comparison=False,comparison_attempt=0,known_fingerprints=None,verified_urls=None,refinements=None,tavily_fingerprints=None,attempt_hook=None,discovery_hook=None,known_discovered=None,prior_candidates=None,read_hook=None,sustained=False,pipeline=False):
    if not safe_query(query):return failed("Zoek alleen met korte, openbare trefwoorden zonder privégegevens.")
    query=research_query(query)
    if not query:return failed("Geen bruikbaar openbaar zoekonderwerp meegegeven.")
    deadline=time.monotonic()+max(8,min(660 if sustained and pipeline else 540 if comparison or sustained else 360,int(budget)))
    result=deep_scout_search(query,deadline-(0 if local_review else 4),local_review,desired,progress,tavily_count=tavily_count,ask_tavily=ask_tavily,recipe=recipe,comparison=comparison,comparison_attempt=comparison_attempt,known_fingerprints=known_fingerprints,verified_urls=verified_urls,refinements=refinements,tavily_fingerprints=tavily_fingerprints,attempt_hook=attempt_hook,discovery_hook=discovery_hook,known_discovered=known_discovered,prior_candidates=prior_candidates,read_hook=read_hook,sustained=sustained,pipeline=pipeline)
    if not result.get("beschikbaar") and not local_review and not recipe and not comparison:
        alternate=encyclopedia(query,min(time.monotonic()+4,deadline))
        if alternate:return alternate
    return result

def search(mode,query,recipe=False,scout=False,budget_sec=25,local_review=None):
    if not safe_query(query):return failed("Zoek alleen met korte, openbare trefwoorden zonder privégegevens.")
    if mode in ("web","nieuws") and query.strip():
        query=research_query(query)
        if not query:return failed("Geen bruikbaar openbaar zoekonderwerp meegegeven.")
    if mode=="nieuws" and not query.strip():return headlines()
    if not query.strip():return failed("Geen zoekterm meegegeven.")
    deadline=time.monotonic()+13
    is_recipe=mode=="web" and (recipe or recipe_query(query))
    if is_recipe:
        subject=recipe_subject(query)
        if not subject:return failed("Noem welk gerecht je wilt bereiden.")
        r=recipe_source(subject,min(deadline,time.monotonic()+10))
        if r:return r
        return {**failed("Ik vond geen volledig recept in de directe kookboekbron."),"foutcode":"geen_zoekresultaat"}
    if mode=="web" and scout and not is_recipe:
        budget=max(8,min(35,budget_sec if type(budget_sec) in (int,float) else 25))
        scout_deadline=time.monotonic()+budget
        search_deadline=scout_deadline-(0 if local_review else 4)
        scout_result=scout_search(query,search_deadline,local_review)
        if scout_result.get("beschikbaar"):return scout_result
        # Stable encyclopedia fallback is still a real source, never live data.
        alternate=encyclopedia(query,min(time.monotonic()+4,scout_deadline)) if not local_review else None
        return alternate or scout_result
    results,providers,issues=bounded_ddgs_search(query,"news" if mode=="nieuws" else "text",deadline)
    rows=[]
    for r in results[:5]:
        if not isinstance(r,dict):continue
        link=public_url(r.get("url") or r.get("href"));title=text(r.get("title"),180)
        if not link or not title:continue
        rows.append({"titel":title,"bron":text(r.get("source") or urllib.parse.urlsplit(link).hostname,100),"url":link,"datum":text(r.get("date"),40) or None,"samenvatting_zoekresultaat":text(r.get("body"),300)})
    if rows:return {"beschikbaar":True,"bron":"Openbare zoekresultaten via "+", ".join(providers),"opgehaald":now().isoformat(),"items":rows,"beperking":"Dit zijn zoekresultaten en korte samenvattingen, geen gecontroleerde volledige bronpagina's. Noem ontbrekende details eerlijk."}
    if mode=="web" and not is_recipe:
        alternate=encyclopedia(query,deadline)
        if alternate:return alternate
    return scout_failure(issues or ["geen_zoekresultaat"])

def tag(el): return el.tag.rsplit("}",1)[-1]
def first(el,name):
    return next((e.text.strip() for e in el.iter() if tag(e)==name and e.text and e.text.strip()),None)
def number(v):
    try:
        f=float(v)
        return f if 0<=f<=1_000_000 else None
    except (ValueError,TypeError):return None

def vild(version):
    if not re.fullmatch(r"6\.\d{2}",version or ""):return {}
    file=CACHE/f"vild-{version}.dbf"
    try:
        # A versioned public table, only fetched if missing. Never match different versions.
        if not file.is_file():
            # A failed large public table fetch must not repeat every five minutes.
            retry=CACHE/f"vild-{version}.retry"
            CACHE.mkdir(parents=True,exist_ok=True)
            if retry.is_file() and now().timestamp()-retry.stat().st_mtime<21600:return {}
            retry.touch()
            archive=zipfile.ZipFile(io.BytesIO(get(NDW+f"VILD{version}.A.zip",60*1024*1024,15)))
            info=archive.getinfo(f"VILD{version}.A.dbf")
            if info.file_size>8*1024*1024:return {}
            d=archive.read(info)
            CACHE.mkdir(parents=True,exist_ok=True)
            file.write_bytes(d)
            retry.unlink(missing_ok=True)
        else:
            if file.stat().st_size>8*1024*1024:return {}
            d=file.read_bytes()
        count=struct.unpack_from("<I",d,4)[0]
        h,rl=struct.unpack_from("<HH",d,8)
        if not (32<h<4096 and 2<rl<4096 and count<100000 and h+count*rl<=len(d)):return {}
        fields=[];off=1
        for p in range(32,h-1,32):
            f=d[p:p+32]; name=f[:11].split(b"\0")[0].decode("ascii"); length=f[16];fields.append((name,off,length));off+=length
        result={}
        for i in range(h,h+count*rl,rl):
            if d[i:i+1]==b"*":continue
            row={k:d[i+o:i+o+n].decode("latin1").strip() for k,o,n in fields if k in ("LOC_NR","ROADNUMBER","FIRST_NAME","ROADNAME")}
            if row.get("LOC_NR"):result[row["LOC_NR"]]=row
        return result
    except Exception:return {}
def traffic(query):
    if not safe_query(query):return failed("Gebruik alleen openbare wegnummers of plaatsnamen.")
    with gzip.GzipFile(fileobj=io.BytesIO(get(NDW+"actueel_beeld.xml.gz",1024*1024))) as stream:
        raw=stream.read(8*1024*1024+1)
    if len(raw)>8*1024*1024:return failed("Verkeersbron te groot.")
    root=ET.fromstring(raw); stamp=parse_date(first(root,"publicationTime"))
    if not stamp or not dt.timedelta(minutes=-2)<=now()-stamp<=dt.timedelta(minutes=5):return failed("De NDW-feed is niet aantoonbaar actueel.")
    rows=[]; tables={}; unmapped=0
    for rec in root.iter():
        if tag(rec)!="situationRecord" or not rec.attrib.get("{http://www.w3.org/2001/XMLSchema-instance}type","").endswith(":AbnormalTraffic"):continue
        if first(rec,"probabilityOfOccurrence")!="certain" or first(rec,"validityStatus")=="suspended":continue
        start,end=parse_date(first(rec,"overallStartTime")),parse_date(first(rec,"overallEndTime"))
        if start and start>now() or end and end<now():continue
        length=number(first(rec,"queueLength"));delay=number(first(rec,"delayTimeValue"))
        if (length or 0)<=0 and (delay or 0)<=0:continue
        version=first(rec,"alertCLocationTableNumber"); country=first(rec,"alertCLocationCountryCode")
        if country=="8" and version:
            if version not in tables:tables[version]=vild(version)
            ids=[e.text for e in rec.iter() if tag(e)=="specificLocation" and e.text]
            locations=[tables[version][i] for i in ids if i in tables[version]]
        else:locations=[]
        roads=list(dict.fromkeys([text(r.get("ROADNUMBER"),20) for r in locations if r.get("ROADNUMBER")]+[text(first(rec,"roadNumber"),20)]))
        roads=[r for r in roads if r]
        places=list(dict.fromkeys(text(r.get("FIRST_NAME"),80) for r in locations if r.get("FIRST_NAME")))
        if not roads:unmapped+=1
        rows.append({"kaart_id":rec.attrib.get("id","")[:160],"wegen":roads,"locaties":places[:3],"lengte_km":round(length/1000,1) if length is not None else None,"vertraging_min":round(delay/60) if delay is not None else None, "soort":first(rec,"abnormalTrafficType"),"bijgewerkt":first(rec,"situationRecordVersionTime"),"begon":start.isoformat() if start else None,"begon_epoch":int(start.timestamp()) if start else None})
    roads_requested=set(re.findall(r"\b[an]\s*\d{1,3}\b",query,re.I))
    wanted={x.replace(" ","").upper() for x in roads_requested}
    if wanted: selected=[r for r in rows if wanted.intersection(r["wegen"])]
    else:selected=rows
    selected.sort(key=lambda r:((r["vertraging_min"] or 0),(r["lengte_km"] or 0)),reverse=True)
    return {"beschikbaar":True,"bron":"NDW Actueel beeld (situatieberichten, ongevalideerd); met officiële VILD-locatietabel","url":NDW,"publicatie_lokaal":local(stamp),"meldingen_nederland":len(rows),"matchende_meldingen":len(selected),"wegfilter":sorted(wanted),"onbekende_weglocaties":unmapped, "items":selected[:8],"monitor_items":selected[:160],"monitor_volledig":len(selected)<=160,"opgehaald":now().isoformat(),"publicatie_utc":stamp.isoformat(),"publicatie_epoch":int(stamp.timestamp()),"opgehaald_epoch":int(now().timestamp()),"beperking":"Dit zijn gemelde files, niet gegarandeerd alle vertragingen; geen berekende reistijd of volledige route. Plaatsnamen zonder wegfilter zijn niet route-gefilterd."}

def scout_connectivity_probe(client_class=None,registry=None,cooldown=provider_backoff):
    """One benign conventional provider call, only if authorized keyed search
    is unavailable. Never run a recurring test or retry an actual failure."""
    try:
        if client_class is None or registry is None:
            from ddgs import DDGS
            from ddgs.engines import ENGINES
            client_class=DDGS;registry=ENGINES
    except ImportError:return scout_failure(["zoekbibliotheek_ontbreekt"])
    engines=enabled_search_engines(registry,"text")
    if not engines:return scout_failure(["zoekdienst_geen_ingeschakelde"])
    for name,provider in engines:
        if cooldown(provider):continue
        try:
            with client_class(timeout=5) as client:raw=client.text("KNMI Koninklijk Nederlands Meteorologisch Instituut",region="nl-nl",max_results=5,backend=name)
            if not isinstance(raw,list):return scout_failure(["zoekdienst_onbereikbaar"])
            rows=[]
            for row in raw[:5]:
                if not isinstance(row,dict):continue
                url=row.get("url") or row.get("href");title=text(row.get("title"),140)
                if not isinstance(url,str) or not title:continue
                u=urllib.parse.urlsplit(url)
                if u.scheme=="https" and u.hostname in ("www.knmi.nl","knmi.nl") and not u.username and not u.password and not u.port and not u.query and not u.fragment:rows.append({"title":title,"url":url})
            return {"beschikbaar":True,"provider":name,"results":rows}
        except Exception as exc:
            code,wait=search_error(exc);cooldown(provider,wait);return scout_failure([code])
    return scout_failure(["zoekdienst_wachttijd"])

def known_source_read(row, reader=scout_page,matrix_candidates=None):
    """One previously logged canonical source. Never discover other URLs."""
    if not isinstance(row,dict):return {}
    fields=("url","titel","bron","brontype","research_lens","datum")
    if not isinstance(row.get("url"),str) or not text(row.get("titel"),180) or row.get("brontype") not in ("primaire_bron","publicatie","ervaringsbericht") or row.get("research_lens") not in ("official","reviews","experiences","provider","general"):return {}
    import public_form as f
    try:
        u=f.check_url(row["url"],initial=True)
        if u.geturl()!=row["url"] or u.hostname!=row.get("bron") or u.query or u.fragment:return {}
        result=reader(row["url"],time.monotonic()+22,**({"matrix_candidates":matrix_candidates} if matrix_candidates else {}))
        if not isinstance(result,dict) or result.get("bronstatus")!="gelezen" or not isinstance(result.get("broninhoud"),str) or result.get("page_identity",{}).get("host")!=row.get("bron"):return {}
        out={k:row.get(k) for k in fields}
        # Do not return or follow links found on this page.
        out.update({k:result[k] for k in ("broninhoud","bronstatus","page_identity","datum","comparison_observations") if k in result})
        return out
    except Exception:return {}

def known_source_inventory(row,reader=scout_page):
    if not isinstance(row,dict) or not isinstance(row.get("url"),str):return {}
    import public_form as f
    try:
        u=f.check_url(row["url"],initial=True)
        if u.geturl()!=row["url"] or u.hostname!=row.get("bron") or u.query or u.fragment:return {}
        result=reader(row["url"],time.monotonic()+22,inventory=True)
        if not isinstance(result,dict) or result.get("page_identity",{}).get("host")!=row.get("bron") or not isinstance(result.get("inventory"),dict):return {}
        return {"url":row["url"],"page_identity":result["page_identity"],"inventory":result["inventory"]}
    except Exception:return {}

def main(d):
    mode=d.get("modus");q=d.get("zoekterm","")
    if mode=="scout_probe":return scout_connectivity_probe()
    if mode=="known_source_read":return known_source_read(d.get("source"),matrix_candidates=d.get("matrix_candidates"))
    if mode=="known_source_inventory":return known_source_inventory(d.get("source"))
    if mode=="memo_media":return public_memo_photo(q,d.get("source_url",""),d.get("variant"),time.monotonic()+10.0) or {}
    if mode in ("deep_web","targeted_discovery"):
        def progress(phase,batches,candidates,inspected):print(json.dumps({"progress":{"phase":phase,"batches":batches,"candidates":candidates,"inspected":inspected}},separators=(",",":")),flush=True)
        def ask_tavily(index):
            print(json.dumps({"tavily_request":index},separators=(",",":")),flush=True)
            line=sys.stdin.readline(128_001)
            if len(line)>128_000:return {}
            try:return json.loads(line)
            except Exception:return {}
        def attempt_hook(fingerprint):
            print(json.dumps({"attempt_fingerprint":fingerprint},separators=(",",":")),flush=True)
            line=sys.stdin.readline(1000)
            try:return json.loads(line).get("ok") is True
            except Exception:return False
        def discovery_hook(rows):
            print(json.dumps({"discovery_update":rows},ensure_ascii=False,separators=(",",":")),flush=True)
            line=sys.stdin.readline(1000)
            try:return json.loads(line).get("ok") is True
            except Exception:return False
        def read_hook(rows):
            print(json.dumps({"read_update":rows},ensure_ascii=False,separators=(",",":")),flush=True)
            line=sys.stdin.readline(1000)
            try:return json.loads(line).get("ok") is True
            except Exception:return False
        if mode=="targeted_discovery":return targeted_discovery(q,d.get("lens"),time.monotonic()+min(25,max(5,int(d.get("budget_sec",20)))),d.get("known_fingerprints"),d.get("known_discovered"),attempt_hook,discovery_hook)
        return deep_search(q,d.get("local_review"),d.get("desired",5),progress,d.get("budget_sec",360),d.get("tavily_count",0),ask_tavily,d.get("recept") is True,d.get("review_comparison") is True,d.get("comparison_attempt",0),d.get("known_fingerprints"),d.get("verified_urls"),d.get("refinements"),d.get("tavily_fingerprints"),attempt_hook if d.get("durable_evidence") is True else None,discovery_hook if d.get("durable_evidence") is True else None,d.get("known_discovered"),d.get("prior_candidates"),read_hook if d.get("durable_evidence") is True else None,d.get("sustained_search") is True,d.get("analysis_pipeline") is True)
    if mode=="verkeer":return traffic(q)
    if mode in ("nieuws","web"):return search(mode,q,d.get("recept") is True,d.get("scout") is True,d.get("budget_sec",25),d.get("local_review"))
    return failed("Onbekende openbare bron.")
if __name__=="__main__":
    try:
        # Only the native local initial request can include durable public
        # fingerprints and metadata; provider response IPC stays at 128KB.
        initial=sys.stdin.readline(512_001)
        if len(initial)>512_000:raise ValueError("initial request too large")
        result=main(json.loads(initial))
    except Exception: result=failed("De openbare bron is tijdelijk niet bereikbaar of niet leesbaar.")
    print(json.dumps(result,ensure_ascii=False,allow_nan=False))
