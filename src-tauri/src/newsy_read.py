"""Full ARTICLE TEXT reader: licensed text and explicitly permitted transient analysis.
Raw text from summary-only sources stays transient; storage is a separate native gate.
No cookies, paywalls, arbitrary URLs, model instructions or media fetching.
"""
import json
import html
import re
import sys
import time
from html.parser import HTMLParser
from urllib.parse import urlsplit,unquote
from urllib.robotparser import RobotFileParser

TRANSIENT={"Wynia’s Week"}
POLICY={
    "Global Voices":("globalvoices.org","CC BY 3.0","https://creativecommons.org/licenses/by/3.0/","https://globalvoices.org/about/global-voices-attribution-policy/"),
    "Europese Commissie":("commission.europa.eu","CC BY 4.0","https://creativecommons.org/licenses/by/4.0/","https://commission.europa.eu/legal-notice_en"),
    "CBS":("www.cbs.nl","CC BY 4.0","https://creativecommons.org/licenses/by/4.0/","https://www.cbs.nl/nl-nl/over-ons/website/copyright"),
    "Rijksoverheid":("www.rijksoverheid.nl","CC0 1.0","https://creativecommons.org/publicdomain/zero/1.0/","https://www.rijksoverheid.nl/service/copyright"),
    "KNMI":("www.knmi.nl","CC0 1.0","https://creativecommons.org/publicdomain/zero/1.0/","https://www.knmi.nl/copyright"),
    "Wynia’s Week":("www.wyniasweek.nl","Eigen samenvatting (max. 150 woorden)","https://www.wyniasweek.nl/wat-is-wynias-week/","https://www.wyniasweek.nl/wat-is-wynias-week/"),
    "GOV.UK":("www.gov.uk","OGL v3.0","https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/","https://www.gov.uk/help/reuse-govuk-content"),
}
VOID={"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}
BLOCK={"p","h1","h2","h3","h4","h5","li","blockquote","dt","dd","tr","td","th","div","section","article","main","br"}
MEDIA={"figure","figcaption","img","picture","video","audio","svg","iframe","embed","object","canvas"}
IGNORE={"script","style","nav","footer","aside","header","form","noscript","button","input","template","select"}
MAX_TEXT=24000
MAX_BLOCKS=180

def normalized(text):
    return " ".join(str(text).split())

def eligible_url(source,url):
    if source not in POLICY or not isinstance(url,str) or len(url)>500 or re.search(r"[\\\x00-\x20\x7f]",url):return False
    try:
        p=urlsplit(url)
        if p.scheme!="https" or p.netloc!=POLICY[source][0] or p.port is not None or p.query or p.fragment or p.username or p.password:return False
        path=p.path
        if source=="Wynia’s Week":return bool(re.fullmatch(r"/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",path)) and path.strip("/") not in {"wat-is-wynias-week","contact","privacyverklaring","algemene-voorwaarden-vandorp-uitgevers"}
        if source=="Global Voices":return bool(re.fullmatch(r"/20\d\d/\d\d/\d\d/[a-zA-Z0-9][a-zA-Z0-9_-]{1,275}/?",path))
        if source=="KNMI":return bool(re.fullmatch(r"/over-het-knmi/nieuws/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",path))
        if source=="GOV.UK":return bool(re.fullmatch(r"/government/news/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",path))
        if source=="Rijksoverheid":return bool(re.fullmatch(r"/actueel/nieuws/20\d\d/\d\d/\d\d/[A-Za-z0-9][A-Za-z0-9_-]{1,275}/?",path))
        if source=="Europese Commissie":return bool(re.fullmatch(r"/news-and-media/news/[a-zA-Z0-9][a-zA-Z0-9_-]{1,275}_(?:en|nl)/?",path))
        return bool(re.fullmatch(r"/nl-nl/nieuws/20\d\d/\d{1,2}/[a-zA-Z0-9][a-zA-Z0-9_-]{1,275}/?",path))
    except (ValueError,TypeError):return False

def outcome(source,url,status,reason):
    return {"status":status,"reason":reason,"source_url":url if eligible_url(source,url) else ""}

# Only media explicitly linked in the same publisher article caption.
# Never infer the blanket article license applies to a photo, nor use OG images.
def commons_file(url):
    try:
        p=urlsplit(url)
        if p.scheme!="https" or p.netloc!="commons.wikimedia.org" or p.query or p.fragment:return None
        name=unquote(p.path)
        if not name.startswith("/wiki/File:"):return None
        name=name[11:].replace(" ","_")
        if not re.fullmatch(r"[^/\\?#%:<>@|\[\]{}\x00-\x20]{1,180}\.(?:jpg|jpeg|png)",name,re.I) or len(name)>180:return None
        return name
    except (ValueError,TypeError):return None
def figure_candidate(data):
    if data["images"]!=1 or len(data["files"])!=1 or data["bad"]:return None
    caption=normalized(" ".join(data["parts"]))
    if not 10<=len(caption)<=220 or re.search(r"[@<>|]|://|screenshot|all rights reserved|alle rechten voorbehouden|by-nc|by-nd|permission required",caption,re.I):return None
    # Caption must explicitly assert an accepted license. Conflicting licenses
    # or generic CC logo links cannot authorize the image.
    licenses=set(re.findall(r"\bCC BY(?:-SA)? [234]\.0\b",caption,re.I))
    licenses={x.upper() for x in licenses}
    if re.search(r"\bCC0(?: 1\.0)?\b",caption,re.I):licenses.add("CC0 1.0")
    elif re.search(r"\bpublic domain\b",caption,re.I):licenses.add("Public domain")
    if len(licenses)!=1:return None
    return {"fileName":next(iter(data["files"])),"caption":caption,"license":next(iter(licenses))}

class ArticleReader(HTMLParser):
    def __init__(self,source):
        super().__init__(convert_charrefs=True)
        self.source=source
        self.stack=[]
        self.blocks=[]
        self.pending=[]
        self.complete=0
        self.started=0
        self.active=False
        self.closed_html=False
        self.media_omitted=False
        self.figure=None
        self.media_candidate=None
        self.author=""
        self.restricted=False
        self.paywall=False
        self.suspicious=False
        self.oversized=False
        self.size=0
    def flush(self):
        value=normalized(" ".join(self.pending));self.pending=[]
        if not value:return
        self.size+=len(value)
        if len(self.blocks)>=MAX_BLOCKS or self.size>MAX_TEXT:self.oversized=True;return
        self.blocks.append(value)
    def is_root(self,tag,attrs):
        classes=set(attrs.get("class","").split())
        if self.source=="Wynia’s Week":return tag=="div" and "the-content" in classes and any(t=="article" for t,_,_,_ in self.stack)
        if self.source=="KNMI":return tag=="div" and "datacenter-detail__columns" in classes and any(t=="main" and a.get("id")=="mainBody" for t,a,_,_ in self.stack)
        if self.source=="GOV.UK":return tag=="article" and any(t=="main" and a.get("id")=="govuk-api" for t,a,_,_ in self.stack)
        if self.source=="Rijksoverheid":return tag=="main" and attrs.get("id")=="main-content" and "is-news-document" in classes
        if self.source=="Global Voices":return tag=="div" and "entry" in classes and any("full-article" in a.get("class","").split() for _,a,_,_ in self.stack)
        if self.source=="Europese Commissie":return tag=="article" and "ecl-card" not in classes and any(t=="main" and a.get("id")=="main-content" for t,a,_,_ in self.stack) and any(a.get("id")=="block-ewcms-theme-main-page-content" for _,a,_,_ in self.stack)
        return tag=="article" and any(t=="main" and a.get("id")=="main" for t,a,_,_ in self.stack)
    def handle_starttag(self,tag,attrs):
        a={k:(v or "") for k,v in attrs};classes=set(a.get("class","").lower().split())
        if tag=="meta":
            key=(a.get("name") or a.get("property") or "").lower();v=a.get("content","")
            if key=="author" and self.source in {"Global Voices","Wynia’s Week"}:self.author=normalized(v)[:160]
            if key in {"robots","googlebot","bingbot","tdm-reservation","ai-policy"} and re.search(r"\b(?:noai|no-?ml|no-?tdm|nosnippet|no-?archive)\b",v,re.I):self.restricted=True
            if key in {"tdm-reservation","tdm:reservation"} and v.strip() in {"1","true"}:self.restricted=True
            if key in {"rights","dc.rights","copyright"} and self.source not in TRANSIENT and re.search(r"all rights reserved|alle rechten voorbehouden",v,re.I):self.restricted=True
        root=self.is_root(tag,a)
        if root:
            self.started+=1
            if self.active:self.suspicious=True
            self.active=True
        parent_blocked=bool(self.stack and self.stack[-1][2])
        hidden=tag in IGNORE or tag in MEDIA or "wp-caption" in classes or "hidden" in a or a.get("aria-hidden")=="true" or "visually-hidden" in classes or bool(re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style",""),re.I))
        if self.active and tag in MEDIA:self.media_omitted=True
        # Only the official news template's text sections are in scope. Never
        # infer rights for ancillary material; unknown sections fail closed.
        if self.source=="Rijksoverheid" and self.active and self.stack and self.stack[-1][3]:
            if tag=="div" and classes.intersection({"meta-data","__cq-feedback-bar"}):hidden=True
            elif tag in MEDIA:pass
            elif tag!="div" or not classes.intersection({"intro","rich-text"}):self.suspicious=True;hidden=True
        if self.source=="KNMI" and self.active:
            if self.stack and self.stack[-1][3]:
                if tag=="div" and classes.intersection({"datacenter-detail__main","content-blocks"}):pass
                elif tag=="div" and classes.intersection({"columns","wrapper","padding-top-20"}):hidden=True
                elif tag=="div" and not classes:hidden=True
                else:self.suspicious=True;hidden=True
            if classes.intersection({"publication-author","liveblog-head","external-content-placeholder","external-content-wrapper","image-source"}):hidden=True
        # The exact figure/wp-caption must be inside the recognized full
        # article; one image, one file reference within the caption itself.
        if self.source not in ("Rijksoverheid","KNMI","GOV.UK",*TRANSIENT) and self.active and self.figure is None and not parent_blocked and (tag=="figure" or tag=="div" and "wp-caption" in classes) and "hidden" not in a and a.get("aria-hidden")!="true" and not re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style",""),re.I):
            self.figure={"depth":len(self.stack),"tag":tag,"images":0,"files":set(),"caption_depth":None,"parts":[],"bad":False}
        f=self.figure
        if f is not None:
            if tag in {"script","iframe","video","audio","object","embed"} or "hidden" in a or a.get("aria-hidden")=="true" or "visually-hidden" in classes or re.search(r"display\s*:\s*none|visibility\s*:\s*hidden",a.get("style",""),re.I):f["bad"]=True
            if tag=="img":f["images"]+=1
            if tag=="figcaption" or "wp-caption-text" in classes:
                if f["caption_depth"] is not None:f["bad"]=True
                else:f["caption_depth"]=len(self.stack)
            if tag=="a" and f["caption_depth"] is not None and (name:=commons_file(a.get("href",""))):f["files"].add(name)
        if self.active and classes.intersection({"paywall","subscription-wall","article-paywall"}):self.paywall=True
        if self.active and classes.intersection({"captcha-container","read-more-gate"}):self.restricted=True
        if self.active and not parent_blocked and not hidden and tag in BLOCK:self.flush()
        if tag not in VOID:self.stack.append((tag,a,parent_blocked or hidden,root))
    def handle_startendtag(self,tag,attrs):
        self.handle_starttag(tag,attrs)
        if tag not in VOID:self.handle_endtag(tag)
    def handle_endtag(self,tag):
        if tag=="html":self.closed_html=True
        index=next((i for i in range(len(self.stack)-1,-1,-1) if self.stack[i][0]==tag),None)
        if index is None:return
        was_active=self.active
        f=self.figure
        if f is not None:
            if index<=f["depth"]:
                if index==f["depth"] and tag==f["tag"] and self.media_candidate is None:self.media_candidate=figure_candidate(f)
                self.figure=None
            elif f["caption_depth"] is not None and index<=f["caption_depth"]:f["caption_depth"]=None
        closing=self.stack[index:]
        if was_active and not self.stack[-1][2] and tag in BLOCK:self.flush()
        roots=[i for i,v in enumerate(closing) if v[3]]
        if roots:
            if len(roots)!=1 or roots[0]!=0 or closing[0][0]!=tag:self.suspicious=True
            self.flush();self.active=False;self.complete+=1
        self.stack=self.stack[:index]
    def handle_data(self,data):
        if self.figure is not None and self.figure["caption_depth"] is not None:
            f=self.figure
            if sum(len(x) for x in f["parts"])+len(data)>500:f["bad"]=True
            else:f["parts"].append(data)
        if not self.active or (self.stack and self.stack[-1][2]) or self.oversized:return
        if data.strip():
            self.pending.append(data)
            if sum(len(x) for x in self.pending)>MAX_TEXT:self.oversized=True;self.pending=[]

def read_markup(source,url,raw,read_at=None):
    if not eligible_url(source,url):return outcome(source,url,"niet_toegestaan","bron_of_pad")
    if not isinstance(raw,str) or len(raw)>1_200_000 or "\ufffd" in raw:return outcome(source,url,"gedeeltelijk","html_onvolledig")
    if source=="GOV.UK":
        # Explicit official read-only Content API: exact live press release.
        # No arbitrary document type, withdrawn content, media or attachments.
        try:
            packet=json.loads(raw);details=packet["details"];body=details["body"];description=packet["description"]
            if packet.get("base_path")!=urlsplit(url).path or packet.get("schema_name")!="news_article" or packet.get("document_type")!="press_release" or packet.get("locale")!="en" or packet.get("withdrawn_notice") or not isinstance(body,str) or not isinstance(description,str) or not body.strip():raise ValueError("schema")
            if re.search(r"©|\b(?:third.party copyright|all rights reserved|used with permission|reproduced with permission|not (?:covered|licensed) under)\b",body,re.I):return outcome(source,url,"niet_toegestaan","derdenrechten")
            raw='<html><main id="govuk-api"><article><p>'+html.escape(description)+'</p>'+body+'</article></main></html>'
        except (ValueError,TypeError,KeyError):return outcome(source,url,"gedeeltelijk","artikelstructuur_onbevestigd")

    if re.search(r'''["']isAccessibleForFree["']\s*:\s*(?:false|["']false["'])''',raw,re.I):return outcome(source,url,"niet_toegestaan","betaalmuur")
    if re.search(r'''["'](?:tdm-reservation|tdm:reservation)["']\s*:\s*(?:1|["']1["']|true)''',raw,re.I):return outcome(source,url,"niet_toegestaan","rechten_voorbehouden")
    reader=ArticleReader(source)
    try:reader.feed(raw);reader.close()
    except Exception:return outcome(source,url,"gedeeltelijk","html_onvolledig")
    if reader.paywall:return outcome(source,url,"niet_toegestaan","betaalmuur")
    if reader.restricted:return outcome(source,url,"niet_toegestaan","rechten_of_toegang")
    if reader.started!=1 or reader.complete!=1 or reader.active or reader.suspicious or not reader.closed_html:return outcome(source,url,"gedeeltelijk","artikelstructuur_onbevestigd")
    if reader.oversized:return outcome(source,url,"gedeeltelijk","artikel_te_groot")
    content="\n".join(reader.blocks)
    if re.search(r"\b(?:verify that you are human|access denied|enable javascript to continue|sign in to continue reading|subscribe to continue reading|log in om verder te lezen|abonneer.{0,45}verder te lezen|all rights reserved|alle rechten voorbehouden|not covered by the creative commons license|niet onder de creative commons)\b",content,re.I):return outcome(source,url,"niet_toegestaan","rechten_of_toegang")
    # Explicit third-party republication or third-party rights notices.
    # A linked outside source is not auto-visited or copied.
    if re.search(r"\b(?:this (?:article|story|piece) (?:was |is )?(?:originally published|republished|reprinted|translated) (?:on|in|from|by)|originally appeared (?:on|in)|republished (?:here )?with permission|reprinted with permission|dit artikel (?:is )?(?:eerder|oorspronkelijk) (?:verschenen|gepubliceerd)|auteursrechtelijke uitzondering|third.party copyright)\b",content,re.I):return outcome(source,url,"niet_toegestaan","derdenrechten")
    if source in ("Rijksoverheid","KNMI","GOV.UK") and re.search(r"©|\b(?:auteursrecht(?:elijk)?(?:e)? (?:rust|beschermd|voorbehouden|beperking)|copyright|hergebruik (?:niet toegestaan|verboden)|rechten van derden)\b",content,re.I):return outcome(source,url,"niet_toegestaan","derdenrechten")
    if len(content)<100 or len(content.split())<18:return outcome(source,url,"gedeeltelijk","artikeltekst_onbevestigd")
    author=reader.author if source in {"Global Voices","Wynia’s Week"} else source
    if not author or len(author)>160 or any(ord(c)<32 for c in author):return outcome(source,url,"gedeeltelijk","auteur_onbevestigd")
    _,license,license_url,policy_url=POLICY[source]
    return {"status":"volledig","reason":"volledige_artikeltekst","source_url":url,"author":author,"license":license,"license_url":license_url,"policy_url":policy_url,"paragraphs":reader.blocks,"word_count":len(content.split()),"read_at":int(time.time() if read_at is None else read_at),"media_omitted":reader.media_omitted or source=="GOV.UK" or source in TRANSIENT,"media_candidate":reader.media_candidate}

def fetch_open_article(source,url,deadline,robots_allowed=lambda _:True):
    """Fixed exact licensed article paths; reuse DNS pinning/TLS primitives.
    General form-reader date/field-value heuristic remains unchanged.
    No cookies, cross-origin request, dynamic action, or protected-page fallback.
    """
    import public_form
    import urllib.parse
    initial=url
    for _ in range(2):
        if not eligible_url(source,url) or url.rstrip("/")!=initial.rstrip("/") or not robots_allowed(url):raise ValueError("article_path")
        p=urlsplit(url)
        remaining=deadline-time.monotonic()
        if remaining<=0:raise TimeoutError("deadline")
        addresses=public_form.pinned_addresses(p.hostname)
        address=next((x for x in addresses if ":" not in x),addresses[0])
        conn=public_form.PinnedHTTPS(p.hostname,address)
        conn.timeout=max(.1,min(7.,remaining))
        try:
            conn.request("GET",("/api/content"+p.path if source=="GOV.UK" else p.path),headers={"Accept":"application/json" if source=="GOV.UK" else "text/html,application/xhtml+xml","Accept-Encoding":"identity","User-Agent":"FocusPublicLookup/1.0","Connection":"close"})
            r=conn.getresponse()
            if r.status in (301,302,307,308):
                if source=="GOV.UK":raise ValueError("redirect")
                redirect=r.getheader("Location")
                if not redirect:raise ValueError("redirect")
                url=urllib.parse.urljoin(url,redirect)
                continue
            if r.status!=200:raise ValueError("http_status")
            headers=" ".join(r.getheader("X-Robots-Tag"," ").split())
            if re.search(r"\b(?:noai|no-?ml|no-?tdm|nosnippet|no-?archive)\b",headers,re.I) or r.getheader("TDM-Reservation","").strip()=="1":
                return url,None
            if r.getheader("Content-Encoding","identity").lower() not in ("identity","") or r.getheader("Content-Disposition"):raise ValueError("encoding")
            content_type=r.getheader("Content-Type","")
            if content_type.split(";",1)[0].strip().lower() not in (("application/json",) if source=="GOV.UK" else ("text/html","application/xhtml+xml")):raise ValueError("content_type")
            length=r.getheader("Content-Length")
            if length and (not length.isdigit() or int(length)>1_200_000):raise ValueError("length")
            data=bytearray()
            while len(data)<=1_200_000:
                if time.monotonic()>=deadline:raise TimeoutError("deadline")
                chunk=r.read(min(65536,1_200_001-len(data)))
                if not chunk:break
                data.extend(chunk)
            if len(data)>1_200_000 or length and len(data)!=int(length):raise ValueError("incomplete")
            charset=re.search(r"charset\s*=\s*[\"']?([\w-]+)",content_type,re.I)
            enc=charset.group(1).lower() if charset else "utf-8"
            if enc not in ("utf-8","utf8","iso-8859-1","latin-1","windows-1252","us-ascii"):raise ValueError("charset")
            return url,data.decode(enc,errors="strict")
        finally:conn.close()
    raise ValueError("redirect")

def read_article(source,url,fetch=None,deadline=None):
    if not eligible_url(source,url):return outcome(source,url,"niet_toegestaan","bron_of_pad")
    import public_form
    robots_fetch=fetch or public_form.fetch_page
    deadline=time.monotonic()+12 if deadline is None else deadline
    try:
        origin=POLICY[source][0]
        _,robots=robots_fetch("https://"+origin+"/robots.txt",origin,deadline=deadline,robots=True,redirects=False)
        # Explicit unreadable/empty policy: no automated fetch without proof.
        if not robots.strip():return outcome(source,url,"niet_beschikbaar","robots_onbevestigd")
        evaluator=RobotFileParser();evaluator.parse(robots.splitlines())
        if not evaluator.can_fetch("FocusPublicLookup",url) or source=="GOV.UK" and not evaluator.can_fetch("FocusPublicLookup","https://www.gov.uk/api/content"+urlsplit(url).path):return outcome(source,url,"niet_toegestaan","robots")
        final,html=fetch(url,origin,deadline=deadline,redirects=True,redirect_check=lambda target:eligible_url(source,target) and evaluator.can_fetch("FocusPublicLookup",target),maximum=1_200_000,timeout_limit=7) if fetch else fetch_open_article(source,url,deadline,lambda target:evaluator.can_fetch("FocusPublicLookup",target))
        if html is None:return outcome(source,url,"niet_toegestaan","rechten_voorbehouden")
        # No article replacement, consent wall or cross-host fallback.
        if final.rstrip("/")!=url.rstrip("/"):return outcome(source,url,"gedeeltelijk","andere_artikelverwijzing")
        return read_markup(source,url,html)
    except Exception:return outcome(source,url,"niet_beschikbaar","bron_onbereikbaar")

if __name__=="__main__":
    try:
        raw=sys.stdin.buffer.read(4097)
        if len(raw)>4096:raise ValueError("input")
        data=json.loads(raw)
        if not isinstance(data,dict) or set(data)!={"source","url"}:raise ValueError("input")
        result=read_article(data["source"],data["url"])
    except Exception:result={"status":"niet_beschikbaar","reason":"ongeldige_invoer","source_url":""}
    print(json.dumps(result,ensure_ascii=False,separators=(",",":")))
