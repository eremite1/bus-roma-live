// VIAGGIO GUIDATO: imposti la meta (es. la rimessa) e l'app ti segue con il GPS.
// - Ogni minuto ricalcola le soluzioni dal punto in cui sei (mezzi, trenino, monopattino, passaggi dal deposito,
//   riservate) e ti avvisa se ce n'è una che ti fa arrivare prima di quella che stai seguendo.
// - Ogni 15 secondi guarda i bus veri qui intorno: se ne sta arrivando uno (es. un 69) a una fermata vicina e
//   salendoci arrivi prima, te lo dice a voce con quanto tempo hai per arrivare alla fermata.
import { extraOptions, valutaVettura, minutiAPiedi } from './extra.js';
import { speak } from './voice.js';

let C = null, V = null;
export function initViaggio(ctx) { C = ctx; }
export const viaggioAttivo = () => !!V;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hm = (d) => d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const GUADAGNO = 3;   // avviso solo se si arriva almeno 3 minuti prima

export async function startViaggio(meta, piano) {
  stopViaggio(true);
  V = { meta, piano: piano || null, pos: null, watch: null, t1: null, t2: null, avvisati: new Set(), ultimo: null, wake: null };
  try { V.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* non supportato */ }
  V.watch = navigator.geolocation.watchPosition((p) => {
    V.pos = [p.coords.longitude, p.coords.latitude];
    if (minutiAPiedi(V.pos, V.meta.lngLat) <= 2) { speak('Sei arrivato.'); C.toast('Sei arrivato a destinazione', 5000); stopViaggio(); return; }
    if (!V.ultimo) ricalcola();
    render();
  }, () => C.toast('Non riesco a leggere la tua posizione: attiva il GPS'), { enableHighAccuracy: true, maximumAge: 5000 });
  V.t1 = setInterval(ricalcola, 60_000);
  V.t2 = setInterval(busVicini, 15_000);
  render();
  speak(`Ti guido fino a ${meta.name}.`);
}

export function stopViaggio(silenzioso) {
  if (!V) return;
  try { navigator.geolocation.clearWatch(V.watch); } catch (e) { /* ok */ }
  clearInterval(V.t1); clearInterval(V.t2);
  try { V.wake && V.wake.release(); } catch (e) { /* ok */ }
  V = null;
  if (!silenzioso) C.closeSheet();
}

// soluzione migliore dal punto in cui sono: mezzi normali (servizio di calcolo) + le nostre extra
async function migliore(pos) {
  const opts = [];
  try {
    const r = await C.api.plan(pos, V.meta.lngLat, {}, {});
    for (const it of r.itineraries || []) opts.push({ title: it.legs.filter((l) => l.tripId).map((l) => l.displayName || l.routeShortName).join(' › ') || 'a piedi',
      arr: new Date(it.endTime), steps: it.legs.map((l) => (l.tripId ? `${l.displayName || l.routeShortName} da ${l.from.name} a ${l.to.name}` : `a piedi fino a ${l.to.name}`)) });
  } catch (e) { /* servizio non raggiungibile */ }
  try { opts.push(...await extraOptions(pos, V.meta.lngLat)); } catch (e) { /* ok */ }
  opts.sort((a, b) => a.arr - b.arr);
  return opts[0] || null;
}

async function ricalcola() {
  if (!V || !V.pos) return;
  const b = await migliore(V.pos);
  if (!V || !b) return;
  V.ultimo = new Date();
  if (!V.piano) { V.piano = b; render(); return; }
  const guadagno = Math.round((V.piano.arr - b.arr) / 60000);
  const chiave = `${b.title}|${hm(b.arr)}`;
  if (guadagno >= GUADAGNO && !V.avvisati.has(chiave)) {
    V.avvisati.add(chiave);
    V.proposta = b;
    avvisa(`Conviene cambiare: ${b.title}. Arrivi alle ${hm(b.arr)}, ${guadagno} minuti prima.`);
  }
  render();
}

// bus veri qui intorno che conviene prendere al volo
async function busVicini() {
  if (!V || !V.pos) return;
  const intorno = [...(C.state.shown || new Map()).values()].map((x) => x.v)
    .filter((v) => v && v.tripId && v.lng != null && !v.spento && minutiAPiedi(V.pos, [v.lng, v.lat]) <= 25);
  const ora = V.piano ? V.piano.arr : null;
  for (const v of intorno) {
    const r = await valutaVettura(v, V.pos, V.meta.lngLat, C.delayOf ? C.delayOf(v) || 0 : 0).catch(() => null);
    if (!V || !r) continue;
    const guadagno = ora ? Math.round((ora - r.arr) / 60000) : 99;
    const chiave = `${v.id}|${r.stop}`;
    if (guadagno >= GUADAGNO && !V.avvisati.has(chiave)) {
      V.avvisati.add(chiave);
      V.proposta = { title: `${r.linea} (vettura ${v.vehicleNo}) da ${r.stop}`, arr: r.arr, steps: [`a piedi fino a ${r.stop} (passa verso le ${r.tStop})`, r.how], stopP: r.stopP };
      avvisa(`Sta arrivando il ${r.linea} a ${r.stop} tra ${Math.max(0, r.minStop)} minuti. Con quello arrivi alle ${hm(r.arr)}, ${guadagno} minuti prima.`);
      render();
      return;
    }
  }
}

function avvisa(testo) {
  speak(testo);
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) { /* ok */ }
  C.toast(testo, 9000);
}

function render() {
  if (!V) return;
  const p = V.piano, q = V.proposta;
  const passi = (x) => `<ol class="timeline">${(x.steps || []).map((s) => `<li><span>${esc(s)}</span></li>`).join('')}</ol>`;
  C.openSheet(`<h2>🧭 Verso ${esc(V.meta.name)}</h2>
    <p class="sub">${V.pos ? 'Ti seguo con il GPS: ricalcolo ogni minuto e guardo i bus qui intorno.' : 'Cerco la tua posizione…'}</p>
    ${q ? `<div class="live-box"><div><b>Conviene:</b> ${esc(q.title)} → arrivo <b>${hm(q.arr)}</b></div>${passi(q)}
      <div class="actions"><button class="btn" id="vgSi">Seguo questa</button><button class="btn ghost" id="vgNo">No, continuo</button></div></div>` : ''}
    ${p ? `<h3>Stai seguendo: ${esc(p.title)}</h3><p>Arrivo previsto <b>${hm(p.arr)}</b></p>${passi(p)}` : '<div class="spinner">Calcolo la soluzione migliore…</div>'}
    ${V.ultimo ? `<p class="muted">Ultimo controllo ${hm(V.ultimo)}</p>` : ''}
    <div class="actions"><button class="btn ghost" id="vgStop">Termina viaggio</button></div>`, { type: 'viaggio' }, { tall: false });
  const si = document.getElementById('vgSi'), no = document.getElementById('vgNo');
  if (si) si.onclick = () => { V.piano = V.proposta; V.proposta = null; if (q.stopP) C.showPoint(q.stopP, 17); render(); };
  if (no) no.onclick = () => { V.proposta = null; render(); };
  document.getElementById('vgStop').onclick = () => stopViaggio();
}
