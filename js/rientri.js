import { variantOfTrip, variantText, store as dstore, loadLineStops } from './data.js';
// USCITE E RIENTRI IN DEPOSITO
// Una "tabella" (turno macchina) è l'insieme delle corse che fa lo stesso bus nella giornata.
// Ogni serie di corse di servizio (separata da collegamenti col deposito o da pause di oltre un'ora)
// comincia con un'USCITA e finisce con un RIENTRO.
// I collegamenti hanno nome "lettera + 2 cifre" (G07, M03, P20…): la lettera indica il deposito.
// La vettura si conosce appena la tabella è in servizio (il GPS dice quale corsa sta facendo ogni bus).

let C = null;
export function initRientri(ctx) { C = ctx; }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const h24 = (t) => String(t).replace(/^(\d+):/, (x, h) => String(+h % 24).padStart(2, '0') + ':');
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } return v; };

// collegamenti deposito <-> capolinea
export const isColl = (line) => /^[A-Z]\d{2}$/.test(String(line || ''));
const DEPOT_NAMES = { G: 'Grottarossa', M: 'Magliana', P: 'Portonaccio', T: 'Tor Vergata', A: 'Prenestina' };

let altreOggi = [];
let blocks = null, depotPlace = {}, lineDepot = {}, names = {}, rim = null, veri = {}, affid = null, regole = null;
const dayCache = {}; // 'AAAA-MM-GG' -> { blocks, rimessa }
let dayIndex = null;
let loadedDay = null; // giorno a cui si riferiscono le tabelle caricate (l'app può restare aperta dopo mezzanotte)
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function loadDay(date) {
  if (!date || date === todayISO()) return { blocks, rimessa: rim, altre: altreOggi, today: true };
  if (!dayCache[date]) {
    try { dayCache[date] = await (await fetch(`data/giorni/${date}.json`, { cache: 'no-cache' })).json(); } catch (e) { dayCache[date] = { blocks: {}, rimessa: null }; }
  }
  return { ...dayCache[date], today: false };
}
// corse di una tabella: di oggi o di un altro giorno già caricato
function tripsOf(b) {
  if (blocks && blocks[b]) return blocks[b];
  for (const d of Object.values(dayCache)) if (d.blocks && d.blocks[b]) return d.blocks[b];
  return null;
}
// Orari di USCITA dalla rimessa e RIENTRO in rimessa di una serie di servizio.
// f: 0 = vero (collegamento o fermata del deposito), 1 = dal tempo di un collegamento vicino, 2 = stima dalla distanza
// posizione dei capolinea (dalle fermate delle linee), per stimare i tempi quando mancano nella tabella del giorno
let posCap = null;
function posDi(nome) {
  if (!posCap && dstore.linestops) {
    posCap = {};
    for (const ds of Object.values(dstore.linestops)) for (const d of ds) for (const x of d.s) if (!posCap[x[2]]) posCap[x[2]] = [x[0], x[1]];
  }
  return posCap && posCap[nome];
}
function stimaDistanza(R, D, nome) {
  const p = posDi(nome), q = R && R.depositi && R.depositi[D];
  if (!p || !q) return null;
  const km = Math.hypot((p[0] - q[0]) * 111.32 * Math.cos((p[1] * Math.PI) / 180), (p[1] - q[1]) * 110.57);
  return km < 0.4 ? [0, 0] : [2 + km * ((R && R.minutiPerKm) || 3), 2];
}
export function rimessaRun(trips, run, R = rim) {
  const D = depotOf(trips, run);
  const F = (R && R.fattoreOra) || [];
  const fh = (h) => F[h % 24] || 1;
  // tempi veri comunicati dagli autisti (riportati "a strade libere" col fattore dell'ora in cui sono stati misurati)
  const tab = { ...((R && R.tempi && R.tempi[D]) || {}) };
  // flag 0.5 = tempo vero (autista o almeno 5 uscite viste dal GPS): errore di ±2 minuti
  for (const [p, [m, h, n]] of Object.entries((veri && veri[D]) || {})) tab[p] = [m / fh(h), n == null || n >= 5 ? 0.5 : 1];
  // capolinea che non compare nella tabella del giorno (giorni con pochi collegamenti): stima dalla distanza
  for (const nome of [run.startPlace, run.endPlace]) if (nome && !tab[nome]) { const e = stimaDistanza(R, D, nome); if (e) tab[nome] = e; }
  // minuti a strade libere x fattore del traffico dell'ora (dagli orari ATAC)
  const dur = (e, at) => (e[1] === 0 ? 0 : Math.round(e[0] * fh(Math.floor(at / 60))));
  let out, outF, inn, inF;
  if (run.before) { out = mins(run.before[1]); outF = 0; }
  else if (tab[run.startPlace]) { out = mins(run.start) - dur(tab[run.startPlace], mins(run.start)); outF = tab[run.startPlace][1]; }
  else { out = mins(run.start); outF = 3; }
  // le stime dalla sola distanza escono in media ~3-4 minuti troppo presto (misurato sulle uscite con collegamento)
  if (outF === 2) out += 3;
  if (run.after) { inn = mins(trips[run.idx + Math.max(1, run.colls)][2]); inF = 0; }
  else if (tab[run.endPlace]) { inn = mins(run.end) + dur(tab[run.endPlace], mins(run.end)); inF = tab[run.endPlace][1]; }
  else { inn = mins(run.end); inF = 3; }
  return { out, outF, inn, inF, D };
}
const hmS = (m) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
const tilde = (f) => (f >= 2 ? '≈' : '');
// margine d'errore dell'uscita in minuti: 0 = certo, ±2 si dà come certo, altrimenti si mostra una fascia
// affidabilità: quante volte negli ultimi giorni quell'uscita/rientro è stata fatta davvero (vista nel GPS)
function affTxt(kind, t) {
  const a = affid && affid[kind] && affid[kind][`${t[3]}@${t[1]}>${t[4]}`];
  if (!a || a[1] < 3) return '';
  const p = Math.round((a[0] / a[1]) * 100);
  return `<span class="rn-aff ${p >= 85 ? 'ok' : p >= 60 ? 'mid' : 'low'}" title="fatta ${a[0]} volte su ${a[1]} negli ultimi giorni">${p}% · ${a[0]}/${a[1]}</span>`;
}
const margine = (f) => (f <= 0.5 ? 0 : f < 2 ? 3 : 5);
const tildeH = (f) => (f >= 2 ? '<span class="approx">≈</span>' : '');
const DEPOT_STOPS = new Set();
export async function loadBlocks() {
  if (blocks && loadedDay === todayISO()) return blocks;
  blocks = null; loadedDay = todayISO();
  // le tabelle di OGGI: il file del giorno (preparato già la notte prima). blocks.json si aggiorna solo quando
  // GitHub fa girare l'aggiornamento (a volte a metà mattina): fino ad allora conterrebbe quelle di ieri.
  let oggi = null;
  try { oggi = await (await fetch(`data/giorni/${todayISO()}.json`, { cache: 'no-cache' })).json(); } catch (e) { oggi = null; }
  if (oggi && oggi.blocks && Object.keys(oggi.blocks).length) { blocks = oggi.blocks; altreOggi = oggi.altre || []; }
  else { try { blocks = await (await fetch('data/blocks.json', { cache: 'no-cache' })).json(); } catch (e) { blocks = {}; } }
  try { names = await (await fetch('data/tabelle.json', { cache: 'no-cache' })).json(); } catch (e) { names = {}; }
  try { rim = await (await fetch('data/rimessa.json', { cache: 'no-cache' })).json(); } catch (e) { rim = null; }
  if (oggi && oggi.rimessa) rim = oggi.rimessa;
  loadLineStops().catch(() => null); // servono per stimare i tempi dei capolinea non in tabella
  try { veri = await (await fetch('data/tempi_veri.json', { cache: 'no-cache' })).json(); } catch (e) { veri = {}; }
  try { affid = await (await fetch('data/affidabilita.json', { cache: 'no-cache' })).json(); } catch (e) { affid = null; }
  try { regole = await (await fetch('data/regole_tabelle.json', { cache: 'no-cache' })).json(); } catch (e) { regole = null; }
  // nomi confermati da tutti gli utenti (foto delle tabelle), salvati sul ponte
  const PX = (window.CONFIG && window.CONFIG.PROXY_URL) || '';
  if (PX) {
    try {
      const sh = await (await fetch(PX.replace(/\/$/, '') + '/nomi', { cache: 'no-store' })).json();
      for (const [k, v] of Object.entries(sh.nomi || {})) if (!names[k]) names[k] = v;
      for (const t of sh.tempi || []) { veri[t.D] = veri[t.D] || {}; if (!veri[t.D][t.p]) veri[t.D][t.p] = [t.m, t.h]; }
    } catch (e) { /* ponte non aggiornato: solo i nomi del sito */ }
  }
  Object.assign(names, store('tabelleNomi') || {});
  // dove si trova ogni deposito: la fermata più frequente tra le estremità dei suoi collegamenti
  const count = {};
  for (const trips of Object.values(blocks)) for (const t of trips) {
    if (!isColl(t[3])) continue;
    const L = t[3][0];
    count[L] = count[L] || {};
    for (const p of [t[4], t[5]]) count[L][p] = (count[L][p] || 0) + 1;
  }
  for (const [L, c] of Object.entries(count)) { depotPlace[L] = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; DEPOT_STOPS.add(depotPlace[L]); }
  // deposito di ogni linea: dalla lettera dei collegamenti delle sue tabelle
  const votes = {};
  for (const trips of Object.values(blocks)) {
    const Ls = trips.filter((t) => isColl(t[3])).map((t) => t[3][0]);
    if (!Ls.length) continue;
    for (const t of trips) if (!isColl(t[3])) { votes[t[3]] = votes[t[3]] || {}; votes[t[3]][Ls[0]] = (votes[t[3]][Ls[0]] || 0) + 1; }
  }
  lineDepot = {};
  for (const [line, v] of Object.entries(votes)) lineDepot[line] = Object.entries(v).sort((a, b) => b[1] - a[1])[0][0];
  // nei giorni con pochi collegamenti (festivi) le linee senza collegamento prendono il deposito dalla tabella della settimana
  for (const [line, D] of Object.entries((rim && rim.lineaDeposito) || {})) if (!lineDepot[line]) lineDepot[line] = D;
  return blocks;
}
export const depotName = (L) => (L ? DEPOT_NAMES[L] || `deposito ${L}${depotPlace[L] ? ' (zona ' + depotPlace[L] + ')' : ''}` : '');

export const blockOf = (tripId) => (tripId && tripId.includes('#') && tripId.includes('-') ? tripId.slice(0, tripId.lastIndexOf('-')) : '');

// Serie di servizio di una tabella: [{ first, idx, line, start, startPlace, end, endPlace, before, after, colls }]
// before/after = collegamento prima (uscita dal deposito) e dopo (rientro)
export function runsOf(trips) {
  const out = [];
  let i = 0;
  while (i < trips.length) {
    const c0 = i;
    while (i < trips.length && isColl(trips[i][3])) i++;
    if (i >= trips.length) break;
    const before = i > c0 ? trips[i - 1] : null;
    const first = i;
    while (i + 1 < trips.length && !isColl(trips[i + 1][3]) && mins(trips[i + 1][1]) - mins(trips[i][2]) < 120) i++;
    // collegamenti di rientro: solo quelli attaccati alla fine del servizio. Dopo una pausa lunga
    // (>= 60 min) il collegamento è già l'uscita del turno successivo (es. pausa in rimessa a metà giornata)
    let j = i + 1;
    while (j < trips.length && isColl(trips[j][3]) && mins(trips[j][1]) - mins(trips[j - 1][2]) < 60) j++;
    const after = j > i + 1 ? trips[i + 1] : null;
    out.push({ first, idx: i, bIdx: before ? first - 1 : -1, line: trips[i][3], firstLine: trips[first][3], start: trips[first][1], startPlace: trips[first][4],
      end: trips[i][2], endPlace: trips[i][5], before, after, colls: j - i - 1 });
    i = j;
  }
  return out;
}
export const rientriOf = runsOf;

// Nome della tabella (es. "913/4"): da data/tabelle.json o assegnato a mano; chiave = linea@orario prima corsa
// chiave del nome: linea@orario della prima corsa di servizio, più il capolinea di partenza
// (due tabelle della stessa linea possono partire alla stessa ora da capolinea diversi)
export function nameKey(trips) {
  const r = runsOf(trips)[0];
  if (!r) return '';
  const f = trips.find((t) => !isColl(t[3]));
  return `${r.firstLine}@${r.start}` + (f ? '>' + f[4] : '');
}
const plainKey = (k) => k.split('>')[0];
// chiave completa: aggiunge la fine dell'ultima corsa. La stessa prima corsa può essere la tabella 10 nei feriali
// e la 5 il sabato o nei giorni di riduzione: la fine del servizio le distingue.
const impronta = (trips) => { const s = trips.filter((t) => !isColl(t[3])); return s.length ? s[s.length - 1][2] : ''; };
export function fullKey(trips) { const k = nameKey(trips); return k ? k + '#' + impronta(trips) : ''; }
function nomeDi(trips) {
  if (!trips) return '';
  const k = nameKey(trips);
  if (!k) return '';
  const f = names[k + '#' + impronta(trips)];
  if (f) return f;
  // nomi vecchi senza impronta: valgono solo se per quella prima corsa non ci sono nomi con l'impronta
  if (Object.keys(names).some((x) => x.startsWith(k + '#'))) return '';
  return names[k] || names[plainKey(k)] || '';
}
export function tabName(b) { return tabNameT(tripsOf(b), b); }
// come tabName, ma con le corse date (serve per i giorni diversi da oggi: i codici si ripetono)
export function tabNameT(trips, b) {
  const k = trips && nameKey(trips);
  const n = nomeDi(trips);
  if (n) return n;
  // numero dedotto dalla regola imparata (solo linee "sicure"): si mostra con ≈
  const L = trips && mainLine(trips), r = regole && regole.linee && regole.linee[L];
  const d = r && r.dedotte && (r.dedotte[k] || r.dedotte[plainKey(k)]);
  return d ? `≈${d}` : `Tab. ${b.replace(/^\d+#/, '')}`;
}
export function setTabName(b, value) {
  const trips = tripsOf(b);
  if (!trips) return;
  const own = store('tabelleNomi') || {};
  const key = fullKey(trips);
  if (value) { own[key] = value; names[key] = value; } else { delete own[key]; delete names[key]; delete names[nameKey(trips)]; }
  store('tabelleNomi', own);
}

function depotOf(trips, run) {
  const c = (run && (run.after || run.before)) || trips.find((t) => isColl(t[3]));
  return c ? c[3][0] : lineDepot[run ? run.line : trips[0][3]] || '';
}

// ---------------- schermata ----------------
let view = { tab: 'rientri', from: 0, to: 24, line: '', depot: '', place: '', date: '', ...(store('rientriVista2') || {}) };
const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let timer = null;

export async function openRientri(tab) {
  if (tab) { view.tab = tab; store('rientriVista2', view); }
  C.openSheet('<div id="rnView"><div class="spinner">Carico le tabelle di oggi…</div></div>', { type: 'rientri', tab: view.tab }, { tall: true });
  await loadBlocks();
  if (!dayIndex) { try { dayIndex = await (await fetch('data/giorni/indice.json', { cache: 'no-cache' })).json(); } catch (e) { dayIndex = []; } }
  if (view.date && view.date < todayISO()) view.date = '';
  C.refreshAtac && C.refreshAtac(); // collega le vetture GPS alle corse anche quando il GPS non lo dice
  render();
  clearInterval(timer);
  timer = setInterval(() => { if (C.state.view?.type === 'rientri') render(); else clearInterval(timer); }, 30_000);
}

export function vehiclesByBlock() {
  const map = new Map();
  for (const s of C.state.shown.values()) {
    const v = s.v;
    if (v.source !== 'gps' || v.spento) continue;
    const b = blockOf(v.tripId);
    if (b) map.set(b, v);
  }
  return map;
}

async function render() {
  let el = document.getElementById('rnView');
  if (!el) return;
  const day = await loadDay(view.date);
  el = document.getElementById('rnView');
  if (!el) return;
  const vb = day.today ? vehiclesByBlock() : new Map();
  const now = day.today ? new Date().getHours() * 60 + new Date().getMinutes() : -1;
  const out = view.tab === 'uscite';
  const rec = view.tab === 'recupero';
  const GN = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const dayLabel = (d) => { if (!d || d === todayISO()) return 'Oggi'; const x = new Date(d + 'T12:00'); return `${GN[x.getDay()]} ${x.getDate()}/${x.getMonth() + 1}`; };
  const rows = [];
  const depots = new Set();
  for (const [b, trips] of Object.entries(day.blocks || {})) {
    if (!trips.length) continue;
    const lines = [...new Set(trips.map((t) => String(t[3])).filter((l) => !isColl(l)))];
    if (view.line && !lines.some((l) => l.toLowerCase() === view.line.toLowerCase())) continue;
    const v = vb.get(b);
    const ci = v ? trips.findIndex((t) => t[0] === v.tripId) : -1;
    for (const run of runsOf(trips)) {
      const dep = depotOf(trips, run);
      if (dep) depots.add(dep);
      if (view.depot && dep !== view.depot) continue;
      const rm = rimessaRun(trips, run, day.rimessa);
      const t = out ? rm.out : rm.inn; // orario di uscita dalla / rientro in rimessa
      if (t < view.from * 60 || t > view.to * 60 + (view.to >= 24 ? 360 : 0)) continue;
      // filtro per capolinea (es. "mancini"): dove finisce il servizio (rientri) o dove comincia (uscite)
      if (view.place && !norm(out ? run.startPlace : run.endPlace).includes(norm(view.place))) continue;
      let live = '', expected = null, state;
      if (out) {
        state = now < 0 ? 'later' : t < now ? 'done' : 'later';
        if (v && ci >= run.first && ci <= run.idx) { state = 'on'; live = 'in servizio'; }
        else if (v && run.bIdx >= 0 && ci === run.bIdx) { state = 'on'; live = 'sta uscendo ora'; }
      } else {
        if (v && ci === run.idx) {
          const d = C.delayOf ? C.delayOf(v) : null;
          if (d != null) { expected = t + d; live = d <= -1 ? `in anticipo di ${-d} min` : d >= 2 ? `in ritardo di ${d} min` : 'in orario'; } else live = "sull'ultima corsa";
        } else if (v && ci > run.idx && ci <= run.idx + run.colls) live = 'sta rientrando ora';
        state = now < 0 ? 'later' : live ? 'on' : t < now ? 'done' : mins(run.start) > now ? 'later' : 'on';
      }
      rows.push({ b, trips, run, t, rm, dep, live, expected, state, v: state === 'done' || (out && state === 'later') ? null : v,
        line: lines.length > 1 ? lines.join(' › ') : run.line });
    }
  }
  // uscite in ordine di uscita, rientri in ordine di partenza dal capolinea
  rows.sort((a, b) => (out ? a.t - b.t : mins(a.run.end) - mins(b.run.end)));
  const pending = rows.filter((r) => r.state !== 'done');
  const row = (r) => {
    const R = r.run;
    const f = out ? r.rm.outF : r.rm.inF;
    const time = hmS(r.t);
    const place = out ? R.startPlace : R.endPlace;
    const coll = out ? R.before : R.after;
    const gap = Math.abs(out ? mins(R.start) - r.t : r.t - mins(R.end));
    const collTxt = (out ? `in linea alle <b>${esc(h24(R.start))}</b>` : `fine servizio <b>${esc(h24(R.end))}</b>`)
      + (coll ? ` · ${esc(coll[3])}` : f === 3 ? ' · tempo dal deposito sconosciuto' : gap ? ` · ${f >= 2 ? 'circa ' : ''}${gap} min ${out ? 'dal' : 'al'} deposito${f >= 2 ? ' (stima)' : ''}` : '');
    const mg = out && r.expected == null && f !== 3 ? margine(f) : 0;
    // RIENTRI: in grande l'ora in cui PARTE dal capolinea per la rimessa; l'arrivo in rimessa in piccolo
    const partenza = mins(R.end), ritardo = r.expected != null ? r.expected - r.t : 0;
    const timeH = !out
      ? (r.expected != null ? `<span class="rn-exp">${hmS(partenza + ritardo)}</span><s>${esc(hmS(partenza))}</s>` : esc(hmS(partenza)))
        + `<small class="rn-arr">rimessa ${tildeH(f)}${hmS(r.t + ritardo)}</small>`
      : r.expected != null ? `<span class="rn-exp">${hm(r.expected + (r.t - mins(R.end)))}</span><s>${esc(time)}</s>`
      : mg ? `<span class="rn-range">${hmS(r.t - mg)}<small>${hmS(r.t + mg)}</small></span>` : tildeH(f) + esc(time);
    const head = out
      ? (mg ? `<b class="rn-big">Esce tra le ${hmS(r.t - mg)} e le ${hmS(r.t + mg)}</b>` : f === 3 ? `<b class="rn-big">Uscita: orario non stimabile</b>` : `<b class="rn-big">Esce alle ${esc(time)}</b>`)
      : `<b class="rn-big">Parte da ${esc(place)} alle ${esc(hmS(partenza + ritardo))}</b>`;
    const sub = out
      ? `<b>${esc(tabName(r.b))}</b> · <span class="rn-small">in linea a ${esc(place)} alle ${esc(h24(R.start))}${coll ? ' · ' + esc(coll[3]) : ''}</span>`
      : `<b>${esc(tabName(r.b))}</b> · ${collTxt}`;
    return `<li class="rn-${r.state}" data-b="${esc(r.b)}" data-v="${r.v ? esc(r.v.id) : ''}">
      <div class="rn-time">${timeH}</div>
      ${C.badge(r.line, C.colorOf({ line: r.line.split(' ')[0] }))}
      <div class="grow"><div class="title">${head} ${affTxt(out ? 'u' : 'r', out ? r.trips[R.first] : r.trips[R.idx])}</div>
        <div class="muted">${sub}${r.dep ? ' · ' + esc(depotName(r.dep)) : ''}${r.state === 'done' ? (out ? ' · uscita' : ' · rientrata') : ''}</div>
        ${r.live ? `<div class="rn-live">● ${esc(r.live)}</div>` : !r.v && r.state === 'on' ? '<div class="muted">vettura non vista</div>' : ''}</div>
      <div class="when rn-when">${r.v ? `<span class="rn-car">${esc(r.v.vehicleNo)}</span>` : ''}
        <button class="link-btn" data-tab-open>tabella</button></div></li>`;
  };
  const opts = (n, sel) => Array.from({ length: n }, (_, h) => `<option${h === sel ? ' selected' : ''}>${h}</option>`).join('');
  const ghosts = !day.today ? [] : [...C.state.shown.values()].map((x) => x.v).filter((v) => v.spento && v.ghost
    && (!view.line || String(v.line).toLowerCase() === view.line.toLowerCase()) && (!view.depot || v.ghost.dep === view.depot));
  const ghostRow = (v) => {
    const g = v.ghost, min = Math.round((Date.now() / 1000 - v.ts) / 60);
    return `<li data-ghost="${esc(v.id)}"><div class="rn-time">${esc(g.rientro.replace(/^(\d+):/, (x, h) => String(+h % 24).padStart(2, '0') + ':'))}</div>
      ${C.badge(v.line, g.tipo === 'recupero' ? '#7C3AED' : '#1B1D22')}<div class="grow"><div class="title">ferma a ${esc(g.cur[5])} · doveva ripartire alle ${esc(g.missed)}</div>
      <div class="muted"><b>${esc(g.name)}</b> · ${g.tipo === 'recupero' ? 'da recuperare' : 'in sosta, ha ancora servizio'} · spenta da ${min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min'}${g.dep ? ' · ' + esc(depotName(g.dep)) : ''}</div></div>
      <div class="when"><span class="rn-car">${esc(v.vehicleNo)}</span></div></li>`;
  };
  const tabs = out ? '<h2>🚌 Uscite dalla rimessa</h2>' : `<h2>🏠 Rientri in rimessa</h2><div class="dir-tabs">
      <button class="dir-tab${!rec ? ' on' : ''}" data-tab="rientri"><b>Rientri</b></button>
      <button class="dir-tab${rec ? ' on' : ''}" data-tab="recupero"><b>Vetture ferme${ghosts.length ? ' (' + ghosts.length + ')' : ''}</b></button>
    </div>`;
  if (rec) {
    ghosts.sort((a, b) => (a.ghost.tipo === b.ghost.tipo ? mins(a.ghost.rientro) - mins(b.ghost.rientro) : a.ghost.tipo === 'recupero' ? -1 : 1));
    el.innerHTML = `${tabs}
      <p class="sub">Vetture spente fuori deposito che dovevano già essere ripartite (oggi${view.line ? ', linea ' + esc(view.line) : ''}${view.depot ? ', ' + esc(depotName(view.depot)) : ''}).</p>
      ${ghosts.length ? `<ul class="rows">${ghosts.map(ghostRow).join('')}</ul>` : '<p class="muted">Nessuna vettura ferma in questo momento.</p>'}
      <p class="muted">🟣 da recuperare: la tabella finisce entro 2 ore · ⚫ in sosta: ha ancora servizio dopo. L'orario a sinistra è il rientro previsto della tabella. Le vetture compaiono 10-20 minuti dopo lo spegnimento; chi si spegne al capolinea aspettando la partenza non viene contato.</p>`;
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { view.tab = b.dataset.tab; store('rientriVista2', view); render(); }; });
    el.querySelectorAll('li[data-ghost]').forEach((li) => {
      li.onclick = () => { const v = C.vehicleById(li.dataset.ghost); if (v) { C.showVehicle(v); C.showPoint([v.lng, v.lat], 16); } };
    });
    return;
  }
  const inServ = out ? rows.filter((r) => r.state === 'done' && mins(r.run.end) > now) : rows.filter((r) => r.state === 'on');
  const found = inServ.filter((r) => r.v).length;
  const stat = day.today && inServ.length ? `<p class="rn-stat">Vetture individuate: <b>${found} su ${inServ.length}</b> (${Math.round((100 * found) / inServ.length)}%) tra quelle ${out ? 'uscite e ancora in servizio' : 'ancora in servizio'}</p>` : '';
  el.innerHTML = `
    ${tabs}
    ${stat}
    <p class="sub"><b>${dayLabel(view.date)}</b> · ${out ? 'Uscite dalla rimessa' : 'Rientri in rimessa'} ${view.from === 0 && view.to === 24 ? 'di tutta la giornata' : `tra le ${view.from} e le ${view.to}`}${view.line ? `, linea ${esc(view.line)}` : ''}${view.depot ? ', ' + esc(depotName(view.depot)) : ''}: ${pending.length} ${out ? 'ancora da uscire o in corso' : 'ancora da rientrare'}.</p>
    <form id="rnForm" class="rn-form">
      <select id="rnDate">${[todayISO(), ...(dayIndex || []).filter((d) => d > todayISO())].map((d) => `<option value="${d === todayISO() ? '' : d}"${(view.date || '') === (d === todayISO() ? '' : d) ? ' selected' : ''}>${dayLabel(d)}</option>`).join('')}</select>
      <input id="rnLine" value="${esc(view.line)}" placeholder="Linea (tutte)" autocomplete="off">
      <input id="rnPlace" value="${esc(view.place)}" placeholder="Capolinea (es. Mancini)" autocomplete="off">
      <select id="rnDepot"><option value="">Tutti i depositi</option>${[...depots].sort().map((d) => `<option value="${d}"${d === view.depot ? ' selected' : ''}>${esc(DEPOT_NAMES[d] || 'Deposito ' + d)}</option>`).join('')}</select>
      <select id="rnFrom">${opts(25, view.from)}</select><span>–</span><select id="rnTo">${opts(25, view.to)}</select>
      <button class="btn ghost" type="submit">Filtra</button>
      <button class="btn ghost" type="button" id="rnNow">Prossime 2 ore</button>
      <button class="btn ghost" type="button" id="rnAll">Tutto il giorno</button>
    </form>
    ${rows.length ? `<ul class="rows">${rows.map(row).join('')}</ul>` : '<p class="muted">Nessuna tabella in questa fascia.</p>'}
    <p class="muted">L'orario è ${out ? "l'uscita dalla rimessa" : 'il rientro in rimessa'}: preciso quando c'è il collegamento, altrimenti calcolato col tempo deposito-capolinea (con ≈ quando è una stima dalla distanza). La percentuale colorata dice quante volte, negli ultimi giorni, ${out ? "quell'uscita" : 'quel rientro'} è stato fatto davvero (visto dal GPS): basso vuol dire che spesso salta (vettura mancante, turno scoperto) o che la vettura non trasmette.${out ? '' : ' Il bus spesso rientra prima se arriva in anticipo (vedi stato in diretta).'}
      Il deposito delle linee senza collegamento è dedotto dalle altre tabelle della stessa linea.</p>`;
  el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { view.tab = b.dataset.tab; store('rientriVista2', view); render(); }; });
  document.getElementById('rnForm').onsubmit = (e) => {
    e.preventDefault();
    view = { ...view, date: document.getElementById('rnDate').value, line: document.getElementById('rnLine').value.trim(), depot: document.getElementById('rnDepot').value, place: document.getElementById('rnPlace').value.trim(),
      from: +document.getElementById('rnFrom').value, to: +document.getElementById('rnTo').value };
    store('rientriVista2', view);
    render();
  };
  document.getElementById('rnNow').onclick = () => {
    const h = new Date().getHours();
    view = { ...view, date: '', from: h, to: Math.min(24, h + 2), place: document.getElementById('rnPlace').value.trim(), line: document.getElementById('rnLine').value.trim() };
    store('rientriVista2', view);
    render();
  };
  document.getElementById('rnAll').onclick = () => { view = { ...view, from: 0, to: 24 }; store('rientriVista2', view); render(); };
  document.getElementById('rnDate').onchange = (e) => { view = { ...view, date: e.target.value }; store('rientriVista2', view); render(); };
  el.querySelectorAll('li[data-b]').forEach((li) => {
    li.onclick = (e) => {
      if (e.target.closest('[data-tab-open]')) { openTabella(li.dataset.b, null, view.date); return; }
      const v = li.dataset.v && C.vehicleById(li.dataset.v);
      if (v) { C.showVehicle(v); C.showPoint([v.lng, v.lat], 15.5); } else openTabella(li.dataset.b, null, view.date);
    };
  });
  el.querySelectorAll('li[data-ghost]').forEach((li) => {
    li.onclick = () => { const v = C.vehicleById(li.dataset.ghost); if (v) { C.showVehicle(v); C.showPoint([v.lng, v.lat], 16); } };
  });
}

// ---------------- tabella completa (tutte le corse della giornata) ----------------
export const blocksNow = () => blocks || {};
export const rimNow = () => rim;
// [fatte, in orario] per l'uscita ('u', prima corsa) o il rientro ('r', ultima corsa); null se meno di 3 giorni
export function affidOf(kind, t) {
  const a = t && affid && affid[kind] && affid[kind][`${t[3]}@${t[1]}>${t[4]}`];
  return a && a[1] >= 3 ? a : null;
}
export { loadDay, todayISO, tripsOf, rimessaRun as _rr };
export async function openTabella(b, highlightTrip, date) {
  await loadBlocks();
  // i codici delle tabelle si ripetono in giorni diversi: se so di che giorno è, prendo quella di quel giorno
  const altroGiorno = date && date !== todayISO();
  if (altroGiorno) await loadDay(date);
  const trips = altroGiorno ? (dayCache[date] && dayCache[date].blocks && dayCache[date].blocks[b]) || null : tripsOf(b);
  if (!trips) { C.toast && C.toast('Tabella non trovata nei dati di oggi'); return; }
  const dayR = altroGiorno ? dayCache[date].rimessa : blocks[b] ? rim : (Object.values(dayCache).find((d) => d.blocks && d.blocks[b]) || {}).rimessa;
  const v = vehiclesByBlock().get(b);
  const cur = highlightTrip || (v && v.tripId);
  const runs = runsOf(trips);
  const dep = depotOf(trips, runs[0]);
  const up = (x) => String(x || '').toUpperCase();
  const cells = [];
  trips.forEach((t, i) => {
    const prev = trips[i - 1];
    if (prev && mins(t[1]) - mins(prev[2]) >= 60) cells.push(`<div class="tb-cell tb-pause">PAUSA ${esc(prev[2])} – ${esc(t[1])}</div>`);
    const coll = isColl(t[3]) || ((i === 0 || i === trips.length - 1) && DEPOT_STOPS.has(t[i === 0 ? 4 : 5]));
    const prevColl = prev && (isColl(prev[3]) || (i - 1 === 0 && DEPOT_STOPS.has(prev[4])));
    const newLine = !prev || prev[3] !== t[3] || !!prevColl !== !!coll;
    cells.push(`${newLine ? `<div class="tb-line">${esc(t[3])}${coll ? ' <small>collegamento</small>' : ''}</div>` : ''}
      <div class="tb-cell${coll ? ' tb-coll' : ''}${t[0] === cur ? ' tb-cur' : ''}"${coll ? '' : ` data-st="${esc(t[0])}"`}><b>${esc(h24(t[1]))} ${esc(up(t[4]))}</b><span>${esc(h24(t[2]))} ${esc(up(t[5]))}</span></div>`);
  });
  const lines = [...new Set(trips.map((t) => t[3]).filter((l) => !isColl(l)))];
  const name = tabName(b);
  const m = name.match(/^(.+?)\/(\d+)$/);
  const first = runs[0], last = runs[runs.length - 1];
  const svc = trips.filter((t, i) => !(isColl(t[3]) || ((i === 0 || i === trips.length - 1) && DEPOT_STOPS.has(t[i === 0 ? 4 : 5]))));
  const capAnd = svc.length ? svc[0][4] : first.startPlace, capRit = svc.length ? svc[svc.length - 1][5] : last.endPlace;
  const rmF = rimessaRun(trips, first, dayR), rmL = rimessaRun(trips, last, dayR);
  const outT = tilde(rmF.outF) + hmS(rmF.out), inT = tilde(rmL.inF) + hmS(rmL.inn);
  const totalMin = trips.reduce((a, t) => a + mins(t[2]) - mins(t[1]), 0);
  C.openSheet(`
    <div class="tb-sheet">
      <div class="tb-box">
        <div class="tb-title">${m ? `Tab. N° <big>${esc(m[2])}</big> Linea <big>${esc(m[1])}</big>` : `<big>${esc(name)}</big> · Linea <big>${esc(lines.join(' › '))}</big>`} ${dep ? `<span class="tb-dep">${esc(dep)}</span>` : ''}</div>
        <div class="tb-grid">
          <span>Cap. And.: <b>${esc(up(capAnd))}</b></span><span>Cap. Rit.: <b>${esc(up(capRit))}</b></span>
          <span>Dep. appart.: <b>${esc(depotName(dep) || '—')}</b></span><span id="tbLastVeh">${v ? `Vettura: <b>${esc(v.vehicleNo)}</b>` : 'Ultima vettura: <b>—</b>'}</span>
          <span class="tb-big">Uscita: ${esc(h24(outT))}</span><span class="tb-big">Rientro: ${esc(h24(inT))}</span>
          <span>Ore di guida in linea: <b>${Math.floor(totalMin / 60)}:${String(totalMin % 60).padStart(2, '0')}</b></span><span>Codice: <b>${esc(b.replace(/^\d+#/, ''))}</b></span><span>Orario di: <b>${esc(altroGiorno ? new Date(date + 'T12:00').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'numeric' }) : 'oggi')}</b></span>
        </div>
      </div>
      <div class="tb-cols">${cells.join('')}</div>
    </div>
    <p class="muted">Orari ufficiali ATAC di oggi. In grigio i collegamenti col deposito; evidenziata la corsa in corso.</p>
    <div class="actions"><button class="btn ghost" id="tbName">✎ Nome tabella</button><button class="btn ghost" id="tbIpo">≈ Ipotesi numero</button><button class="btn ghost" id="tbFoto">📷 Foto tabella</button>${C.favBtn ? C.favBtn({ type: 'tabella', b, key: nameKey(trips), label: name }) : ''}${v ? '<button class="btn" id="tbVeh">Vedi la vettura</button>' : ''}</div>
  `, { type: 'tabella', b }, { tall: true });
  document.getElementById('tbFoto').onclick = () => C.openFoto && C.openFoto();
  document.getElementById('tbIpo').onclick = () => C.toast(ipotesi(b), 9000);
  document.getElementById('tbName').onclick = () => {
    const val = window.prompt('Nome della tabella (es. 913/5). Lascia vuoto per togliere.', nomeDi(trips));
    if (val !== null) { setTabName(b, val.trim()); openTabella(b, highlightTrip); }
  };
  if (!v && !altroGiorno && mins(trips[0][1]) <= nowMinutes()) indagineVettura(trips).then((u) => {
    const el = document.getElementById('tbLastVeh');
    if (el && u) el.innerHTML = u.txt;
  });
  const vb = document.getElementById('tbVeh');
  if (vb) vb.onclick = () => { C.showVehicle(v); C.showPoint([v.lng, v.lat], 15.5); };
  // tocco su una corsa: ritardi degli stessi giorni passati
  const baseDate = blocks[b] ? todayISO() : (Object.entries(dayCache).find(([, d]) => d.blocks && d.blocks[b]) || [todayISO()])[0];
  document.querySelectorAll('.tb-cols [data-st]').forEach((cell) => {
    cell.onclick = () => {
      const old = cell.nextElementSibling;
      if (old && old.classList.contains('tb-hist')) { old.remove(); return; }
      const t = trips.find((x) => x[0] === cell.dataset.st);
      if (t) storicoCorsa(cell, t, baseDate);
    };
  });
  const curRow = document.querySelector('.tb-cols .tb-cur');
  if (curRow) setTimeout(() => curRow.scrollIntoView({ block: 'center' }), 100);
  // corse con percorso diverso dal solito (deviate da tabella, scolastiche…)
  document.querySelectorAll('.tb-cols [data-st]').forEach(async (cell) => {
    const vr = await variantOfTrip(cell.dataset.st);
    if (vr && cell.isConnected) { cell.classList.add('tb-var'); cell.insertAdjacentHTML('beforeend', `<small class="tb-vtxt">↪ ${esc(variantText(vr))}</small>`); }
  });
}

export function onVehicles() { if (C && C.state.view?.type === 'rientri') render(); }

// Riga per la scheda del mezzo
export async function tabellaText(v) {
  const b = blockOf(v.tripId);
  if (!b) return v.source === 'gps' && !v.tripId ? 'Nessuna corsa assegnata: fuori servizio o verso il deposito' : '';
  await loadBlocks();
  const trips = blocks[b];
  if (!trips) return esc(`Tab. ${b.replace(/^0#/, '')}`);
  const i = trips.findIndex((t) => t[0] === v.tripId);
  const head = `<b>${esc(tabName(b))}</b> <button class="link-btn" data-tabname="${esc(b)}" aria-label="Rinomina tabella">✎</button> <button class="link-btn" data-tabopen="${esc(b)}" data-trip="${esc(v.tripId)}">apri tabella</button>${i >= 0 ? ` · corsa ${i + 1} di ${trips.length}` : ''} · `;
  if (i >= 0 && isColl(trips[i][3])) return head + `<b class="late">collegamento ${esc(trips[i][3])} → ${esc(trips[i][5])}</b>`;
  const run = runsOf(trips).find((e) => i >= e.first && i <= e.idx);
  if (!run) return head + `fine servizio alle ${trips[trips.length - 1][2]}`;
  const dest = run.after ? ` (poi ${esc(run.after[3])} → ${esc(run.after[5])})` : '';
  return head + (i === run.idx
    ? `<b class="late">ultima corsa: poi rientra in deposito alle ${run.end}${dest}</b>`
    : `rientro alle ${run.end} a ${esc(run.endPlace)}${dest}`);
}
// pulsante ✎ nella scheda: assegna il vostro nome alla tabella (es. 913/5)
document.addEventListener('click', (e) => {
  const op = e.target.closest && e.target.closest('[data-tabopen]');
  if (op) { openTabella(op.dataset.tabopen, op.dataset.trip); return; }
  const btn = e.target.closest && e.target.closest('[data-tabname]');
  if (!btn) return;
  const b = btn.dataset.tabname;
  const val = window.prompt('Nome della tabella (es. 913/5). Lascia vuoto per togliere.', nomeDi(blocks[b]));
  if (val === null) return;
  setTabName(b, val.trim());
  btn.previousElementSibling.textContent = tabName(b);
});

// IPOTESI del numero di tabella (regola non ancora sicura, da confrontare col numero vero):
// le tabelle di una linea, in ordine di codice ATAC tra quelle che girano oggi, numerate 1, 2, 3…
// Variante: senza i giri corti che fanno solo la mattina (rimessa-rimessa).
function mainLine(trips) {
  const c = {};
  let last = '';
  for (const t of trips) if (!isColl(t[3])) { c[t[3]] = (c[t[3]] || 0) + 1; last = t[3]; }
  // a parità vince la linea su cui il giro finisce
  return Object.keys(c).sort((a, b) => c[b] - c[a] || (b === last) - (a === last))[0] || '';
}
const codeNum = (b) => parseInt(String(b).split('#').pop(), 10) || 0;
const shortMorning = (trips) => { const e = trips[trips.length - 1][2]; return parseInt(e, 10) < 14 && parseInt(trips[0][1], 10) < 10; };
export function ipotesi(b, all0) {
  const all = all0 || blocks || {}, trips = all[b];
  if (!trips) return 'Tabella non trovata';
  const L = mainLine(trips);
  const same = Object.keys(all).filter((k) => mainLine(all[k]) === L).sort((x, y) => codeNum(x) - codeNum(y));
  const noShort = same.filter((k) => k === b || !shortMorning(all[k]));
  // tabelle della stessa linea col numero già confermato = punti di riferimento
  const anchors = [];
  for (const k of same) {
    const m = /^([^/]+)\/(\d+)$/.exec(nomeDi(all[k]));
    if (m && m[1].toLowerCase() === L.toLowerCase() && +m[2] < 60) anchors.push([k, +m[2]]);
  }
  const conf = anchors.find(([k]) => k === b);
  if (conf) return `Numero confermato: ${L}/${conf[1]}`;
  const guess = (list) => {
    const i = list.indexOf(b);
    if (!anchors.length) return { n: i + 1, ok: 0, tot: 0 };
    // regola: numero = posizione nell'elenco + scarto; lo scarto viene dalla tabella confermata più vicina
    let best = null;
    for (const [k, n] of anchors) {
      const j = list.indexOf(k);
      if (j < 0) continue;
      if (!best || Math.abs(j - i) < Math.abs(best.j - i)) best = { j, n };
    }
    if (!best) return { n: i + 1, ok: 0, tot: anchors.length };
    const off = best.n - (best.j + 1);
    const ok = anchors.filter(([k, n]) => list.indexOf(k) >= 0 && list.indexOf(k) + 1 + off === n).length;
    return { n: i + 1 + off, ok, tot: anchors.length };
  };
  // se di notte è stata imparata una regola per questa linea, uso quella
  const rl0 = regole && regole.linee && regole.linee[L];
  const ipo = rl0 && rl0.ipotesi && (rl0.ipotesi[nameKey(trips)] || rl0.ipotesi[plainKey(nameKey(trips))]);
  if (ipo) return `Ipotesi: ${ipo} · regola imparata (in ordine di ${rl0.regola[0]}${rl0.regola[1] ? ', a gruppi per ' + rl0.regola[1] : ''}): indovina ${rl0.ok} su ${rl0.tot} tabelle confermate a occhi chiusi. Fotografa la tabella vera per confermarla!`;
  const g1 = guess(same), g2 = guess(noShort);
  const best = g2.ok > g1.ok ? g2 : g1, other = best === g1 ? g2 : g1;
  let msg = `Ipotesi: ${L}/${best.n}`;
  if (other.n !== best.n) msg += ` (oppure ${L}/${other.n})`;
  if (shortMorning(trips)) msg += ' · giro corto della mattina: potrebbe avere un numero a parte';
  msg += anchors.length ? ` · basata su ${anchors.length} tabell${anchors.length === 1 ? 'a confermata' : 'e confermate'} della ${L}` : ' · nessuna tabella della linea ancora confermata';
  const rl = regole && regole.linee && regole.linee[L];
  if (rl) msg += ` · regola imparata: in ordine di ${rl.regola[0]}${rl.regola[1] ? ', a gruppi per ' + rl.regola[1] : ''}, indovina ${rl.ok} su ${rl.tot} a occhi chiusi`;
  return msg + '. Fotografa la tabella vera per confermarla!';
}

// Vettura che non trasmette più. Due casi utili agli autisti:
//  "riprende": la tabella ha ancora servizio oltre le prossime 2 ore -> in sosta, potrebbe ripartire
//  "recupero": la tabella finisce entro 2 ore (o è già finita) ma la vettura non è in deposito -> da recuperare
// Non la mostro se era già in deposito (rientro col collegamento o arrivo alla fermata del deposito).
export function ghostInfo(v) {
  if (!blocks || !v.tripId || !String(v.tripId).includes('-')) return null;
  const b = String(v.tripId).replace(/-[^-]*$/, '');
  const trips = blocks[b];
  if (!trips) return null;
  const cur = trips.find((t) => t[0] === v.tripId);
  if (!cur) return null;
  const i = trips.indexOf(cur);
  if (DEPOT_STOPS.has(cur[5])) return null; // arrivata al deposito
  if (isColl(cur[3]) && i > 0 && !isColl(trips[i - 1][3])) return null; // collegamento verso il deposito
  const now = new Date();
  let N = now.getHours() * 60 + now.getMinutes();
  if (N < 240) N += 1440;
  const rientro = mins(trips[trips.length - 1][2]);
  const next = trips.slice(i + 1).find((t) => !isColl(t[3])) || null;
  // fine normale: ultima corsa fatta (poi è andata in deposito), oppure pausa lunga/rientro intermedio
  if (!next) return null;
  if (mins(next[1]) - mins(cur[2]) >= 60) return null;
  // spegnersi al capolinea in attesa della partenza è normale: conta solo se la corsa successiva
  // doveva già essere partita da almeno 5 minuti
  if (N < mins(next[1]) + 5) return null;
  const tipo = rientro - N <= 120 ? 'recupero' : 'riprende';
  return { missed: next[1], b, name: tabName(b), cur, next, rientro: trips[trips.length - 1][2], tipo, dep: depotOf(trips, runsOf(trips).slice(-1)[0]) };
}

// ---------- ultima vettura che faceva una tabella (archivio ultimi segnali, aggiornato ogni ~10 min) ----------
let ultimiCache = { at: 0, data: null };
// ---------- DOV'È FINITA LA VETTURA di una tabella che dovrebbe essere in giro ma non si vede ----------
// Fonti: le corse viste oggi (archivio corse/<oggi>/viste.json: corsa -> vettura), gli ultimi segnali di tutte
// le vetture (ultimi.json, 8 ore) e le vetture che trasmettono adesso.
const visteCache = { at: 0, day: '', data: null };
let fermateList = null;
function fermataVicina(p) {
  if (!fermateList && dstore.linestops) {
    const m = new Map();
    for (const ds of Object.values(dstore.linestops)) for (const d of ds) for (const x of d.s) m.set(x[2], [x[0], x[1], x[2]]);
    fermateList = [...m.values()];
  }
  let best = null, bd = 1e9;
  for (const f of fermateList || []) { const d = kmTra(p, f); if (d < bd) { bd = d; best = f; } }
  return best && bd < 0.6 ? best[2] : null;
}
const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + (d.getHours() < 4 ? 1440 : 0); };
const kmTra = (a, b) => Math.hypot((a[0] - b[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110.57);
const oraDi = (ts) => { const d = new Date(ts * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const faMin = (ts) => { const m = Math.max(0, Math.round((Date.now() / 1000 - ts) / 60)); return m < 60 ? `${m} min fa` : `${Math.floor(m / 60)} h ${m % 60} min fa`; };
export async function indagineVettura(trips, date) {
  if (!trips || !trips.length) return null;
  const oggi = todayISO();
  const raw = 'https://raw.githubusercontent.com/eremite1/bus-roma-live/storico/';
  const tick = Math.floor(Date.now() / 120000);
  if (Date.now() - ultimiCache.at > 120_000) {
    try { const r = await fetch(raw + 'ultimi.json?t=' + tick, { cache: 'no-store' }); if (r.ok) ultimiCache = { at: Date.now(), data: await r.json() }; } catch (e) { /* niente */ }
  }
  if (Date.now() - visteCache.at > 300_000 || visteCache.day !== oggi) {
    try { const r = await fetch(raw + `corse/${oggi}/viste.json?t=` + tick, { cache: 'no-store' }); visteCache.data = r.ok ? await r.json() : {}; } catch (e) { visteCache.data = {}; }
    visteCache.at = Date.now(); visteCache.day = oggi;
  }
  const ids = new Set(trips.map((t) => t[0]));
  const ult = Object.values(ultimiCache.data || {});
  // 1) vettura: dall'ultimo segnale su una corsa della tabella, altrimenti dalle corse viste oggi
  let best = null;
  for (const g of ult) if (g[5] && ids.has(g[5]) && (!best || g[4] > best[4])) best = g;
  let no = best ? best[0] : null, corsaVista = best ? trips.find((t) => t[0] === best[5]) : null;
  if (!no && visteCache.data) {
    for (const t of trips) { const k = `${t[3]}@${t[1]}>${t[4]}`; if (visteCache.data[k]) { no = visteCache.data[k]; corsaVista = t; } }
  }
  const runs = runsOf(trips), D = runs[0] ? rimessaRun(trips, runs[0]).D : '';
  const dep = rim && rim.depositi && rim.depositi[D];
  if (!no) return { no: null, txt: 'Oggi nessuna vettura è stata vista su questa tabella: probabilmente <b>non è uscita</b>, oppure ha il GPS spento dall\'inizio.' };
  const dove = (p) => {
    if (dep && kmTra(p, dep) < 0.45) return '<b>in rimessa</b>';
    const f = fermataVicina(p);
    return `${f ? 'vicino a ' + escH(f) : 'fuori dalle fermate'}${dep ? ` (${kmTra(p, dep).toFixed(1).replace('.', ',')} km dalla rimessa)` : ''}`;
  };
  const inizio = corsaVista ? ` · vista sulla corsa ${escH(corsaVista[3])} delle ${escH(corsaVista[1])}` : '';
  // 2) cosa fa adesso quella vettura
  const live = [...(C && C.state && C.state.shown ? C.state.shown.values() : [])].map((x) => x.v).find((v) => v && String(v.vehicleNo) === String(no) && !v.spento);
  const u = ult.find((g) => String(g[0]) === String(no));
  let stato;
  if (live) {
    const p = [live.lng, live.lat];
    const altra = live.tripId && !ids.has(live.tripId);
    if (altra) stato = `adesso trasmette ed è <b>su un'altra corsa</b> (linea ${escH(live.line)}${live.headsign ? ' verso ' + escH(live.headsign) : ''}), ${dove(p)}: forse c'è stato un cambio vettura.`;
    else if (!live.tripId) stato = `adesso è <b>accesa ma senza corsa</b>, ${dove(p)}${dep && kmTra(p, dep) >= 0.45 && live.speed > 2 ? ', in movimento' : ''}.`;
    else stato = `adesso trasmette, ${dove(p)}.`;
  } else if (u) {
    const p = [u[2], u[1]];
    const sp = dep && kmTra(p, dep) < 0.45;
    stato = `<b>non trasmette da ${faMin(u[4])}</b> (ultimo segnale alle ${oraDi(u[4])}, ${u[6] ? 'linea ' + escH(u[6]) + ', ' : ''}${dove(p)})${sp ? ': probabilmente è rientrata.' : '.'}`;
  } else stato = 'non la vedo tra gli ultimi segnali delle ultime 8 ore.';
  return { no, txt: `Vettura <b>${escH(no)}</b>${inizio}: ${stato}`, pos: live ? [live.lng, live.lat] : u ? [u[2], u[1]] : null };
}
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function ultimaVettura(trips) {
  if (Date.now() - ultimiCache.at > 120_000) {
    try {
      const r = await fetch('https://raw.githubusercontent.com/eremite1/bus-roma-live/storico/ultimi.json?t=' + Math.floor(Date.now() / 120000), { cache: 'no-store' });
      if (r.ok) ultimiCache = { at: Date.now(), data: await r.json() };
    } catch (e) { return null; }
  }
  const ids = new Set(trips.map((t) => t[0]));
  let best = null;
  for (const g of Object.values(ultimiCache.data || {})) if (g[5] && ids.has(g[5]) && (!best || g[4] > best[4])) best = g;
  if (!best) return null;
  const min = Math.max(0, Math.round((Date.now() / 1000 - best[4]) / 60));
  const d = new Date(best[4] * 1000);
  return { no: best[0], quando: `ultimo segnale ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}, ${min < 60 ? min + ' min fa' : Math.floor(min / 60) + ' h fa'}` };
}

// ---------- storico ritardi di una corsa (raccolti dall'archivio) ----------
const corseCache = {};
async function storicoCorsa(cell, t, baseDate) {
  const box = document.createElement('div');
  box.className = 'tb-hist';
  box.innerHTML = '<span class="muted">Cerco i giorni precedenti…</span>';
  cell.after(box);
  // stesso tipo di giorno: sabati con sabati, domeniche con domeniche, feriali con feriali
  const base = new Date(baseDate + 'T12:00'), wd = base.getDay();
  const dates = [];
  for (let i = 1; i <= 60 && dates.length < 10; i++) {
    const d = new Date(base); d.setDate(d.getDate() - i);
    const w = d.getDay();
    if ((wd === 0 || wd === 6) ? w === wd : (w >= 1 && w <= 5)) dates.push(d);
  }
  const key = `${t[3]}@${t[1]}>${t[4]}`;
  const h = String(Math.floor(mins(t[2]) / 60)).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const res = await Promise.all(dates.map(async (d) => {
    const url = `https://raw.githubusercontent.com/eremite1/bus-roma-live/storico/corse/${iso(d)}/h${h}.json`;
    if (!(url in corseCache)) corseCache[url] = fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const f = await corseCache[url];
    return f && f[key] ? { d, v: f[key] } : null;
  }));
  const ok = res.filter(Boolean);
  const GN = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const fmt = (x) => (x == null ? '–' : `<span class="${x >= 5 ? 'late' : x <= -2 ? 'early' : 'ontime'}">${x > 0 ? '+' : ''}${Math.round(x)}′</span>`);
  if (!ok.length) { box.innerHTML = '<span class="muted">Ancora nessun dato per questa corsa nei giorni precedenti (l\'archivio si sta riempiendo).</span>'; return; }
  const arr = ok.map((x) => x.v[1]).filter((x) => x != null);
  const avg = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  box.innerHTML = `<div class="muted">Corsa ${esc(t[1])} nei ${wd === 6 ? 'sabati' : wd === 0 ? 'domeniche' : 'giorni feriali'} precedenti${avg != null ? ` · fine corsa in media ${fmt(avg)}` : ''}</div>
    <div class="muted">Partenza = anticipo/ritardo alla partenza dal capolinea. Fine corsa = anticipo/ritardo all'arrivo al capolinea rispetto all'orario di fine corsa (${esc(t[2])}), non rispetto alla partenza dopo.</div>
    ${ok.map((x) => `<div class="tb-hrow"><span>${GN[x.d.getDay()]} ${x.d.getDate()}/${x.d.getMonth() + 1}</span><span>partenza ${fmt(x.v[0])}</span><span>fine corsa ${fmt(x.v[1])}</span></div>`).join('')}`;
}
