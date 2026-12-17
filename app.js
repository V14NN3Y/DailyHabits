'use strict';
/* Habitudes santé — PWA hors ligne, données dans IndexedDB uniquement. */
(() => {
/* ---------- helpers ---------- */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ymd(d); };
const dow = s => pd(s).getDay();
const isWeekend = s => dow(s) === 0 || dow(s) === 6;
const nowDT = () => { const d = new Date(); return ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const parseDT = s => { const [d, t] = s.split('T'); const x = pd(d); const [h, m] = t.split(':').map(Number); x.setHours(h, m, 0, 0); return x; };
const hm = s => s ? s.slice(11, 16) : '';
const minOf = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fromMin = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
const dur = sl => sl && sl.bed && sl.wake ? Math.round((parseDT(sl.wake) - parseDT(sl.bed)) / 60000) : null;
const fmtDur = m => m == null || isNaN(m) ? '—' : Math.floor(m / 60) + ' h ' + pad(Math.round(m % 60));
const fmtDiff = m => { m = Math.round(Math.abs(m)); return m >= 60 ? Math.floor(m / 60) + ' h ' + pad(m % 60) : m + ' min'; };
const num = s => { const n = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : null; };
const fnum = n => n == null ? '—' : (Math.round(n * 10) / 10).toLocaleString('fr-FR');
const dLong = s => pd(s).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dShort = s => pd(s).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const dWd = s => pd(s).toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
const monthName = m => pd(m + '-01').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
const monday = s => addDays(s, -((dow(s) + 6) % 7));
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const ICON_MOON = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';
const ICON_SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>';

/* ---------- IndexedDB ---------- */
let DB;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('habitudes-sante', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('days', { keyPath: 'date' });
      d.createObjectStore('meta', { keyPath: 'k' });
      d.createObjectStore('photos', { keyPath: 'month' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const run = (store, mode, fn) => new Promise((res, rej) => {
  const t = DB.transaction(store, mode), r = fn(t.objectStore(store));
  t.oncomplete = () => res(r ? r.result : undefined);
  t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
});
const idb = {
  get: (s, k) => run(s, 'readonly', x => x.get(k)),
  all: s => run(s, 'readonly', x => x.getAll()),
  put: (s, v) => run(s, 'readwrite', x => x.put(v)),
  del: (s, k) => run(s, 'readwrite', x => x.delete(k)),
  clear: s => run(s, 'readwrite', x => x.clear()),
};
const fail = e => { console.error(e); toast("Enregistrement impossible. Vérifie l'espace libre de l'iPhone."); };

/* ---------- state ---------- */
const DAYS = new Map();
let SET = { k: 'settings', poids: null, taille: null, sommeil: 7 };
let NIGHT = null;          // {k:'night', bed:'YYYY-MM-DDTHH:MM'}
let LASTEXP = null;        // 'YYYY-MM-DD'
let PHOTOS = [];           // [{month,date,blob}]
let view = 'jour', cur = today(), histN = 60, cmpA = '', cmpB = '';
const openDetails = new Set();

const blankMeal = () => ({ leg: null, prot: null, fec: null, note: '' });
const blankDay = date => ({ date, sleep: null, meals: { midi: blankMeal(), soir: blankMeal() }, fruits: null,
  sport: { done: null, type: null, min: null }, f: { cafe: '', diner: '', sm: '', stress: null, ronfle: '', pas: null }, mesure: null });
const getDay = d => DAYS.get(d) || blankDay(d);
function saveDay(day) {
  day.updated = Date.now();
  DAYS.set(day.date, day);
  idb.put('days', day).catch(fail);
}
const setMeta = o => idb.put('meta', o).catch(fail);
function setPath(o, path, v) { const k = path.split('.'); let x = o; for (let i = 0; i < k.length - 1; i++) x = x[k[i]] = x[k[i]] || {}; x[k[k.length - 1]] = v; }
function getPath(o, path) { return path.split('.').reduce((x, k) => x == null ? undefined : x[k], o); }

/* ---------- day logic ---------- */
function completion(d) {
  const day = DAYS.get(d); if (!day) return { n: 0, t: 9 };
  let n = 0;
  if (day.sleep && day.sleep.bed && day.sleep.wake) n++;
  ['midi', 'soir'].forEach(m => ['leg', 'prot', 'fec'].forEach(k => { if (day.meals[m][k] != null) n++; }));
  if (day.fruits != null) n++;
  if (day.sport.done != null || isWeekend(d)) n++;
  return { n, t: 9 };
}
const isFull = d => { const c = completion(d); return c.n >= c.t; };
function streak() {
  let d = today(), n = 0;
  if (!isFull(d)) d = addDays(d, -1);
  while (isFull(d) && n < 3000) { n++; d = addDays(d, -1); }
  return n;
}
const nights = () => [...DAYS.values()].filter(x => dur(x.sleep) != null).sort((a, b) => a.date.localeCompare(b.date));
const measures = () => [...DAYS.values()].filter(x => x.mesure && (x.mesure.poids != null || x.mesure.taille != null)).sort((a, b) => a.date.localeCompare(b.date));
const hasMeasureBetween = (a, b) => measures().some(x => x.date >= a && x.date <= b);

/* ---------- sleep ---------- */
const BED_RANGES = [['avant 22h', '21:30'], ['22h–23h', '22:30'], ['23h–minuit', '23:30'], ['minuit–1h', '00:30'], ['après 1h', '01:30']];
const WAKE_RANGES = [['avant 5h', '04:30'], ['5h–6h', '05:30'], ['6h–7h', '06:30'], ['7h–8h', '07:30'], ['après 8h', '08:30']];
const bedDT = (wakeDate, t) => (minOf(t) >= 720 ? addDays(wakeDate, -1) : wakeDate) + 'T' + t;

function sleepStart() {
  NIGHT = { k: 'night', bed: nowDT() }; setMeta(NIGHT);
  cur = today(); render(); toast('Bonne nuit. Au réveil, appuie sur « Je suis réveillé ».');
}
function sleepEnd() {
  const bed = NIGHT.bed, wake = nowDT(), m = Math.round((parseDT(wake) - parseDT(bed)) / 60000);
  if (m > 20 * 60) { sleepSheet(today(), { bed, wake, precise: false }, 'Ta nuit a commencé il y a plus de 20 h : vérifie les heures.'); return; }
  if (m < 20) { NIGHT = null; idb.del('meta', 'night').catch(fail); render(); toast('Moins de 20 min : nuit annulée.'); return; }
  const day = getDay(wake.slice(0, 10));
  day.sleep = Object.assign({ wakeups: null, q: null }, day.sleep && dur(day.sleep) == null ? day.sleep : {}, { bed, wake, precise: true });
  saveDay(day); NIGHT = null; idb.del('meta', 'night').catch(fail);
  cur = day.date; render(); wakeSheet(day.date);
}
function wakeSheet(d) {
  const day = getDay(d), s = day.sleep;
  sheet('Bonjour ! ' + fmtDur(dur(s)) + ' de sommeil',
    `<p class="s" style="margin:4px 0 0">Coucher ${esc(hm(s.bed))} · réveil ${esc(hm(s.wake))}</p>
     <label>Réveils pendant la nuit</label><div class="opts" data-g="wakeups">${[[0, 'Aucun'], [1, '1'], [2, '2 ou plus']].map(([v, l]) => `<button class="opt" data-v="${v}" aria-pressed="${s.wakeups === v}">${l}</button>`).join('')}</div>
     <label>Qualité ressentie</label><div class="opts" data-g="q">${[1, 2, 3, 4, 5].map(v => `<button class="opt" data-v="${v}" aria-pressed="${s.q === v}">${v}</button>`).join('')}</div>
     <p class="note">1 = très mauvaise, 5 = excellente.</p>
     <label>Ronflements signalés</label><div class="opts" data-g="ronfle">${[['oui', 'Oui'], ['non', 'Non'], ['nsp', 'Je ne sais pas']].map(([v, l]) => `<button class="opt" data-v="${v}" aria-pressed="${day.f.ronfle === v}">${l}</button>`).join('')}</div>`,
    () => { saveDay(day); return ''; }, null, 'Terminé');
  $('#shB').onclick = e => {
    const b = e.target.closest('.opt'); if (!b) return; const g = b.parentElement.dataset.g;
    const v = g === 'ronfle' ? b.dataset.v : +b.dataset.v;
    if (g === 'ronfle') day.f.ronfle = day.f.ronfle === v ? '' : v; else s[g] = s[g] === v ? null : v;
    b.parentElement.querySelectorAll('.opt').forEach(x => x.setAttribute('aria-pressed', x === b && (g === 'ronfle' ? day.f.ronfle === v : s[g] === v)));
    saveDay(day);
  };
}
function sleepSheet(d, preset, msg) {
  const day = getDay(d), s = preset || day.sleep || {};
  let precise = s.precise !== false && !!s.bed, wk = s.wakeups ?? null, q = s.q ?? null;
  const fromNight = !!preset;
  sheet('Nuit du ' + dShort(addDays(d, -1)) + ' au ' + dShort(d),
    `${msg ? `<p class="err" style="margin:0 0 6px">${esc(msg)}</p>` : ''}<p class="s" style="margin:4px 0 0">Si tu ne sais plus l'heure exacte, choisis une plage : son milieu sert au calcul.</p>
     <label>Coucher</label><div class="chips" data-r="b">${BED_RANGES.map(([l, t]) => `<button class="chip" data-t="${t}">${l}</button>`).join('')}</div>
     <input type="time" id="sb" value="${esc(hm(s.bed))}" style="margin-top:8px" aria-label="Heure de coucher">
     <label>Réveil</label><div class="chips" data-r="w">${WAKE_RANGES.map(([l, t]) => `<button class="chip" data-t="${t}">${l}</button>`).join('')}</div>
     <input type="time" id="sw" value="${esc(hm(s.wake))}" style="margin-top:8px" aria-label="Heure de réveil">
     <label class="line" style="margin-top:12px"><input type="checkbox" id="sp"${precise ? ' checked' : ''}>Heures précises</label>
     <div class="calc" id="sd"></div>
     <label>Réveils pendant la nuit</label><div class="opts" data-g="wk">${[[0, 'Aucun'], [1, '1'], [2, '2 ou plus']].map(([v, l]) => `<button class="opt" data-v="${v}" aria-pressed="${wk === v}">${l}</button>`).join('')}</div>
     <label>Qualité ressentie (1 à 5)</label><div class="opts" data-g="q">${[1, 2, 3, 4, 5].map(v => `<button class="opt" data-v="${v}" aria-pressed="${q === v}">${v}</button>`).join('')}</div>`,
    () => {
      const b = $('#sb').value, w = $('#sw').value;
      if (!b || !w) return "Indique l'heure de coucher et de réveil (ou choisis une plage).";
      const sl = { bed: bedDT(d, b), wake: d + 'T' + w, precise: $('#sp').checked, wakeups: wk, q };
      const m = dur(sl);
      if (m < 60 || m > 16 * 60) return 'Durée calculée : ' + fmtDur(m) + '. Vérifie les heures (entre 1 h et 16 h).';
      day.sleep = sl; saveDay(day);
      if (fromNight) { NIGHT = null; idb.del('meta', 'night').catch(fail); }
      return '';
    },
    day.sleep ? () => { day.sleep = null; saveDay(day); } : null);
  const upd = () => {
    const b = $('#sb').value, w = $('#sw').value;
    if (!b || !w) { $('#sd').textContent = 'Durée : choisis les deux heures.'; return; }
    const m = dur({ bed: bedDT(d, b), wake: d + 'T' + w });
    $('#sd').innerHTML = `Couché ${minOf(b) >= 720 ? 'la veille' : 'le jour même'} à ${esc(b)} · durée <b>${esc(fmtDur(m))}</b>`;
  };
  upd();
  $('#shB').onclick = e => {
    const c = e.target.closest('.chip');
    if (c) { const t = c.parentElement.dataset.r === 'b' ? '#sb' : '#sw'; $(t).value = c.dataset.t; $('#sp').checked = false;
      c.parentElement.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c)); upd(); return; }
    const o = e.target.closest('.opt'); if (!o) return; const g = o.parentElement.dataset.g, v = +o.dataset.v;
    if (g === 'wk') wk = wk === v ? null : v; else q = q === v ? null : v;
    o.parentElement.querySelectorAll('.opt').forEach(x => x.setAttribute('aria-pressed', x === o && (g === 'wk' ? wk === v : q === v)));
  };
  ['#sb', '#sw'].forEach(id => $(id).addEventListener('input', () => { $('#sp').checked = true; upd(); }));
}

/* ---------- views: Aujourd'hui ---------- */
const opt = (path, v, label, curV, cls) => `<button class="opt${cls ? ' ' + cls : ''}" data-a="set" data-p="${path}" data-v='${JSON.stringify(v)}' aria-pressed="${curV === v}">${label}</button>`;
function vJour() {
  const d = cur, day = getDay(d), isT = d === today(), c = completion(d);
  let h = `<div class="dbar"><button class="ib" data-a="day" data-v="-1" aria-label="Jour précédent">‹</button><b>${isT ? "Aujourd'hui · " : ''}${esc(dLong(d))}</b><button class="ib" data-a="day" data-v="1" aria-label="Jour suivant"${isT ? ' disabled' : ''}>›</button></div>
   <div class="meter"><span>Journée remplie</span><div class="bar"><i style="width:${c.n / c.t * 100}%"></i></div><b>${c.n}/${c.t}</b></div>`;
  // reminders
  if (isT) {
    const t = today(), mon = monday(t);
    if (dow(t) === 0 && !hasMeasureBetween(mon, t)) h += remindMeasure(t, "C'est dimanche : mesure de la semaine", 'À jeun, après les toilettes. Tour de taille mesuré au nombril, sans serrer.');
    else if (dow(t) >= 1 && dow(t) <= 3 && !hasMeasureBetween(addDays(mon, -7), addDays(mon, -1))) h += remindMeasure(addDays(mon, -1), 'Mesure de dimanche oubliée', 'Elle sera enregistrée à la date de dimanche dernier.');
  }
  // sleep hero (today only)
  if (isT) h += hero();
  // night card
  const s = day.sleep, m = dur(s);
  h += `<section><h2>Nuit</h2><div class="card">${m != null ? `<div class="ns"><div><div class="dur">${fmtDur(m)}</div><div class="s">Coucher ${esc(hm(s.bed))} · réveil ${esc(hm(s.wake))}</div>
     <div class="tags"><span class="tag ${s.precise ? '' : 'a'}">${s.precise ? 'Précise' : 'Approximative'}</span>${s.wakeups != null ? `<span class="tag ${s.wakeups ? 'w' : ''}">${['Aucun réveil', '1 réveil', '2 réveils ou +'][s.wakeups]}</span>` : ''}${s.q ? `<span class="tag">Qualité ${s.q}/5</span>` : ''}</div></div>
     <button class="btn g sm" data-a="sleep-edit">Modifier</button></div>`
    : `<p class="s" style="margin:0 0 8px">Pas encore de nuit enregistrée pour ce jour (la nuit qui se termine le ${esc(dShort(d))}).</p><button class="btn s w" data-a="sleep-edit">${isT ? "J'ai oublié d'appuyer : saisir ma nuit" : 'Saisir la nuit'}</button>`}</div></section>`;
  // meals
  h += `<section><h2>Repas</h2>${['midi', 'soir'].map(k => meal(k, day)).join('')}</section>`;
  // journée
  const sp = day.sport, we = isWeekend(d);
  h += `<section><h2>Journée</h2><div class="card">
    <div class="q"><span>Fruits</span><div class="opts">${opt('fruits', 0, '0', day.fruits, 'no')}${opt('fruits', 1, '1', day.fruits)}${opt('fruits', 2, '2 ou +', day.fruits)}</div></div>
    ${we && sp.done !== true ? `<div class="qs"><div class="rest"><span>Week-end : jour de repos, pas de séance prévue.</span><button class="btn g sm" data-a="set" data-p="sport.done" data-v="true">J'ai fait du sport</button></div></div>`
    : `<div class="q"><span>Séance de sport</span><div class="opts">${opt('sport.done', true, 'Faite', sp.done)}${opt('sport.done', false, 'Pas faite', sp.done, 'no')}</div></div>
      ${sp.done ? `<div class="q"><span>Type</span><div class="opts">${opt('sport.type', 'cardio', 'Cardio', sp.type)}${opt('sport.type', 'muscu', 'Muscu', sp.type)}${opt('sport.type', 'mixte', 'Mixte', sp.type)}</div></div>
      <div class="qs"><span>Durée</span><div class="chips">${[20, 30, 45, 60, 90].map(v => `<button class="chip" data-a="set" data-p="sport.min" data-v="${v}" aria-pressed="${sp.min === v}">${v} min</button>`).join('')}</div>
      <div class="inl" style="margin-top:8px"><input type="number" inputmode="numeric" min="1" max="400" data-num="sport.min" value="${sp.min ?? ''}" placeholder="Autre" aria-label="Durée en minutes"><span class="unit">minutes</span></div></div>
      <div class="q"><span>Moment</span><div class="opts">${[['matin', 'Matin'], ['midi', 'Midi'], ['aprem', 'Après-midi'], ['soir', 'Soir']].map(([v, l]) => opt('f.sm', v, l, day.f.sm)).join('')}</div></div>` : ''}`}
  </div></section>`;
  // factors
  const f = day.f, nf = ['cafe', 'diner', 'sm', 'stress', 'ronfle', 'pas'].filter(k => f[k] != null && f[k] !== '').length;
  h += `<details class="card" data-det="facteurs"${openDetails.has('facteurs') ? ' open' : ''} style="margin-top:22px"><summary>Facteurs du sommeil<small>optionnel · ${nf}/6</small></summary>
    <div class="qs" style="border:0"><span>Dernier café ou thé</span><div class="inl"><input type="time" data-time="f.cafe" value="${f.cafe && f.cafe !== 'aucun' ? esc(f.cafe) : ''}" aria-label="Heure du dernier café ou thé"><button class="chip" data-a="set" data-p="f.cafe" data-v='"aucun"' aria-pressed="${f.cafe === 'aucun'}">Aucun</button></div></div>
    <div class="qs"><span>Heure du dîner</span><div class="inl"><input type="time" data-time="f.diner" value="${esc(f.diner)}" aria-label="Heure du dîner"></div></div>
    <div class="qs"><span>Moment de la séance</span><div class="opts">${[['matin', 'Matin'], ['midi', 'Midi'], ['aprem', 'Après-midi'], ['soir', 'Soir']].map(([v, l]) => opt('f.sm', v, l, f.sm)).join('')}</div></div>
    <div class="qs"><span>Stress du jour (1 à 5)</span><div class="opts">${[1, 2, 3, 4, 5].map(v => opt('f.stress', v, String(v), f.stress)).join('')}</div></div>
    <div class="qs"><span>Ronflements signalés</span><div class="opts">${opt('f.ronfle', 'oui', 'Oui', f.ronfle)}${opt('f.ronfle', 'non', 'Non', f.ronfle)}${opt('f.ronfle', 'nsp', 'Je ne sais pas', f.ronfle)}</div></div>
    <div class="qs"><span>Pas du jour (app Santé)</span><div class="inl"><input type="number" inputmode="numeric" min="0" max="100000" data-num="f.pas" value="${f.pas ?? ''}" placeholder="Ex. 8500" aria-label="Nombre de pas"><span class="unit">pas</span></div></div>
  </details>`;
  // measure of this day
  const me = day.mesure || {};
  h += `<details class="card" data-det="mesure"${openDetails.has('mesure') || me.poids != null || me.taille != null ? ' open' : ''}><summary>Mesure<small>${me.poids != null || me.taille != null ? 'faite' : 'le dimanche'}</small></summary>${measureInputs(d, me)}</details>`;
  // export reminder
  if (DAYS.size && (!LASTEXP || -diffDays(LASTEXP) > 14)) h += `<p class="slim">Pas d'export depuis ${LASTEXP ? -diffDays(LASTEXP) + ' jours' : 'le début'}.<button class="lnk" data-a="go" data-v="reglages">Sauvegarder</button></p>`;
  return h;
}
const diffDays = s => Math.round((pd(s) - pd(today())) / 864e5);
function measureInputs(d, me) {
  return `<div class="g2"><div><label for="mp-${d}">Poids</label><div class="inl"><input type="text" inputmode="decimal" id="mp-${d}" data-mes="poids" data-d="${d}" value="${me.poids != null ? String(me.poids).replace('.', ',') : ''}" placeholder="0,0"><span class="unit">kg</span></div></div>
   <div><label for="mt-${d}">Tour de taille</label><div class="inl"><input type="text" inputmode="decimal" id="mt-${d}" data-mes="taille" data-d="${d}" value="${me.taille != null ? String(me.taille).replace('.', ',') : ''}" placeholder="0,0"><span class="unit">cm</span></div></div></div>`;
}
const remindMeasure = (d, title, sub) => `<div class="remind"><b>${esc(title)}</b><span class="s" style="color:var(--ink)">${esc(sub)}</span>${measureInputs(d, getDay(d).mesure || {})}</div>`;
function hero() {
  let h = '<div class="hero">';
  if (NIGHT) {
    const m = Math.round((Date.now() - parseDT(NIGHT.bed)) / 60000);
    h += `<button class="big wake" data-a="wake">${ICON_SUN}Je suis réveillé</button>
      <div class="sub">Couché à ${esc(hm(NIGHT.bed))}${NIGHT.bed.slice(0, 10) !== today() ? ' hier' : ''} · ${fmtDur(m)} · <button class="lnk" data-a="sleep-cancel">annuler</button></div>`;
    if (m > 16 * 60) h += `<div class="warn">Nuit commencée il y a plus de 16 h. Tu as sans doute oublié d'appuyer au réveil.<div class="acts"><button class="btn g sm" style="color:#fff;border-color:rgba(255,255,255,.4)" data-a="night-fix">Saisir l'heure de réveil</button></div></div>`;
  } else {
    h += `<button class="big sleep" data-a="sleep">${ICON_MOON}Je vais dormir</button><div class="sub">Enregistre l'heure actuelle. Au réveil, un seul appui calcule la durée.</div>`;
  }
  // last 7 nights timeline 20:00 → 12:00
  const rows = [...Array(7)].map((_, i) => addDays(today(), i - 6));
  const pos = dt => { let m = minOf(hm(dt)); if (m < 720) m += 1440; return Math.max(0, Math.min(100, (m - 1200) / 960 * 100)); };
  if (rows.some(d => dur(getDay(d).sleep) != null)) {
    h += `<div class="nights" aria-label="Tes 7 dernières nuits">${rows.map(d => { const s = getDay(d).sleep, m = dur(s);
      return `<div class="row"><span class="d">${esc(dWd(d))}</span><div class="tr">${m != null ? `<i class="${s.precise ? '' : 'ap'}" style="left:${pos(s.bed)}%;width:${Math.max(2, pos(s.wake) - pos(s.bed))}%"></i>` : ''}</div><span class="v">${m != null ? fmtDur(m).replace(' ', '') : '—'}</span></div>`; }).join('')}
      <div class="ax"><span></span><span><span>20h</span><span>0h</span><span>4h</span><span>8h</span><span>12h</span></span><span></span></div></div>`;
  }
  return h + '</div>';
}
function meal(k, day) {
  const m = day.meals[k], p = 'meals.' + k + '.';
  return `<div class="card"><h3>${k === 'midi' ? 'Midi' : 'Soir'}</h3>
    <div class="q"><span>Légumes</span><div class="opts">${opt(p + 'leg', true, 'Oui', m.leg)}${opt(p + 'leg', false, 'Non', m.leg, 'no')}</div></div>
    <div class="q"><span>Protéines</span><div class="opts">${opt(p + 'prot', true, 'Oui', m.prot)}${opt(p + 'prot', false, 'Non', m.prot, 'no')}</div></div>
    <div class="q"><span>Féculents</span><div class="opts">${opt(p + 'fec', 'petite', 'Petite', m.fec)}${opt(p + 'fec', 'normale', 'Normale', m.fec)}${opt(p + 'fec', 'grosse', 'Grosse', m.fec)}</div></div>
    <details data-det="note-${k}"${m.note || openDetails.has('note-' + k) ? ' open' : ''} style="margin-top:6px"><summary class="lnk" style="list-style:none">${m.note ? 'Note' : '+ Ajouter une note'}</summary>
    <textarea data-note="${k}" placeholder="Ex. attiéké poisson braisé, ou un avis copié d'ailleurs" aria-label="Note du repas ${k}">${esc(m.note)}</textarea></details></div>`;
}

/* ---------- views: Historique ---------- */
function vHisto() {
  const t = today();
  const first = DAYS.size ? [...DAYS.keys()].sort()[0] : t;
  const list = []; for (let d = t, i = 0; d >= first && i < histN; d = addDays(d, -1), i++) list.push(d);
  let h = `<div class="card" style="display:flex;gap:10px;align-items:end"><div style="flex:1"><label for="goto" style="margin-top:0">Aller à une date</label><input type="date" id="goto" max="${t}"></div><button class="btn" data-a="goto">Ouvrir</button></div>`;
  if (!DAYS.size) return h + '<p class="empty">Rien pour l\'instant. Remplis ta première journée dans « Aujourd\'hui ».</p>';
  let mo = '';
  list.forEach(d => {
    const day = DAYS.get(d), c = completion(d), m = day ? dur(day.sleep) : null;
    if (d.slice(0, 7) !== mo) { mo = d.slice(0, 7); h += `<div class="mh">${esc(monthName(mo))}</div>`; }
    const ml = day ? ['midi', 'soir'] : [], leg = ml.filter(k => day.meals[k].leg === true).length, prot = ml.filter(k => day.meals[k].prot === true).length;
    const spt = isWeekend(d) ? (day && day.sport.done ? 'sport (bonus)' : 'repos') : day && day.sport.done === true ? 'sport ✓' : day && day.sport.done === false ? 'pas de sport' : 'sport ?';
    const col = c.n >= c.t ? 'var(--night)' : c.n ? 'var(--sun)' : 'var(--ln)';
    h += `<button class="hr" data-a="open" data-d="${d}"><b><span class="ring" style="background:${col}"></span>${esc(dLong(d))}</b>
      <span class="s">${day ? `Légumes ${leg}/2 · Protéines ${prot}/2 · ${spt}${day.mesure && day.mesure.poids != null ? ' · ' + fnum(day.mesure.poids) + ' kg' : ''}` : 'Rien de saisi'}</span>
      <span class="r"><b>${m != null ? fmtDur(m) : '—'}</b><div class="s">${m != null ? (day.sleep.precise ? 'précise' : 'approx.') : ''} · ${c.n}/${c.t}</div></span></button>`;
  });
  if (list.length >= histN && list[list.length - 1] > first) h += `<div class="acts" style="justify-content:center"><button class="btn g" data-a="more">Voir plus</button></div>`;
  return h;
}

/* ---------- views: Stats ---------- */
function sleepStats(n) {
  const from = addDays(today(), -(n - 1)), L = nights().filter(x => x.date >= from);
  const ds = L.map(x => dur(x.sleep));
  const circ = arr => { const a = arr.map(t => { let m = minOf(t); if (m < 720) m += 1440; return m; }); return a.length ? fromMin(avg(a)) : '—'; };
  const circW = arr => arr.length ? fromMin(avg(arr.map(minOf))) : '—';
  return { n: L.length, avg: avg(ds), bed: circ(L.map(x => hm(x.sleep.bed))), wake: circW(L.map(x => hm(x.sleep.wake))),
    wk: L.filter(x => x.sleep.wakeups > 0).length, wkKnown: L.filter(x => x.sleep.wakeups != null).length, approx: L.filter(x => !x.sleep.precise).length };
}
function vStats() {
  const s7 = sleepStats(7), s30 = sleepStats(30), goalS = SET.sommeil ? SET.sommeil * 60 : null;
  // meals 30 days
  const from30 = addDays(today(), -29), D30 = [...DAYS.values()].filter(x => x.date >= from30);
  const meals = D30.flatMap(x => [x.meals.midi, x.meals.soir]);
  const pct = k => { const L = meals.filter(m => m[k] != null); return L.length ? { p: Math.round(L.filter(m => m[k] === true).length / L.length * 100), n: L.length } : null; };
  const leg = pct('leg'), prot = pct('prot');
  const fecL = meals.filter(m => m.fec), fec = ['petite', 'normale', 'grosse'].map(k => fecL.filter(m => m.fec === k).length);
  // sport weeks
  const wk = [...Array(4)].map((_, i) => { const mon = addDays(monday(today()), -7 * (3 - i)); let done = 0, bonus = 0, planned = 0;
    for (let j = 0; j < 7; j++) { const d = addDays(mon, j); if (d > today()) break; const day = DAYS.get(d);
      if (j < 5) { planned++; if (day && day.sport.done) done++; } else if (day && day.sport.done) bonus++; }
    return { mon, done, bonus, planned }; });
  const thisW = wk[3];
  const M = measures(), lastP = [...M].reverse().find(x => x.mesure.poids != null), lastT = [...M].reverse().find(x => x.mesure.taille != null);
  const firstP = M.find(x => x.mesure.poids != null), firstT = M.find(x => x.mesure.taille != null);
  const chg = (a, b) => a && b && a !== b ? (b - a > 0 ? '+' : '−') + fnum(Math.abs(b - a)) : '';
  let h = `<section style="margin-top:12px"><h2>Sommeil</h2><div class="card"><div class="kpis">
    <div><span class="lab">Moyenne 7 nuits</span><strong>${fmtDur(s7.avg)}</strong><span class="s">${s7.n} nuit${s7.n > 1 ? 's' : ''}</span></div>
    <div><span class="lab">Moyenne 30 nuits</span><strong>${fmtDur(s30.avg)}</strong><span class="s">${s30.n} nuit${s30.n > 1 ? 's' : ''}${s30.approx ? ' · ' + s30.approx + ' approx.' : ''}</span></div>
    <div><span class="lab">Coucher moyen</span><strong>${s30.bed}</strong><span class="s">7 j : ${s7.bed}</span></div>
    <div><span class="lab">Réveil moyen</span><strong>${s30.wake}</strong><span class="s">7 j : ${s7.wake}</span></div>
    <div><span class="lab">Nuits avec réveils</span><strong>${s30.wk}<small> / ${s30.wkKnown}</small></strong><span class="s">7 j : ${s7.wk} / ${s7.wkKnown}</span></div>
    ${goalS ? `<div><span class="lab">Objectif</span><strong>${fmtDur(goalS)}</strong><span class="s">${s7.avg != null ? (s7.avg >= goalS ? 'atteint sur 7 j' : 'manque ' + fmtDiff(goalS - s7.avg) + ' / nuit') : ''}</span></div>` : ''}
  </div><div class="fig" data-chart="sleep"><svg role="img" aria-label="Durée du sommeil des 30 dernières nuits"></svg></div>
  <div class="leg"><span><i style="background:var(--night)"></i>précise</span><span><i style="background:var(--night);opacity:.4"></i>approximative</span>${goalS ? '<span><i style="background:var(--sun);height:3px;vertical-align:3px"></i>objectif</span>' : ''}</div></div></section>`;
  h += `<section><h2>Repas · 30 jours</h2><div class="card">
    <div class="hb"><span>Avec légumes</span><div class="bar"><i style="width:${leg ? leg.p : 0}%"></i></div><span class="num">${leg ? leg.p + ' %' : '—'}</span></div>
    <div class="hb"><span>Avec protéines</span><div class="bar"><i style="width:${prot ? prot.p : 0}%"></i></div><span class="num">${prot ? prot.p + ' %' : '—'}</span></div>
    ${fecL.length ? `<p class="s" style="margin:8px 0 0">Féculents : ${fec[0]} petite${fec[0] > 1 ? 's' : ''}, ${fec[1]} normale${fec[1] > 1 ? 's' : ''}, ${fec[2]} grosse${fec[2] > 1 ? 's' : ''} portion${fec[2] > 1 ? 's' : ''} (sur ${fecL.length} repas).</p>` : ''}
    ${leg ? `<p class="note">Calculé sur ${leg.n} repas renseignés.</p>` : ''}</div></section>`;
  h += `<section><h2>Sport</h2><div class="card"><div class="kpis"><div><span class="lab">Cette semaine</span><strong>${thisW.done}<small> / 5 séances</small></strong><span class="s">${thisW.planned < 5 ? thisW.planned + ' prévue' + (thisW.planned > 1 ? 's' : '') + " jusqu'ici" : ''}${thisW.bonus ? ' · +' + thisW.bonus + ' le week-end' : ''}</span></div></div>
    <div class="wk">${wk.map(w => `<div><b>${w.done}/5</b>sem. du ${esc(dShort(w.mon))}${w.bonus ? '<br>+' + w.bonus + ' bonus' : ''}</div>`).join('')}</div></div></section>`;
  h += `<section><h2>Mesures</h2><div class="card"><div class="kpis">
    <div><span class="lab">Poids</span><strong>${lastP ? fnum(lastP.mesure.poids) + '<small> kg</small>' : '—'}</strong><span class="s">${chg(firstP && firstP.mesure.poids, lastP && lastP.mesure.poids) ? chg(firstP.mesure.poids, lastP.mesure.poids) + ' kg depuis le ' + esc(dShort(firstP.date)) : ''}${SET.poids && lastP ? ' · cible ' + fnum(SET.poids) : ''}</span></div>
    <div><span class="lab">Tour de taille</span><strong>${lastT ? fnum(lastT.mesure.taille) + '<small> cm</small>' : '—'}</strong><span class="s">${chg(firstT && firstT.mesure.taille, lastT && lastT.mesure.taille) ? chg(firstT.mesure.taille, lastT.mesure.taille) + ' cm depuis le ' + esc(dShort(firstT.date)) : ''}${SET.taille && lastT ? ' · cible ' + fnum(SET.taille) : ''}</span></div></div>
    <h3 style="margin-top:14px">Tour de taille</h3><div class="fig" data-chart="taille"><svg role="img" aria-label="Évolution du tour de taille"></svg></div>
    <h3 style="margin-top:10px">Poids</h3><div class="fig" data-chart="poids"><svg role="img" aria-label="Évolution du poids"></svg></div></div></section>`;
  h += `<section><h2>Ce qui joue sur ton sommeil</h2><div class="card">${analyses()}</div></section>`;
  h += `<section><h2>Photos de progression</h2><div class="card">${photosBlock()}</div></section>`;
  return h;
}
function analyses() {
  const N = nights();
  if (N.length < 14) return `<p class="s" style="margin:0">Les analyses apparaissent à partir de 14 nuits enregistrées (${N.length} pour l'instant). Remplis aussi les « Facteurs du sommeil » de la veille.</p>`;
  const rows = N.map(x => { const prev = DAYS.get(addDays(x.date, -1)); return { m: dur(x.sleep), wk: x.sleep.wakeups, f: prev ? prev.f : {}, sp: prev ? prev.sport : {} }; });
  const tests = [
    { fn: r => !r.f.cafe ? undefined : r.f.cafe === 'aucun' ? false : r.f.cafe > '14:00', yes: 'quand tu prends un café ou un thé après 14h', no: 'quand tu évites le café et le thé après 14h', t: 'Café ou thé après 14h' },
    { fn: r => r.f.diner ? r.f.diner > '21:00' : undefined, yes: 'quand tu dînes après 21h', no: 'quand tu dînes avant 21h', t: 'Dîner après 21h' },
    { fn: r => r.sp.done === false ? false : r.sp.done === true && r.f.sm ? r.f.sm === 'soir' : undefined, yes: "les soirs où tu t'entraînes le soir", no: "quand tu ne t'entraînes pas le soir", t: 'Séance le soir' },
    { fn: r => r.f.stress ? r.f.stress >= 4 : undefined, yes: 'après une journée de stress élevé (4-5)', no: 'après une journée de stress plus bas (1-3)', t: 'Stress élevé' },
  ];
  return '<p class="s" style="margin:0 0 6px">Chaque nuit est comparée aux habitudes de la veille. Ce sont des tendances, pas des preuves.</p>' + tests.map(T => {
    const A = rows.filter(r => T.fn(r) === true), B = rows.filter(r => T.fn(r) === false);
    if (A.length < 5 || B.length < 5) return `<div class="an"><b>${T.t}</b><div class="s">Pas encore assez de nuits : ${A.length} « oui » et ${B.length} « non », il en faut au moins 5 de chaque.</div></div>`;
    const a = avg(A.map(r => r.m)), b = avg(B.map(r => r.m)), d = b - a;
    const s = Math.abs(d) < 10 ? `Pas de différence nette de durée (moins de 10 min) entre ${T.yes.replace(/^quand |^les soirs où |^après /, '')} et le reste (sur ${A.length + B.length} nuits).`
      : `Tu dors en moyenne ${fmtDiff(d)} de plus ${d > 0 ? T.no : T.yes} (sur ${A.length + B.length} nuits).`;
    const wa = A.filter(r => r.wk != null), wb = B.filter(r => r.wk != null);
    const wtxt = wa.length >= 5 && wb.length >= 5 ? `Réveils nocturnes : ${Math.round(wa.filter(r => r.wk > 0).length / wa.length * 100)} % des nuits avec, contre ${Math.round(wb.filter(r => r.wk > 0).length / wb.length * 100)} % sans.` : '';
    return `<div class="an"><b>${esc(s)}</b><div class="s">${T.t} : ${fmtDur(a)} en moyenne (${A.length} nuits) · sinon ${fmtDur(b)} (${B.length} nuits). ${esc(wtxt)}</div></div>`;
  }).join('');
}

/* ---------- charts (SVG à la main) ---------- */
const CH = {
  sleep(svg) {
    const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
    const days = [...Array(30)].map((_, i) => addDays(today(), i - 29)), vals = days.map(d => { const x = DAYS.get(d); return x ? { m: dur(x.sleep), p: x.sleep && x.sleep.precise } : { m: null }; });
    const goal = SET.sommeil ? SET.sommeil * 60 : null, mx = Math.max(540, goal || 0, ...vals.map(v => v.m || 0)), L = 34, B = 22, T = 8, ch = H - B - T, bw = (W - L) / 30;
    let h = '';
    [0, 180, 360, 540].filter(v => v <= mx).forEach(v => { const y = T + ch - v / mx * ch; h += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--ln)"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${v / 60}h</text>`; });
    vals.forEach((v, i) => { if (v.m == null) return; const bh = v.m / mx * ch; h += `<rect x="${L + i * bw + bw * .15}" y="${T + ch - bh}" width="${bw * .7}" height="${bh}" rx="2" fill="var(--night)" opacity="${v.p ? 1 : .4}"><title>${esc(dShort(days[i]))} : ${fmtDur(v.m)}</title></rect>`; });
    if (goal) { const y = T + ch - goal / mx * ch; h += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="var(--sun)" stroke-width="2.5" stroke-dasharray="6 4"/>`; }
    h += `<text x="${L}" y="${H - 4}">${esc(dShort(days[0]))}</text><text x="${W}" y="${H - 4}" text-anchor="end">aujourd'hui</text>`;
    if (!vals.some(v => v.m != null)) h += `<text x="${(W + L) / 2}" y="${H / 2}" text-anchor="middle">Aucune nuit sur les 30 derniers jours</text>`;
    svg.innerHTML = h;
  },
  poids(svg) { line(svg, 'poids', SET.poids, 'kg'); },
  taille(svg) { line(svg, 'taille', SET.taille, 'cm'); },
};
function line(svg, k, target, unit) {
  const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
  const P = measures().filter(x => x.mesure[k] != null).map(x => ({ d: x.date, v: x.mesure[k] }));
  if (P.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">${P.length ? 'Une mesure : la courbe apparaît à la 2ᵉ' : 'Aucune mesure pour l’instant'}</text>`; return; }
  const vs = P.map(p => p.v).concat(target ? [target] : []), lo = Math.floor(Math.min(...vs) - 1), hi = Math.ceil(Math.max(...vs) + 1);
  const L = 40, R = 10, T = 12, B = 22, t0 = pd(P[0].d).getTime(), t1 = pd(P[P.length - 1].d).getTime();
  const X = d => L + (pd(d).getTime() - t0) / (t1 - t0 || 1) * (W - L - R), Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  let h = '';
  [lo, (lo + hi) / 2, hi].forEach(v => { h += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--ln)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${fnum(v)}</text>`; });
  if (target) h += `<line x1="${L}" x2="${W - R}" y1="${Y(target)}" y2="${Y(target)}" stroke="var(--sun)" stroke-width="2.5" stroke-dasharray="6 4"/><text x="${W - R}" y="${Y(target) - 6}" text-anchor="end" style="fill:var(--ink);font-weight:700">cible ${fnum(target)} ${unit}</text>`;
  const path = P.map((p, i) => (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join(' ');
  h += `<path d="${path}" fill="none" stroke="var(--night)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  P.forEach((p, i) => { h += `<circle cx="${X(p.d)}" cy="${Y(p.v)}" r="${i === P.length - 1 ? 5.5 : 3.5}" fill="var(--night)" stroke="var(--card)" stroke-width="2"><title>${esc(dShort(p.d))} : ${fnum(p.v)} ${unit}</title></circle>`; });
  const lp = P[P.length - 1]; h += `<text x="${Math.min(X(lp.d), W - R)}" y="${Y(lp.v) - 10}" text-anchor="end" style="fill:var(--ink);font-weight:700">${fnum(lp.v)}</text>`;
  h += `<text x="${L}" y="${H - 4}">${esc(dShort(P[0].d))}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${esc(dShort(lp.d))}</text>`;
  svg.innerHTML = h;
}
const ro = new ResizeObserver(es => es.forEach(e => { const f = e.target, fn = CH[f.dataset.chart]; if (fn) fn(f.querySelector('svg')); }));

/* ---------- photos ---------- */
const urls = new Map();
const purl = p => { if (!urls.has(p.month)) urls.set(p.month, URL.createObjectURL(p.blob)); return urls.get(p.month); };
function photosBlock() {
  const P = [...PHOTOS].sort((a, b) => a.month.localeCompare(b.month)), thisM = today().slice(0, 7), has = P.some(p => p.month === thisM);
  let h = `<p class="s" style="margin:0">Une photo de profil par mois, toujours dans les mêmes conditions (même endroit, même heure, de profil). Elles restent uniquement sur cet iPhone.</p>
    <div class="acts"><label class="btn${has ? ' g' : ''}" style="margin:0;${has ? 'color:var(--ink)' : 'color:#fff'}">${has ? 'Remplacer' : 'Ajouter'} la photo de ${esc(monthName(thisM).split(' ')[0])}<input type="file" accept="image/*" id="phin" hidden></label></div>`;
  if (!P.length) return h;
  h += `<div class="ph">${P.map(p => `<button data-a="ph" data-m="${p.month}" aria-label="Photo de ${esc(monthName(p.month))}"><img src="${purl(p)}" alt=""><span>${esc(monthName(p.month))}</span></button>`).join('')}</div>`;
  if (P.length >= 2) {
    if (!P.some(p => p.month === cmpA)) cmpA = P[0].month; if (!P.some(p => p.month === cmpB)) cmpB = P[P.length - 1].month;
    const sel = (id, v) => `<select id="${id}">${P.map(p => `<option value="${p.month}"${p.month === v ? ' selected' : ''}>${esc(monthName(p.month))}</option>`).join('')}</select>`;
    const pa = P.find(p => p.month === cmpA), pb = P.find(p => p.month === cmpB);
    h += `<h3 style="margin-top:16px">Comparer</h3><div class="g2">${sel('cmpA', cmpA)}${sel('cmpB', cmpB)}</div>
      <div class="cmp"><figure><img src="${purl(pa)}" alt="Photo de ${esc(monthName(pa.month))}"><figcaption>${esc(monthName(pa.month))}</figcaption></figure><figure><img src="${purl(pb)}" alt="Photo de ${esc(monthName(pb.month))}"><figcaption>${esc(monthName(pb.month))}</figcaption></figure></div>`;
  }
  return h;
}
function resizeImage(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { const s = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas');
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u); c.toBlob(b => b ? res(b) : rej(new Error('blob')), 'image/jpeg', .82); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('image')); };
    im.src = u;
  });
}
function photoSheet(month) {
  const p = PHOTOS.find(x => x.month === month); if (!p) return;
  sheet(monthName(month), `<img src="${purl(p)}" alt="" style="width:100%;border-radius:14px;display:block"><p class="s">Ajoutée le ${esc(dShort(p.date))}.</p>`, null,
    async () => { await idb.del('photos', month).catch(fail); PHOTOS = PHOTOS.filter(x => x.month !== month); URL.revokeObjectURL(urls.get(month)); urls.delete(month); });
}

/* ---------- views: Réglages ---------- */
function vReglages() {
  const age = LASTEXP ? -diffDays(LASTEXP) : null;
  return `<section style="margin-top:12px"><h2>Objectifs</h2><div class="card">
    <div class="g2"><div><label for="gp">Poids cible (kg)</label><input type="text" inputmode="decimal" id="gp" data-goal="poids" value="${SET.poids != null ? String(SET.poids).replace('.', ',') : ''}" placeholder="Facultatif"></div>
    <div><label for="gt">Tour de taille cible (cm)</label><input type="text" inputmode="decimal" id="gt" data-goal="taille" value="${SET.taille != null ? String(SET.taille).replace('.', ',') : ''}" placeholder="Facultatif"></div></div>
    <label for="gs">Durée de sommeil visée (heures)</label><input type="text" inputmode="decimal" id="gs" data-goal="sommeil" value="${SET.sommeil != null ? String(SET.sommeil).replace('.', ',') : ''}" placeholder="Ex. 7">
    <p class="note">Les objectifs apparaissent en pointillés sur les graphiques. Repère courant : tour de taille sous 94 cm chez l'homme, sous 80 cm chez la femme.</p></div></section>
  <section><h2>Sauvegarde</h2><div class="card">
    <p class="s" style="margin:0">Dernier export : <b style="color:var(--ink)">${age == null ? 'jamais' : age === 0 ? "aujourd'hui" : 'il y a ' + age + ' jour' + (age > 1 ? 's' : '')}</b>. Range les fichiers dans Fichiers › iCloud Drive, ou envoie le CSV à ton médecin.</p>
    <div class="acts"><button class="btn" data-a="csv">Exporter en CSV</button><button class="btn s" data-a="json">Exporter en JSON</button></div>
    <label class="line" style="margin-top:10px"><input type="checkbox" id="withph">Inclure les photos dans le JSON (fichier plus lourd)</label>
    <div class="acts"><label class="btn g" style="margin:0;color:var(--ink)">Importer un JSON<input type="file" id="imp" accept=".json,application/json" hidden></label></div>
    <p class="note">L'import remplace les jours qui existent déjà aux mêmes dates et ajoute les autres.</p></div></section>
  <section><h2>Installer sur l'iPhone</h2><div class="card"><p class="s" style="margin:0">Ouvre cette page dans Safari, touche Partager puis « Sur l'écran d'accueil ». Ouvre toujours l'app depuis son icône : c'est là que tes données sont rangées. Supprimer l'icône supprime les données, d'où l'intérêt des exports.</p></div></section>
  <section><h2>Données</h2><div class="card"><p class="s" style="margin:0">${DAYS.size} jour${DAYS.size > 1 ? 's' : ''} enregistré${DAYS.size > 1 ? 's' : ''}, ${PHOTOS.length} photo${PHOTOS.length > 1 ? 's' : ''}. Rien n'est envoyé sur Internet.</p>
    <div class="acts"><button class="btn d" data-a="wipe">Tout effacer</button></div></div></section>`;
}

/* ---------- export / import ---------- */
async function shareOrDownload(name, blob, type) {
  const file = new File([blob], name, { type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: name });
    else { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
    LASTEXP = today(); setMeta({ k: 'lastExport', d: LASTEXP }); return true;
  } catch (e) { if (e && e.name === 'AbortError') return false; toast('Export impossible : ' + (e && e.message || 'erreur')); return false; }
}
function csv() {
  const cols = ['date', 'coucher', 'reveil', 'duree_min', 'duree_h', 'precision', 'reveils_nocturnes', 'qualite_1_5', 'ronflements',
    'midi_legumes', 'midi_proteines', 'midi_feculents', 'midi_note', 'soir_legumes', 'soir_proteines', 'soir_feculents', 'soir_note',
    'fruits', 'sport_fait', 'sport_type', 'sport_min', 'sport_moment', 'dernier_cafe', 'heure_diner', 'stress_1_5', 'pas', 'poids_kg', 'tour_taille_cm'];
  const yn = v => v === true ? 'oui' : v === false ? 'non' : '';
  const q = v => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [...DAYS.values()].sort((a, b) => a.date.localeCompare(b.date)).map(d => { const s = d.sleep || {}, m = dur(s);
    return [d.date, s.bed ? s.bed.replace('T', ' ') : '', s.wake ? s.wake.replace('T', ' ') : '', m ?? '', m != null ? String(Math.round(m / 6) / 10).replace('.', ',') : '',
      s.bed ? (s.precise ? 'precise' : 'approximative') : '', s.wakeups == null ? '' : ['0', '1', '2+'][s.wakeups], s.q ?? '', { oui: 'oui', non: 'non', nsp: 'ne sait pas' }[d.f.ronfle] || '',
      yn(d.meals.midi.leg), yn(d.meals.midi.prot), d.meals.midi.fec || '', d.meals.midi.note, yn(d.meals.soir.leg), yn(d.meals.soir.prot), d.meals.soir.fec || '', d.meals.soir.note,
      d.fruits == null ? '' : ['0', '1', '2+'][d.fruits], isWeekend(d.date) && d.sport.done == null ? 'repos' : yn(d.sport.done), d.sport.type || '', d.sport.min ?? '', d.f.sm || '',
      d.f.cafe || '', d.f.diner || '', d.f.stress ?? '', d.f.pas ?? '', d.mesure && d.mesure.poids != null ? String(d.mesure.poids).replace('.', ',') : '', d.mesure && d.mesure.taille != null ? String(d.mesure.taille).replace('.', ',') : ''].map(q).join(';'); });
  return '\ufeff' + cols.join(';') + '\n' + rows.join('\n') + '\n';
}
const blobToData = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
async function exportJSON(withPh) {
  const o = { app: 'habitudes-sante', v: 1, exported: new Date().toISOString(), settings: { poids: SET.poids, taille: SET.taille, sommeil: SET.sommeil }, days: [...DAYS.values()].sort((a, b) => a.date.localeCompare(b.date)) };
  if (withPh) o.photos = await Promise.all(PHOTOS.map(async p => ({ month: p.month, date: p.date, data: await blobToData(p.blob) })));
  return shareOrDownload('habitudes-sante-' + today() + '.json', new Blob([JSON.stringify(o)], { type: 'application/json' }), 'application/json');
}
async function importJSON(text) {
  let o; try { o = JSON.parse(text); } catch (e) { return 'Fichier illisible.'; }
  if (!o || o.app !== 'habitudes-sante' || !Array.isArray(o.days)) return "Ce fichier n'est pas une sauvegarde de cette app.";
  let n = 0;
  for (const d of o.days) { if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue; const day = Object.assign(blankDay(d.date), d);
    day.meals = { midi: Object.assign(blankMeal(), d.meals && d.meals.midi), soir: Object.assign(blankMeal(), d.meals && d.meals.soir) };
    day.sport = Object.assign(blankDay('').sport, d.sport); day.f = Object.assign(blankDay('').f, d.f); DAYS.set(day.date, day); await idb.put('days', day); n++; }
  if (o.settings) { Object.assign(SET, { poids: o.settings.poids ?? null, taille: o.settings.taille ?? null, sommeil: o.settings.sommeil ?? 7 }); await idb.put('meta', SET); }
  let np = 0;
  if (Array.isArray(o.photos)) for (const p of o.photos) { if (!p || !/^\d{4}-\d{2}$/.test(p.month) || !/^data:image\//.test(p.data || '')) continue;
    const blob = await (await fetch(p.data)).blob(); const rec = { month: p.month, date: p.date || p.month + '-01', blob }; await idb.put('photos', rec);
    PHOTOS = PHOTOS.filter(x => x.month !== p.month).concat(rec); if (urls.has(p.month)) { URL.revokeObjectURL(urls.get(p.month)); urls.delete(p.month); } np++; }
  toast(n + ' jour' + (n > 1 ? 's' : '') + ' importé' + (n > 1 ? 's' : '') + (np ? ', ' + np + ' photo' + (np > 1 ? 's' : '') : '') + '.');
  return '';
}

/* ---------- sheet & toast ---------- */
let onOk = null, onDel = null;
function sheet(title, body, ok, del, okLabel) {
  $('#shT').textContent = title; $('#shB').innerHTML = body; $('#shE').textContent = ''; $('#shB').onclick = null;
  onOk = ok; onDel = del; $('#shOk').hidden = !ok; $('#shOk').textContent = okLabel || 'Enregistrer';
  $('#shDel').hidden = !del; $('#shDel').textContent = 'Supprimer'; delete $('#shDel').dataset.armed;
  $('#ov').hidden = false;
}
const closeSheet = () => { $('#ov').hidden = true; onOk = onDel = null; };
$('#shX').addEventListener('click', () => { closeSheet(); render(); });
$('#ov').addEventListener('click', e => { if (e.target.id === 'ov') { closeSheet(); render(); } });
$('#shOk').addEventListener('click', () => { if (!onOk) return; const err = onOk(); if (err) { $('#shE').textContent = err; return; } closeSheet(); render(); });
$('#shDel').addEventListener('click', async () => {
  const b = $('#shDel'); if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Confirmer la suppression'; return; }
  if (onDel) await onDel(); closeSheet(); render(); toast('Supprimé.');
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ov').hidden) { closeSheet(); render(); } });
let tt = 0;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 3200); }

/* ---------- render & routing ---------- */
const VIEWS = { jour: ["Aujourd'hui", vJour], historique: ['Historique', vHisto], stats: ['Stats', vStats], reglages: ['Réglages', vReglages] };
function render() {
  ro.disconnect();
  $('#ttl').textContent = view === 'jour' && cur !== today() ? 'Journée' : VIEWS[view][0];
  $('#main').innerHTML = VIEWS[view][1]();
  $$('.tabs a').forEach(a => a.setAttribute('aria-current', a.dataset.v === view ? 'page' : 'false'));
  const st = streak(), p = $('#streak'); p.hidden = !st; p.textContent = st + ' jour' + (st > 1 ? 's' : '') + ' d\'affilée';
  $$('.fig[data-chart]').forEach(f => ro.observe(f));
}
function route() { const h = location.hash.slice(1); view = VIEWS[h] ? h : 'jour'; if (view === 'jour' && !h) cur = today(); render(); scrollTo(0, 0); }
addEventListener('hashchange', route);

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.closest('#ov')) return;
  const a = b.dataset.a;
  if (a === 'set') {
    const day = getDay(cur), p = b.dataset.p, v = JSON.parse(b.dataset.v), old = getPath(day, p);
    setPath(day, p, old === v ? (p === 'f.cafe' ? '' : p === 'f.sm' || p === 'f.ronfle' ? '' : null) : v);
    if (p === 'sport.done' && getPath(day, p) !== true) { day.sport.type = null; day.sport.min = null; }
    saveDay(day); const y = scrollY; render(); scrollTo(0, y);
  }
  else if (a === 'day') { const n = addDays(cur, +b.dataset.v); if (n > today()) return; cur = n; render(); }
  else if (a === 'sleep') sleepStart();
  else if (a === 'wake') sleepEnd();
  else if (a === 'sleep-cancel') { NIGHT = null; idb.del('meta', 'night').catch(fail); render(); toast('Nuit annulée.'); }
  else if (a === 'night-fix') { const w = addDays(NIGHT.bed.slice(0, 10), minOf(hm(NIGHT.bed)) >= 720 ? 1 : 0); sleepSheet(w, { bed: NIGHT.bed, wake: '', precise: true }, ''); }
  else if (a === 'sleep-edit') sleepSheet(cur);
  else if (a === 'open') { cur = b.dataset.d; location.hash = 'jour'; if (view === 'jour') render(); }
  else if (a === 'goto') { const v = $('#goto').value; if (!v) return; if (v > today()) { toast('Choisis une date passée.'); return; } cur = v; location.hash = 'jour'; }
  else if (a === 'more') { histN += 60; render(); }
  else if (a === 'go') location.hash = b.dataset.v;
  else if (a === 'ph') photoSheet(b.dataset.m);
  else if (a === 'csv') { if (!DAYS.size) { toast('Rien à exporter pour l\'instant.'); return; } if (await shareOrDownload('habitudes-sante-' + today() + '.csv', new Blob([csv()], { type: 'text/csv' }), 'text/csv')) render(); }
  else if (a === 'json') { if (await exportJSON($('#withph') && $('#withph').checked)) render(); }
  else if (a === 'wipe') {
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Confirmer : tout effacer'; toast("Exporte d'abord si tu veux garder une copie."); return; }
    await Promise.all([idb.clear('days'), idb.clear('photos'), idb.del('meta', 'night'), idb.del('meta', 'lastExport')]).catch(fail);
    DAYS.clear(); PHOTOS = []; NIGHT = null; LASTEXP = null; urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); render(); toast('Toutes les données ont été effacées.');
  }
});
document.addEventListener('toggle', e => { const d = e.target; if (d.dataset && d.dataset.det) d.open ? openDetails.add(d.dataset.det) : openDetails.delete(d.dataset.det); }, true);
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset.num) { const day = getDay(cur), n = num(t.value); setPath(day, t.dataset.num, n == null ? null : Math.max(0, Math.round(n))); saveDay(day); }
  else if (t.dataset.time) { const day = getDay(cur); setPath(day, t.dataset.time, t.value || ''); saveDay(day); if (t.dataset.time === 'f.cafe') { const y = scrollY; render(); scrollTo(0, y); } }
  else if (t.dataset.note) { const day = getDay(cur); day.meals[t.dataset.note].note = t.value.slice(0, 2000); saveDay(day); }
  else if (t.dataset.mes) {
    const d = t.dataset.d, day = getDay(d), n = num(t.value), k = t.dataset.mes;
    if (n != null && (k === 'poids' ? n < 25 || n > 350 : n < 40 || n > 250)) { toast(k === 'poids' ? 'Poids entre 25 et 350 kg.' : 'Tour de taille entre 40 et 250 cm.'); return; }
    day.mesure = Object.assign({ poids: null, taille: null }, day.mesure, { [k]: n == null ? null : Math.round(n * 10) / 10 });
    if (day.mesure.poids == null && day.mesure.taille == null) day.mesure = null;
    saveDay(day); toast('Mesure enregistrée' + (d !== cur ? ' pour le ' + dShort(d) : '') + '.');
    if (day.mesure && day.mesure.poids != null && day.mesure.taille != null) { const y = scrollY; render(); scrollTo(0, y); }
  }
  else if (t.dataset.goal) { const n = num(t.value), k = t.dataset.goal;
    if (n != null && (k === 'sommeil' ? n < 4 || n > 12 : n <= 0)) { toast(k === 'sommeil' ? 'Entre 4 et 12 heures.' : 'Valeur invalide.'); return; }
    SET[k] = n; setMeta(SET); toast('Objectif enregistré.'); }
  else if (t.id === 'cmpA' || t.id === 'cmpB') { if (t.id === 'cmpA') cmpA = t.value; else cmpB = t.value; const y = scrollY; render(); scrollTo(0, y); }
  else if (t.id === 'phin') { const f = t.files[0]; if (!f) return;
    try { const blob = await resizeImage(f), month = today().slice(0, 7), rec = { month, date: today(), blob };
      await idb.put('photos', rec); PHOTOS = PHOTOS.filter(p => p.month !== month).concat(rec); if (urls.has(month)) { URL.revokeObjectURL(urls.get(month)); urls.delete(month); }
      render(); toast('Photo du mois enregistrée.'); } catch (err) { toast("Impossible de lire cette image."); } }
  else if (t.id === 'imp') { const f = t.files[0]; if (!f) return; const err = await importJSON(await f.text()); if (err) toast(err); else render(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && view === 'jour' && $('#ov').hidden) render(); });

/* ---------- start ---------- */
(async () => {
  try {
    DB = await openDB();
    const [days, meta, photos] = await Promise.all([idb.all('days'), idb.all('meta'), idb.all('photos')]);
    days.forEach(d => DAYS.set(d.date, d)); PHOTOS = photos;
    meta.forEach(m => { if (m.k === 'settings') SET = Object.assign(SET, m); else if (m.k === 'night') NIGHT = m; else if (m.k === 'lastExport') LASTEXP = m.d; });
  } catch (e) {
    console.error(e); $('#main').innerHTML = '<p class="empty">Stockage indisponible. Ouvre l\'app depuis Safari ou son icône (pas en navigation privée).</p>'; return;
  }
  route();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
})();
