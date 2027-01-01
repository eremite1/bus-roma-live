// SALA OPERATIVA (pagina per computer): tutte le linee, le tabelle di oggi e dei prossimi giorni,
// la vettura che sta facendo ogni tabella, ritardi, mappa degli autobus e avvisi.
import { GpsSource } from './vehicles.js';
import { decodeTripUpdates } from './gtfsrt.js';
import { loadRoutes, loadTrips } from './data.js';
import { initRientri, loadBlocks, loadDay, todayISO, runsOf, rimessaRun, isColl, blockOf, tabNameT, depotName, indagineVettura } from './rientri.js';

const PROXY = (window.CONFIG && window.CONFIG.PROXY_URL) || '';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mins = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
const h24 = (t) => String(t).replace(/^(\d+):/, (x, h) => String(+h % 24).padStart(2, '0') + ':');
const GN = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };

const S = {
  date: todayISO(), dep: localStorage.getItem('goDep') ?? 'G', line: localStorage.getItem('goLine') || '', sel: null, q: '',
  day: null, tabs: [],            // tabelle del giorno: { b, trips, D, lines, name, out, inn }
  vehicles: [], byBlock: new Map(), delays: { byTrip: new Map(), byVehicle: new Map() }, gpsAt: 0,
};
const shown = new Map();
initRientri({ state: { shown, view: null }, toast: () => {} });

// ---------- dati ----------
function mainLines(trips) { return [...new Set(trips.map((t) => t[3]).filter((l) => !isColl(l)))]; }
async function loadDayTabs() {
  const day = await loadDay(S.date);
  S.day = day;
  S.tabs = Object.entries(day.blocks || {}).map(([b, trips]) => {
    const runs = runsOf(trips);
    const rr = runs[0] ? rimessaRun(trips, runs[0], day.rimessa) : {};
    const rl = runs.length ? rimessaRun(trips, runs[runs.length - 1], day.rimessa) : {};
    return { b, trips, runs, D: rr.D || '', lines: mainLines(trips), name: tabNameT(trips, b),
      out: rr.out != null ? rr.out : mins(trips[0][1]), inn: rl.inn != null ? rl.inn : mins(trips[trips.length - 1][2]) };
  });
}
const isToday = () => S.date === todayISO();
// il GPS funziona? (se è fermo non segnalo tabelle "senza vettura": sarebbero tutte)
const gpsOk = () => S.vehicles.length > 50 && Date.now() / 1000 - S.gpsAt < 900;
const delayOf = (v) => {
  const x = (v.tripId && S.delays.byTrip.get(v.tripId)) || S.delays.byVehicle.get(String(v.id).slice(1));
  return x && x.delay != null ? x.delay : null;
};
const gps = PROXY ? Object.assign(new GpsSource(PROXY), { keepGhost: () => null }) : null;
async function refreshGps() {
  if (!gps) return;
  try {
    const { vehicles, feedTime } = await gps.fetch();
    S.vehicles = vehicles; S.gpsAt = feedTime || Date.now() / 1000;
    shown.clear(); S.byBlock = new Map();
    for (const v of vehicles) { shown.set(v.id, { v }); const b = blockOf(v.tripId); if (b && !v.spento) S.byBlock.set(b, v); }
    $('goGps').textContent = `GPS: ${vehicles.length} vetture · ${new Date(S.gpsAt * 1000).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  } catch (e) { $('goGps').textContent = 'GPS: ' + (e.stale ? `fermo da ${e.stale} min` : 'non disponibile'); }
  renderAll();
}
async function refreshDelays() {
  if (!PROXY) return;
  try {
    const r = await fetch(PROXY.replace(/\/$/, '') + '/trips', { cache: 'no-store' });
    const list = decodeTripUpdates(await r.arrayBuffer());
    const byTrip = new Map(), byVehicle = new Map();
    for (const u of list) {
      const info = { delay: u.delay == null ? null : Math.round(u.delay / 60), tripId: u.tripId };
      if (u.tripId) byTrip.set(u.tripId, info);
      if (u.vehicleId) byVehicle.set(u.vehicleId, info);
    }
    S.delays = { byTrip, byVehicle };
    gps.tripByVehicle = new Map([...byVehicle].map(([k, x]) => [k, x.tripId]));
  } catch (e) { /* senza ritardi la pagina funziona lo stesso */ }
}

// ---------- stato di una tabella adesso ----------
function statoTab(t) {
  const v = isToday() ? S.byBlock.get(t.b) : null;
  const now = isToday() ? nowMin() : -1;
  const tr = t.trips;
  let cur = null, next = null;
  if (v && v.tripId) cur = tr.find((x) => x[0] === v.tripId) || null;
  if (now >= 0) {
    if (!cur) cur = tr.find((x) => mins(x[1]) <= now && mins(x[2]) > now) || null;
    next = tr.find((x) => mins(x[1]) > now) || null;
  }
  const d = v ? delayOf(v) : null;
  let stato = 'futura';
  if (now < 0) stato = 'giorno';
  else if (now > t.inn + 5) stato = 'finita';
  else if (now < t.out - 5) stato = 'futura';
  else if (v) stato = 'servizio';
  else if (cur && !isColl(cur[3]) && gpsOk()) stato = 'scoperta';
  else if (cur && !isColl(cur[3])) stato = 'nogps';
  else stato = 'pausa';
  return { v, cur, next, d, stato };
}
const fmtDelay = (d) => d == null ? '' : d === 0 ? '<span class="ok">in orario</span>' : d > 0 ? `<span class="${d >= 5 ? 'bad' : 'warn'}">+${d}′</span>` : `<span class="early">${d}′</span>`;

// ---------- liste ----------
function tabsVisible() { return S.tabs.filter((t) => !S.dep || t.D === S.dep); }
function renderLines() {
  const per = new Map();
  for (const t of tabsVisible()) for (const L of t.lines) {
    const x = per.get(L) || { L, n: 0, on: 0, dsum: 0, dn: 0 };
    x.n++;
    if (isToday()) { const st = statoTab(t); if (st.v && st.cur && st.cur[3] === L) { x.on++; if (st.d != null) { x.dsum += st.d; x.dn++; } } }
    per.set(L, x);
  }
  const q = S.q.toLowerCase();
  const arr = [...per.values()].filter((x) => !q || x.L.toLowerCase().startsWith(q.split('/')[0]))
    .sort((a, b) => a.L.localeCompare(b.L, 'it', { numeric: true }));
  $('goLines').innerHTML = arr.map((x) => {
    const avg = x.dn ? Math.round(x.dsum / x.dn) : null;
    return `<div class="go-line${x.L === S.line ? ' sel' : ''}" data-l="${esc(x.L)}"><b>${esc(x.L)}</b><span>${x.n}</span><span>${isToday() ? x.on : '–'}</span><span>${avg == null ? '' : fmtDelay(avg)}</span></div>`;
  }).join('') || '<div class="go-empty">Nessuna linea</div>';
  $('goLines').querySelectorAll('[data-l]').forEach((el) => el.onclick = () => { S.line = el.dataset.l; localStorage.setItem('goLine', S.line); S.sel = null; renderAll(); });
}
function rowsFor() {
  const q = S.q.trim().toLowerCase();
  // ricerca per vettura o per tabella su tutte le linee
  if (q && /^\d{4}$/.test(q) && isToday()) {
    const v = S.vehicles.find((x) => String(x.vehicleNo) === q);
    const b = v && blockOf(v.tripId);
    return S.tabs.filter((t) => t.b === b);
  }
  if (q.includes('/')) return tabsVisible().filter((t) => String(t.name).replace('≈', '').toLowerCase() === q);
  return tabsVisible().filter((t) => t.lines.includes(S.line));
}
function renderRows() {
  const rows = rowsFor().sort((a, b) => a.out - b.out);
  const d = new Date(S.date + 'T12:00');
  $('goTitle').textContent = S.line ? `Linea ${S.line}` : 'Tabelle';
  $('goSubtitle').textContent = `${rows.length} tabelle · ${isToday() ? 'oggi' : GN[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1)}${S.dep ? ' · ' + depotName(S.dep) : ''}`;
  $('goRows').innerHTML = rows.map((t) => {
    const st = statoTab(t);
    const adesso = st.stato === 'servizio' && st.cur ? `${isColl(st.cur[3]) ? '🏠 ' : ''}${esc(st.cur[3])} ${esc(h24(st.cur[1]))} ${esc(st.cur[4])} → ${esc(st.cur[5])}`
      : { futura: 'non ancora uscita', finita: 'rientrata', pausa: 'in pausa / cambio', nogps: `in linea: ${st.cur ? esc(st.cur[3]) + ' ' + esc(h24(st.cur[1])) + ' ' + esc(st.cur[4]) : ''} (GPS non disponibile)`, scoperta: '<span class="bad">⚠ dovrebbe essere in linea, nessuna vettura</span>', giorno: '' }[st.stato] || '';
    return `<tr class="st-${st.stato}${S.sel === t.b ? ' sel' : ''}" data-b="${esc(t.b)}">
      <td><b>${esc(t.name)}</b>${t.lines.length > 1 ? `<small> ${esc(t.lines.join(' › '))}</small>` : ''}</td>
      <td class="mono">${esc(t.b.replace(/^\d+#/, ''))}</td>
      <td class="mono">${hm(t.out)}</td><td class="mono">${hm(t.inn)}</td>
      <td>${st.v ? `<b class="veh${st.v.spento ? ' off' : ''}">${esc(st.v.vehicleNo)}</b>` : isToday() && st.stato !== 'futura' && st.stato !== 'finita' ? '<span class="muted">—</span>' : ''}</td>
      <td>${fmtDelay(st.d)}</td><td>${adesso}</td>
      <td class="mono">${st.next ? `${esc(h24(st.next[1]))} <small>${esc(st.next[4])}</small>` : ''}</td></tr>`;
  }).join('') || `<tr><td colspan="8" class="go-empty">${S.line ? 'Nessuna tabella' : 'Scegli una linea a sinistra, oppure cerca una tabella (es. 337/4) o una vettura (es. 5355).'}</td></tr>`;
  $('goRows').querySelectorAll('tr[data-b]').forEach((tr) => tr.onclick = () => { S.sel = tr.dataset.b; renderRows(); renderDetail(); focusSel(); });
}
function renderDetail() {
  const t = S.tabs.find((x) => x.b === S.sel);
  if (!t) { $('goDetail').innerHTML = '<div class="go-empty">Clicca una tabella per vedere tutte le corse.</div>'; return; }
  const st = statoTab(t);
  const now = isToday() ? nowMin() : -1;
  let prevEnd = null;
  const items = t.trips.map((x) => {
    const gap = prevEnd != null ? mins(x[1]) - prevEnd : 0;
    prevEnd = mins(x[2]);
    const curr = st.cur && st.cur[0] === x[0];
    const done = now >= 0 && mins(x[2]) < now && !curr;
    return `${gap >= 30 ? `<div class="go-pause">pausa ${hm(mins(x[1]) - gap)} – ${esc(h24(x[1]))} (${gap} min)</div>` : ''}
      <div class="go-trip${curr ? ' cur' : ''}${done ? ' done' : ''}${isColl(x[3]) ? ' coll' : ''}">
        <span class="mono">${esc(h24(x[1]))}</span><b>${esc(x[3])}</b><span>${esc(x[4])} → ${esc(x[5])}</span><span class="mono">${esc(h24(x[2]))}</span></div>`;
  }).join('');
  const guida = t.trips.filter((x) => !isColl(x[3])).reduce((s, x) => s + mins(x[2]) - mins(x[1]), 0);
  $('goDetail').innerHTML = `
    <div class="go-dhead"><div class="go-dname">${esc(t.name)}</div><div class="go-sub">Linea ${esc(t.lines.join(' › '))} · codice ${esc(t.b.replace(/^\d+#/, ''))}</div></div>
    <div class="go-kv">
      <span>Deposito</span><b>${esc(depotName(t.D) || '—')}</b>
      <span>Uscita</span><b>${hm(t.out)}</b><span>Rientro</span><b>${hm(t.inn)}</b>
      <span>Guida in linea</span><b>${Math.floor(guida / 60)}:${String(guida % 60).padStart(2, '0')}</b>
      ${isToday() ? `<span>Vettura</span><b>${st.v ? esc(st.v.vehicleNo) + (st.v.spento ? ' (spenta)' : '') : '—'}</b><span>Ritardo</span><b>${fmtDelay(st.d) || '—'}</b>` : ''}
    </div>
    ${isToday() && !st.v && now >= t.out ? '<div class="go-indaga" id="goIndaga">Cerco l\'ultima vettura vista su questa tabella…</div>' : ''}
    <div class="go-trips">${items}</div>
    ${st.v ? `<button class="go-btn" id="goFocus">Mostra la vettura sulla mappa</button>` : ''}`;
  const fb = $('goFocus'); if (fb) fb.onclick = focusSel;
  if ($('goIndaga')) indagineVettura(t.trips).then((u) => { const x = $('goIndaga'); if (x && u) { x.innerHTML = u.txt; if (u.pos && map) { x.style.cursor = 'pointer'; x.onclick = () => map.flyTo({ center: u.pos, zoom: 15.5 }); } } });
  const c = $('goDetail').querySelector('.go-trip.cur'); if (c) c.scrollIntoView({ block: 'center' });
}
function renderAlerts() {
  const out = [];
  if (isToday()) {
    const now = nowMin();
    for (const t of tabsVisible()) {
      const st = statoTab(t);
      if (st.stato === 'scoperta') out.push({ k: 'bad', t, txt: `${t.name}: dovrebbe fare ${st.cur[3]} ${h24(st.cur[1])} da ${st.cur[4]}, nessuna vettura col GPS` });
      else if (st.v && st.v.spento) out.push({ k: 'warn', t, txt: `${t.name}: vettura ${st.v.vehicleNo} non trasmette` });
      else if (st.d != null && st.d >= 10) out.push({ k: 'warn', t, txt: `${t.name}: vettura ${st.v.vehicleNo} in ritardo di ${st.d} minuti` });
      else if (st.stato === 'futura' && t.out - now <= 15 && t.out - now >= 0) out.push({ k: 'info', t, txt: `${t.name}: esce tra ${Math.round(t.out - now)} min (${hm(t.out)})` });
    }
  }
  $('goAlertN').textContent = out.length ? `(${out.length})` : '';
  $('goAlerts').innerHTML = out.map((a) => `<div class="go-alert ${a.k}" data-b="${esc(a.t.b)}" data-l="${esc(a.t.lines[0])}">${esc(a.txt)}</div>`).join('') || `<div class="go-empty">${isToday() ? 'Nessun avviso' : 'Gli avvisi ci sono solo per oggi'}</div>`;
  $('goAlerts').querySelectorAll('[data-b]').forEach((el) => el.onclick = () => { S.line = el.dataset.l; S.sel = el.dataset.b; S.q = ''; $('goSearch').value = ''; renderAll(); focusSel(); });
}
function renderStats() {
  const vis = tabsVisible();
  let on = 0, sc = 0, late = 0;
  if (isToday()) for (const t of vis) { const st = statoTab(t); if (st.stato === 'servizio') on++; if (st.stato === 'scoperta') sc++; if (st.d != null && st.d >= 5) late++; }
  $('goStats').innerHTML = `<span><b>${vis.length}</b> tabelle</span>${isToday() ? `<span><b>${on}</b> in servizio</span><span class="${sc ? 'bad' : ''}"><b>${sc}</b> senza vettura</span><span><b>${late}</b> in ritardo ≥5′</span>` : ''}`;
}

// ---------- mappa ----------
let map = null;
function initMap() {
  map = new maplibregl.Map({ container: 'goMap', style: 'https://tiles.openfreemap.org/styles/positron', center: (window.CONFIG && window.CONFIG.CENTER) || [12.4964, 41.9028], zoom: 11.3, attributionControl: { compact: true } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.on('load', () => {
    map.addSource('bus', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'bus-all', type: 'circle', source: 'bus', filter: ['==', ['get', 'k'], 0], paint: { 'circle-radius': 3, 'circle-color': '#9aa3ad', 'circle-opacity': 0.7 } });
    map.addLayer({ id: 'bus-line', type: 'circle', source: 'bus', filter: ['>=', ['get', 'k'], 1], paint: { 'circle-radius': ['case', ['==', ['get', 'k'], 2], 9, 6], 'circle-color': ['get', 'c'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'bus-lab', type: 'symbol', source: 'bus', filter: ['>=', ['get', 'k'], 1], layout: { 'text-field': ['get', 'lab'], 'text-size': 11, 'text-offset': [0, 1.3], 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#1d2733', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    map.on('click', 'bus-line', (e) => pickBus(e.features[0]));
    map.on('click', 'bus-all', (e) => pickBus(e.features[0]));
    for (const l of ['bus-line', 'bus-all']) { map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', l, () => map.getCanvas().style.cursor = ''); }
    drawMap();
  });
}
function pickBus(f) {
  const b = f.properties.b;
  const t = b && S.tabs.find((x) => x.b === b);
  if (t) { S.line = t.lines[0] || S.line; S.sel = b; renderAll(); }
  new maplibregl.Popup({ closeButton: false }).setLngLat(f.geometry.coordinates).setHTML(`<b>${esc(f.properties.v)}</b> · ${esc(f.properties.line)}${t ? '<br>' + esc(t.name) : ''}`).addTo(map);
}
function drawMap() {
  if (!map || !map.getSource('bus')) return;
  const feats = [];
  if (isToday()) for (const v of S.vehicles) {
    if (v.spento) continue;
    const b = blockOf(v.tripId), t = b && S.tabs.find((x) => x.b === b);
    if (S.dep && t && t.D !== S.dep && v.line !== S.line) continue;
    const onLine = v.line === S.line, sel = b && b === S.sel;
    const d = delayOf(v);
    const c = d == null ? '#5b6b7c' : d >= 5 ? '#d64545' : d >= 2 ? '#e0a100' : d <= -2 ? '#2f7de1' : '#2e9e5b';
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
      properties: { k: sel ? 2 : onLine ? 1 : 0, c, v: v.vehicleNo, line: v.line, b: b || '', lab: `${v.vehicleNo}${t ? ' · ' + t.name : ''}${d ? ' ' + (d > 0 ? '+' : '') + d + '′' : ''}` } });
  }
  map.getSource('bus').setData({ type: 'FeatureCollection', features: feats });
}
function focusSel() {
  const v = S.byBlock.get(S.sel);
  if (v && map) map.flyTo({ center: [v.lng, v.lat], zoom: 15 });
}

function renderAll() { renderStats(); renderLines(); renderRows(); renderDetail(); renderAlerts(); drawMap(); }

// ---------- avvio ----------
function fillDays() {
  const sel = $('goDay');
  const opts = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    opts.push(`<option value="${iso}">${i === 0 ? 'Oggi' : i === 1 ? 'Domani' : GN[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}</option>`);
  }
  sel.innerHTML = opts.join('');
  sel.value = S.date;
  sel.onchange = async () => { S.date = sel.value; S.sel = null; await loadDayTabs(); renderAll(); };
}
async function start() {
  fillDays();
  $('goDep').value = S.dep;
  $('goDep').onchange = (e) => { S.dep = e.target.value; localStorage.setItem('goDep', S.dep); renderAll(); };
  $('goSearch').oninput = (e) => { S.q = e.target.value.trim(); renderAll(); };
  setInterval(() => { $('goClock').textContent = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); }, 1000);
  initMap();
  $('goRows').innerHTML = '<tr><td colspan="8" class="go-empty">Carico le tabelle…</td></tr>';
  await Promise.all([loadRoutes(), loadTrips(), loadBlocks()]);
  await loadDayTabs();
  renderAll();
  await refreshDelays();
  await refreshGps();
  const sec = Math.max(10, (window.CONFIG && window.CONFIG.REFRESH_SECONDS) || 20);
  setInterval(refreshGps, sec * 1000);
  setInterval(refreshDelays, 60_000);
  // a mezzanotte passa da solo al giorno nuovo
  setInterval(async () => { if (S.date < todayISO() && S.date !== todayISO()) { S.date = todayISO(); fillDays(); await loadBlocks(); await loadDayTabs(); renderAll(); } }, 60_000);
}
start();
