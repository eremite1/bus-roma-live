// RISERVATE AL PERSONALE (Stabilimento Grottarossa): corse riservate ai dipendenti, dal PDF ATAC.
// Mappa (percorsi indicativi + punti con orario), elenco, scheda di ogni corsa, e uso nel calcolo dei percorsi.
import { decodePolyline } from './api.js';

let C = null, data = null, shown = false;
export function initRiservate(ctx) { C = ctx; }

export async function loadRiservate() {
  if (data) return data;
  try { data = await (await fetch('data/riservate.json', { cache: 'no-cache' })).json(); } catch (e) { data = { corse: [] }; }
  return data;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COL = '#8E1537';

function ensureLayers() {
  const map = C.map;
  if (map.getSource('riservate')) return;
  map.addSource('riservate', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'ris-line', type: 'line', source: 'riservate', filter: ['==', ['geometry-type'], 'LineString'],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COL, 'line-width': 3, 'line-opacity': 0.55, 'line-dasharray': [2, 1.5] } });
  map.addLayer({ id: 'ris-pt', type: 'circle', source: 'riservate', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': COL, 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'ris-lab', type: 'symbol', source: 'riservate', filter: ['==', ['geometry-type'], 'Point'], minzoom: 11.5,
    layout: { 'text-field': ['get', 'lab'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 14 },
    paint: { 'text-color': COL, 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
  map.on('click', 'ris-pt', (e) => { const id = e.features[0].properties.ids.split(',')[0]; openCorsa(id); });
}

// disegna una corsa (o tutte): linee indicative + punti con "RVP3 05:10"
function draw(only) {
  ensureLayers();
  const feats = [], perPunto = new Map();
  for (const c of data.corse) {
    if (only && c.id !== only) continue;
    if (c.geom) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: decodePolyline(c.geom, 5) }, properties: {} });
    for (const p of c.punti) {
      if (!p.ll || /RIMESSA ATAC GROTTAROSSA/i.test(p.n) && !only) continue;
      const k = p.ll.join(',');
      const x = perPunto.get(k) || { ll: p.ll, n: p.n, items: [] };
      x.items.push(`${c.id} ${p.ora}`); perPunto.set(k, x);
    }
  }
  for (const [, x] of perPunto) {
    const ids = [...new Set(x.items.map((s) => s.split(' ')[0]))];
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: x.ll },
      properties: { ids: ids.join(','), lab: only ? `${x.items[0].split(' ')[1]} ${x.n}` : x.items.slice(0, 4).join(' · ') + (x.items.length > 4 ? ' …' : '') } });
  }
  C.map.getSource('riservate').setData({ type: 'FeatureCollection', features: feats });
}

export async function toggleRiservate() {
  await loadRiservate();
  shown = !shown;
  if (shown) { draw(); openElenco(); } else { ensureLayers(); C.map.getSource('riservate').setData({ type: 'FeatureCollection', features: [] }); }
  return shown;
}

export async function openElenco() {
  await loadRiservate();
  const rows = [...data.corse].sort((a, b) => (a.da < '12:00' ? a.da : '0' + a.da) > (b.da < '12:00' ? b.da : '0' + b.da) ? 1 : -1);
  C.openSheet(`<h2>Riservate al personale</h2><p class="sub">Stabilimento Grottarossa · ${data.corse.length} corse. Tocca una corsa per vedere punti e orari.</p>
    <ul class="rows">${rows.map((c) => `<li data-ris="${esc(c.id)}"><div class="rn-time">${esc(c.da)}</div>
      <span class="badge" style="background:${COL}">${esc(c.id)}</span>
      <div class="grow"><div class="title">${esc(c.titolo)}</div><div class="muted">${esc(c.da)} – ${esc(c.a)} · ${c.punti.filter((p) => !/RIMESSA ATAC GROTTAROSSA/i.test(p.n)).map((p) => esc(p.n.replace(/\s*\(.*?\)/g, '')) + ' ' + esc(p.ora)).join(' · ')}</div></div></li>`).join('')}</ul>
    <p class="muted">Orari dal foglio ATAC "Riservate al Personale". Sulla mappa il percorso è indicativo: fa fede l'elenco delle vie nella scheda.</p>`, { type: 'riservate' }, { tall: true });
  document.querySelectorAll('[data-ris]').forEach((li) => { li.onclick = () => openCorsa(li.dataset.ris); });
}

export async function openCorsa(id) {
  await loadRiservate();
  const c = data.corse.find((x) => x.id === id);
  if (!c) return;
  draw(id);
  const pts = c.punti.filter((p) => p.ll).map((p) => p.ll);
  if (pts.length) C.fitTo(c.geom ? decodePolyline(c.geom, 5) : pts);
  const timed = new Map(c.punti.map((p) => [p.n, p.ora]));
  C.openSheet(`<button class="btn ghost" id="risBack">‹ Tutte le riservate</button>
    <h2 style="margin-top:12px"><span class="badge" style="background:${COL}">${esc(c.id)}</span> ${esc(c.titolo)}</h2>
    <p class="sub">${esc(c.da)} – ${esc(c.a)}</p>
    <ol class="timeline ris-tl" style="--c:${COL}">${c.vie.map((v) => timed.has(v) ? `<li class="ris-stop"><b>${esc(timed.get(v))}</b> <b>${esc(v)}</b></li>` : `<li><span class="muted">${esc(v)}</span></li>`).join('')}</ol>
    ${(c.note || []).map((n) => `<p class="muted">${esc(n)}</p>`).join('')}
    <p class="muted">In grassetto i punti con orario di passaggio. Il disegno sulla mappa è indicativo.</p>`, { type: 'riservate', id }, { tall: true });
  document.getElementById('risBack').onclick = () => { draw(); openElenco(); };
}

// ---------- per il calcolo dei percorsi ----------
// passaggi possibili: [{ corsa, sali: punto, scendi: punto, ts: minuti salita, ta: minuti discesa }]
export async function passaggi() {
  await loadRiservate();
  const m = (t) => { const [h, mm] = t.split(':').map(Number); return h * 60 + mm; };
  const out = [];
  for (const c of data.corse) {
    // gli orari dopo mezzanotte (corsa iniziata la sera prima) li porto oltre le 24
    let prev = -1, add = 0;
    const P = c.punti.filter((p) => p.ll && p.ora).map((p) => { let t = m(p.ora) + add; if (t < prev) { add += 1440; t += 1440; } prev = t; return { ...p, t }; });
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) out.push({ corsa: c, sali: P[i], scendi: P[j] });
  }
  return out;
}
