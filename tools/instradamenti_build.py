#!/usr/bin/env python3
"""Percorsi capolinea -> rimessa Grottarossa dal PDF "Instradamenti" (testo in tools/instradamenti_src.txt).
Ogni via del percorso viene posizionata sulle fermate ATAC con lo stesso nome (in ordine, la più vicina alla precedente).
Esce data/instradamenti.json: [{linea, da, pts:[[lng,lat],...]}]"""
import json, math, re, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'tools', 'instradamenti_src.txt')  # testo del PDF (non pubblicato)
RIM = (12.491418, 41.966813)
TIPI = {'LTV': 'lgt', 'LGT': 'lgt', 'PLE': 'p.le', 'PZA': 'p.za', 'VLE': 'v.le', 'CSO': 'c.so', 'LGO': 'l.go', 'CNE': 'c.ne', 'VIA': 'via', 'PTE': 'ponte', 'VTO': 'viadotto', 'PZT': 'p.tta', 'STRA': 'strada'}
SKIP = re.compile(r'RAMPA|RACCORDO|INVERSIONE|COMPLANARE|DIR\.|AREA CAPOLINEA|ITINERARIO|A DESTRA|A SINISTRA|NODO|DX |SX ', re.I)

def dist(a, b):
    k = math.cos(math.radians(41.9)) * 111320
    return math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * 110540)

def norm(s):
    s = s.lower().replace('.', ' ').replace("'", ' ')
    return re.sub(r'\s+', ' ', s).strip()

def stops():
    ls = json.load(open(os.path.join(ROOT, 'data', 'linestops.json')))
    seen = {}
    for L, dirs in ls.items():
        for d in dirs:
            for x in d['s']:
                seen[(round(x[0], 5), round(x[1], 5))] = x[2]
    return [(k[0], k[1], norm(v.split('/')[0]), norm(v), v) for k, v in seen.items()]

def chiave(via):
    w = via.split()
    if not w: return None
    t = w[0].upper().rstrip('.')
    nome = w[1:] if t in TIPI else w
    nome = [x for x in nome if len(x.rstrip('.')) > 2 or x.isdigit()]  # niente iniziali (G., A.)
    if not nome: return None
    return norm(' '.join(nome[-2:]))

def voci(testo):
    out = []
    for p in re.split(r'\n(?=LINEA\b)', testo):
        if 'Percorso' not in p: continue
        head, body = p.split('Percorso', 1)
        body = body.split('Collegamento')[0]
        if 'ITINERARIO 2' in body: body = body.split('ITINERARIO 2')[0]
        body = ' '.join(body.split())
        if 'ROTTA' not in body.upper()[-60:]: continue  # deve finire in rimessa Grottarossa
        if re.search(r'ANTISTANTE', body): continue
        m = re.search(r'\b(\d{1,3}[A-Z]?|0\d\d)\b', ' '.join(head.split()[1:]))
        if not m: continue
        out.append((m.group(1).lstrip('0') or '0', body))
    return out

def main():
    S = stops()
    res = []
    for linea, body in voci(open(SRC).read()):
        vie = [v.strip() for v in re.split(r'\s-\s|-(?=[A-Z])|\s(?=(?:VIA|VLE|LTV|PZA|PLE|CSO|LGO|CNE|PTE|VTO)\s)', body) if v.strip()]
        pts, nomi, prev = [], [], None
        for v in vie:
            if SKIP.search(v) or 'GROTTAROSSA' in v.upper() and 'VIA GROTTAROSSA' not in v.upper(): continue
            k = chiave(v)
            if not k or len(k) < 4: continue
            c = [s for s in S if k in s[2] or (len(k) > 6 and k in s[3])]
            if prev: c = [s for s in c if dist(prev, s) < 4000]
            if not c: continue
            s = min(c, key=lambda s: dist(prev, s) if prev else 0)
            if prev and dist(prev, s) < 30: continue
            pts.append([round(s[0], 6), round(s[1], 6)]); nomi.append(s[4]); prev = s
        if len(pts) < 2: continue
        pts.append(list(RIM)); nomi.append('Rimessa Grottarossa')
        lung = sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
        if lung > 3 * dist(pts[0], RIM) + 3000: print('scarto (giro strano)', linea, file=sys.stderr); continue
        res.append({'linea': linea, 'pts': pts, 'nomi': nomi})
    json.dump(res, open(os.path.join(ROOT, 'data', 'instradamenti.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(len(res), 'percorsi')

if __name__ == '__main__':
    main()
