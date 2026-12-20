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
        return _TIEN[t] if e == 0 else _EEN[e] + "en" + _TIEN[t]
    return str(n)


def _onder_duizend(n):
    if n < 100:
        return _onder_honderd(n)
    h, rest = divmod(n, 100)
    return ("honderd" if h == 1 else _EEN[h] + "honderd") + (" " + _onder_honderd(rest) if rest else "")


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


def _bedrag(match):
    valuta, getaltekst, decimaal = match.groups()
    delen = getaltekst.replace(".", "").replace(",", "")
    try:
        geheel = int(delen)
        dec = int(decimaal) if decimaal else None
    except ValueError:
        return match.group(0)
    munt = {"€": "euro", "EUR": "euro", "$": "dollar", "USD": "dollar", "£": "pond", "GBP": "pond"}.get(valuta, valuta)
    uit = getal(geheel) + " " + munt
    if dec is not None:
        uit += " en " + getal(dec) + (" cent" if munt == "euro" else " cent")
    return uit


def _datum(match):
    dag, maand, jaar = match.groups()
    maand = _MAAND_AFK.get(maand.lower(), maand.lower())
    uit = getal(int(dag)) + " " + maand
    if jaar:
        uit += " " + getal(int(jaar))
    return uit


def _tijd(match):
    uur, minuten = int(match.group(1)), int(match.group(2))
    return f"{getal(uur)} uur {getal(minuten)}"


def normaliseer_tts_tekst(tekst: str) -> str:
    if not tekst:
        return tekst
    # Eerst bedragen, datums en tijden; namen en overige woorden blijven exact staan.
    tekst = re.sub(r"(€|EUR|USD|GBP|\$|£)\s*(\d{1,3}(?:[.]\d{3})+|\d+)(?:,(\d{1,2}))?", _bedrag, tekst)
    tekst = re.sub(r"\b(\d{1,2})\s+(" + "|".join(_MAANDEN + list(_MAAND_AFK)) + r")\b(?:\s+(\d{4}))?", _datum, tekst, flags=re.IGNORECASE)
    tekst = re.sub(r"\b(\d{1,2})[.:](\d{2})\s*(?:uur|u)\b", _tijd, tekst, flags=re.IGNORECASE)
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
