"""Treni regionali FL1 (Trenitalia), oggi e domani, da ViaggiaTreno (sistema pubblico di Trenitalia).
1) dalle partenze di Roma Tiburtina (ci passano tutti gli FL1) prendo i treni regionali;
2) per ognuno leggo tutte le fermate con gli orari (da Fiumicino/Fiera di Roma fino a Fara Sabina-Passo Corese,
   Piana Bella, Orte…) e le coordinate delle stazioni.
Scrive data/treni_fl.json:
{ "stazioni": {nome: [lon, lat]}, "giorni": {"AAAA-MM-GG": [[ [stazione, "HH:MM"], ... ], ...]},
  "treni": {"AAAA-MM-GG": [[codOrigine, numero, msPartenza, indice nella lista corse], ...]} }"""
import json, time, urllib.parse, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

ROME = ZoneInfo("Europe/Rome")
VT = "http://www.viaggiatreno.it/infomobilita/resteasy/viaggiatreno"
UA = {"User-Agent": "Mozilla/5.0 (CarlettiBus orari FL1)"}
TIBURTINA = "S08217"
# stazioni che identificano la FL1 (nomi ViaggiaTreno)
FL1 = {"FIDENE", "SETTEBAGNI", "ROMA NOMENTANA", "ROMA NUOVO SALARIO", "ROMA VAL D'ALA", "MONTEROTONDO-MENTANA",
       "PIANA BELLA DI MONTELIBRETTI", "FARA SABINA-MONTELIBRETTI", "ROMA TRASTEVERE", "FIERA DI ROMA", "FIUMICINO AEROPORTO",
       "PARCO LEONARDO", "ROMA OSTIENSE", "ROMA TUSCOLANA", "ROMA VILLA BONELLI", "ROMA MAGLIANA", "MURATELLA", "PONTE GALERIA"}


def get(url, js=True):
    r = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read().decode("utf-8", "replace")
    return json.loads(r) if js else r


def nice(n):
    n = n.title().replace("Roma ", "").replace("'A", "'a").replace("-", " - ").replace(" Ll", "")
    return {"Fara Sabina - Montelibretti": "Fara Sabina (Passo Corese)", "Piana Bella Di Montelibretti": "Piana Bella",
            "Monterotondo - Mentana": "Monterotondo"}.get(n, n)


coord_cache = {}
def coord(cod):
    if cod in coord_cache:
        return coord_cache[cod]
    ll = None
    try:
        reg = get(f"{VT}/regione/{cod}", js=False).strip()
        d = get(f"{VT}/dettaglioStazione/{cod}/{reg}")
        if d.get("lat") and d.get("lon"):
            ll = [round(float(d["lon"]), 6), round(float(d["lat"]), 6)]
            if not (11.5 < ll[0] < 13.5 and 41.5 < ll[1] < 42.8):
                ll = None
    except Exception as e:
        print("coordinate", cod, e)
    coord_cache[cod] = ll
    return ll


def main():
    staz, giorni, treni = {}, {}, {}
    oggi = datetime.now(ROME).date()
    for g in range(2):
        giorno = oggi + timedelta(days=g)
        visti = {}
        for h in range(4, 24):
            t = datetime(giorno.year, giorno.month, giorno.day, h, 0, tzinfo=ROME)
            ds = t.strftime("%a %b %d %Y %H:%M:%S GMT%z")
            try:
                lst = get(f"{VT}/partenze/{TIBURTINA}/{urllib.parse.quote(ds)}")
            except Exception:
                continue
            for x in lst or []:
                if str(x.get("categoria", "")).upper().startswith("REG") and x.get("numeroTreno"):
                    visti[x["numeroTreno"]] = (x.get("codOrigine"), x.get("dataPartenzaTreno"))
            time.sleep(0.3)
        corse, ids = [], []
        for num, (orig, ms) in visti.items():
            try:
                a = get(f"{VT}/andamentoTreno/{orig}/{num}/{ms}")
            except Exception:
                continue
            time.sleep(0.25)
            ferm = a.get("fermate") or []
            nomi = {f.get("stazione", "").upper() for f in ferm}
            if len(nomi & FL1) < 2:
                continue
            c = []
            for f in ferm:
                p = f.get("programmata") or f.get("partenza_teorica") or f.get("arrivo_teorico")
                if not p:
                    continue
                n = nice(f.get("stazione", ""))
                if n not in staz:
                    ll = coord(f.get("id"))
                    if ll:
                        staz[n] = ll
                c.append([n, datetime.fromtimestamp(p / 1000, ROME).strftime("%H:%M")])
            if len(c) >= 2:
                ids.append([orig, num, ms, len(corse)])
                corse.append(c)
        giorni[giorno.isoformat()] = corse
        treni[giorno.isoformat()] = ids
        print(giorno, "treni FL1:", len(corse))
    json.dump({"stazioni": staz, "giorni": giorni, "treni": treni}, open("data/treni_fl.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("stazioni:", sorted(staz))


if __name__ == "__main__":
    main()
