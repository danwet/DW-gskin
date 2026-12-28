"""Local, read-only MCP for the compact snapshot supplied by Focus. Never accesses cloud services."""
import json, pathlib, sys, re
SNAPSHOT = pathlib.Path(__file__).with_name('snapshot.json')
BRAIN = pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else None
TOOLS = [
    {'name':'lees_brein','description':'Zoek gericht in Het Brein: door de eigenaar vertelde duurzame persoonlijke feiten en voorkeuren. Geen actuele mail, agenda, factuur of taakstatus. Geef enkele passende trefwoorden, bijvoorbeeld broer verjaardag.','inputSchema':{'type':'object','properties':{'vraag':{'type':'string','maxLength':160}},'required':['vraag'],'additionalProperties':False}},
    {'name':'lees_mail','description':'Actuele compacte Focus-mailbeoordelingen, prioriteit, deadline en betaalstatus; geen volledige mailtekst.', 'inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
    {'name':'lees_agenda','description':'Agenda: beschikbare afspraken voor vandaag en morgen in de huidige Focus-weergave.', 'inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
    {'name':'lees_afval','description':'Komende afvalophaaldagen en bakken uit de ingestelde afvalkalender.', 'inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
    {'name':'lees_facturen','description':'Open of onzekere facturen met betaaltermijn; geen betaalgegevens.', 'inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
    {'name':'lees_taken','description':'Taken, datum en afhandelstatus uit de huidige Focus-weergave.', 'inputSchema':{'type':'object','properties':{},'additionalProperties':False}},
]
KEYS={'lees_mail':'mail','lees_agenda':'agenda','lees_taken':'taken','lees_afval':'afval','lees_facturen':'facturen'}
def memory_words(s):
    words=re.findall(r"\w+",s.lower())
    return {('verjaardag' if w.startswith(('jarig','verjaar','geboorted')) else 'relatie' if w.startswith('relatie') or w in ('uitgegaan','breakup') else w) for w in words if len(w)>2 and w not in ('wie','wat','waar','wanneer','hoe','over','mijn','zijn','haar','jouw','onze','deze','welke','heeft','mij','voor','met','van','het','een','die','dat','dan','nog','vertel','weet','herinner','onthoud','sam','daniel')}
def read_brain(query):
    if not isinstance(query,str) or len(query)>160 or not BRAIN or not BRAIN.is_file() or BRAIN.is_symlink() or BRAIN.stat().st_size>20_000_000:
        return {'beschikbaar':False,'reden':'Geen lokaal geheugen beschikbaar.'}
    q=memory_words(query)
    facts=json.loads(BRAIN.read_text(encoding='utf-8')).get('facts',[])
    rows=[]
    for f in facts:
        text=str(f.get('tekst',''))
        if any(secret in text.lower() for secret in ('api-key','api key','api-sleutel','wachtwoord','password','pincode','bearer ','private key','seed phrase','ph_','sk-','iban','creditcardnummer','bsn')):continue
        score=4*len(q & memory_words(text))+len(q & memory_words(str(f.get('categorie',''))+' '+str(f.get('subcategorie',''))))
        if score:rows.append((score,int(f.get('gewijzigd',0)),f))
    rows.sort(key=lambda r:(r[0],r[1]),reverse=True)
    found=[];size=0
    for _,_,f in rows[:6]:
        text=f['tekst'];quote=f.get('bewijs');size+=len(text.encode())+len((quote or '').encode())
        if size>3000:break
        found.append({'categorie':f['categorie'],'subcategorie':f['subcategorie'],'feit':text,'letterlijke_bronzin':quote})
    return {'beschikbaar':True,'items':found,'bron':'Het Brein, door eigenaar vertelde informatie; geen actuele agenda/status.'}
def send(message):
    print(json.dumps(message,ensure_ascii=False),flush=True)
for line in sys.stdin:
    rid=None
    try:
        req=json.loads(line); rid=req.get('id'); method=req.get('method'); params=req.get('params',{})
        if rid is None: continue
        if method=='initialize':
            value={'protocolVersion':params.get('protocolVersion','2024-11-05'),'capabilities':{'tools':{}},'serverInfo':{'name':'focus-snapshot','version':'1.0'}}
        elif method=='ping': value={}
        elif method=='tools/list': value={'tools':TOOLS}
        elif method=='tools/call':
            if params.get('name')=='lees_brein':
                value_data=read_brain(params.get('arguments',{}).get('vraag'))
                send({'jsonrpc':'2.0','id':rid,'result':{'content':[{'type':'text','text':json.dumps(value_data,ensure_ascii=False)}],'isError':False}})
                continue
            key=KEYS.get(params.get('name'))
            if not key: raise ValueError('Onbekende tool; alleen lezen is beschikbaar')
            if SNAPSHOT.is_file():
                snapshot=json.loads(SNAPSHOT.read_text(encoding='utf-8'))
                value_data={'dag':snapshot.get('dag'),'gegevens':snapshot.get(key,[]),'scope':'compacte actuele Focus-weergave; niet volledig'}
                if snapshot.get(key+'Beschikbaar') is False or key not in snapshot: value_data={'beschikbaar':False,'reden':'Deze bron is momenteel niet geladen; verzin geen feiten.'}
            else: value_data={'beschikbaar':False,'reden':'Geen actuele snapshot; verzin geen feiten.'}
            value={'content':[{'type':'text','text':json.dumps(value_data,ensure_ascii=False)}],'isError':False}
        else:
            send({'jsonrpc':'2.0','id':rid,'error':{'code':-32601,'message':'Method not found'}}); continue
        send({'jsonrpc':'2.0','id':rid,'result':value})
    except Exception:
        if rid is not None: send({'jsonrpc':'2.0','id':rid,'error':{'code':-32603,'message':'Focus-snapshot niet beschikbaar'}})
