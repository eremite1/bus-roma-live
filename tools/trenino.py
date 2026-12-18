"""Orari della ferrovia Roma-Viterbo (tratta urbana Flaminio-Montebello) per i prossimi 7 giorni,
dal GTFS ufficiale Cotral. Scrive data/trenino.json:
{ "stazioni": {nome: [lon, lat]}, "giorni": {"AAAA-MM-GG": [[ [stazione, "HH:MM"], ... ], ...]} }
Ogni corsa è l'elenco ordinato delle stazioni urbane toccate con l'orario."""
import csv, io, json, urllib.request, zipfile
from datetime import date, timedelta

URL = "http://travel.mob.cotralspa.it:7777/GTFS/GTFS_FERRO.zip"
URBANE = ["Flaminio", "Euclide", "Acqua Acetosa", "Campi Sportivi", "Monte Antenne", "Tor di Quinto", "Due Ponti",
          "Grotta Rossa", "Saxa Rubra", "Centro Rai", "Labaro", "La Celsa", "Prima Porta", "Montebello"]
GIORNI = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def main():
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(URL, timeout=90).read()))
    R = lambda f: list(csv.DictReader(io.TextIOWrapper(z.open(f), encoding="utf-8-sig"))) if f in z.namelist() else []
    stops = {s["stop_id"]: s for s in R("stops.txt")}
    staz = {s["stop_name"]: [round(float(s["stop_lon"]), 6), round(float(s["stop_lat"]), 6)] for s in stops.values() if s["stop_name"] in URBANE}
    cal, cd = R("calendar.txt"), R("calendar_dates.txt")
    trips = {t["trip_id"]: t["service_id"] for t in R("trips.txt")}
    st = {}
    for r in R("stop_times.txt"):
        n = stops.get(r["stop_id"], {}).get("stop_name")
        if n in URBANE:
            st.setdefault(r["trip_id"], []).append((int(r["stop_sequence"]), n, (r["departure_time"] or r["arrival_time"])[:5]))
    out = {}
    for k in range(7):
        d = date.today() + timedelta(days=k)
        ds = d.strftime("%Y%m%d")
        act = {c["service_id"] for c in cal if c["start_date"] <= ds <= c["end_date"] and c[GIORNI[d.weekday()]] == "1"}
        for c in cd:
            if c["date"] == ds:
                (act.add if c["exception_type"] == "1" else act.discard)(c["service_id"])
        corse = []
        for tid, l in st.items():
            if trips.get(tid) in act and len(l) >= 2:
                l.sort()
                corse.append([[n, t] for _, n, t in l])
        corse.sort(key=lambda c: c[0][1])
        out[d.isoformat()] = corse
    json.dump({"stazioni": staz, "giorni": out}, open("data/trenino.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("stazioni:", len(staz), "corse per giorno:", {k: len(v) for k, v in out.items()})


if __name__ == "__main__":
    main()
