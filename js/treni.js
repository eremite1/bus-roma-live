// TRENI FL1 SULLA MAPPA: orari Trenitalia (data/treni_fl.json) + ritardo e ultima stazione dal vivo
// (ViaggiaTreno, raccolti ogni ~2 minuti dal programma che gira su GitHub). La posizione è stimata tra
// l'ultima stazione toccata e la prossima, con il ritardo vero.
let C = null, fl = null, rv = null, live = { treni: {} }, timer = null;
export function initTreni(ctx) { C = ctx; start(); }

const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COL = '#1565C0';

export async function caricaTreniFL() {
  if (!fl) { try { fl = await (await fetch('data/treni_fl.json', { cache: 'no-cache' })).json(); } catch (e) { fl = { stazioni: {}, giorni: {}, treni: {} }; } }
  return fl;
}
async function caricaRV() {
  if (!rv) { try { rv = await (await fetch('data/trenino.json', { cache: 'no-cache' })).json(); } catch (e) { rv = { stazioni: {}, giorni: {} }; } }
  return rv;
}
async function caricaLive() {
  try {
    const r = await fetch('https://raw.githubusercontent.com/eremite1/bus-roma-live/storico/treni_live.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
    if (r.ok) live = await r.json();
  } catch (e) { /* resta l'ultimo */ }
}
// ritardo in minuti del treno i-esimo di oggi (null se non c'è il dato dal vivo, o se è vecchio)
export function ritardoFL(i) {
  for (const x of Object.values(live.treni || {})) if (x[4] === i && Date.now() / 1000 - (live.ora || 0) < 1200) return x[0];
  return null;
}
function liveDi(i) { for (const [num, x] of Object.entries(live.treni || {})) if (x[4] === i) return { num, rit: x[0], ult: x[1], sopp: x[3] }; return null; }

function ensure() {
  const map = C.map;
  if (map.getSource('treni')) return;
  map.addSource('treni', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'treni', type: 'circle', source: 'treni', minzoom: 10,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 8], 'circle-color': COL, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
      'circle-opacity': ['case', ['get', 'live'], 1, 0.55] } });
  map.addLayer({ id: 'treni-lab', type: 'symbol', source: 'treni', minzoom: 11.5,
    layout: { 'text-field': ['get', 'lab'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top' },
    paint: { 'text-color': COL, 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
  map.on('click', 'treni', (e) => { const p = e.features[0].properties; if (p.rv) apriStazione(p.prossima); else apri(+p.i); });
  // stazioni di trenino e treni regionali: tocca per le prossime partenze
  map.addSource('stazioni-treno', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'stazioni-treno', type: 'circle', source: 'stazioni-treno', minzoom: 10,
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 7], 'circle-color': '#fff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'stazioni-treno-lab', type: 'symbol', source: 'stazioni-treno', minzoom: 13,
    layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top' },
    paint: { 'text-color': ['get', 'c'], 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
  map.on('click', 'stazioni-treno', (e) => apriStazione(e.features[0].properties.n));
  const fs = [];
  for (const [n, p] of Object.entries(rv.stazioni || {})) fs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { n, c: '#E65100' } });
  for (const [n, p] of Object.entries(fl.stazioni || {})) if (!rv.stazioni[n]) fs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { n, c: COL } });
  map.getSource('stazioni-treno').setData({ type: 'FeatureCollection', features: fs });
}

function posizioni() {
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const corse = (fl.giorni || {})[iso(now)] || [], feats = [];
  corse.forEach((c, i) => {
    const L = liveDi(i);
    if (L && L.sopp) return;
    const r = L && L.rit != null ? L.rit : 0;
    const T = c.map(([n, h]) => ({ n, t: mins(h) + r, p: fl.stazioni[n] })).filter((x) => x.p);
    if (T.length < 2 || nm < T[0].t - 1 || nm > T[T.length - 1].t + 1) return;
    let k = T.findIndex((x) => x.t > nm);
    if (k <= 0) k = Math.max(1, k < 0 ? T.length - 1 : 1);
    const a = T[k - 1], b = T[k], f = Math.max(0, Math.min(1, (nm - a.t) / Math.max(1, b.t - a.t)));
    const p = [a.p[0] + (b.p[0] - a.p[0]) * f, a.p[1] + (b.p[1] - a.p[1]) * f];
    const verso = c[c.length - 1][0];
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p },
      properties: { i, live: !!L, lab: `🚆 → ${verso}${L && L.rit != null ? (L.rit > 0 ? ` +${L.rit}'` : ' in orario') : ' (orario)'}` } });
  });
  // trenino Roma-Viterbo: solo orario programmato (nessun dato dal vivo)
  for (const c of (rv.giorni || {})[iso(now)] || []) {
    const T = c.map(([n, h]) => ({ n, t: mins(h), p: rv.stazioni[n] })).filter((x) => x.p);
    if (T.length < 2 || nm < T[0].t || nm > T[T.length - 1].t) continue;
    let k = T.findIndex((x) => x.t > nm); if (k <= 0) k = 1;
    const a = T[k - 1], b = T[k], f = Math.max(0, Math.min(1, (nm - a.t) / Math.max(1, b.t - a.t)));
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [a.p[0] + (b.p[0] - a.p[0]) * f, a.p[1] + (b.p[1] - a.p[1]) * f] },
      properties: { rv: 1, prossima: b.n, live: false, lab: `🚆 → ${c[c.length - 1][0]} (orario)` } });
  }
  return feats;
}

async function aggiorna() {
  await Promise.all([caricaTreniFL(), caricaRV()]);
  await caricaLive();
  ensure();
  C.map.getSource('treni').setData({ type: 'FeatureCollection', features: posizioni() });
}
// parto appena la mappa è pronta; se non lo è ancora riprovo ogni 2 secondi (l'evento 'load' può essere già passato)
function start() {
  let partito = false;
  const go = async () => {
    if (partito) return;
    try { await aggiorna(); } catch (e) { setTimeout(go, 2000); return; }
    partito = true;
    clearInterval(timer); timer = setInterval(() => aggiorna().catch(() => {}), 60_000);
  };
  go();
}

function apri(i) {
  const c = ((fl.giorni || {})[iso(new Date())] || [])[i];
  if (!c) return;
  const L = liveDi(i), r = L && L.rit != null ? L.rit : null;
  const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
  C.openSheet(`<h2><span class="badge" style="background:${COL}">Treno</span> ${esc(c[0][0])} → ${esc(c[c.length - 1][0])}</h2>
    <p class="sub">${L ? `Treno ${esc(L.num)} · ${L.sopp ? 'SOPPRESSO' : r > 0 ? `ritardo ${r} min` : 'in orario'}${L.ult ? ` · ultima stazione ${esc(L.ult)}` : ''}` : 'Dati dal vivo non disponibili: orario programmato'}</p>
    <ol class="timeline" style="--c:${COL}">${c.map(([n, h]) => `<li><b>${esc(h)}</b>${r ? ` <span class="late">${hm(mins(h) + r)}</span>` : ''} ${esc(n)}</li>`).join('')}</ol>
    <p class="muted">Orari Trenitalia; ritardo e ultima stazione da ViaggiaTreno, aggiornati ogni pochi minuti. La posizione sulla mappa è stimata.</p>`, { type: 'treno', i });
}

// tabellone di una stazione: prossime partenze nelle due direzioni (trenino e treni regionali)
export async function apriStazione(nome) {
  await Promise.all([caricaTreniFL(), caricaRV()]);
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes(), oggi = iso(now);
  const righe = [];
  const aggiungi = (corse, tipo, conLive) => corse.forEach((c, i) => {
    const k = c.findIndex((x) => x[0] === nome);
    if (k < 0 || k === c.length - 1) return;
    const L = conLive ? liveDi(i) : null, r = L && L.rit != null ? L.rit : 0;
    const t = mins(c[k][1]) + r;
    if (t < nm - 1 || t > nm + 120) return;
    righe.push({ t, orario: c[k][1], r, sopp: L && L.sopp, verso: c[c.length - 1][0], tipo, live: !!L });
  });
  aggiungi((rv.giorni || {})[oggi] || [], 'trenino', false);
  aggiungi((fl.giorni || {})[oggi] || [], 'treno', true);
  righe.sort((a, b) => a.t - b.t);
  const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const versi = [...new Set(righe.map((x) => x.verso))];
  C.openSheet(`<h2>🚉 ${esc(nome)}</h2><p class="sub">Prossime partenze (2 ore)</p>
    ${versi.length ? versi.map((v) => `<h3>verso ${esc(v)}</h3><ul class="rows">${righe.filter((x) => x.verso === v).slice(0, 6).map((x) => `<li>
      <div class="rn-time">${x.sopp ? `<s>${esc(x.orario)}</s>` : esc(hm(x.t))}</div><div class="grow"><div class="title">${x.tipo === 'trenino' ? 'Roma-Viterbo' : 'Regionale'}</div>
      <div class="muted">${x.sopp ? 'SOPPRESSO' : x.live ? (x.r > 0 ? `ritardo ${x.r} min (orario ${esc(x.orario)})` : 'in orario') : 'orario programmato'}</div></div>
      <div class="when">${x.t - nm <= 0 ? 'ora' : `${x.t - nm} min`}</div></li>`).join('')}</ul>`).join('') : '<p class="muted">Nessuna partenza nelle prossime 2 ore.</p>'}
    <p class="muted">Trenino: orari ufficiali Cotral. Treni regionali: orari Trenitalia con ritardo dal vivo quando disponibile.</p>`, { type: 'stazione', nome });
}
