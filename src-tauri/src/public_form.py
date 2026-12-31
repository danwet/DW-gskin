"""Bounded public HTML GET lookup. No JS, browser profile, cookies, credentials or POST.
Called with a JSON request over stdin; stdout is a single result object. Never log inputs.
"""
import hashlib
import html.parser
import http.client
import ipaddress
import json
import re
import socket
import ssl
import sys
import time
import urllib.parse as u

MAX_BODY = 600_000
MAX_URL = 500
MAX_FIELDS = 4
MAX_VALUE = 120
MAX_TEXT = 6000
MAX_RESPONSE = 24_000

class Refusal(Exception):
    pass

def refuse(message):
    raise Refusal(message)

def check_url(raw, initial=False):
    if not isinstance(raw, str) or not raw or len(raw) > (MAX_URL if initial else 1500) or re.search(r'[\x00-\x20\x7f\\]|%(?:0[0-9a-f]|1[0-9a-f]|7f)', raw, re.I):
        refuse('Ongeldig openbaar webadres.')
    try:
        p = u.urlsplit(raw)
        host = p.hostname or ''
        port = p.port
    except ValueError:
        refuse('Ongeldig openbaar webadres.')
    if p.scheme != 'https' or p.username is not None or p.password is not None or port not in (None, 443) or p.fragment or (initial and p.query):
        refuse('Gebruik een openbaar HTTPS-adres zonder inloggegevens, query of fragment.')
    host = host.lower().rstrip('.')
    if not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?', host) or '.' not in host or '..' in host or host.endswith(('.local','.localhost','.lan','.internal','.home','.ts.net','.test','.invalid','.onion')):
        refuse('Lokale en privé-adressen zijn niet toegestaan.')
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        refuse('Gebruik een openbare domeinnaam, geen IP-adres.')
    # Reject numeric IPv4 shorthand and malformed/noncanonical DNS name.
    if not re.search(r'[a-z]', host.split('.')[-1]) or any(not x or len(x)>63 or x[0]=='-' or x[-1]=='-' for x in host.split('.')):
        refuse('Ongeldige openbare domeinnaam.')
    path = u.unquote(u.unquote(p.path or '/'))
    if DANGEROUS.search(path) or PRIVATE.search(path) or PRIVATE_VALUE.search(path) or path.startswith('//') or re.search(r'[\\\x00-\x20\x7f]|(?:^|/)\.\.(?:/|$)',path) or re.search(r'%(?:25|2f|5c)',p.path,re.I):
        refuse('Dit webadres lijkt niet op een alleen-lezen zoekpagina.')
    for key,value in u.parse_qsl(p.query,keep_blank_values=True,max_num_fields=24):
        if DANGEROUS.search(key) or PRIVATE.search(key) or (key.lower() in ('action','op','operation','cmd','do') and DANGEROUS.search(value)):
            refuse('Het webadres bevat een niet-ondersteunde actie of privéparameter.')
    return u.SplitResult('https',host,p.path or '/',p.query,'')

def global_ip(s):
    try:
        if '%' in s:return False
        ip = ipaddress.ip_address(s)
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return ip.is_global and not (ip.is_multicast or ip.is_unspecified or ip.is_reserved or ip.is_loopback or ip.is_link_local)
    except ValueError:
        return False

def pinned_addresses(host, resolver=socket.getaddrinfo):
    try:
        answers = resolver(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        refuse('De openbare website is niet bereikbaar.')
    addresses = list(dict.fromkeys(x[4][0] for x in answers))
    if not addresses or len(addresses)>24 or any(not global_ip(x) for x in addresses):
        refuse('De website verwijst naar een privé- of ongeldig netwerkadres.')
    return addresses

class PinnedHTTPS(http.client.HTTPSConnection):
    """Use the validated IP, but original hostname for Host, SNI and TLS checks."""
    def __init__(self, host, ip):
        super().__init__(host,443,timeout=5,context=ssl.create_default_context())
        self._create_connection = lambda _address, timeout, source_address=None: socket.create_connection((ip,443), timeout, source_address)

def fetch_page(raw, origin=None, *, deadline=None, robots=False, redirects=True, redirect_check=None, maximum=MAX_BODY, timeout_limit=4):
    # The public Scout reader may use a bounded larger HTML budget; normal
    # form lookups retain their existing defaults and same-origin rules.
    maximum=max(1,min(1_200_000,int(maximum)))
    timeout_limit=max(.1,min(7,float(timeout_limit)))
    for _ in range(4):
        if deadline is not None and time.monotonic()>=deadline:refuse("Openbare brontermijn verstreken.")
        p = check_url(raw)
        if origin is None:
            origin = p.netloc
        if p.netloc != origin:
            refuse('De website verwijst naar een ander domein; lookup gestopt.')
        addresses = pinned_addresses(p.hostname)
        # Prefer IPv4 where available, but still validate every DNS answer.
        ip = next((x for x in addresses if ':' not in x), addresses[0])
        c = PinnedHTTPS(p.hostname,ip)
        if deadline is not None:c.timeout=max(.1,min(timeout_limit,deadline-time.monotonic()))
        try:
            path = u.urlunsplit(('', '', p.path, p.query, ''))
            c.request('GET',path,headers={'Accept':'text/plain' if robots else 'text/html,application/xhtml+xml','Accept-Encoding':'identity','User-Agent':'FocusPublicLookup/1.0','Connection':'close'})
            r=c.getresponse()
            if r.status in (301,302,303,307,308):
                if not redirects:refuse("De openbare bron verwijst door; bron niet gelezen.")
                redirect=r.getheader('Location')
                if not redirect:
                    refuse('De openbare website gaf geen geldige verwijzing.')
                raw=u.urljoin(p.geturl(),redirect)
                if redirect_check is not None:
                    target=check_url(raw,initial=True)
                    if target.netloc!=origin or not redirect_check(target.geturl()):refuse('De openbare bronverwijzing is niet toegestaan.')
                continue
            if robots and r.status in (404,410):return p.geturl(),""
            if r.status != 200:
                refuse('De openbare website geeft geen bruikbaar zoekresultaat.')
            if r.getheader('Content-Encoding','identity').lower() not in ('identity','') or r.getheader('Content-Disposition'):
                refuse('Downloads en niet-HTML-antwoorden zijn niet ondersteund.')
            content=r.getheader('Content-Type','')
            if content.lower().split(';',1)[0].strip() not in (('text/plain',) if robots else ('text/html','application/xhtml+xml')):
                refuse('De website gaf geen HTML-resultaat.')
            length=r.getheader('Content-Length')
            if length and (not length.isdigit() or int(length)>maximum):
                refuse('De openbare pagina is te groot.')
            body=bytearray()
            while len(body)<=maximum:
                if deadline is not None and time.monotonic()>=deadline:refuse('Openbare brontermijn verstreken.')
                chunk=r.read(min(65536,maximum+1-len(body)))
                if not chunk:break
                body.extend(chunk)
            if len(body)>maximum:
                refuse('De openbare pagina is te groot.')
            charset=re.search(r'charset\s*=\s*["\']?([\w-]+)',content,re.I)
            encoding=charset.group(1).lower() if charset else 'utf-8'
            if encoding not in ('utf-8','utf8','iso-8859-1','latin-1','windows-1252','us-ascii'):
                refuse('De tekencodering van deze pagina wordt niet ondersteund.')
            return p.geturl(),body.decode(encoding,errors='replace')
        except (OSError,http.client.HTTPException,UnicodeError):
            refuse('De beveiligde openbare website kon niet worden gelezen.')
        finally:
            c.close()
    refuse('Te veel verwijzingen op de openbare website.')

LOOKUP = re.compile(r'(?<![a-z])(?:search|zoeken|zoek|opzoeken|lookup|find|filter|raadpleeg|raadplegen|bekijk|tonen|show results|check|resultaten)(?![a-z])',re.I)
DANGEROUS = re.compile(r'(?:password|wachtwoord|passwd|passcode|secret|token|csrf|auth|login|log[ -]?in|sign[ -]?(?:in|up|out)|signout|logout|register|registr|subscribe|unsubscribe|abonneer|delete|remove|verwijder|update|wijzig|save|opslaan|send|verzend|bestel|order|buy|purchase|checkout|payment|credit[ _-]?card|bank|iban|betaal|purchase|reserveer|booking|boek|apply|aanvraag|solliciteer)',re.I)
PRIVATE = re.compile(r'(?:email|e-mail|mailadres|telefoon|phone|mobile|mobiel|postcode|postal|zip[ _-]?code|street|straat|address|adres|house[ _-]?(?:number|no)|huisnummer|geboorte|birth[ _-]?date|bsn|social[ _-]?security|passport|paspoort|identity|identiteit|user[ _-]?name|gebruikersnaam|first[ _-]?name|last[ _-]?name|full[ _-]?name|voornaam|achternaam|surname|contact|account|card[ _-]?number|cvc|cvv|pin[ _-]?code)',re.I)
# Intentionally conservative: private-looking values don't go through generic lookup.
PRIVATE_VALUE=re.compile(r'@|https?://|\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|\b\d{4}\s?[A-Z]{2}\b|(?:\+\d{1,3}[ -]?)?(?:\d[ -]?){8,}|\b\d{4}-\d{2}-\d{2}\b',re.I)
VOID={'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}
SKIP={'script','style','template','noscript','iframe','object','svg','canvas','footer','nav','header'}

def clean(s,n=180):
    return ' '.join(s.split())[:n]

def hidden(a):
    return 'hidden' in a or a.get('aria-hidden','').lower()=='true' or bool(re.search(r'display\s*:\s*none|visibility\s*:\s*hidden',a.get('style',''),re.I))

def fp(parts):
    return hashlib.sha256(json.dumps(parts,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()[:24]

class Page(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack=[];self.forms=[];self.form=None;self.labels={};self.label=None;self.button=None;self.select=None;self.option=None
        self.text=[];self.main_text=[];self.base=False
    def blocked(self):
        return any(x[1] for x in self.stack)
    def handle_starttag(self,tag,attrs):
        a={k:(v or '') for k,v in attrs};skip=self.blocked() or hidden(a) or tag in {'script','style','template','noscript','iframe','object','svg','canvas'}
        if tag not in VOID:
            if len(self.stack)>=128:refuse('De openbare HTML-pagina is te complex.')
            self.stack.append((tag,skip))
        if tag=='base' and a.get('href'):self.base=True
        if skip:return
        if tag=='form':
            if self.form is not None:self.form['invalid']=True;return
            self.form={'attrs':a,'fields':[],'buttons':[],'invalid':False};self.forms.append(self.form);return
        if tag=='label':self.label={'for':a.get('for',''),'text':[],'field':None}
        if not self.form:return
        if tag in ('input','select','textarea'):
            t=a.get('type','text').lower() if tag=='input' else tag
            if t=='hidden':
                if DANGEROUS.search(a.get('name','')) or PRIVATE.search(a.get('name','')):self.form['invalid']=True
                return
            if t in ('submit','button','reset','image'):
                if t=='submit':self.form['buttons'].append({'text':a.get('value',''),'attrs':a})
                return
            if 'form' in a or 'disabled' in a or 'readonly' in a:return
            if len(self.form['fields'])>=24:self.form['invalid']=True;return
            item={'attrs':a,'type':t,'wrap_label':'','options':[]};self.form['fields'].append(item)
            if self.label:self.label['field']=item
            if tag=='select':self.select=item
        elif tag=='option' and self.select is not None:
            self.option={'attrs':a,'text':[]}
        elif tag=='button':
            if a.get('type','submit').lower()=='submit' and 'disabled' not in a:self.button={'attrs':a,'text':[]}
    def handle_startendtag(self,tag,attrs):
        self.handle_starttag(tag,attrs)
        if tag not in VOID:self.handle_endtag(tag)
    def handle_endtag(self,tag):
        i=next((i for i in range(len(self.stack)-1,-1,-1) if self.stack[i][0]==tag),None)
        was_blocked=self.blocked()
        if i is not None:self.stack=self.stack[:i]
        if was_blocked:return
        if tag=='label' and self.label:
            label=clean(' '.join(self.label['text']))
            if self.label['for']:self.labels[self.label['for']]=label
            if self.label['field']:self.label['field']['wrap_label']=label
            self.label=None
        elif tag=='button' and self.button and self.form:
            self.form['buttons'].append({'attrs':self.button['attrs'],'text':clean(' '.join(self.button['text']))});self.button=None
        elif tag=='option' and self.option and self.select is not None:
            a=self.option['attrs'];label=clean(' '.join(self.option['text']),100);value=a.get('value',label)
            if 'disabled' not in a and len(self.select['options'])<40 and value and len(value)<=MAX_VALUE:self.select['options'].append({'waarde':value,'label':label})
            self.option=None
        elif tag=='select':self.select=None
        elif tag=='form':self.form=None;self.button=None;self.select=None
    def handle_data(self,data):
        if self.blocked():return
        if self.label:self.label['text'].append(data)
        if self.button:self.button['text'].append(data)
        if self.option:self.option['text'].append(data)
        t=clean(data,MAX_TEXT)
        if t and not any(tag in SKIP for tag,_ in self.stack):
            if sum(map(len,self.text))<MAX_TEXT*2:self.text.append(t)
            if any(tag in ('main','article') for tag,_ in self.stack) and sum(map(len,self.main_text))<MAX_TEXT*2:self.main_text.append(t)
    def supported(self,url):
        if self.base:return []
        host=check_url(url).netloc;out=[]
        for form in self.forms[:20]:
            a=form['attrs']; buttons=form['buttons']
            if form['invalid'] or a.get('method','get').lower()!='get' or 'onsubmit' in a or 'target' in a or (a.get('enctype','application/x-www-form-urlencoded')!='application/x-www-form-urlencoded') or len(buttons)!=1:
                continue
            button=buttons[0];ba=button['attrs'];bt=clean(button['text'] or ba.get('aria-label','') or ba.get('title',''))
            semantic=clean(' '.join((bt,ba.get('aria-label',''),ba.get('title',''))))
            if not bt or not LOOKUP.search(semantic) or DANGEROUS.search(semantic) or PRIVATE.search(semantic) or PRIVATE_VALUE.search(semantic) or any(k in ba for k in ('formaction','formmethod','formtarget','onclick')):continue
            if ba.get('name','') not in ('','submit','search','zoek') or (ba.get('value') and not LOOKUP.search(ba['value'])):continue
            try:action=check_url(u.urljoin(url,a.get('action') or url))
            except Refusal:continue
            if action.netloc!=host or action.query or DANGEROUS.search(u.unquote(action.path)) or not (LOOKUP.search(action.path) or LOOKUP.search(bt)):
                continue
            fields=[];bad=False;names=set()
            for f in form['fields']:
                fa=f['attrs'];typ=f['type'];name=fa.get('name','')
                label=clean(self.labels.get(fa.get('id',''),'') or f['wrap_label'] or fa.get('aria-label','') or fa.get('placeholder','') or fa.get('title',''))
                combined=' '.join((name,label,fa.get('autocomplete',''),typ))
                if not name or not re.fullmatch(r'[A-Za-z0-9_.\[\]-]{1,60}',name) or name in names or not label or PRIVATE_VALUE.search(label) or typ not in ('text','search','number','select') or DANGEROUS.search(combined) or PRIVATE.search(combined) or name.lower() in ('name','naam','person','persoon','id','identifier') or label.lower() in ('name','naam','person','persoon','id','identifier') or any(k in fa for k in ('onchange','oninput','onfocus','onblur','multiple')):
                    bad=True;break
                names.add(name)
                opts=f['options'] if typ=='select' else []
                if typ=='select' and (not opts or any(PRIVATE_VALUE.search(o['waarde']) or PRIVATE_VALUE.search(o['label']) or PRIVATE.search(o['label']) or DANGEROUS.search(o['label']) for o in opts)):
                    bad=True;break
                v={'id':fp([name,label,typ]),'label':label,'type':typ,'verplicht':'required' in fa}
                if opts:v['opties']=opts
                fields.append((name,v))
            if bad or not fields or len(fields)>MAX_FIELDS:continue
            label=clean(a.get('aria-label','') or bt)
            if DANGEROUS.search(label) or PRIVATE.search(label) or PRIVATE_VALUE.search(label):continue
            fid=fp([action.geturl(),label,bt,[v for _,v in fields]])
            out.append({'id':fid,'label':label,'action':action.geturl(),'fields':fields})
        return out[:5]

def parse_page(html):
    p=Page();p.feed(html);p.close();return p

def public_source(url):
    p=check_url(url)
    return u.urlunsplit((p.scheme,p.netloc,p.path,'',''))

def lookup_request(data, fetch=fetch_page):
    if not isinstance(data,dict) or data.get('actie') not in ('inspect','lookup') or set(data)-{'actie','url','formulier','velden'}:
        refuse('Ongeldige formulieropdracht.')
    initial=check_url(data.get('url'),initial=True)
    source,html=fetch(initial.geturl(),initial.netloc)
    page=parse_page(html);forms=page.supported(source)
    if not forms:
        refuse('Geen ondersteund openbaar zoekformulier. JavaScript- en POST-formulieren vereisen een aparte veilige koppeling.')
    if data['actie']=='inspect':
        if set(data)!={'actie','url'}:refuse('Ongeldige inspectieopdracht.')
        return {'beschikbaar':True,'bron':public_source(source),'formulieren':[{'id':f['id'],'label':f['label'],'velden':[v for _,v in f['fields']]} for f in forms]}
    if set(data)!={'actie','url','formulier','velden'} or not isinstance(data['formulier'],str) or not isinstance(data['velden'],list) or not 1<=len(data['velden'])<=MAX_FIELDS:
        refuse('Ongeldige lookupopdracht.')
    form=next((f for f in forms if f['id']==data['formulier']),None)
    if form is None:refuse('Het formulier is veranderd. Inspecteer de website opnieuw.')
    fields={v['id']:(name,v) for name,v in form['fields']};seen=set();params=[]
    for input_ in data['velden']:
        if not isinstance(input_,dict) or set(input_)!={'id','waarde'} or not isinstance(input_['id'],str) or input_['id'] not in fields or input_['id'] in seen:
            refuse('Onbekend of dubbel ingevuld formulierveld.')
        name,v=fields[input_['id']];value=input_['waarde']
        if not isinstance(value,str) or not value.strip() or len(value)>MAX_VALUE or any(ord(c)<32 or ord(c)==127 for c in value) or PRIVATE_VALUE.search(value):
            refuse('Gebruik uitsluitend korte, openbare zoekwaarden zonder privégegevens.')
        if v['type']=='number' and not re.fullmatch(r'-?\d{1,7}(?:\.\d{1,5})?',value):refuse('Ongeldige openbare getalwaarde.')
        if v['type']=='select' and value not in [o['waarde'] for o in v.get('opties',[])]:refuse('Kies een zichtbare formulieroptie.')
        seen.add(input_['id']);params.append((name,value))
    if any(v['verplicht'] and fid not in seen for fid,(_,v) in fields.items()):refuse('Niet alle verplichte zoekvelden zijn ingevuld.')
    target=form['action']+'?'+u.urlencode(params)
    result_url,result_html=fetch(target,initial.netloc)
    result=parse_page(result_html);text=clean(' '.join(result.main_text or result.text),MAX_TEXT)
    if not text:refuse('Het openbare zoekformulier gaf geen leesbaar resultaat.')
    return {'beschikbaar':True,'bron':public_source(result_url),'tekst':text}

def main():
    try:
        raw=sys.stdin.buffer.read(8193)
        if len(raw)>8192:refuse('De formulieropdracht is te groot.')
        result=lookup_request(json.loads(raw))
    except Refusal as e:
        result={'beschikbaar':False,'reden':str(e)}
    except (ValueError,TypeError,KeyError,RecursionError):
        result={'beschikbaar':False,'reden':'De openbare formulieropdracht kon niet veilig worden verwerkt.'}
    line=json.dumps(result,ensure_ascii=False,separators=(',',':'))
    if len(line.encode())>MAX_RESPONSE:line=json.dumps({'beschikbaar':False,'reden':'Het openbare formulierresultaat is te groot.'},ensure_ascii=False)
    print(line)

if __name__=='__main__':main()
