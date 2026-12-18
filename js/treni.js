// TRENI FL1 SULLA MAPPA: orari Trenitalia (data/treni_fl.json) + ritardo e ultima stazione dal vivo
// (ViaggiaTreno, raccolti ogni ~2 minuti dal programma che gira su GitHub). La posizione è stimata tra
// l'ultima stazione toccata e la prossima, con il ritardo vero.
let C = null, fl = null, live = { treni: {} }, timer = null;
export function initTreni(ctx) { C = ctx; start(); }

const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COL = '#1565C0';

export async function caricaTreniFL() {
  if (!fl) { try { fl = await (await fetch('data/treni_fl.json', { cache: 'no-cache' })).json(); } catch (e) { fl = { stazioni: {}, giorni: {}, treni: {} }; } }
  return fl;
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
  map.on('click', 'treni', (e) => apri(+e.features[0].properties.i));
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
  return feats;
}

async function aggiorna() {
  await caricaTreniFL();
  await caricaLive();
  ensure();
  C.map.getSource('treni').setData({ type: 'FeatureCollection', features: posizioni() });
}
function start() {
  const go = () => { aggiorna(); clearInterval(timer); timer = setInterval(aggiorna, 60_000); };
  if (C.map.isStyleLoaded()) go(); else C.map.once('load', go);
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
