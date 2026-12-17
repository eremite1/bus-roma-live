"""Riservate al personale (Stabilimento Grottarossa): dal file data/riservate_src.json (estratto dal PDF ATAC)
prepara data/riservate.json con le coordinate dei punti di passaggio e un disegno indicativo del percorso.
Coordinate: prima le fermate ATAC con lo stesso nome, poi OpenStreetMap (Nominatim). Disegno: OSRM tra i punti
con orario, nell'ordine. Gira su GitHub (serve internet)."""
import json, time, urllib.request, urllib.parse

UA = {"User-Agent": "CarlettiBus/1.0 (riservate personale ATAC; github.com/eremite1/bus-roma-live)"}

# punto del PDF -> fermata ATAC (stesso posto)
ATAC = {
    "RIMESSA ATAC GROTTAROSSA": "Rimessa Atac Grottarossa",
    "largo Sergio Pugliese": "Lgo Pugliese", "piazza Sempione": "P.za Sempione", "corso Sempione": "C.so Sempione",
    "piazzale Clodio": "Clodio", "piazzale Ponte Milvio": "Ponte Milvio", "piazzale di Ponte Milvio": "Ponte Milvio",
    "stazione Conca d'oro (MB1)": "Conca D'oro (MB1)", "piazza Pier Carlo Talenti": "Romagnoli/Talenti",
    "piazza Monte Gennaro": "Monte Gennaro", "piazza Ottaviano Vimercati": "Vimercati/Ateneo Salesiano",
    "largo Fausta Labia": "Labia", "via Giulio Antamoro": "Antamoro G.", "via Amalia Bettini": "Bettini/Cervi",
    "via Virgilio Talli": "Talli/Morelli", "via Quarrata": "Quarrata", "via Fabbroni": "Cassia/Fabbroni",
    "piazza Antonio Mancini": "Piazza Mancini", "via Andrea Doria": "Doria A./L.go Trionfale",
    "via Baldo degli Ubaldi": "Baldo Degli Ubaldi", "viale di Valle Aurelia": "Valle Aurelia (MA - FL3)",
    "largo Trionfale": "L.go Trionfale", "via della Camilluccia": "Camilluccia/Villa Medici",
    "piazza Saxa Rubra": "Piazza Saxa Rubra", "viale di Tor di Quinto": "Tor di Quinto/Riano",
    "lungotevere Maresciallo Cadorna": "Lgt Cadorna/M.llo Giardino", "Porta di Roma (altezza capolinea ATAC)": "Porta di Roma",
    "via Alessandro Manzoni (Tor Lupara - capolinea ATAC)": "Via Manzoni/Tor Lupara",
    "via Alessandro Manzoni - Tor Lupara (capolinea ATAC)": "Via Manzoni/Tor Lupara",
    "La Storta": "Storta/Cassia", "via Cassia - La Storta (altezza DAZIO)": "Cassia/Ex Dazio",
    "stazione Cesano (FS)": "Stazione Cesano", "Cesano": "Stazione Cesano",
    "stazione La Giustiniana (FS)": "Staz.ne la Giustiniana (FL3)", "stazione Olgiata (FS)": "Braccianense/Stazione Olgiata",
    "via di Valle Muricana (km 8,300)": "Valle Muricana/Concesio", "via Toffia": "Toffia",
    "corso di Francia": "C.so Francia/Flaminia", "via Cassia (direzione centro)": "Cassia/Fabbroni",
}
# il resto: ricerca su OpenStreetMap
OSM = {
    "piazza Giuseppe Mazzini": "Piazza Giuseppe Mazzini, Roma", "piazza Risorgimento": "Piazza del Risorgimento, Roma",
    "piazzale degli Eroi": "Piazzale degli Eroi, Roma", "Santa Maria della Pietà": "Santa Maria della Pietà, Roma",
    "Rimessa ATAC Monte Sacro": "Rimessa ATAC Monte Sacro, Roma",
    "largo Olgiata": "Largo Olgiata, Roma", "Osteria nuova (altezza capolinea ATAC)": "Osteria Nuova, Roma",
    "stazione Monterotondo (FS)": "Stazione di Monterotondo-Mentana", "Pianabella (stazione di scambio)": "Pianabella, Monterotondo",
    "stazione Settebagni (FS)": "Stazione di Settebagni, Roma", "Manziana": "Stazione di Manziana-Canale Monterano",
    "Bracciano": "Stazione di Bracciano", "via Cassia (altezza ospedale Villa San Pietro)": "Ospedale San Pietro Fatebenefratelli, Roma",
}


def get(url):
    return json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read())


def main():
    src = json.load(open("data/riservate_src.json"))
    stops = {}
    for dirs in json.load(open("data/linestops.json")).values():
        for d in dirs:
            for s in d["s"]:
                stops.setdefault(s[2], [round(s[0], 6), round(s[1], 6)])
    cache = {}
    def where(name):
        if name in cache:
            return cache[name]
        ll = None
        if name in ATAC and ATAC[name] in stops:
            ll = stops[ATAC[name]]
        elif name in OSM:
            try:
                q = urllib.parse.quote(OSM[name])
                r = get(f"https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=it&q={q}")
                time.sleep(1.2)
                if r:
                    ll = [round(float(r[0]["lon"]), 6), round(float(r[0]["lat"]), 6)]
            except Exception as e:
                print("errore ricerca", name, e)
        cache[name] = ll
        print(("OK " if ll else "?? ") + name, ll)
        return ll
    out = []
    for r in src:
        punti = [{"n": x["t"], "ora": x["ora"], "ll": where(x["t"])} for x in r["righe"] if x["ora"]]
        vie = [x["t"] for x in r["righe"]]
        geom = None
        wp = [p["ll"] for p in punti if p["ll"]]
        if len(wp) >= 2:
            try:
                coords = ";".join(f"{x[0]},{x[1]}" for x in wp)
                g = get(f"https://router.project-osrm.org/route/v1/driving/{coords}?overview=simplified&geometries=polyline")
                geom = g["routes"][0]["geometry"] if g.get("routes") else None
                time.sleep(1)
            except Exception as e:
                print("errore percorso", r["id"], e)
        out.append({"id": r["id"], "titolo": r["titolo"], "da": r["da"], "a": r["a"], "note": r.get("note", []),
                    "punti": punti, "vie": vie, "geom": geom})
    json.dump({"fonte": "Riservate al Personale - Stabilimento Grottarossa (PDF ATAC)", "corse": out},
              open("data/riservate.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("corse:", len(out), "senza disegno:", [x["id"] for x in out if not x["geom"]])


if __name__ == "__main__":
    main()
