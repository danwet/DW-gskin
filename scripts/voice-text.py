"""Nederlandse tekstnormalisatie voor gesproken tekst. Geen namen of spelling wijzigen."""
import re

_EEN = ["nul", "een", "twee", "drie", "vier", "vijf", "zes", "zeven", "acht", "negen", "tien", "elf", "twaalf", "dertien", "veertien", "vijftien", "zestien", "zeventien", "achttien", "negentien"]
_TIEN = ["", "", "twintig", "dertig", "veertig", "vijftig", "zestig", "zeventig", "tachtig", "negentig"]
_MAANDEN = "januari februari maart april mei juni juli augustus september oktober november december".split()
_MAAND_AFK = {"jan": "januari", "feb": "februari", "mrt": "maart", "apr": "april", "mei": "mei", "jun": "juni", "jul": "juli", "aug": "augustus", "sep": "september", "sept": "september", "okt": "oktober", "nov": "november", "dec": "december"}
_AFKORTINGEN = {
    "AI": "aa ie", "API": "aa pee ie", "BTW": "bee tee wee", "CPU": "see pee uu", "GPU": "gee pee uu",
    "ID": "ie dee", "IBAN": "iban", "LLM": "el el em", "MPS": "em pee es", "MLX": "em el ex",
    "PDF": "pee dee ef", "QR": "kuu er", "SMS": "es em es", "STT": "es tee tee", "TTS": "tee tee es",
    "URL": "uu er el", "USB": "uu es bee", "FAQ": "ef aa kuu",
}


def _onder_honderd(n):
    if n < 20:
        return _EEN[n]
    if n < 100:
        t, e = divmod(n, 10)
        return _TIEN[t] if e == 0 else ({2:"tweeën", 3:"drieën"}.get(e, _EEN[e] + "en")) + _TIEN[t]
    return str(n)


def _onder_duizend(n):
    if n < 100:
        return _onder_honderd(n)
    h, rest = divmod(n, 100)
    return ("honderd" if h == 1 else _EEN[h] + "honderd") + (_onder_honderd(rest) if rest else "")


def getal(n):
    n = int(n)
    if n < 0:
        return "min " + getal(-n)
    if n < 1000:
        return _onder_duizend(n)
    if n < 1_000_000:
        d, rest = divmod(n, 1000)
        deel = "duizend" if d == 1 else getal(d) + "duizend"
        return deel + (" " + getal(rest) if rest else "")
    if n < 1_000_000_000:
        m, rest = divmod(n, 1_000_000)
        deel = "een miljoen" if m == 1 else getal(m) + " miljoen"
        return deel + (" " + getal(rest) if rest else "")
    return str(n)


# Geldbedragen mogen zowel het valutateken ervoor als de valuta erna hebben.
_NUMMER = r"[+-]?(?:\d{1,3}(?:[. \u00a0\u202f]\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+(?:[.]\d{1,2})?|\d+(?:[,.]\d{1,2})?)"
_VALUTA = r"€|EUR|euro(?:[’']s)?|\$|USD|dollars?|£|GBP|pond(?:en)?"
_VALUTA_MAP = {"€":"euro","eur":"euro","euro":"euro","euro's":"euro","euro’s":"euro","$":"dollar","usd":"dollar","dollar":"dollar","dollars":"dollar","£":"pond","gbp":"pond","pond":"pond","ponden":"pond"}


def _getal_delen(getaltekst):
    schoon = re.sub(r"[ \u00a0\u202f]", "", getaltekst)
    negatief = schoon.startswith("-")
    schoon = schoon.lstrip("+-")
    if "." in schoon and "," in schoon:
        # Het laatst voorkomende scheidingsteken is de decimale komma/punt.
        dec_sep = "," if schoon.rfind(",") > schoon.rfind(".") else "."
        geheel, dec = schoon.rsplit(dec_sep, 1)
        geheel = geheel.replace(".", "").replace(",", "")
    elif "," in schoon or "." in schoon:
        sep = "," if "," in schoon else "."
        delen = schoon.split(sep)
        if len(delen[-1]) in (1, 2):
            geheel, dec = "".join(delen[:-1]), delen[-1]
        else:
            geheel, dec = "".join(delen), ""
    else:
        geheel, dec = schoon, ""
    if not geheel.isdigit() or (dec and (not dec.isdigit() or len(dec) > 2)):
        return None
    return negatief, int(geheel), int((dec + "00")[:2])


def _spreek_bedrag(valuta, getaltekst, vooraf_negatief=False):
    waarde = _getal_delen(getaltekst)
    if waarde is None:
        return None
    negatief, geheel, cent = waarde
    munt = _VALUTA_MAP.get(valuta.lower(), valuta.lower())
    klein = "pence" if munt == "pond" and cent != 1 else "penny" if munt == "pond" else "cent"
    prefix = "min " if (negatief or vooraf_negatief) and (geheel or cent) else ""
    if geheel == 0 and cent:
        return prefix + getal(cent) + " " + klein
    return prefix + getal(geheel) + " " + munt + (" en " + getal(cent) + " " + klein if cent else "")


def _spreek_tijd(uur, minuten):
    klokken = ["twaalf", "een", "twee", "drie", "vier", "vijf", "zes", "zeven", "acht", "negen", "tien", "elf"]
    nu, volgende = klokken[uur % 12], klokken[(uur + 1) % 12]
    deel = "'s nachts" if uur < 6 else "'s ochtends" if uur < 12 else "'s middags" if uur < 18 else "'s avonds"
    if minuten == 0:
        return "middernacht" if uur == 0 else nu + " uur " + deel
    if minuten == 30:
        return "half " + volgende + " " + deel
    if minuten == 15:
        return "kwart over " + nu + " " + deel
    if minuten == 45:
        return "kwart voor " + volgende + " " + deel
    if minuten in (5,10):
        return getal(minuten) + " over " + nu + " " + deel
    if minuten in (50,55):
        return getal(60-minuten) + " voor " + volgende + " " + deel
    if minuten in (20,25):
        return getal(30-minuten) + " voor half " + volgende + " " + deel
    if minuten in (35,40):
        return getal(minuten-30) + " over half " + volgende + " " + deel
    return getal(uur) + " uur " + ("nul " if minuten < 10 else "") + getal(minuten)


def normaliseer_spraakwaarden(tekst):
    """Tijd, geld, decimalen en Nederlandse verkeersuitspraak voor de stem."""
    # Speech-only spelling: do not touch English filenames outside traffic context.
    if any(w in tekst.lower() for w in ("verkeer", "vertraging", "kilometer", "nieuwe file", "actuele file", "filemelding", "file-informatie", "fileinformatie", "file op", "files op", "file bij", "files bij", "staat een file", "staan files", "file gemeld", "files gemeld", "geen file")):
        tekst = re.sub(r"\bfile(s|meldingen?|informatie|lengte|vorming|vrij)?\b",
            lambda m: ("Fiele" if m[0][0].isupper() else "fiele") + (m[1] or ""), tekst, flags=re.IGNORECASE)
    # Verwerk geld vóór kale tijd en decimalen, zodat 19.30 euro geen tijd wordt.
    valuta = "(?:" + _VALUTA + ")"
    tekst = re.sub(r"(?<!\w)(-\s*)?(" + valuta + r")\s*(" + _NUMMER + r")(?![\w.,]\d|\w)",
        lambda m: _spreek_bedrag(m[2],m[3],bool(m[1])) or m[0], tekst, flags=re.IGNORECASE)
    tekst = re.sub(r"(?<![\w])(" + _NUMMER + r")\s*(" + valuta + r")(?!\w)",
        lambda m: _spreek_bedrag(m[2],m[1]) or m[0], tekst, flags=re.IGNORECASE)
    tekst = re.sub(r"(?<![\w:])([01]?\d|2[0-3]):([0-5]\d)(?:\s*(?:uur|u)\b)?(?![\w:]|\d)",
        lambda m:_spreek_tijd(int(m[1]),int(m[2])),tekst,flags=re.IGNORECASE)
    tekst = re.sub(r"(?<![\w.])([01]?\d|2[0-3])[.]([0-5]\d)\s*(?:uur|u)\b",
        lambda m:_spreek_tijd(int(m[1]),int(m[2])),tekst,flags=re.IGNORECASE)
    # Een losse decimale waarde heeft niet automatisch een valuta.
    def decimaal(m):
        teken, geheel, dec = m.groups()
        uit = getal(int(geheel.replace(".","")))
        staart = " ".join(getal(int(n)) for n in dec) if dec.startswith("0") else getal(int(dec))
        return ("min " if teken else "") + uit + " komma " + staart
    tekst = re.sub(r"(?<![\w.,])(-?)(\d{1,3}(?:[.]\d{3})+|\d+),(\d{1,2})(?![\w.,]\d|\w)",decimaal,tekst)
    return tekst


def _datum(match):
    dag, maand, jaar = match.groups()
    maand = _MAAND_AFK.get(maand.lower(), maand.lower())
    uit = getal(int(dag)) + " " + maand
    if jaar:
        uit += " " + getal(int(jaar))
    return uit



def normaliseer_tts_tekst(tekst: str) -> str:
    if not tekst:
        return tekst
    # Eerst bedragen, datums en tijden; namen en overige woorden blijven exact staan.
    tekst = normaliseer_spraakwaarden(tekst)
    tekst = re.sub(r"\b(\d{1,2})\s+(" + "|".join(_MAANDEN + list(_MAAND_AFK)) + r")\b(?:\s+(\d{4}))?", _datum, tekst, flags=re.IGNORECASE)
    tekst = re.sub(r"\b(" + "|".join(sorted(_AFKORTINGEN, key=len, reverse=True)) + r")\b", lambda m: _AFKORTINGEN[m.group(0)], tekst)
    # Zelfstandige kleine getallen naar woorden; lange referentienummers blijven ongemoeid.
    def los_getal(match):
        token = match.group(0)
        def omzet(geheel_str, dec_str=None):
            try:
                geheel = int(geheel_str)
            except ValueError:
                return token
            if dec_str is None:
                if len(geheel_str) > 4:
                    return token
                return getal(geheel)
            if not dec_str.isdigit() or len(dec_str) > 2:
                return token
            return getal(geheel) + " komma " + getal(int(dec_str))
        if "," in token:
            geheel, dec = token.split(",", 1)
            if "." in geheel:
                if not re.fullmatch(r"\d{1,3}(?:[.]\d{3})+", geheel):
                    return token
                return omzet(geheel.replace(".", ""), dec)
            return omzet(geheel, dec)
        if "." in token:
            if not re.fullmatch(r"\d{1,3}(?:[.]\d{3})+", token):
                return token
            geheel = token.replace(".", "")
            return omzet(geheel)
        if token.isdigit():
            return omzet(token)
        return token
    tekst = re.sub(r"(?<![\w€$£])\d{1,3}(?:[.]\d{3})*(?:,\d{1,2})?(?![\w])", los_getal, tekst)
    return re.sub(r"\s+", " ", tekst).strip()
