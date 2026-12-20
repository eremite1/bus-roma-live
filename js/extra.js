// PERCORSI EXTRA, oltre a quelli del servizio di calcolo:
// 1) PASSAGGIO VERSO/DAL DEPOSITO: autobus che rientrano in rimessa (o ne escono) con o senza collegamento in
//    orario. Si sale al capolinea dove finisce il servizio e si scende in deposito (o viceversa).
//    Per ognuno: se la vettura sta girando adesso (e il suo ritardo) e quante volte, nei giorni passati,
//    quel rientro/uscita è stato fatto davvero.
// 2) MONOPATTINO + MEZZI: monopattino fino a una stazione o fermata di metro/treno/tram, poi il percorso
//    con i mezzi da lì (es. Cavour -> piazzale Flaminio in monopattino, poi treno).
import { store, loadLineStops, tripInfo } from './data.js';
import { loadBlocks, blocksNow, runsOf, rimessaRun, isColl, tabName, vehiclesByBlock, rimNow, affidOf, loadDay, todayISO } from './rientri.js';
import { scooterOption, loadScooters } from './monopattini.js';
import { passaggi as passaggiRiservate } from './riservate.js';
import { ritardoFL } from './treni.js';

let C = null;
export function initExtra(ctx) { C = ctx; }

const R = 6371000, rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => {
  const x = Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
const walkMin = (m) => Math.ceil((m * 1.3) / 80);   // strade ~1,3 volte la linea d'aria, 80 m al minuto
// stazione Grotta Rossa e rimessa Grottarossa sono collegate (parcheggio auto davanti alla stazione): 2 minuti
const GROTTAROSSA_STAZ = [12.490633, 41.965452];
const piedi = (a, b) => (dist(a, GROTTAROSSA_STAZ) < 350 && dist(b, GROTTAROSSA_STAZ) < 600) || (dist(b, GROTTAROSSA_STAZ) < 350 && dist(a, GROTTAROSSA_STAZ) < 600) ? 2 : walkMin(dist(a, b));
const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
// "adesso" del calcolo: l'ora scelta (o adesso). Per un orario futuro niente dati in diretta: orari e andamento tipico.
let T0 = new Date(), LIVE = true;
const nowMin = () => T0.getHours() * 60 + T0.getMinutes();
const at = (m) => { const d = new Date(T0); d.setHours(0, 0, 0, 0); return new Date(d.getTime() + m * 60_000); };
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let places = null;   // nome fermata -> [lon, lat]
let hubs = null;     // fermate di metro, treni e tram
function indexStops() {
  if (places) return;
  places = {}; const hubMap = {};
  for (const [rid, dirs] of Object.entries(store.linestops || {})) {
    const t = +((store.routes && store.routes[rid] && store.routes[rid].t) ?? 3);
    for (const d of dirs) for (const s of d.s) {
      if (!places[s[2]]) places[s[2]] = [s[0], s[1]];
      if (t !== 3 && !hubMap[s[2]]) hubMap[s[2]] = { name: s[2], p: [s[0], s[1]], t };
    }
  }
  // stazioni dei treni principali (i treni non sono negli orari ATAC, ma il calcolo dei percorsi li conosce)
  for (const [name, p] of [['Stazione Termini', [12.5016, 41.9009]], ['Stazione Tiburtina', [12.5307, 41.9105]], ['Stazione Ostiense', [12.4844, 41.8722]],
    ['Stazione Trastevere', [12.4675, 41.8735]], ['Stazione San Pietro', [12.4547, 41.8977]]]) hubMap[name] = { name, p, t: 2 };
  hubs = Object.values(hubMap);
}

// when = { time, arriveBy } oppure null (= adesso)
export async function extraOptions(from, to, when = null) {
  await Promise.all([loadBlocks(), loadLineStops(), loadScooters().catch(() => null)]);
  indexStops();
  const target = when ? new Date(when.time) : new Date();
  // "arriva entro": cerco partendo fino a 2 ore e mezza prima e tengo quelli che arrivano in tempo
  T0 = when && when.arriveBy ? new Date(target.getTime() - 150 * 60_000) : target;
  LIVE = Math.abs(T0 - Date.now()) < 20 * 60_000;
  DAY = await loadDay(isoOf(T0)).catch(() => null);
  if (!DAY || !DAY.blocks || !Object.keys(DAY.blocks).length) DAY = { blocks: blocksNow(), rimessa: rimNow() };
  DAY.iso = isoOf(T0);
  const out = [];
  await Promise.allSettled([depotRides(from, to, out), scooterPlusTransit(from, to, out), riservate(from, to, out), trenino(from, to, out), busCombo(from, to, out), rete(from, to, out)]);
  return out.filter((x) => !(when && when.arriveBy) || x.arr <= target).sort((a, b) => a.arr - b.arr);
}
let DAY = null;

// come arrivo a piedi o in monopattino in un punto (null se troppo lontano)
async function reach(from, p) {
  const w = piedi(from, p);
  const sc = await scooterOption(from, p, { future: !LIVE }).catch(() => null);
  if (sc && sc.total < w - 2) return { how: 'monopattino', min: sc.total, txt: `${sc.total} min in monopattino (${sc.op})`, sc };
  if (w <= 20) return { how: 'a piedi', min: w, txt: `${w} min a piedi` };
  return null;
}

function liveInfo(b) {
  if (!LIVE) return { v: null, delay: 0, txt: 'orario programmato (per quell\'ora non ci sono dati in diretta)' };
  const v = vehiclesByBlock().get(b);
  if (!v) return { v: null, delay: 0, txt: 'vettura non ancora vista' };
  const d = C.delayOf ? C.delayOf(v) : null;
  return { v, delay: Math.max(0, d || 0), txt: `vettura ${v.vehicleNo} in giro ora${d != null ? (Math.abs(d) < 1 ? ', in orario' : d > 0 ? `, ritardo ${Math.round(d)} min` : `, anticipo ${Math.round(-d)} min`) : ''}` };
}

const affTxt = (a) => (a ? ` · fatto ${a[0]} volte su ${a[1]} nei giorni scorsi (${Math.round((a[0] / a[1]) * 100)}%)` : '');

// ---------- 1) passaggi con gli autobus che vanno o vengono dal deposito ----------
// STRADE DI RIENTRO: da dove passa un bus che dal capolinea torna in rimessa senza collegamento.
// Due fonti: le strade viste davvero col GPS (percorsi_rientro.json, con quante volte) e gli instradamenti ATAC.
let strade = null;
async function caricaStrade() {
  if (strade) return strade;
  const get = async (f) => { try { return await (await fetch(f, { cache: 'no-cache' })).json(); } catch (e) { return []; } };
  const [gps, pdf] = await Promise.all([get('data/percorsi_rientro.json'), get('data/instradamenti.json')]);
  strade = { gps: gps || [], pdf: pdf || [] };
  return strade;
}
const stessaLinea = (a, b) => String(a).toUpperCase() === String(b).toUpperCase() || String(a).replace(/[A-Z]$/i, '') === String(b).replace(/[A-Z]$/i, '');
function stradeDi(linea, cap, p) {
  if (!strade) return [];
  const g = strade.gps.filter((x) => stessaLinea(x.linea, linea) && (x.da === cap || dist(x.pts[0], p) < 800));
  if (g.length) return g.map((x) => ({ pts: x.pts, quota: x.n / x.tot, n: x.n, tot: x.tot, src: 'gps' }));
  return strade.pdf.filter((x) => stessaLinea(x.linea, linea) && dist(x.pts[0], p) < 1200).map((x) => ({ pts: x.pts, nomi: x.nomi, src: 'pdf' }));
}
// punto della strada più comodo da raggiungere a piedi prima che il bus ci passi
function salitaLungoStrada(from, s, dep, arr, now, delay) {
  const P = s.pts, cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + dist(P[i - 1], P[i]));
  const tot = cum[cum.length - 1] || 1;
  if (!(arr > dep)) arr = dep + tot / 400; // tempo di rientro sconosciuto: circa 24 km/h
  let best = null;
  for (let i = 0; i < P.length - 1; i++) {
    const n = Math.max(1, Math.ceil(dist(P[i], P[i + 1]) / 80));
    for (let k = 0; k < n; k++) {
      const f = k / n, q = [P[i][0] + (P[i + 1][0] - P[i][0]) * f, P[i][1] + (P[i + 1][1] - P[i][1]) * f];
      const d = dist(from, q);
      if (d > 1500 || (best && d >= best.d)) continue;
      // quando passa: con il GPS ho i minuti veri dalla fine corsa, altrimenti in proporzione alla strada
      const pass = s.src === 'gps' && P[i].length > 2
        ? dep + P[i][2] + ((P[i + 1][2] ?? P[i][2]) - P[i][2]) * f
        : dep + ((cum[i] + dist(P[i], q)) / tot) * (arr - dep);
      const w = walkMin(d);
      if (now + w > pass + delay - 1) continue;
      const nome = s.nomi ? s.nomi[f < 0.5 ? i : i + 1] : null;
      best = { d, q, pass, w, nome, i };
    }
  }
  return best;
}

async function depotRides(from, to, out) {
  const rim0 = DAY.rimessa || rimNow();
  if (!rim0 || !rim0.depositi) return;
  // posizione vera della rimessa: la fermata "Rimessa Atac …" più vicina (se c'è), non il capolinea dei collegamenti
  const rim = { ...rim0, depositi: { ...rim0.depositi } };
  for (const [D, c] of Object.entries(rim.depositi)) {
    const r = Object.entries(places).filter(([n, p]) => /^Rimessa/i.test(n) && dist(p, c) < 1500).sort((a, b) => dist(a[1], c) - dist(b[1], c))[0];
    if (r) rim.depositi[D] = r[1];
  }
  const B = DAY.blocks || {}, now = nowMin();
  const near = (p) => Object.entries(rim.depositi).filter(([, c]) => dist(p, c) <= 900).map(([D]) => D);
  const toDep = near(to), fromDep = near(from);
  if (!toDep.length && !fromDep.length) return;
  const cand = [];
  await caricaStrade();
  for (const [b, T] of Object.entries(B)) {
    for (const run of runsOf(T)) {
      const rr = rimessaRun(T, run, rim);
      // RIENTRO: salgo dove finisce il servizio, scendo in deposito
      if (toDep.includes(rr.D)) {
        const end = mins(run.end);
        const rel = end < now - 240 ? end + 1440 : end;
        if (rel >= now - 2 && rel <= now + 150) {
          const p = places[run.endPlace];
          if (p) cand.push({ kind: 'rientro', b, T, run, rr, D: rr.D, board: run.endPlace, p, dep: rel, arrDepot: rr.inn + (rel - end), last: T[run.idx] });
        }
      }
      // USCITA: salgo in deposito, scendo al capolinea dove comincia il servizio
      if (fromDep.includes(rr.D)) {
        const o = rr.out < now - 240 ? rr.out + 1440 : rr.out;
        if (o >= now && o <= now + 150) {
          const first = T[run.first];
          const p = places[first[4]];
          if (p && dist(p, to) < dist(from, to)) cand.push({ kind: 'uscita', b, T, run, rr, D: rr.D, alight: first[4], p, dep: o, arrCap: mins(first[1]) + (o - rr.out), first });
        }
      }
    }
  }
  const res = [];
  for (const c of cand) {
    const live = liveInfo(c.b);
    if (c.kind === 'rientro') {
      const fine = walkMin(dist(rim.depositi[c.D], to));
      // il bus fa una strada fissa fino alla rimessa (senza collegamento): posso aspettarlo lungo la strada
      const lungo = !c.run.after ? stradeDi(c.last[3], c.board, c.p) : [];
      let mid = null;
      for (const s of lungo) {
        const m = salitaLungoStrada(from, s, c.dep, c.arrDepot, now, live.delay);
        if (m && (!mid || m.d < mid.m.d)) mid = { m, s };
      }
      const r = await reach(from, c.p);
      const okCap = r && now + r.min <= c.dep + live.delay - 1;
      if (mid && (!okCap || mid.m.w < r.min) && dist(mid.m.q, c.p) > 300) {
        const { m, s } = mid;
        const dove = m.nome ? `verso ${m.nome}` : 'lungo la sua strada';
        const quota = s.src === 'gps' ? ` · strada vista col GPS ${s.n} volte su ${s.tot}${s.quota < 0.7 ? ' (non sempre la fa)' : ''}` : ' · strada dagli instradamenti ATAC (fuori servizio, chiedi al collega di fermarsi)';
        res.push({ type: 'deposito', kind: 'rientro', arr: at(c.arrDepot + live.delay + fine), start: now, c, live,
          title: `🚌 Passaggio in rimessa con la ${tabName(c.b)} (lungo la strada)`,
          steps: [`${m.w} min a piedi ${dove}`, `la ${tabName(c.b)} finisce a ${c.board} alle ${fmt(c.dep + live.delay)} e passa di lì verso le ${fmt(m.pass + live.delay)} tornando in rimessa`, `arriva in rimessa verso le ${fmt(c.arrDepot + live.delay)}`, ...(fine > 1 ? [`${fine} min a piedi fino a destinazione`] : [])],
          note: live.txt + quota + affTxt(affidOf('r', c.last)), pts: [from, m.q, ...s.pts.slice(m.i + 1).map((x) => [x[0], x[1]]), to] });
        continue;
      }
      if (!okCap) continue;
      res.push({ type: 'deposito', kind: 'rientro', arr: at(c.arrDepot + live.delay + fine), start: now, c, live,
        title: `🚌 Passaggio in rimessa con la ${tabName(c.b)}`,
        steps: [`${r.txt} fino a ${c.board}`, `parte da lì verso le ${fmt(c.dep + live.delay)} (fine servizio${c.rr.inF ? ', rientro stimato' : ''}) e arriva in rimessa verso le ${fmt(c.arrDepot + live.delay)}`, ...(fine > 1 ? [`${fine} min a piedi fino a destinazione`] : [])],
        note: live.txt + affTxt(affidOf('r', c.last)), pts: [from, c.p, rim.depositi[c.D], to], reachSc: r.sc });
    } else {
      const toDepot = walkMin(dist(from, rim.depositi[c.D]));
      if (now + toDepot > c.dep - 1) continue;
      const r = await reach(c.p, to);
      if (!r) continue;
      res.push({ type: 'deposito', kind: 'uscita', arr: at(c.arrCap + r.min), start: now, c, live,
        title: `🚌 Passaggio in uscita dalla rimessa con la ${tabName(c.b)}`,
        steps: [`${toDepot} min a piedi fino alla rimessa`, `esce verso le ${fmt(c.dep)}${c.rr.outF ? ' (orario stimato)' : ''} e arriva a ${c.alight} verso le ${fmt(c.arrCap)}`, `${r.txt} fino a destinazione`],
        note: (live.v ? live.txt : 'non ancora uscita') + affTxt(affidOf('u', c.first)), pts: [from, rim.depositi[c.D], c.p, to] });
    }
  }
  res.sort((a, b) => a.arr - b.arr);
  out.push(...res.slice(0, 3));
}
const fmt = (m) => { m = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// ---------- 2) monopattino fino a una stazione, poi mezzi ----------
async function scooterPlusTransit(from, to, out) {
  if (!C.api) return;
  const D = dist(from, to);
  if (D < 2500) return;
  const list = hubs
    .map((h) => ({ ...h, a: dist(from, h.p), b: dist(h.p, to) }))
    .filter((h) => h.a >= 1000 && h.a <= 7000 && h.b < D * 0.8)
    .sort((x, y) => (x.a * 0.7 + x.b) - (y.a * 0.7 + y.b));
  const pick = [];
  for (const h of list) { if (pick.every((p) => dist(p.p, h.p) > 800)) pick.push(h); if (pick.length >= 3) break; }
  const res = await Promise.all(pick.map(async (h) => {
    const sc = await scooterOption(from, h.p, { future: !LIVE }).catch(() => null);
    if (!sc) return null;
    const t0 = new Date(T0.getTime() + sc.total * 60_000);
    try {
      const r = await C.api.plan(h.p, to, {}, { time: t0 });
      const it = (r.itineraries || []).filter((x) => new Date(x.startTime) >= t0 - 60_000).sort((a, b) => new Date(a.endTime) - new Date(b.endTime))[0];
      if (!it) return null;
      return { type: 'scooter+mezzi', arr: new Date(it.endTime), hub: h, sc, it,
        title: `🛴 Monopattino fino a ${h.name}, poi mezzi`,
        steps: [sc.generic ? `prendi un monopattino (Lime, Dott, Bird…: in centro di solito ce n'è uno a 2-3 minuti)` : `${sc.walkMin} min a piedi fino al monopattino ${sc.op}`, `${sc.rideMin} min in monopattino (${sc.rideKm.toFixed(1)} km) fino a ${h.name}`,
          `poi ${it.legs.filter((l) => l.tripId).map((l) => l.displayName || l.routeShortName).join(' › ')} fino a destinazione`],
        note: `arrivo alla stazione verso le ${t0.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`, pts: [from, sc.at, h.p, to] };
    } catch (e) { return null; }
  }));
  out.push(...res.filter(Boolean).sort((a, b) => a.arr - b.arr).slice(0, 2));
}

// ---------- 3) riservate al personale (Grottarossa) ----------
async function riservate(from, to, out) {
  const now = nowMin();
  const res = [];
  for (const x of await passaggiRiservate()) {
    const giu = walkMin(dist(x.scendi.ll, to));
    if (giu > 15) continue;
    // la corsa può essere di stanotte o di domani notte: provo l'orario così com'è e +24h
    for (const add of [0, 1440, -1440]) {
      const ts = x.sali.t + add, ta = x.scendi.t + add;
      if (ts < now || ts > now + 240) continue;
      const r = await reach(from, x.sali.ll);
      if (!r || now + r.min > ts - 2) continue;
      res.push({ type: 'riservata', arr: at(ta + giu), start: now, ris: x.corsa,
        title: `🟥 Riservata ${x.corsa.id} (${x.corsa.titolo.split(' / ')[0]})`,
        steps: [`${r.txt} fino a ${x.sali.n}`, `sali sulla riservata alle ${fmt(ts)}`, `scendi a ${x.scendi.n} alle ${fmt(ta)}`, ...(giu > 1 ? [`${giu} min a piedi fino a destinazione`] : [])],
        note: 'riservata al personale: orari dal foglio ATAC', pts: [from, x.sali.ll, x.scendi.ll, to] });
    }
  }
  res.sort((a, b) => a.arr - b.arr);
  const seen = new Set();
  out.push(...res.filter((o) => !seen.has(o.ris.id) && seen.add(o.ris.id)).slice(0, 3));
}

// ---------- 4) trenino Roma-Viterbo (Flaminio-Montebello) con orari ufficiali, anche col monopattino ----------
// Es. dai capolinea di Monte Sacro (Rossellini, Pugliese, Val d'Aosta, Nuovo Salario…) in monopattino fino a
// Monte Antenne (quasi tutto ciclabile), poi trenino fino a Grotta Rossa (200 m dalla rimessa). E il contrario.
let tren = null;
async function caricaTreni() {
  if (!tren) { try { tren = await (await fetch('data/trenino.json', { cache: 'no-cache' })).json(); } catch (e) { tren = { stazioni: {}, giorni: {} }; } }
  return tren;
}
// primo treno da stazione a a stazione b in partenza non prima di "pronto"
function primoTreno(a, b, pronto) {
  let best = null;
  for (const c of tren.giorni[isoOf(T0)] || []) {
    const ia = c.findIndex((x) => x[0] === a), ib = c.findIndex((x) => x[0] === b);
    if (ia < 0 || ib <= ia) continue;
    const ta = mins(c[ia][1]), tb = mins(c[ib][1]);
    if (ta < pronto || ta > pronto + 60) continue;
    if (!best || tb < best.tb) best = { ta, tb, dir: c[c.length - 1][0] };
  }
  return best;
}
async function trenino(from, to, out) {
  await caricaTreni();
  const corse = tren.giorni[isoOf(T0)] || [];
  if (!corse.length) return;
  const now = nowMin(), S = tren.stazioni;
  const res = [];
  // stazioni di salita raggiungibili e di discesa vicine alla meta (a piedi entro ~15 min)
  const sali = [], scendi = [];
  for (const [n, p] of Object.entries(S)) {
    const r = await reach(from, p);
    if (r) sali.push({ n, p, r });
    const g = piedi(p, to);
    if (g <= 15) scendi.push({ n, p, g });
  }
  if (!sali.length || !scendi.length) return;
  for (const a of sali) for (const b of scendi) {
    if (a.n === b.n) continue;
    const pronto = now + a.r.min + 1;
    // primo treno che tocca prima a e poi b, in partenza da a dopo che ci sono arrivato
    let best = null;
    for (const c of corse) {
      const ia = c.findIndex((x) => x[0] === a.n), ib = c.findIndex((x) => x[0] === b.n);
      if (ia < 0 || ib <= ia) continue;
      const ta = mins(c[ia][1]), tb = mins(c[ib][1]);
      if (ta < pronto || ta > now + 180) continue;
      if (!best || tb < best.tb) best = { ta, tb, dir: c[c.length - 1][0] };
    }
    if (!best) continue;
    res.push({ type: 'trenino', arr: at(best.tb + b.g), start: now, reachMin: a.r.min, treno: `${best.dir}@${best.tb}-${b.n}`,
      title: `🚆 ${a.r.how === 'monopattino' ? 'Monopattino + ' : ''}trenino da ${a.n} a ${b.n}`,
      steps: [`${a.r.txt} fino alla stazione ${a.n}`, `treno delle ${fmt(best.ta)} verso ${best.dir}`, `scendi a ${b.n} alle ${fmt(best.tb)}`, ...(b.g > 1 ? [`${b.g} min a piedi fino a destinazione`] : [])],
      note: 'ferrovia Roma-Viterbo: orari ufficiali Cotral (programmati)', pts: [from, a.p, b.p, to] });
  }
  // a parità di arrivo, meno monopattino (es. Monte Antenne, quasi tutto ciclabile) e niente doppioni dello stesso treno
  res.sort((x, y) => x.arr - y.arr || x.reachMin - y.reachMin);
  const visti = new Set();
  out.push(...res.filter((r) => !visti.has(r.treno) && visti.add(r.treno)).slice(0, 2));
}

// ---------- 5) monopattino (o a piedi) fino a un capolinea, poi un bus in servizio, poi eventualmente il trenino ----------
// Es. da Rossellini in monopattino a Pugliese, lì il 69 fino vicino a una stazione, poi trenino fino a Grotta Rossa.
// Gli orari alle fermate intermedie sono stimati in proporzione alla distanza (gli orari ATAC danno solo partenza e arrivo).
let tripStops = null;
function fermateCorsa(t) {
  const ti = tripInfo(t[0]);
  if (!ti) return null;
  const d = (store.linestops[ti.routeId] || []).find((x) => x.d === ti.dir);
  if (!d || d.s.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < d.s.length; i++) cum.push(cum[i - 1] + dist(d.s[i - 1], d.s[i]));
  const t0 = mins(t[1]), dur = mins(t[2]) - t0, tot = cum[cum.length - 1] || 1;
  return d.s.map((s, i) => ({ n: s[2], p: [s[0], s[1]], t: t0 + (dur * cum[i]) / tot }));
}
async function busCombo(from, to, out) {
  await caricaTreni();
  const now = nowMin(), B = DAY.blocks || {};
  const staz = Object.entries(tren.stazioni || {});
  const res = [];
  const visti = new Set();
  for (const T of [...Object.values(B), DAY.altre || []]) for (const t of T) {
    if (isColl(t[3])) continue;
    const st = mins(t[1]);
    if (st < now || st > now + 50) continue;
    const cap = places[t[4]];
    if (!cap || dist(from, cap) > 4500 || piedi(cap, to) <= 12) continue;
    const r = await reach(from, cap);
    if (!r || now + r.min > st - 1) continue;
    const F = fermateCorsa(t);
    if (!F) continue;
    for (let k = 1; k < F.length; k++) {
      const f = F[k];
      if (f.n === t[4]) continue;
      // a) scendo vicino alla meta
      const g = piedi(f.p, to);
      if (g <= 12) res.push(opt(t, r, cap, f, null, f.t + g, g));
      // b) scendo vicino a una stazione del trenino e prendo il treno
      for (const [n, sp] of staz) {
        const w = piedi(f.p, sp);
        if (w > 8) continue;
        for (const [n2, sp2] of staz) {
          const g2 = piedi(sp2, to);
          if (n2 === n || g2 > 12) continue;
          const tr = primoTreno(n, n2, f.t + w + 1);
          if (tr) res.push(opt(t, r, cap, f, { n, n2, w, tr, g2 }, tr.tb + g2, 0));
        }
      }
    }
  }
  function opt(t, r, cap, f, tr, arr, g) {
    const key = `${t[3]}|${tr ? tr.n + tr.n2 + tr.tr.ta : f.n}`;
    if (visti.has(key)) return null;
    visti.add(key);
    const steps = [`${r.txt} fino al capolinea ${t[4]}`, `linea ${t[3]} delle ${fmt(mins(t[1]))}, scendi a ${f.n} verso le ${fmt(f.t)} (stimato)`];
    if (tr) steps.push(`${tr.w} min a piedi fino alla stazione ${tr.n}`, `trenino delle ${fmt(tr.tr.ta)}, scendi a ${tr.n2} alle ${fmt(tr.tr.tb)}`, ...(tr.g2 > 1 ? [`${tr.g2} min a piedi fino a destinazione`] : []));
    else if (g > 1) steps.push(`${g} min a piedi fino a destinazione`);
    return { type: 'bus+', arr: at(arr), start: now, reachMin: r.min,
      title: `${r.how === 'monopattino' ? '🛴 + ' : ''}🚌 ${t[3]} da ${t[4]}${tr ? ' + 🚆 trenino' : ''}`, steps,
      note: 'orario del bus dalla tabella ATAC (fermate intermedie stimate)' + (tr ? '; treno: orari ufficiali Cotral' : ''),
      pts: tr ? [from, cap, f.p, tren.stazioni[tr.n], tren.stazioni[tr.n2], to] : [from, cap, f.p, to] };
  }
  const ok = res.filter(Boolean).sort((a, b) => a.arr - b.arr || a.reachMin - b.reachMin);
  out.push(...ok.slice(0, 3));
}

// ---------- per il viaggio guidato: conviene salire su questa vettura che sta arrivando? ----------
// v = vettura in giro (con tripId), pos = dove sono, to = meta. Ritorna null o
// { stop, tStop, arr (Date), how } se salendo su v alla fermata davanti a me arrivo prima.
export async function valutaVettura(v, pos, to, ritardo = 0) {
  T0 = new Date(); LIVE = true;
  if (!v.tripId) return null;
  await Promise.all([loadLineStops(), caricaTreni()]);
  indexStops();
  if (!DAY || isoOf(T0) !== DAY.iso) DAY = { blocks: blocksNow(), rimessa: rimNow(), iso: isoOf(T0) };
  // ritrovo la corsa negli orari di oggi
  let t = null;
  for (const T of Object.values(DAY.blocks || {})) { const x = T.find((y) => y[0] === v.tripId); if (x) { t = x; break; } }
  if (!t) return null;
  const F = fermateCorsa(t);
  if (!F) return null;
  const now = nowMin(), d = ritardo || 0;
  // dov'è adesso la vettura lungo la corsa (fermata più vicina)
  let iv = 0, bd = 1e9;
  F.forEach((f, i) => { const x = dist(f.p, [v.lng, v.lat]); if (x < bd) { bd = x; iv = i; } });
  // fermata davanti alla vettura raggiungibile da me a piedi prima che passi
  let best = null;
  for (let k = iv; k < F.length; k++) {
    const w = piedi(pos, F[k].p);
    if (w > 6) continue;
    const tPass = F[k].t + d;
    if (tPass < now + w) continue;
    // da lì: scendo vicino alla meta, oppure vicino a una stazione e prendo il trenino
    for (let j = k + 1; j < F.length; j++) {
      const g = piedi(F[j].p, to);
      if (g <= 12) { const arr = F[j].t + d + g; if (!best || arr < best.arrM) best = { arrM: arr, k, j, how: `scendi a ${F[j].n}${g > 1 ? ` e ${g} min a piedi` : ''}` }; }
      for (const [n, sp] of Object.entries(tren.stazioni || {})) {
        const w2 = piedi(F[j].p, sp);
        if (w2 > 8) continue;
        for (const [n2, sp2] of Object.entries(tren.stazioni || {})) {
          const g2 = piedi(sp2, to);
          if (n2 === n || g2 > 12) continue;
          const tr = primoTreno(n, n2, F[j].t + d + w2 + 1);
          if (tr && (!best || tr.tb + g2 < best.arrM)) best = { arrM: tr.tb + g2, k, j, how: `scendi a ${F[j].n}, trenino delle ${fmt(tr.ta)} da ${n} a ${n2}` };
        }
      }
    }
    if (best) break;   // la prima fermata utile davanti a me
  }
  if (!best) return null;
  return { linea: t[3], stop: F[best.k].n, stopP: F[best.k].p, tStop: fmt(F[best.k].t + d), minStop: Math.round(F[best.k].t + d - now), arr: at(best.arrM), how: best.how };
}
export { piedi as minutiAPiedi };

// ---------- 6) COMBINAZIONI LIBERE: fino a 3 cambi tra bus ATAC, trenino Roma-Viterbo e treni FL1 ----------
// Es. Nuovo Salario -> FL1 fino a Settebagni -> 039 fino a Saxa Rubra -> trenino o 334/32 fino alla rimessa.
// Ricerca "a giri" (RAPTOR): al giro 1 un mezzo, al giro 2 un cambio, ecc.; tra un mezzo e l'altro si cammina
// (fino a ~6 minuti). Si parte a piedi o in monopattino. Orari ATAC alle fermate intermedie stimati.
let fl = null;
async function caricaFL() {
  if (!fl) { try { fl = await (await fetch('data/treni_fl.json', { cache: 'no-cache' })).json(); } catch (e) { fl = { stazioni: {}, giorni: {} }; } }
  return fl;
}
const fermateCache = new Map();
function fermateCorsaVeloce(t) {
  const ti = tripInfo(t[0]);
  if (!ti) return null;
  const k = `${ti.routeId}|${ti.dir}`;
  let base = fermateCache.get(k);
  if (base === undefined) {
    const d = (store.linestops[ti.routeId] || []).find((x) => x.d === ti.dir);
    if (!d || d.s.length < 2) base = null;
    else {
      const cum = [0];
      for (let i = 1; i < d.s.length; i++) cum.push(cum[i - 1] + dist(d.s[i - 1], d.s[i]));
      const tot = cum[cum.length - 1] || 1;
      base = d.s.map((s, i) => ({ n: s[2], p: [s[0], s[1]], f: cum[i] / tot }));
    }
    fermateCache.set(k, base);
  }
  if (!base) return null;
  const t0 = mins(t[1]), dur = mins(t[2]) - t0;
  return base.map((b) => ({ n: b.n, p: b.p, t: t0 + dur * b.f }));
}
function accessoVeloce(from, p) {
  const w = piedi(from, p);
  if (w <= 12) return { min: w, txt: `${w} min a piedi` };
  // monopattino (stima, qualsiasi operatore) dove se ne trovano
  const d = dist(from, p);
  if (d > 4500 || (dist(from, [12.4823, 41.8962]) > 7000 && dist(from, [12.5352, 41.9357]) > 6500)) return null;
  const m = 3 + Math.ceil((d * 1.35) / 250) + 2;
  return m < w ? { min: m, txt: `${m} min in monopattino` } : null;
}
async function rete(from, to, out) {
  await Promise.all([caricaTreni(), caricaFL()]);
  const now = nowMin(), giorno = isoOf(T0);
  const stops = new Map();   // chiave -> { n, p }
  const key = (n, p) => { const k = `${n}|${p[0].toFixed(4)}|${p[1].toFixed(4)}`; if (!stops.has(k)) stops.set(k, { n, p }); return k; };
  const corse = [];
  for (const T of [...Object.values(DAY.blocks || {}), DAY.altre || []]) for (const t of T) {
    if (isColl(t[3])) continue;
    const s0 = mins(t[1]), s1 = mins(t[2]);
    if (s1 < now || s0 > now + 150) continue;
    const F = fermateCorsaVeloce(t);
    if (F) corse.push({ nome: t[3], tipo: 'bus', ev: F.map((f) => [key(f.n, f.p), f.t]) });
  }
  for (const [rete, nome] of [[tren, 'trenino Roma-Viterbo'], [fl, 'treno regionale']]) {
    ((rete.giorni || {})[giorno] || []).forEach((c, ci) => {
      // treni FL1 di oggi: aggiungo il ritardo vero, se c'è
      const r = rete === fl && LIVE ? ritardoFL(ci) || 0 : 0;
      const ev = c.filter(([n]) => rete.stazioni[n]).map(([n, h]) => [key(`stazione ${n}`, rete.stazioni[n]), mins(h) + r]);
      if (ev.length >= 2 && ev[ev.length - 1][1] >= now && ev[0][1] <= now + 150) corse.push({ nome: r ? `${nome} (ritardo ${r}')` : nome, tipo: 'treno', ev });
    });
  }
  // collegamenti a piedi tra fermate vicine (griglia di ~400 m)
  const grid = new Map(), cell = (p) => `${Math.floor(p[0] / 0.005)},${Math.floor(p[1] / 0.004)}`;
  for (const [k, s] of stops) { const c = cell(s.p); (grid.get(c) || grid.set(c, []).get(c)).push(k); }
  const vicini = (k) => {
    const s = stops.get(k), [cx, cy] = cell(s.p).split(',').map(Number), res = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const k2 of grid.get(`${cx + dx},${cy + dy}`) || []) {
      if (k2 === k) continue;
      const w = piedi(s.p, stops.get(k2).p);
      if (w <= 6) res.push([k2, w]);
    }
    return res;
  };
  // partenza
  let arr = new Map(), par = [new Map()];
  for (const [k, s] of stops) { const a = accessoVeloce(from, s.p); if (a) { arr.set(k, now + a.min); par[0].set(k, { tipo: 'inizio', txt: a.txt }); } }
  const giri = [arr];
  for (let g = 1; g <= 4; g++) {
    const prev = giri[g - 1], cur = new Map(prev), P = new Map();
    for (const c of corse) {
      let sali = -1;
      for (let i = 0; i < c.ev.length; i++) {
        const [k, t] = c.ev[i];
        if (sali >= 0 && t < (cur.get(k) ?? Infinity)) { cur.set(k, t); P.set(k, { tipo: 'mezzo', c, i: sali, j: i }); }
        if (sali < 0 && t >= now && (prev.get(k) ?? Infinity) <= t - (g > 1 ? 2 : 1)) sali = i;
      }
    }
    // a piedi dopo essere scesi
    for (const k of [...P.keys()]) for (const [k2, w] of vicini(k)) {
      const t = cur.get(k) + w;
      if (t < (cur.get(k2) ?? Infinity)) { cur.set(k2, t); P.set(k2, { tipo: 'piedi', da: k, w }); }
    }
    giri.push(cur); par.push(P);
  }
  // arrivo: miglior fermata + a piedi fino alla meta
  let best = null;
  for (let g = 1; g < giri.length; g++) for (const [k, t] of giri[g]) {
    if (!par[g].has(k)) continue;
    const w = piedi(stops.get(k).p, to);
    if (w > 12) continue;
    // ogni cambio "costa" 4 minuti: una combinazione con più mezzi vince solo se fa davvero risparmiare
    const pen = t + w + 4 * (g - 1);
    if (!best || pen < best.pen) best = { a: t + w, pen, g, k, w };
  }
  if (!best) return;
  // ricostruisco il viaggio
  const passi = [], pts = [to];
  let g = best.g, k = best.k, mezzi = 0;
  if (best.w > 1) passi.unshift(`${best.w} min a piedi fino a destinazione`);
  while (g > 0) {
    const p = par[g].get(k);
    if (!p) { g--; continue; }
    if (p.tipo === 'piedi') { passi.unshift(`${p.w} min a piedi fino a ${stops.get(k).n}`); k = p.da; continue; }
    const a = p.c.ev[p.i], b = p.c.ev[p.j];
    passi.unshift(`${p.c.tipo === 'bus' ? 'linea ' : ''}${p.c.nome} da ${stops.get(a[0]).n} alle ${fmt(a[1])} a ${stops.get(b[0]).n} alle ${fmt(b[1])}${p.c.tipo === 'bus' ? ' (orari stimati)' : ''}`);
    pts.unshift(stops.get(b[0]).p, stops.get(a[0]).p);
    mezzi++; k = a[0]; g--;
  }
  const ini = par[0].get(k);
  if (ini) passi.unshift(`${ini.txt} fino a ${stops.get(k).n}`);
  pts.unshift(from);
  if (mezzi < 2) return;   // con un solo mezzo ci pensano già le altre ricerche
  out.push({ type: 'combinazione', arr: at(best.a), start: now, title: `🧩 Combinazione con ${mezzi} mezzi`, steps: passi,
    note: 'calcolata dall\'app con bus ATAC, trenino Roma-Viterbo e treni FL1 (orari programmati)', pts });
}
