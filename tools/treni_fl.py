"""Treni regionali FL1 (Trenitalia) nelle stazioni di Roma nord-est, oggi e domani, da ViaggiaTreno
(il sistema pubblico di Trenitalia). Scrive data/treni_fl.json con la stessa forma di data/trenino.json:
{ "stazioni": {nome: [lon, lat]}, "giorni": {"AAAA-MM-GG": [[ [stazione, "HH:MM"], ... ], ...]} }"""
import json, time, urllib.parse, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

ROME = ZoneInfo("Europe/Rome")
VT = "http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno"
UA = {"User-Agent": "Mozilla/5.0 (CarlettiBus orari FL1)"}
# nome che mostriamo -> nome per la ricerca su ViaggiaTreno e su OpenStreetMap
STAZ = {
    "Tiburtina": ("ROMA TIBURTINA", "Stazione di Roma Tiburtina"),
    "Nomentana": ("ROMA NOMENTANA", "Stazione di Roma Nomentana"),
    "Val d'Ala": ("ROMA VAL D'ALA", "Stazione di Roma Val d'Ala"),
    "Nuovo Salario": ("ROMA NUOVO SALARIO", "Stazione di Roma Nuovo Salario"),
    "Fidene": ("FIDENE", "Stazione di Fidene"),
    "Settebagni": ("SETTEBAGNI", "Stazione di Settebagni"),
    "Monterotondo": ("MONTEROTONDO-MENTANA", "Stazione di Monterotondo-Mentana"),
}


def get(url, js=True):
    r = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")
    return json.loads(r) if js else r


def codice(nome):
    # provo il nome intero e poi l'ultima parola (es. "SALARIO"), tenendo la riga che contiene tutte le parole
    parole = nome.replace("'", " ").split()
    senza = [w for w in parole if w != "ROMA"]
    prove = [nome, " ".join(senza), "ROMA " + senza[0], senza[0], nome.replace("'", " ")]
    for q in prove:
        txt = get(f"{VT}/autocompletaStazione/{urllib.parse.quote(q)}", js=False)
        for riga in txt.splitlines():
            if "|" not in riga:
                continue
            n, c = riga.split("|")
            nn = n.upper().replace("'", " ")
            if all(w in nn.split() for w in senza):
                return c.strip()
    return None


def coord_vt(cod):
    """coordinate dalla scheda della stazione su ViaggiaTreno"""
    try:
        reg = get(f"{VT}/regione/{cod}", js=False).strip()
        d = get(f"{VT}/dettaglioStazione/{cod}/{reg}")
        if d.get("lat") and d.get("lon"):
            return [round(float(d["lon"]), 6), round(float(d["lat"]), 6)]
    except Exception as e:
        print("dettaglio", cod, e)
    return None


def coord(q):
    try:
        r = get("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&q=" + urllib.parse.quote(q))
        time.sleep(1.2)
        return [round(float(r[0]["lon"]), 6), round(float(r[0]["lat"]), 6)] if r else None
    except Exception:
        return None


def main():
    staz, codici = {}, {}
    for nome, (vt, osm) in STAZ.items():
        try:
            codici[nome] = codice(vt)
        except Exception as e:
            print("codice", nome, e)
        ll = (coord_vt(codici[nome]) if codici.get(nome) else None) or coord(osm)
        # solo coordinate nel Lazio (scarto omonimi altrove)
        staz[nome] = ll if ll and 11.8 < ll[0] < 13.2 and 41.5 < ll[1] < 42.4 else None
    print("stazioni:", codici, staz)
    giorni = {}
    oggi = datetime.now(ROME).replace(minute=0, second=0, microsecond=0)
    for g in range(2):
        giorno = (oggi + timedelta(days=g)).date()
        treni = {}  # numero treno -> {stazione: orario}
        for nome, cod in codici.items():
            if not cod:
                continue
            for h in range(4, 24):
                t = datetime(giorno.year, giorno.month, giorno.day, h, 0, tzinfo=ROME)
                ds = t.strftime("%a %b %d %Y %H:%M:%S GMT+0100")
                try:
                    lst = get(f"{VT}/partenze/{cod}/{urllib.parse.quote(ds)}")
                except Exception:
                    continue
                for x in lst or []:
                    if not x.get("orarioPartenza"):
                        continue
                    hm = datetime.fromtimestamp(x["orarioPartenza"] / 1000, ROME).strftime("%H:%M")
                    treni.setdefault(str(x.get("numeroTreno")), {})[nome] = hm
                time.sleep(0.3)
        corse = []
        for num, fermate in treni.items():
            if len(fermate) >= 2:
                corse.append(sorted([[s, t] for s, t in fermate.items()], key=lambda x: x[1]))
        corse.sort(key=lambda c: c[0][1])
        giorni[giorno.isoformat()] = corse
        print(giorno, "corse con almeno 2 stazioni:", len(corse))
    json.dump({"stazioni": {k: v for k, v in staz.items() if v}, "giorni": giorni},
              open("data/treni_fl.json", "w"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
