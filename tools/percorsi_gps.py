#!/usr/bin/env python3
"""Strade vere capolinea -> rimessa, imparate dal GPS (ramo storico, cartella percorsi_rientro/, ultimi 90 giorni).
Per ogni linea e capolinea raggruppa le tracce simili e conta quante volte è stata fatta ogni strada.
Esce data/percorsi_rientro.json: [{linea, da, D, pts:[[lng,lat,minutiDallaFine]], n, tot}]
Uso: python tools/percorsi_gps.py  (serve git fetch del ramo storico)"""
import json, math, subprocess, os
from datetime import date, timedelta

def show(ref):
    r = subprocess.run(["git", "show", ref], capture_output=True, text=True)
    return r.stdout if r.returncode == 0 else None

def dist(a, b):
    return math.hypot((a[0] - b[0]) * 82900, (a[1] - b[1]) * 111200)

def dseg(p, a, b):
    ax, ay = (a[0] - p[0]) * 82900, (a[1] - p[1]) * 111200
    bx, by = (b[0] - p[0]) * 82900, (b[1] - p[1]) * 111200
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, -(ax * dx + ay * dy) / L))
    return math.hypot(ax + t * dx, ay + t * dy)

def lontananza(A, B):
    """media della distanza dei punti di A dalla linea B"""
    if len(B) < 2: return 1e9
    return sum(min(dseg(p, B[i], B[i + 1]) for i in range(len(B) - 1)) for p in A) / len(A)

def main():
    files = subprocess.run(["git", "ls-tree", "--name-only", "origin/storico", "percorsi_rientro/"], capture_output=True, text=True).stdout.split()
    da = (date.today() - timedelta(days=90)).isoformat()
    gruppi = {}
    for f in files:
        if os.path.basename(f)[:10] < da: continue
        for x in json.loads(show("origin/storico:" + f) or "[]"):
            pts = [p for p in x["pts"]]
            if len(pts) < 3: continue
            k = (x["l"], x["da"], x["D"])
            fine = x["fine"] % 1440
            pts = [[p[0], p[1], (p[2] - fine) % 1440 if (p[2] - fine) % 1440 < 300 else 0] for p in pts]
            gruppi.setdefault(k, []).append(pts)
    out = []
    for (l, cap, D), tracce in gruppi.items():
        cl = []  # [rappresentante, n]
        for t in sorted(tracce, key=len, reverse=True):
            for c in cl:
                if lontananza(t, c[0]) < 250 and lontananza(c[0], t) < 400:
                    c[1] += 1; break
            else:
                cl.append([t, 1])
        for t, n in cl:
            out.append({"linea": l, "da": cap, "D": D, "pts": t, "n": n, "tot": len(tracce)})
    out.sort(key=lambda x: (x["linea"], x["da"], -x["n"]))
    json.dump(out, open("data/percorsi_rientro.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print("strade di rientro imparate:", len(out), "da", sum(len(t) for t in gruppi.values()), "viaggi")

if __name__ == "__main__":
    main()
