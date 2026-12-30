/* Lift Log — offline workout tracker. Plain JavaScript, no dependencies.
   All data lives in IndexedDB on this device and is saved after every change. */
(() => {
'use strict';

/* ============================================================
   Utilities
   ============================================================ */
const $ = (sel, el = document) => el.querySelector(sel);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = (n) => String(n).padStart(2, '0');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_S = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

const dateKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const fmtDate = (t) => {
  const d = new Date(t);
  const y = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${d.getDate()} ${MONTHS_S[d.getMonth()]}${y}`;
};
const fmtDateLong = (t) => { const d = new Date(t); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const fmtTime = (t) => { const d = new Date(t); const h = d.getHours(); return `${h % 12 || 12}:${pad2(d.getMinutes())} ${h < 12 ? 'am' : 'pm'}`; };
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) && n >= 0 ? n : 0; };
const fmtKg = (n) => String(Math.round(n * 100) / 100);
const fmtInt = (n) => Math.round(n).toLocaleString('en-AU');
const fmtClock = (ms) => {
  let s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  s %= 60;
  return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
};
const fmtDur = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
const e1rm = (w, r) => (r < 1 ? 0 : r === 1 ? w : w * (1 + r / 30)); // Epley
const startOfWeek = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
const byName = (a, b) => a.name.localeCompare(b.name, 'en-AU', { sensitivity: 'base' });
const move = (arr, from, to) => { if (to < 0 || to >= arr.length || from === to) return false; arr.splice(to, 0, arr.splice(from, 1)[0]); return true; };

/* ---------- Icons (inline SVG) ---------- */
const svg = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
const I = {
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  up: svg('<path d="M6 15l6-6 6 6"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  dots: svg('<circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>'),
  grip: svg('<circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  swap: svg('<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>'),
  skip: svg('<path d="M5 5l9 7-9 7zM19 5v14"/>'),
  trophy: svg('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM7 6H4v1a3 3 0 003 3M17 6h3v1a3 3 0 01-3 3"/>'),
  arrowUp: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  note: svg('<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>'),
  progress: svg('<path d="M3 17l6-6 4 4 8-8M14 7h7v7"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>')
};

/* ============================================================
   IndexedDB
   ============================================================ */
const DB = {
  db: null,
  open(name) {
    return new Promise((resolve, reject) => {
      let rq;
      try { rq = indexedDB.open(name, 1); } catch (err) { reject(err); return; }
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('bodyweight')) db.createObjectStore('bodyweight', { keyPath: 'id' });
      };
      let settled = false;
      // Guard against a database that never opens, so the app cannot hang on "Loading".
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('Database open timed out')); } }, 8000);
      rq.onsuccess = () => {
        if (settled) { try { rq.result.close(); } catch (e) { /* ignore */ } return; }
        settled = true; clearTimeout(timer);
        this.db = rq.result;
        // If another tab deletes or upgrades the database, let go of it and start fresh.
        this.db.onversionchange = () => { try { this.db.close(); } catch (e) { /* ignore */ } this.db = null; location.reload(); };
        resolve();
      };
      rq.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); reject(rq.error); } };
    });
  },
  run(store, mode, fn) {
    return new Promise((resolve, reject) => {
      if (!this.db) { resolve(undefined); return; }
      let rq;
      const tx = this.db.transaction(store, mode);
      tx.oncomplete = () => resolve(rq ? rq.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
      rq = fn(tx.objectStore(store));
    });
  },
  get(store, key) { return this.run(store, 'readonly', (s) => s.get(key)); },
  all(store) { return this.run(store, 'readonly', (s) => s.getAll()); },
  put(store, value, key) { return this.run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))); },
  del(store, key) { return this.run(store, 'readwrite', (s) => s.delete(key)); },
  clear(store) { return this.run(store, 'readwrite', (s) => s.clear()); }
};

/* ============================================================
   State
   ============================================================ */
/* Each user has their own database, so nothing is shared between profiles.
   Keely uses the original 'liftlog' database, which keeps her existing program and history. */
const USERS = [
  { id: 'keely', name: 'Keely', db: 'liftlog' },
  { id: 'aaron', name: 'Aaron', db: 'liftlog-aaron' }
];
let user = null;
let ready = false;

const DEFAULT_SETTINGS = { defaultRest: 90, sound: true, vibrate: true, keepAwake: true };
const S = { settings: Object.assign({}, DEFAULT_SETTINGS), program: null, library: [], sessions: [], bodyweight: [], active: null };

/* Sync bookkeeping for the open profile: when the program last changed, which
   records were deleted (so deletions travel between phones), and sync status. */
const newMeta = () => ({ progMod: 0, delS: {}, delB: {}, lastSync: 0, dirty: false, seq: 0 });
let meta = newMeta();
const SYNC_KEY = 'liftlog-sync';
let syncCfg = null; // { url, key, space } shared by both profiles on this phone
try { syncCfg = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch (e) { syncCfg = null; }
const sync = { busy: false, timer: 0, error: '' };
const saveMeta = () => DB.put('kv', meta, 'syncMeta').catch(saveFail);
function scheduleSync(ms) {
  if (!syncCfg) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(() => syncNow(false), ms);
}
function markDirty() {
  meta.dirty = true;
  meta.seq = (meta.seq || 0) + 1;
  saveMeta();
  scheduleSync(4000);
}

let saveWarned = false;
const saveFail = (err) => {
  console.error('Save failed', err);
  if (!saveWarned) { saveWarned = true; toast('Could not save to this device'); }
};
const persist = {
  settings: () => DB.put('kv', S.settings, 'settings').catch(saveFail),
  program: () => { meta.progMod = Date.now(); markDirty(); return DB.put('kv', S.program, 'program').catch(saveFail); },
  library: () => { meta.progMod = Date.now(); markDirty(); return DB.put('kv', S.library, 'library').catch(saveFail); },
  active: () => (S.active ? DB.put('kv', S.active, 'active') : DB.del('kv', 'active')).catch(saveFail),
  session: (s) => { s.mod = Date.now(); markDirty(); return DB.put('sessions', s).catch(saveFail); },
  sessionDel: (id) => { meta.delS[id] = Date.now(); markDirty(); return DB.del('sessions', id).catch(saveFail); },
  bw: (e) => { e.mod = Date.now(); markDirty(); return DB.put('bodyweight', e).catch(saveFail); },
  bwDel: (id) => { meta.delB[id] = Date.now(); markDirty(); return DB.del('bodyweight', id).catch(saveFail); }
};

const SEED = [
  { name: 'Lower body: quads and glutes', wd: [1], ex: [
    ['Back squat', 2, '6–8', 150], ['Walking lunges', 2, '10/leg', 90], ['Leg press', 2, '10–12', 90],
    ['Barbell hip thrust', 2, '8–10', 120], ['Leg extension', 2, '12–15', 60], ['Standing calf raise', 2, '12–15', 60]] },
  { name: 'Upper body: push', wd: [2], ex: [
    ['Barbell bench press', 2, '6–8', 150], ['Seated dumbbell shoulder press', 2, '8–10', 90], ['Incline dumbbell press', 2, '8–10', 90],
    ['Cable fly', 2, '12', 60], ['Dumbbell lateral raise', 2, '12–15', 60], ['Rope triceps pushdown', 2, '10–12', 60]] },
  { name: 'Lower body: hamstrings and glutes', wd: [4], ex: [
    ['Romanian deadlift', 2, '6–8', 150], ['Bulgarian split squat', 2, '8/leg', 90], ['Seated or lying leg curl', 2, '10–12', 75],
    ['Cable glute kickback', 2, '12/leg', 60], ['Back extension', 2, '10–12', 60], ['Seated calf raise', 2, '12–15', 60]] },
  { name: 'Upper body: pull', wd: [5], ex: [
    ['Lat pulldown or assisted pull-up', 2, '6–8', 120], ['Chest-supported dumbbell row', 2, '8–10', 90], ['Seated cable row', 2, '10–12', 75],
    ['Face pull', 2, '12–15', 60], ['Rear delt fly', 2, '12–15', 60], ['Dumbbell biceps curl', 2, '10–12', 60], ['Hammer curl', 2, '12', 60]] }
];

/* Aaron's program. Reps can differ per set, written as "8–10, 10–12". */
const SEED_AARON = [
  { name: 'Upper 1', wd: [1], ex: [
    ['Low Incline DB Chest Press', 2, '8–10, 10–12', 120], ['Chest Supported T Bar Row', 2, '8–10, 10–12', 120],
    ['Panatta Flat Converging Chest Press', 2, '10–12', 120], ['Seated Cable Row', 3, '10–12', 90],
    ['Cable Cuff Lateral Raise', 3, '10–12', 60], ['Barbell Curls', 2, '8–10', 60], ['Single Arm Rope Extension', 2, '10–12', 60]] },
  { name: 'Lower 1', wd: [2], ex: [
    ['Lying Hamstring Curl', 3, '10–15', 90], ['Leg Extensions', 2, '12–15', 90],
    ['Squat Pattern w/Max Knee Flexion', 2, '6–8, 10–12', 150], ['45 Degree Leg Press', 2, '10–12', 150],
    ['Hip Adductor', 2, '10–12', 60], ['Pin Loaded Leg Press Calf Raise', 3, '8–12', 60]] },
  { name: 'Upper 2', wd: [4], ex: [
    ['Flat Dumbbell Bench Press', 3, '8–10, 10–12, 10–12', 120], ['Cable Seated Single Arm Row', 2, '10–15', 90],
    ['Wide Grip Lat Pulldown', 2, '8–10', 120], ['Machine Chest Fly', 2, '10–12', 90],
    ['Seated Lateral Raise', 3, '10–12', 60], ['Straight Bar Tricep Pushdown', 2, '10–12', 60], ['Lengthened Cable Bicep Curl', 2, '8–12', 60]] },
  { name: 'Lower 2 (Metro, Prime/Cybex)', wd: [5], ex: [
    ['Lying Hamstring Curl', 3, '10–15', 90], ['Seated Hamstring Curl', 2, '6–8, 10–12', 90],
    ['Leg Extensions', 2, '10–12', 90], ['Cybex Squat Press', 2, '10–12', 150],
    ['Glute Drive', 2, '10–12', 120], ['Standing Calf Raise', 3, '10–12', 60]] },
  { name: 'Upper 3', wd: [6], ex: [
    ['Low Incline Smith Machine Press', 2, '10–12', 120], ['Machine Seated Shoulder Press', 2, '8–10, 10–12', 120],
    ['Unilateral Seated Dy Row', 2, '10–12', 90], ['Hammer Overhand Plate Loaded Row', 2, '8–10', 120],
    ['Face Pull', 2, '12–15', 60], ['Dumbbell Curls', 2, '8–10', 60]] }
];
const SEEDS = { keely: { prefix: '', days: SEED }, aaron: { prefix: 'a', days: SEED_AARON } };

/* Builds a profile's starting program. Ids are fixed (not random) so both
   phones create exactly the same thing. keepLibrary adds to the existing
   exercise list instead of replacing it. */
function seedProgram(keepLibrary) {
  if (!keepLibrary) S.library = [];
  S.program = { days: [], schedule: [null, null, null, null, null, null, null] };
  const seed = user && SEEDS[user.id];
  if (!seed) return;
  seed.days.forEach((d, di) => {
    const day = { id: `${seed.prefix}d${di + 1}`, name: d.name, exercises: [] };
    d.ex.forEach((e, ei) => {
      let lib = S.library.find((l) => l.name.toLowerCase() === e[0].toLowerCase());
      if (!lib) { lib = { id: `${seed.prefix}x${di + 1}${pad2(ei + 1)}`, name: e[0] }; S.library.push(lib); }
      day.exercises.push({ id: `${seed.prefix}p${di + 1}${pad2(ei + 1)}`, exId: lib.id, sets: e[1], reps: e[2], rest: e[3], cue: '' });
    });
    d.wd.forEach((w) => { S.program.schedule[w] = day.id; });
    S.program.days.push(day);
  });
}

function normalise() {
  S.settings = Object.assign({}, DEFAULT_SETTINGS, S.settings || {});
  if (!S.program || !Array.isArray(S.program.days)) { seedProgram(); return true; }
  if (!Array.isArray(S.program.schedule) || S.program.schedule.length !== 7) S.program.schedule = [null, null, null, null, null, null, null];
  if (!Array.isArray(S.library)) S.library = [];
  S.program.days.forEach((d) => { if (!Array.isArray(d.exercises)) d.exercises = []; });
  S.sessions = (S.sessions || []).filter((s) => s && s.id && Array.isArray(s.exercises));
  S.sessions.sort((a, b) => b.start - a.start);
  S.bodyweight = (S.bodyweight || []).filter((e) => e && e.id);
  S.bodyweight.sort((a, b) => (a.date < b.date ? -1 : 1));
  return false;
}

async function loadAll() {
  try {
    await DB.open(user.db);
    const [settings, program, library, active, sessions, bodyweight, syncMeta] = await Promise.all([
      DB.get('kv', 'settings'), DB.get('kv', 'program'), DB.get('kv', 'library'), DB.get('kv', 'active'),
      DB.all('sessions'), DB.all('bodyweight'), DB.get('kv', 'syncMeta')
    ]);
    meta = Object.assign(newMeta(), syncMeta || {});
    S.settings = settings; S.program = program; S.library = library || [];
    S.active = active || null; S.sessions = sessions || []; S.bodyweight = bodyweight || [];
  } catch (err) {
    console.error('IndexedDB unavailable', err);
    setTimeout(() => toast('Storage unavailable: data will not be saved'), 600);
  }
  if (normalise()) {
    // First launch: save the starting program without flagging it as a change to sync.
    DB.put('kv', S.program, 'program').catch(saveFail);
    DB.put('kv', S.library, 'library').catch(saveFail);
    persist.settings();
  }
  // One-off: Aaron's profile was created blank before his program was added.
  // Only fills an empty program, so it never overwrites anything he has built.
  if (user.id === 'aaron' && !meta.planV1) {
    meta.planV1 = true;
    if (!S.program.days.length) { seedProgram(true); persist.program(); persist.library(); }
    else saveMeta();
  }
}

/* ---------- Lookups ---------- */
const dayById = (id) => (id ? S.program.days.find((d) => d.id === id) : null) || null;
const libById = (id) => S.library.find((l) => l.id === id) || null;
const sessionById = (id) => S.sessions.find((s) => s.id === id) || null;
const exName = (exId, fallback) => { const l = libById(exId); return l ? l.name : (fallback || 'Exercise'); };
const weekdaysOf = (dayId) => WEEK_ORDER.filter((w) => S.program.schedule[w] === dayId);
const sessionVolume = (s) => s.exercises.reduce((t, e) => t + e.sets.reduce((a, st) => a + st.w * st.r, 0), 0);
const sessionSets = (s) => s.exercises.reduce((t, e) => t + e.sets.length, 0);

function addToLibrary(name) {
  name = String(name || '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const found = S.library.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const lib = { id: 'x' + uid(), name };
  S.library.push(lib);
  persist.library();
  return lib;
}

/* ---------- Training history maths ---------- */
function bestsOfSets(sets) {
  let maxW = 0, maxE1 = 0, best = null;
  for (const st of sets) {
    if (st.r < 1) continue;
    if (st.w > maxW) maxW = st.w;
    const e = e1rm(st.w, st.r);
    if (!best || e > maxE1) { maxE1 = e; best = st; }
  }
  return { maxW, maxE1, best };
}

function lastPerformance(exId) {
  for (const s of S.sessions) {
    const e = s.exercises.find((x) => x.exId === exId && x.sets.length);
    if (e) return { ts: s.start, sets: e.sets, notes: e.notes || '' };
  }
  return null;
}

function exerciseHistory(exId) { // oldest first
  const out = [];
  for (const s of S.sessions) {
    const sets = [];
    s.exercises.forEach((e) => { if (e.exId === exId) sets.push(...e.sets); });
    if (!sets.length) continue;
    out.push(Object.assign({ ts: s.start, id: s.id, sets }, bestsOfSets(sets)));
  }
  return out.reverse();
}

function bestsFor(exId) {
  const h = exerciseHistory(exId);
  const r = { count: h.length, maxW: 0, maxE1: 0, best: null, bestTs: 0, lastTs: h.length ? h[h.length - 1].ts : 0 };
  h.forEach((x) => {
    if (x.maxW > r.maxW) r.maxW = x.maxW;
    if (x.best && (!r.best || x.maxE1 > r.maxE1)) { r.maxE1 = x.maxE1; r.best = x.best; r.bestTs = x.ts; }
  });
  return r;
}

function allBests() {
  const names = new Map();
  S.sessions.forEach((s) => s.exercises.forEach((e) => { if (!names.has(e.exId)) names.set(e.exId, e.name); }));
  const out = [];
  names.forEach((snap, exId) => {
    const b = bestsFor(exId);
    if (b.best) out.push(Object.assign({ exId, name: exName(exId, snap) }, b));
  });
  return out.sort(byName);
}

function parseTopReps(text) {
  const t = String(text || '');
  const range = t.match(/(\d+)\s*[–—-]\s*(\d+)/);
  if (range) return +range[2];
  const single = t.match(/\d+/);
  return single ? +single[0] : null;
}

const setLabel = (st) => `${st.w > 0 ? fmtKg(st.w) + ' kg' : 'Bodyweight'} × ${st.r}`;

function lastLine(last) {
  if (!last) return 'Last time: no history yet';
  const same = last.sets.every((s) => s.w === last.sets[0].w);
  const txt = same
    ? `${last.sets[0].w > 0 ? fmtKg(last.sets[0].w) + ' kg' : 'Bodyweight'} × ${last.sets.map((s) => s.r).join(', ')}`
    : last.sets.map(setLabel).join(', ');
  return `Last time: ${txt} · ${fmtDate(last.ts)}`;
}

// Rep targets can be one range for every set ("10–12") or one per set ("8–10, 10–12").
function repTarget(text, i) {
  const parts = String(text || '').split(',').map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[Math.min(i, parts.length - 1)] : '';
}

function suggestion(ex, last) {
  if (!last) return '';
  if (last.sets.length < ex.targetSets) return '';
  const tops = last.sets.map((s, i) => parseTopReps(repTarget(ex.reps, i)));
  if (tops.some((t) => !t)) return '';
  if (!last.sets.every((s, i) => s.r >= tops[i])) return '';
  const w = Math.max(...last.sets.map((s) => s.w));
  return w > 0
    ? `Top of the range on every set last time. Add weight: try ${fmtKg(w + 2.5)} kg.`
    : 'Top of the range on every set last time. Time to add weight.';
}

function streak() {
  if (!S.sessions.length) return 0;
  const days = new Set(S.sessions.map((s) => dateKey(s.start)));
  const first = dateKey(S.sessions[S.sessions.length - 1].start);
  const d = new Date(); d.setHours(12, 0, 0, 0);
  const todayKey = dateKey(d);
  let n = 0;
  for (let i = 0; i < 3660; i++) {
    const k = dateKey(d);
    if (days.has(k)) n++;
    else if (k !== todayKey && S.program.schedule[d.getDay()]) break; // missed a planned day
    if (k <= first) break;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/* ============================================================
   Feedback: haptics, sound, toast, wake lock
   ============================================================ */
const vib = (pattern) => { try { if (S.settings.vibrate && navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* unsupported */ } };

let actx = null;
function unlockAudio() {
  try {
    if (!S.settings.sound) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!actx) actx = new AC();
    if (actx.state === 'suspended') actx.resume();
  } catch (e) { /* no audio */ }
}
function beep() {
  if (!S.settings.sound || !actx) return;
  try {
    const t0 = actx.currentTime + 0.02;
    [0, 0.22, 0.44].forEach((off, i) => {
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = 'sine';
      o.frequency.value = i === 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t0 + off);
      g.gain.exponentialRampToValueAtTime(0.4, t0 + off + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.18);
      o.connect(g); g.connect(actx.destination);
      o.start(t0 + off); o.stop(t0 + off + 0.2);
    });
  } catch (e) { /* no audio */ }
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = true; void el.offsetWidth; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

let wakeLock = null;
async function syncWake() {
  try {
    const want = !!S.active && S.settings.keepAwake && 'wakeLock' in navigator && document.visibilityState === 'visible';
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      const w = wakeLock; wakeLock = null; await w.release();
    }
  } catch (e) { wakeLock = null; }
}

/* ============================================================
   Navigation, sheets and dialogs
   ============================================================ */
const nav = { tab: 'today', stack: [] };
const mainEl = $('#main');
const sheetEl = $('#sheet');
const modalEl = $('#modal');
const topView = () => nav.stack[nav.stack.length - 1] || null;

function go(tab) { nav.tab = tab; nav.stack = []; render(true); }
function push(view) {
  view.parentScroll = mainEl.scrollTop;
  nav.stack.push(view);
  try { history.pushState({ depth: nav.stack.length }, ''); } catch (e) { /* ignore */ }
  render(true);
}
function back() {
  if (!nav.stack.length) return;
  let navigated = false;
  const onPop = () => { navigated = true; };
  window.addEventListener('popstate', onPop, { once: true });
  try { history.back(); } catch (e) { /* ignore */ }
  // Fallback if the browser had no history entry to go back to.
  setTimeout(() => { window.removeEventListener('popstate', onPop); if (!navigated) popView(); }, 350);
}
function popView() {
  const v = nav.stack.pop();
  render(true);
  if (v && v.parentScroll) mainEl.scrollTop = v.parentScroll;
}
window.addEventListener('popstate', () => {
  const overlayOpen = !modalEl.hidden || !sheetEl.hidden;
  if (overlayOpen) {
    if (!modalEl.hidden) closeModal(null); else closeSheet();
    if (nav.stack.length) { try { history.pushState({ depth: nav.stack.length }, ''); } catch (e) { /* ignore */ } }
    return;
  }
  if (nav.stack.length) popView();
});

let sheetCtx = null;
function openSheet(html, ctx, tall) {
  sheetCtx = ctx || {};
  sheetEl.innerHTML = `<div class="backdrop" data-action="sheet-close"></div><div class="sheet${tall ? ' tall' : ''}" role="dialog" aria-modal="true"><div class="grabber"></div>${html}</div>`;
  sheetEl.hidden = false;
}
function closeSheet() {
  const ctx = sheetCtx;
  sheetCtx = null;
  sheetEl.hidden = true;
  sheetEl.innerHTML = '';
  if (ctx && ctx.onClose) ctx.onClose();
}

let modalResolve = null;
function closeModal(value) {
  const r = modalResolve;
  modalResolve = null;
  modalEl.hidden = true;
  modalEl.innerHTML = '';
  if (r) r(value);
}
function confirmDialog({ title, message = '', ok = 'Delete', danger = true }) {
  if (modalResolve) closeModal(null);
  return new Promise((resolve) => {
    modalResolve = resolve;
    modalEl.innerHTML = `<div class="backdrop" data-action="modal-cancel"></div>
      <div class="modal-box" role="alertdialog" aria-modal="true">
        <h3>${esc(title)}</h3>${message ? `<p>${esc(message)}</p>` : ''}
        <div class="modal-btns">
          <button class="btn btn-ghost" data-action="modal-cancel">Cancel</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-accent'}" data-action="modal-ok">${esc(ok)}</button>
        </div>
      </div>`;
    modalEl.hidden = false;
  });
}
function promptText({ title, value = '', placeholder = '', ok = 'Save' }) {
  if (modalResolve) closeModal(null);
  return new Promise((resolve) => {
    modalResolve = resolve;
    modalEl.innerHTML = `<div class="backdrop" data-action="modal-cancel"></div>
      <div class="modal-box" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3>
        <input class="field" id="promptInput" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" maxlength="80">
        <div class="modal-btns">
          <button class="btn btn-ghost" data-action="modal-cancel">Cancel</button>
          <button class="btn btn-accent" data-action="modal-prompt-ok">${esc(ok)}</button>
        </div>
      </div>`;
    modalEl.hidden = false;
    const input = $('#promptInput');
    try { input.focus(); input.select(); } catch (e) { /* ignore */ }
  });
}

/* ============================================================
   Views
   ============================================================ */
const subHead = (title, right = '') =>
  `<header class="sh"><button class="icon-btn" data-action="back" aria-label="Back">${I.back}</button><h1>${esc(title)}</h1>${right}</header>`;
const gone = (msg) => `<div class="page">${subHead('Not found')}<div class="empty">${esc(msg)}</div></div>`;
const targetLine = (sets, reps, rest) => `${sets} × ${esc(reps)} · ${rest} s rest`;

/* ---------- Today ---------- */
function viewToday() {
  if (S.active) return viewWorkout();
  const now = new Date();
  const wd = now.getDay();
  const today = dayById(S.program.schedule[wd]);
  const todayKey = dateKey(now);
  const doneKeys = new Set(S.sessions.map((s) => dateKey(s.start)));
  const doneToday = S.sessions.filter((s) => dateKey(s.start) === todayKey);
  const ws = startOfWeek(now);

  const strip = WEEK_ORDER.map((w, i) => {
    const d = new Date(ws); d.setDate(ws.getDate() + i);
    const done = doneKeys.has(dateKey(d));
    const cls = (done ? 'done' : S.program.schedule[w] ? 'plan' : 'off') + (w === wd ? ' now' : '');
    return `<div class="wd ${cls}"><span>${DAYS_S[w][0]}</span><i>${done ? I.check : ''}</i></div>`;
  }).join('');

  let hero;
  if (today) {
    const finished = doneToday.some((s) => s.dayId === today.id);
    hero = `<section class="card hero">
      <div class="kicker">Today's session</div>
      <h2>${esc(today.name)}</h2>
      ${finished ? `<div class="badge">${I.check} Completed today</div>` : ''}
      ${today.exercises.length ? `<ul class="plan">${today.exercises.map((e) =>
        `<li><span>${esc(exName(e.exId))}</span><span>${e.sets} × ${esc(e.reps)}</span></li>`).join('')}</ul>`
        : '<p class="muted">No exercises yet. Add some in the Program tab.</p>'}
      <button class="btn btn-lg ${finished ? '' : 'btn-accent'}" data-action="start" data-id="${today.id}">${finished ? 'Start again' : 'Start workout'}</button>
    </section>`;
  } else {
    hero = `<section class="card hero">
      <div class="kicker">Today</div>
      <h2>Rest day</h2>
      ${doneToday.length ? `<div class="badge">${I.check} Trained today anyway</div>` : ''}
      <p class="muted">${S.program.days.length ? 'Nothing planned. Recover, walk, stretch, eat well. You can still start any session below.' : 'No program yet. Build one in the Program tab, or start an empty workout below.'}</p>
    </section>`;
  }

  const others = S.program.days.filter((d) => !today || d.id !== today.id);
  return `<div class="page">
    <header class="ph"><h1>${today ? 'Ready to lift' : 'Recovery'}</h1><p>${esc(user.name)} · ${fmtDateLong(now)}</p></header>
    <div class="card"><div class="weekstrip">${strip}</div></div>
    ${hero}
    <h2 class="sec">${esc(otherUser().name)}</h2>
    ${partnerCardHtml()}
    <h2 class="sec">${today ? 'Start a different session' : 'Start a session anyway'}</h2>
    <div class="card list">
      ${others.map((d) => {
        const wds = weekdaysOf(d.id).map((w) => DAYS_S[w]).join(', ');
        return `<button class="li" data-action="start" data-id="${d.id}"><span class="li-body"><b>${esc(d.name)}</b><span>${wds || 'Not scheduled'} · ${d.exercises.length} exercises</span></span>${I.chev}</button>`;
      }).join('')}
      <button class="li" data-action="start" data-id=""><span class="li-body"><b>Empty workout</b><span>Build it as you go</span></span>${I.chev}</button>
    </div>
  </div>`;
}

/* ---------- Partner activity (the other profile's latest workout) ---------- */
const otherUser = () => USERS.find((u) => u.id !== user.id);
let partner = null; // summary of the other profile, cached so it shows offline
let partnerAt = 0;

function partnerSummary(sessions, program) {
  const list = (sessions || []).filter((x) => x && Array.isArray(x.exercises) && x.start).sort((a, b) => b.start - a.start);
  const last = list[0];
  return {
    starts: list.slice(0, 40).map((x) => x.start),
    planned: program && Array.isArray(program.schedule) ? program.schedule.filter(Boolean).length : 0,
    last: last ? {
      name: last.name, start: last.start, end: last.end, pbs: (last.pbs || []).length, notes: last.notes || '',
      exercises: last.exercises.map((e) => ({ name: e.name, sets: (e.sets || []).map((st) => ({ w: st.w, r: st.r })) }))
    } : null
  };
}

function readLocalProfile(dbName) { // read-only look at the other profile stored on this phone
  return new Promise((resolve) => {
    let rq;
    try { rq = indexedDB.open(dbName, 1); } catch (e) { resolve(null); return; }
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('bodyweight')) db.createObjectStore('bodyweight', { keyPath: 'id' });
    };
    rq.onerror = () => resolve(null);
    rq.onsuccess = () => {
      const db = rq.result;
      try {
        const tx = db.transaction(['sessions', 'kv'], 'readonly');
        const a = tx.objectStore('sessions').getAll();
        const b = tx.objectStore('kv').get('program');
        tx.oncomplete = () => { db.close(); resolve(partnerSummary(a.result, b.result)); };
        tx.onerror = tx.onabort = () => { db.close(); resolve(null); };
      } catch (e) { db.close(); resolve(null); }
    };
  });
}

async function loadPartner(force) {
  if (!ready || !user) return;
  if (!force && Date.now() - partnerAt < 60000) return;
  partnerAt = Date.now();
  const other = otherUser();
  const me = user;
  const cacheKey = `liftlog-partner-${other.id}`;
  const newest = (p) => (p && p.starts && p.starts.length ? p.starts[0] : 0);
  const use = (p) => {
    if (!p || user !== me || newest(p) < newest(partner)) return;
    partner = p;
    try { localStorage.setItem(cacheKey, JSON.stringify(p)); } catch (e) { /* ignore */ }
    const el = $('#partnerCard');
    if (el) el.outerHTML = partnerCardHtml();
  };
  if (!partner) { try { partner = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch (e) { partner = null; } }
  use(await readLocalProfile(other.db));
  if (syncCfg) {
    try {
      const rows = await rpc('liftlog_pull', { p_space: syncCfg.space, p_user: other.id });
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (row && row.data) {
        const p = partnerSummary(row.data.sessions, row.data.program);
        if (user === me) { partner = null; use(p); } // the server copy is the most complete
      }
    } catch (e) { /* offline: keep what we have */ }
  }
}

function dayAgo(ts) {
  const a = new Date(ts); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  const n = Math.round((b - a) / 86400000);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago` : `on ${fmtDate(ts)}`;
}

function partnerCardHtml() {
  const other = otherUser();
  const p = partner;
  let title, sub;
  if (p && p.last) {
    const ws = startOfWeek(Date.now()).getTime();
    const week = p.starts.filter((t) => t >= ws).length;
    title = `Trained ${dayAgo(p.last.start)} · ${p.last.name}`;
    sub = `${fmtDur(p.last.end - p.last.start)} · ${sessionSets(p.last)} sets · ${fmtInt(sessionVolume(p.last))} kg · This week ${week}${p.planned ? ' / ' + p.planned : ''}`;
  } else {
    title = 'No workouts logged yet';
    sub = syncCfg ? `${other.name}'s finished workouts will show here` : `Turn on sync in Settings to see ${other.name}'s workouts`;
  }
  return `<button class="card partner" id="partnerCard" data-action="partner-open">
    <span class="avatar sm">${esc(other.name[0])}</span>
    <span class="li-body"><b>${esc(title)}</b><span>${esc(sub)}</span></span>${I.chev}</button>`;
}

/* ---------- Active workout ---------- */
function wkCounts() {
  let done = 0, total = 0;
  S.active.exercises.forEach((e) => {
    const d = e.sets.filter((s) => s.done).length;
    done += d;
    total += e.skipped ? d : e.sets.length;
  });
  return { done, total };
}

function prefillSets(exId, n) {
  const last = lastPerformance(exId);
  const out = [];
  for (let i = 0; i < n; i++) {
    const src = last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null;
    out.push({ w: src && src.w ? fmtKg(src.w) : '', r: src ? String(src.r) : '', done: false });
  }
  return out;
}

function makeActiveEx(exId, sets, reps, rest, cue) {
  const n = Math.max(1, sets | 0);
  return {
    key: uid(), exId, name: exName(exId), targetSets: n, reps: reps || '',
    rest: rest > 0 ? rest : S.settings.defaultRest, cue: cue || '', notes: '', showNotes: false, skipped: false,
    sets: prefillSets(exId, n)
  };
}

function startWorkout(dayId) {
  if (S.active) return;
  const day = dayById(dayId);
  S.active = {
    id: 's' + uid(), dayId: day ? day.id : null, name: day ? day.name : 'Workout', start: Date.now(), notes: '', rest: null,
    exercises: day ? day.exercises.map((e) => makeActiveEx(e.exId, e.sets, e.reps, e.rest, e.cue)) : []
  };
  persist.active();
  unlockAudio();
  vib(20);
  syncWake();
  nav.tab = 'today'; nav.stack = [];
  render(true);
}

function exCard(ex, i) {
  if (ex.skipped) {
    return `<section class="card ex skipped" data-ex="${i}"><div class="ex-head">
      <div class="ex-title"><h3>${esc(ex.name)}</h3><div class="ex-target">Skipped</div></div>
      <button class="chip-btn" data-action="wk-unskip" data-i="${i}">Undo</button></div></section>`;
  }
  const last = lastPerformance(ex.exId);
  const sug = suggestion(ex, last);
  const complete = ex.sets.length > 0 && ex.sets.every((s) => s.done);
  const showNotes = ex.showNotes || ex.notes;
  return `<section class="card ex${complete ? ' complete' : ''}" data-ex="${i}">
    <div class="ex-head">
      <div class="ex-title">
        <h3>${esc(ex.name)}</h3>
        <div class="ex-target"><b>${ex.targetSets} × ${esc(ex.reps || '–')}</b> · Rest ${ex.rest} s</div>
      </div>
      <button class="icon-btn dots" data-action="ex-menu" data-i="${i}" aria-label="Exercise options">${I.dots}</button>
    </div>
    ${ex.cue ? `<div class="cue">${esc(ex.cue)}</div>` : ''}
    <div class="last">${esc(lastLine(last))}</div>
    ${last && last.notes ? `<div class="last-note">${I.note}<span>${esc(last.notes)}</span></div>` : ''}
    ${sug ? `<div class="suggest">${I.arrowUp}<span>${esc(sug)}</span></div>` : ''}
    <div class="sets">
      <div class="set-head"><span>Set</span><span>kg</span><span>Reps</span><span></span></div>
      ${ex.sets.map((st, s) => `<div class="set-row${st.done ? ' done' : ''}" data-i="${i}" data-s="${s}">
        <span class="set-n">${s + 1}</span>
        <input class="num" type="text" inputmode="decimal" autocomplete="off" data-input="set" data-f="w" value="${esc(st.w)}" placeholder="0" aria-label="Weight in kilograms, set ${s + 1}">
        <input class="num" type="text" inputmode="numeric" autocomplete="off" data-input="set" data-f="r" value="${esc(st.r)}" placeholder="${esc(repTarget(ex.reps, s))}" aria-label="Reps, set ${s + 1}">
        <button class="tick" data-action="tick" aria-label="Complete set ${s + 1}" aria-pressed="${st.done}">${I.check}</button>
      </div>`).join('')}
    </div>
    <div class="ex-foot">
      <button class="chip-btn" data-action="set-remove" data-i="${i}">− Set</button>
      <button class="chip-btn" data-action="set-add" data-i="${i}">+ Set</button>
      <button class="chip-btn" data-action="toggle-notes" data-i="${i}">${I.note} Notes</button>
    </div>
    ${showNotes ? `<textarea class="field notes" rows="2" data-input="ex-notes" data-i="${i}" placeholder="Notes for this exercise">${esc(ex.notes)}</textarea>` : ''}
  </section>`;
}

function viewWorkout() {
  const a = S.active;
  const c = wkCounts();
  const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
  return `<div class="page">
    <header class="wk-head">
      <div class="wk-info">
        <div class="wk-name">${esc(a.name)}</div>
        <div class="wk-meta"><span class="wk-timer" id="wkTimer">${fmtClock(Date.now() - a.start)}</span><span id="wkProg">${c.done} / ${c.total} sets</span></div>
      </div>
      <button class="btn btn-accent btn-sm" data-action="wk-finish">Finish</button>
      <div class="wk-bar"><i id="wkBar" style="width:${pct}%"></i></div>
    </header>
    ${a.exercises.map(exCard).join('')}
    ${a.exercises.length ? '' : '<div class="empty">No exercises yet. Add your first one below.</div>'}
    <button class="btn btn-ghost" data-action="wk-add">${I.plus} Add exercise</button>
    <div class="card">
      <label class="lbl" for="wkNotes">Session notes</label>
      <textarea class="field" id="wkNotes" rows="2" data-input="wk-notes" placeholder="How did it go?">${esc(a.notes)}</textarea>
    </div>
    <button class="btn btn-accent btn-lg" data-action="wk-finish">Finish workout</button>
    <button class="btn btn-text danger" data-action="wk-discard">Discard workout</button>
  </div>`;
}

function updateWkProgress() {
  if (!S.active) return;
  const c = wkCounts();
  const p = $('#wkProg'); if (p) p.textContent = `${c.done} / ${c.total} sets`;
  const b = $('#wkBar'); if (b) b.style.width = (c.total ? Math.round((c.done / c.total) * 100) : 0) + '%';
}

/* ---------- Rest timer ---------- */
const RING_C = 2 * Math.PI * 31;
const restEl = $('#rest');

function startRest(ex) {
  const secs = ex.rest > 0 ? ex.rest : S.settings.defaultRest;
  if (!(secs > 0)) { S.active.rest = null; return; }
  S.active.rest = { endsAt: Date.now() + secs * 1000, total: secs * 1000, name: ex.name };
  tickUI();
}

function tickUI() {
  const a = S.active;
  const t = $('#wkTimer');
  if (t && a) t.textContent = fmtClock(Date.now() - a.start);
  const r = a && a.rest;
  if (!r) { if (!restEl.hidden) restEl.hidden = true; return; }
  const left = r.endsAt - Date.now();
  if (left <= 0) {
    a.rest = null;
    persist.active();
    restEl.hidden = true;
    if (left > -5000) { vib([200, 100, 200, 100, 400]); beep(); toast('Rest over. Next set!'); }
    return;
  }
  if (restEl.hidden) restEl.hidden = false;
  $('#restTime').textContent = fmtClock(Math.ceil(left / 1000) * 1000);
  $('#restName').textContent = r.name;
  $('#ringFg').style.strokeDashoffset = String(RING_C * (1 - Math.min(1, left / r.total)));
  restEl.classList.toggle('ending', left <= 5000);
}

/* ---------- Finish and summary ---------- */
async function finishWorkout() {
  const a = S.active;
  if (!a) return;
  const c = wkCounts();
  if (!c.done) {
    const discard = await confirmDialog({ title: 'No sets completed', message: 'Nothing has been ticked off yet. Discard this workout?', ok: 'Discard' });
    if (discard) discardWorkout();
    return;
  }
  const pending = c.total - c.done;
  const ok = await confirmDialog({
    title: 'Finish workout?',
    message: pending ? `${pending} unticked ${pending === 1 ? 'set' : 'sets'} will not be saved.` : 'Nice work. Save this session to your history.',
    ok: 'Finish', danger: false
  });
  if (!ok || S.active !== a) return;

  const session = { id: a.id, dayId: a.dayId, name: a.name, start: a.start, end: Date.now(), notes: (a.notes || '').trim(), exercises: [], pbs: [] };
  a.exercises.forEach((e) => {
    const sets = e.sets.filter((s) => s.done).map((s) => ({ w: num(s.w), r: Math.round(num(s.r)) }));
    if (!sets.length) return;
    const prior = bestsFor(e.exId);
    const cur = bestsOfSets(sets);
    if (prior.count) {
      if (cur.maxW > prior.maxW) session.pbs.push({ exId: e.exId, name: e.name, type: 'Heaviest weight', value: cur.maxW, prev: prior.maxW });
      if (cur.maxE1 > prior.maxE1 + 0.01) session.pbs.push({ exId: e.exId, name: e.name, type: 'Estimated 1RM', value: cur.maxE1, prev: prior.maxE1 });
    }
    session.exercises.push({ exId: e.exId, name: e.name, reps: e.reps, notes: (e.notes || '').trim(), sets });
  });

  S.sessions.push(session);
  S.sessions.sort((x, y) => y.start - x.start);
  persist.session(session);
  S.active = null;
  persist.active();
  syncWake();
  vib([30, 60, 30]);
  nav.tab = 'today'; nav.stack = [];
  push({ type: 'summary', id: session.id });
}

function discardWorkout() {
  S.active = null;
  persist.active();
  syncWake();
  nav.tab = 'today'; nav.stack = [];
  render(true);
}

function viewSummary(v) {
  const s = sessionById(v.id);
  if (!s) return gone('This session no longer exists.');
  return `<div class="page">
    <div class="done-mark">${I.check}</div>
    <div class="centre"><div class="title-xl">Workout complete</div><p class="muted">${esc(s.name)} · ${fmtDateLong(s.start)}</p></div>
    <div class="tiles">
      <div class="tile"><b>${fmtDur(s.end - s.start)}</b><span>Duration</span></div>
      <div class="tile"><b>${sessionSets(s)}</b><span>Sets done</span></div>
      <div class="tile"><b>${fmtInt(sessionVolume(s))}<small>kg</small></b><span>Total volume</span></div>
    </div>
    <h2 class="sec">New personal bests</h2>
    ${s.pbs && s.pbs.length ? `<div class="card list">${s.pbs.map((p) =>
      `<div class="pb">${I.trophy}<div><b>${esc(p.name)}</b><span>${esc(p.type)} · was ${fmtKg(Math.round(p.prev * 10) / 10)} kg</span></div><div class="val">${fmtKg(Math.round(p.value * 10) / 10)} kg</div></div>`).join('')}</div>`
      : '<div class="card empty">No new personal bests this time. Keep showing up.</div>'}
    <h2 class="sec">What you did</h2>
    <div class="card list">${s.exercises.map((e) =>
      `<div class="li"><span class="li-body"><b>${esc(e.name)}</b><span>${e.sets.map(setLabel).join(', ')}</span></span></div>`).join('')}</div>
    <button class="btn btn-accent btn-lg" data-action="back">Done</button>
  </div>`;
}

/* ---------- Program ---------- */
function viewProgram() {
  const P = S.program;
  return `<div class="page">
    <header class="ph"><h1>Program</h1><p>Your weekly plan. Everything here is editable.</p></header>
    <h2 class="sec">Weekly schedule</h2>
    <div class="card list">${WEEK_ORDER.map((w) => {
      const d = dayById(P.schedule[w]);
      return `<button class="li" data-action="sched" data-wd="${w}"><span class="li-lead">${DAYS_S[w]}</span><span class="li-body${d ? '' : ' muted'}"><b>${d ? esc(d.name) : 'Rest day'}</b></span>${I.chev}</button>`;
    }).join('')}</div>
    <h2 class="sec">Sessions</h2>
    ${P.days.length ? `<div class="drag-list" data-drag="days">${P.days.map((d, i) => {
      const wds = weekdaysOf(d.id).map((w) => DAYS_S[w]).join(', ');
      return `<div class="card row drag-item" data-drag-index="${i}">
        <div class="drag-handle" aria-label="Drag to reorder">${I.grip}</div>
        <button class="row-main" data-action="day-open" data-id="${d.id}"><b>${esc(d.name)}</b><span>${wds || 'Not scheduled'} · ${d.exercises.length} exercises</span></button>
        <button class="icon-btn" data-action="day-up" data-i="${i}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>${I.up}</button>
        <button class="icon-btn" data-action="day-down" data-i="${i}" aria-label="Move down"${i === P.days.length - 1 ? ' disabled' : ''}>${I.down}</button>
      </div>`;
    }).join('')}</div>` : '<div class="card empty">No sessions yet.</div>'}
    <button class="btn btn-ghost" data-action="day-add">${I.plus} Add session</button>
    <h2 class="sec">Library</h2>
    <div class="card list"><button class="li" data-action="lib-open"><span class="li-body"><b>Exercise library</b><span>${S.library.length} exercises saved</span></span>${I.chev}</button></div>
  </div>`;
}

function viewDay(v) {
  const d = dayById(v.id);
  if (!d) return gone('This session no longer exists.');
  return `<div class="page">
    ${subHead('Edit session')}
    <div class="card form">
      <div><label class="lbl" for="dayName">Name</label>
      <input class="field" id="dayName" data-input="day-name" value="${esc(d.name)}" placeholder="Session name" autocomplete="off" maxlength="80"></div>
      <div><span class="lbl">Weekdays (unticked days are rest days)</span>
      <div class="chips week">${WEEK_ORDER.map((w) => {
        const owner = S.program.schedule[w];
        const cls = owner === d.id ? ' on' : owner ? ' other' : '';
        return `<button class="chip-btn${cls}" data-action="day-wd" data-wd="${w}" aria-pressed="${owner === d.id}">${DAYS_S[w]}</button>`;
      }).join('')}</div></div>
    </div>
    <h2 class="sec">Exercises</h2>
    ${d.exercises.length ? `<div class="drag-list" data-drag="pe">${d.exercises.map((e, i) =>
      `<div class="card row drag-item" data-drag-index="${i}">
        <div class="drag-handle" aria-label="Drag to reorder">${I.grip}</div>
        <button class="row-main" data-action="pe-edit" data-i="${i}"><b>${esc(exName(e.exId))}</b><span>${targetLine(e.sets, e.reps, e.rest)}${e.cue ? ' · ' + esc(e.cue) : ''}</span></button>
        <button class="icon-btn" data-action="pe-up" data-i="${i}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>${I.up}</button>
        <button class="icon-btn" data-action="pe-down" data-i="${i}" aria-label="Move down"${i === d.exercises.length - 1 ? ' disabled' : ''}>${I.down}</button>
      </div>`).join('')}</div>` : '<div class="card empty">No exercises yet.</div>'}
    <button class="btn btn-ghost" data-action="pe-add">${I.plus} Add exercise</button>
    <button class="btn btn-text danger" data-action="day-delete">Delete session</button>
  </div>`;
}

function openPeSheet(day, idx) {
  const e = day.exercises[idx];
  openSheet(`<h3>${esc(exName(e.exId))}</h3>
    <div class="form">
      <div><span class="lbl">Sets</span>
        <div class="stepper"><button class="btn" data-action="pe-sets" data-d="-1" aria-label="Fewer sets">−</button><b id="peSets">${e.sets}</b><button class="btn" data-action="pe-sets" data-d="1" aria-label="More sets">+</button></div></div>
      <div><label class="lbl" for="peReps">Reps (e.g. 6–8, 10/leg, 30 s; use commas for per-set targets: 8–10, 10–12)</label>
        <input class="field" id="peReps" data-input="pe" data-f="reps" value="${esc(e.reps)}" autocomplete="off" maxlength="40"></div>
      <div><label class="lbl" for="peRest">Rest time (seconds)</label>
        <input class="field" id="peRest" type="text" inputmode="numeric" data-input="pe" data-f="rest" value="${e.rest}" autocomplete="off" maxlength="4"></div>
      <div><label class="lbl" for="peCue">Form cue (optional)</label>
        <input class="field" id="peCue" data-input="pe" data-f="cue" value="${esc(e.cue)}" placeholder="e.g. Chest up, drive through heels" autocomplete="off" maxlength="120"></div>
    </div>
    <button class="btn btn-accent" data-action="sheet-close">Done</button>
    <button class="btn btn-ghost" data-action="pe-change">${I.swap} Change exercise</button>
    <button class="btn btn-text danger" data-action="pe-remove">Remove from session</button>`,
  { day, idx, onClose: () => render() });
}

function viewLibrary() {
  const used = new Map();
  S.program.days.forEach((d) => d.exercises.forEach((e) => used.set(e.exId, (used.get(e.exId) || 0) + 1)));
  const items = S.library.slice().sort(byName);
  return `<div class="page">
    ${subHead('Exercise library')}
    <p class="muted small">Every exercise you have used is saved here so you can pick it again.</p>
    <button class="btn btn-ghost" data-action="lib-add">${I.plus} New exercise</button>
    ${items.length ? `<div class="card list">${items.map((l) =>
      `<div class="li"><span class="li-body"><b>${esc(l.name)}</b><span>${used.get(l.id) ? 'In your program' : 'Not in program'}</span></span>
        <button class="icon-btn" data-action="lib-rename" data-id="${l.id}" aria-label="Rename">${I.edit}</button>
        <button class="icon-btn danger" data-action="lib-delete" data-id="${l.id}" aria-label="Delete">${I.trash}</button></div>`).join('')}</div>`
      : '<div class="card empty">No exercises yet.</div>'}
  </div>`;
}

/* ---------- Exercise picker ---------- */
function openPicker(title, onPick) {
  openSheet(`<h3>${esc(title)}</h3>
    <input class="field" id="pickSearch" data-input="pick-search" placeholder="Search or type a new exercise" autocomplete="off" autocapitalize="sentences" maxlength="80">
    <div class="pick-list" id="pickList"></div>`, { onPick, q: '' }, true);
  renderPickList();
}
function renderPickList() {
  const list = $('#pickList');
  if (!list || !sheetCtx) return;
  const raw = (sheetCtx.q || '').trim();
  const q = raw.toLowerCase();
  const items = S.library.filter((l) => l.name.toLowerCase().includes(q)).sort(byName);
  const exact = S.library.some((l) => l.name.toLowerCase() === q);
  let html = '';
  if (raw && !exact) html += `<button class="pick new" data-action="pick-new">${I.plus}<span>Create “${esc(raw)}”</span></button>`;
  html += items.map((l) => `<button class="pick" data-action="pick-ex" data-id="${l.id}">${esc(l.name)}</button>`).join('');
  if (!html) html = '<div class="empty">Type a name to create your first exercise.</div>';
  list.innerHTML = html;
}

/* ---------- History ---------- */
const cal = { y: new Date().getFullYear(), m: new Date().getMonth() };

function calendarHtml() {
  const first = new Date(cal.y, cal.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const dim = new Date(cal.y, cal.m + 1, 0).getDate();
  const byDay = {};
  S.sessions.forEach((s) => {
    const d = new Date(s.start);
    if (d.getFullYear() === cal.y && d.getMonth() === cal.m && !byDay[d.getDate()]) byDay[d.getDate()] = s;
  });
  const now = new Date();
  const isThisMonth = now.getFullYear() === cal.y && now.getMonth() === cal.m;
  let cells = WEEK_ORDER.map((w) => `<div class="dow">${DAYS_S[w][0]}</div>`).join('');
  for (let i = 0; i < lead; i++) cells += '<div></div>';
  for (let d = 1; d <= dim; d++) {
    const s = byDay[d];
    const cls = 'cal-d' + (s ? ' has' : '') + (isThisMonth && d === now.getDate() ? ' today' : '');
    cells += s
      ? `<button class="${cls}" data-action="session-open" data-id="${s.id}" aria-label="${d} ${MONTHS[cal.m]}, workout logged">${d}</button>`
      : `<div class="${cls}">${d}</div>`;
  }
  return `<div class="card">
    <div class="cal-head">
      <button class="icon-btn" data-action="cal-prev" aria-label="Previous month">${I.back}</button>
      <b>${MONTHS[cal.m]} ${cal.y}</b>
      <button class="icon-btn" data-action="cal-next" aria-label="Next month">${I.chev}</button>
    </div>
    <div class="cal">${cells}</div>
  </div>`;
}

function viewHistory() {
  return `<div class="page">
    <header class="ph"><h1>History</h1><p>${S.sessions.length} ${S.sessions.length === 1 ? 'session' : 'sessions'} logged</p></header>
    ${calendarHtml()}
    <h2 class="sec">Past sessions</h2>
    ${S.sessions.length ? `<div class="card list">${S.sessions.map((s) =>
      `<button class="li" data-action="session-open" data-id="${s.id}">
        <span class="li-body"><b>${esc(s.name)}</b><span>${DAYS_S[new Date(s.start).getDay()]} ${fmtDate(s.start)} · ${fmtDur(s.end - s.start)}</span></span>
        <span class="li-end"><b>${fmtInt(sessionVolume(s))} kg</b>${sessionSets(s)} sets</span>${I.chev}
      </button>`).join('')}</div>`
      : '<div class="card empty">Finished workouts will appear here.</div>'}
  </div>`;
}

function viewSession(v) {
  const s = sessionById(v.id);
  if (!s) return gone('This session no longer exists.');
  return `<div class="page">
    ${subHead(s.name)}
    <p class="muted small">${fmtDateLong(s.start)} ${new Date(s.start).getFullYear()} · started ${fmtTime(s.start)}</p>
    <div class="tiles">
      <div class="tile"><b>${fmtDur(s.end - s.start)}</b><span>Duration</span></div>
      <div class="tile"><b id="hsSets">${sessionSets(s)}</b><span>Sets</span></div>
      <div class="tile"><b><span id="hsVol">${fmtInt(sessionVolume(s))}</span><small>kg</small></b><span>Volume</span></div>
    </div>
    ${s.exercises.map((e, i) => `<section class="card ex">
      <div class="ex-head">
        <div class="ex-title"><h3>${esc(e.name)}</h3>${e.notes ? `<div class="cue">${esc(e.notes)}</div>` : ''}</div>
        <button class="icon-btn" data-action="exercise-open" data-id="${e.exId}" aria-label="View progress">${I.progress}</button>
      </div>
      <div class="sets">
        <div class="set-head"><span>Set</span><span>kg</span><span>Reps</span><span></span></div>
        ${e.sets.map((st, j) => `<div class="set-row">
          <span class="set-n">${j + 1}</span>
          <input class="num" type="text" inputmode="decimal" autocomplete="off" data-input="hs" data-e="${i}" data-s="${j}" data-f="w" value="${fmtKg(st.w)}" aria-label="Weight in kilograms">
          <input class="num" type="text" inputmode="numeric" autocomplete="off" data-input="hs" data-e="${i}" data-s="${j}" data-f="r" value="${st.r}" aria-label="Reps">
          <button class="icon-btn danger" data-action="hs-del" data-e="${i}" data-s="${j}" aria-label="Delete set">${I.trash}</button>
        </div>`).join('')}
      </div>
      <div class="ex-foot"><button class="chip-btn" data-action="hs-add" data-e="${i}">+ Set</button></div>
    </section>`).join('')}
    ${s.exercises.length ? '' : '<div class="card empty">No sets left in this session.</div>'}
    <div class="card">
      <label class="lbl" for="hsNotes">Session notes</label>
      <textarea class="field" id="hsNotes" rows="2" data-input="hs-notes" placeholder="No notes">${esc(s.notes || '')}</textarea>
    </div>
    <p class="muted small centre">Changes save automatically.</p>
    <button class="btn btn-text danger" data-action="hs-delete">Delete session</button>
  </div>`;
}

/* ---------- Charts (inline SVG, no libraries) ---------- */
let chartSeq = 0;
function lineChart(points) {
  if (!points.length) return '<div class="empty">No data yet.</div>';
  const W = 340, H = 170, pl = 40, pr = 14, pt = 12, pb = 26;
  const vals = points.map((p) => p.v);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  let min = lo, max = hi;
  if (min === max) { min -= 1; max += 1; }
  const padY = (max - min) * 0.12;
  min -= padY; max += padY;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const iw = W - pl - pr, ih = H - pt - pb;
  const x = (p, i) => (points.length === 1 ? pl + iw / 2 : t1 === t0 ? pl + (i / (points.length - 1)) * iw : pl + ((p.t - t0) / (t1 - t0)) * iw);
  const y = (v) => pt + (1 - (v - min) / (max - min)) * ih;
  const r1 = (n) => fmtKg(Math.round(n * 10) / 10);
  const ticks = lo === hi ? [lo] : [lo, (lo + hi) / 2, hi];
  const grid = ticks.map((v) =>
    `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${pl - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${r1(v)}</text>`).join('');
  const pts = points.map((p, i) => `${x(p, i).toFixed(1)},${y(p.v).toFixed(1)}`);
  const id = 'cg' + (++chartSeq);
  const area = points.length > 1
    ? `<path d="M${pts[0]} L${pts.slice(1).join(' L')} L${x(points[points.length - 1], points.length - 1).toFixed(1)},${H - pb} L${x(points[0], 0).toFixed(1)},${H - pb} Z" fill="url(#${id})"/>` : '';
  const line = points.length > 1 ? `<polyline class="line" points="${pts.join(' ')}"/>` : '';
  const dots = points.length <= 40
    ? points.map((p, i) => `<circle class="dot" cx="${x(p, i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3.5"/>`).join('')
    : '';
  const labels = points.length === 1
    ? `<text x="${pl + iw / 2}" y="${H - 6}" text-anchor="middle">${fmtDate(t0)}</text>`
    : `<text x="${pl}" y="${H - 6}" text-anchor="start">${fmtDate(t0)}</text><text x="${W - pr}" y="${H - 6}" text-anchor="end">${fmtDate(t1)}</text>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart from ${fmtDate(t0)} to ${fmtDate(t1)}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C6FF3D" stop-opacity="0.28"/><stop offset="1" stop-color="#C6FF3D" stop-opacity="0"/></linearGradient></defs>
    ${grid}${area}${line}${dots}${labels}</svg>`;
}

/* ---------- Progress ---------- */
let bwShowAll = false;

function viewProgress() {
  const now = new Date();
  const ws = startOfWeek(now).getTime();
  const week = S.sessions.filter((s) => s.start >= ws);
  const planned = S.program.schedule.filter(Boolean).length;
  const weekVol = week.reduce((t, s) => t + sessionVolume(s), 0);
  const st = streak();
  const pbs = allBests();
  const bw = S.bodyweight;
  const latestBw = bw.length ? bw[bw.length - 1] : null;
  const bwList = bw.slice().reverse();
  const shown = bwShowAll ? bwList : bwList.slice(0, 5);

  return `<div class="page">
    <header class="ph"><h1>Progress</h1><p>Week of ${fmtDate(ws)}</p></header>
    <div class="tiles">
      <div class="tile hot"><b>${st}</b><span>Streak (sessions)</span></div>
      <div class="tile"><b>${week.length}<small>/ ${planned}</small></b><span>This week</span></div>
      <div class="tile"><b>${fmtInt(weekVol)}<small>kg</small></b><span>Week volume</span></div>
    </div>
    <p class="muted small">Streak counts sessions in a row without missing a planned day. Rest days never break it.</p>

    <h2 class="sec">Personal bests</h2>
    ${pbs.length ? `<div class="card list">${pbs.map((p) =>
      `<button class="li" data-action="exercise-open" data-id="${p.exId}">
        <span class="li-body"><b>${esc(p.name)}</b><span>Best set ${setLabel(p.best)} · ${fmtDate(p.bestTs)}</span></span>
        <span class="li-end"><b>${fmtKg(Math.round(p.maxE1 * 10) / 10)} kg</b>est. 1RM</span>${I.chev}
      </button>`).join('')}</div>`
      : '<div class="card empty">Finish a workout to see your personal bests and per-exercise charts.</div>'}

    <h2 class="sec">Body weight</h2>
    <div class="card">
      <div class="bw-form">
        <input class="num" id="bwInput" type="text" inputmode="decimal" autocomplete="off" placeholder="Today's weight (kg)" aria-label="Body weight in kilograms">
        <button class="btn btn-accent" data-action="bw-add">Log</button>
      </div>
      ${bw.length ? `<div class="chart-title"><b>Body weight</b><span>${fmtKg(latestBw.kg)} kg</span></div>${lineChart(bw.map((e) => ({ t: new Date(e.date + 'T12:00:00').getTime(), v: e.kg })))}` : '<div class="empty">Log your weight to start a chart.</div>'}
    </div>
    ${bw.length ? `<div class="card list">${shown.map((e) =>
      `<div class="li"><span class="li-body"><b>${fmtKg(e.kg)} kg</b><span>${fmtDate(new Date(e.date + 'T12:00:00').getTime())}</span></span>
        <button class="icon-btn danger" data-action="bw-del" data-id="${e.id}" aria-label="Delete entry">${I.trash}</button></div>`).join('')}
      ${bwList.length > 5 ? `<button class="li" data-action="bw-all"><span class="li-body muted"><b>${bwShowAll ? 'Show fewer' : `Show all ${bwList.length} entries`}</b></span></button>` : ''}</div>` : ''}
  </div>`;
}

function viewExercise(v) {
  const h = exerciseHistory(v.exId);
  const snap = h.length ? (sessionById(h[h.length - 1].id).exercises.find((e) => e.exId === v.exId) || {}).name : '';
  const name = exName(v.exId, snap);
  if (!h.length) return `<div class="page">${subHead(name)}<div class="card empty">No history for this exercise yet.</div></div>`;
  const b = bestsFor(v.exId);
  const r1 = (n) => fmtKg(Math.round(n * 10) / 10);
  return `<div class="page">
    ${subHead(name)}
    <div class="tiles two">
      <div class="tile hot"><b>${b.best.w > 0 ? fmtKg(b.best.w) : 'BW'}<small>${b.best.w > 0 ? 'kg ' : ''}× ${b.best.r}</small></b><span>Best set · ${fmtDate(b.bestTs)}</span></div>
      <div class="tile"><b>${r1(b.maxE1)}<small>kg</small></b><span>Estimated 1RM (Epley)</span></div>
      <div class="tile"><b>${fmtKg(b.maxW)}<small>kg</small></b><span>Heaviest weight</span></div>
      <div class="tile"><b>${b.count}</b><span>Sessions logged</span></div>
    </div>
    <div class="card"><div class="chart-title"><b>Top weight (kg)</b><span>${fmtKg(h[h.length - 1].maxW)}</span></div>${lineChart(h.map((x) => ({ t: x.ts, v: x.maxW })))}</div>
    <div class="card"><div class="chart-title"><b>Estimated 1RM (kg)</b><span>${r1(h[h.length - 1].maxE1)}</span></div>${lineChart(h.map((x) => ({ t: x.ts, v: Math.round(x.maxE1 * 10) / 10 })))}</div>
    <h2 class="sec">Full history</h2>
    <div class="card list">${h.slice().reverse().map((x) =>
      `<button class="li" data-action="session-open" data-id="${x.id}">
        <span class="li-lead" style="width:64px">${fmtDate(x.ts)}</span>
        <span class="li-body"><b>${x.sets.map(setLabel).join(', ')}</b><span>est. 1RM ${r1(x.maxE1)} kg</span></span>${I.chev}
      </button>`).join('')}</div>
  </div>`;
}

/* ---------- Settings ---------- */
function viewSettings() {
  const sw = (key, label, sub) => `<div class="li"><span class="li-body"><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</span>
    <label class="switch"><input type="checkbox" data-change="set-toggle" data-k="${key}"${S.settings[key] ? ' checked' : ''} aria-label="${label}"><i></i></label></div>`;
  return `<div class="page">
    <header class="ph"><h1>Settings</h1></header>
    <h2 class="sec">Profile</h2>
    <div class="card list">
      <button class="li" data-action="user-switch"><span class="avatar sm">${esc(user.name[0])}</span><span class="li-body"><b>${esc(user.name)}</b><span>Switch user</span></span>${I.chev}</button>
    </div>
    <h2 class="sec">Workout</h2>
    <div class="card list">
      <div class="li"><label class="li-body" for="setRest"><b>Default rest time</b><span>Seconds, used for new exercises</span></label>
        <input class="num" id="setRest" style="width:88px" type="text" inputmode="numeric" autocomplete="off" maxlength="4" data-input="set-rest" value="${S.settings.defaultRest}"></div>
      ${sw('sound', 'Rest timer sound', 'Beep when rest ends')}
      ${sw('vibrate', 'Vibration', 'Haptics on ticks and timer (Android)')}
      ${sw('keepAwake', 'Keep screen awake', 'During a workout')}
    </div>
    <h2 class="sec">Display</h2>
    <div class="card list">
      <button class="li" data-action="fit-open"><span class="li-body"><b>Screen fit</b><span>${LAYOUTS[getLayout()]} · fix a gap or cut-off tab bar</span></span>${I.chev}</button>
    </div>
    <h2 class="sec">Sync between phones</h2>
    <div class="card list">
      ${syncCfg ? `<div class="li"><span class="li-body"><b>Sync is on</b><span id="syncStatus">${esc(syncStatusText())}</span></span>
        <button class="chip-btn" data-action="sync-now">Sync now</button></div>
      <button class="li" data-action="sync-invite"><span class="li-body"><b>Invite the other phone</b><span>Show the invite code</span></span>${I.chev}</button>
      <button class="li" data-action="sync-off"><span class="li-body danger"><b>Turn off sync on this phone</b></span></button>`
      : `<button class="li" data-action="sync-setup"><span class="li-body"><b>Set up sync</b><span>See each other's workouts on both phones</span></span>${I.chev}</button>`}
    </div>
    <h2 class="sec">Backup and export</h2>
    <div class="card list">
      <button class="li" data-action="export-json"><span class="li-body"><b>Export backup (JSON)</b><span>Everything: program, history, body weight, settings</span></span>${I.chev}</button>
      <label class="li"><span class="li-body"><b>Import backup</b><span>Restore from a JSON backup file</span></span>${I.chev}
        <input type="file" accept=".json,application/json" data-change="import" hidden></label>
      <button class="li" data-action="export-csv"><span class="li-body"><b>Export history (CSV)</b><span>One row per set, opens in Excel</span></span>${I.chev}</button>
    </div>
    <h2 class="sec">Danger zone</h2>
    <div class="card list">
      <button class="li" data-action="reset"><span class="li-body danger"><b>Reset all data</b><span>Erase everything in ${esc(user.name)}'s profile only</span></span></button>
    </div>
    <p class="muted small centre">Lift Log 1.0 · ${S.sessions.length} ${S.sessions.length === 1 ? 'session' : 'sessions'} in ${esc(user.name)}'s profile on this device.<br>${syncCfg ? 'Synced profiles are also stored in your Supabase project.' : 'No account, no server.'} Export a backup now and then.</p>
  </div>`;
}

/* ---------- Render ---------- */
const TAB_VIEWS = { today: viewToday, program: viewProgram, history: viewHistory, progress: viewProgress, settings: viewSettings };
const SUB_VIEWS = { summary: viewSummary, day: viewDay, library: viewLibrary, session: viewSession, exercise: viewExercise };

function render(animate) {
  const top = topView();
  let html;
  try {
    html = top ? SUB_VIEWS[top.type](top) : TAB_VIEWS[nav.tab]();
  } catch (err) {
    console.error(err);
    html = '<div class="page"><div class="card empty">Something went wrong showing this screen. Your data is safe. Try another tab.</div></div>';
  }
  const keep = mainEl.scrollTop;
  mainEl.innerHTML = html;
  document.querySelectorAll('#tabs .tab').forEach((t) => {
    const on = t.dataset.tab === nav.tab;
    t.classList.toggle('on', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    t.classList.toggle('live', t.dataset.tab === 'today' && !!S.active);
  });
  if (animate) {
    mainEl.scrollTop = 0;
    const page = mainEl.firstElementChild;
    if (page) page.classList.add('enter');
  } else {
    mainEl.scrollTop = keep;
  }
  tickUI();
}

/* ============================================================
   Export / import
   ============================================================ */
function downloadFile(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const viaAnchor = () => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
  };
  try {
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (touch && typeof File === 'function' && navigator.canShare) {
      const file = new File([blob], filename, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: filename }).catch((err) => { if (!err || err.name !== 'AbortError') viaAnchor(); });
        return;
      }
    }
  } catch (e) { /* fall through */ }
  viaAnchor();
}

function exportJson() {
  const data = {
    app: 'liftlog', version: 1, user: user.id, exported: new Date().toISOString(),
    settings: S.settings, program: S.program, library: S.library, sessions: S.sessions, bodyweight: S.bodyweight, active: S.active
  };
  downloadFile(`liftlog-${user.id}-backup-${dateKey(Date.now())}.json`, JSON.stringify(data, null, 2), 'application/json');
}

function exportCsv() {
  if (!S.sessions.length) { toast('No history to export yet'); return; }
  const q = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['Date', 'Start time', 'Session', 'Duration (min)', 'Exercise', 'Set', 'Weight (kg)', 'Reps', 'Volume (kg)', 'Est. 1RM (kg)', 'Exercise notes', 'Session notes']];
  S.sessions.slice().reverse().forEach((s) => {
    const d = new Date(s.start);
    s.exercises.forEach((e) => e.sets.forEach((st, i) => {
      rows.push([dateKey(s.start), `${pad2(d.getHours())}:${pad2(d.getMinutes())}`, s.name, Math.round((s.end - s.start) / 60000), e.name, i + 1,
        fmtKg(st.w), st.r, fmtKg(st.w * st.r), fmtKg(Math.round(e1rm(st.w, st.r) * 10) / 10), e.notes || '', s.notes || '']);
    }));
  });
  downloadFile(`liftlog-${user.id}-history-${dateKey(Date.now())}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
}

async function importJson(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { toast('That file is not a valid backup'); return; }
  if (!data || data.app !== 'liftlog' || !data.program || !Array.isArray(data.program.days) || !Array.isArray(data.sessions)) {
    toast('That file is not a Lift Log backup'); return;
  }
  const ok = await confirmDialog({
    title: 'Import backup?',
    message: `This replaces everything in ${user.name}'s profile${syncCfg ? ' on both synced phones' : ''} with the backup (${data.sessions.length} sessions${data.user && data.user !== user.id ? `, exported from ${(USERS.find((u) => u.id === data.user) || { name: 'another' }).name}'s profile` : ''}).`,
    ok: 'Replace my data'
  });
  if (!ok) return;
  const now = Date.now();
  const keepS = new Set(data.sessions.map((x) => x && x.id));
  const keepB = new Set((data.bodyweight || []).map((x) => x && x.id));
  S.sessions.forEach((x) => { if (!keepS.has(x.id)) meta.delS[x.id] = now; });
  S.bodyweight.forEach((x) => { if (!keepB.has(x.id)) meta.delB[x.id] = now; });
  S.settings = data.settings; S.program = data.program; S.library = data.library || [];
  S.sessions = data.sessions; S.bodyweight = data.bodyweight || []; S.active = data.active || null;
  normalise();
  S.sessions.forEach((x) => { x.mod = now + 1; });
  S.bodyweight.forEach((x) => { x.mod = now + 1; });
  meta.progMod = now;
  await writeEverything();
  markDirty();
  toast('Backup imported');
  go('today');
}

async function writeEverything() {
  try {
    await Promise.all([DB.clear('kv'), DB.clear('sessions'), DB.clear('bodyweight')]);
    await Promise.all([
      DB.put('kv', S.settings, 'settings'), DB.put('kv', S.program, 'program'), DB.put('kv', S.library, 'library'),
      DB.put('kv', meta, 'syncMeta'),
      S.active ? DB.put('kv', S.active, 'active') : Promise.resolve(),
      ...S.sessions.map((s) => DB.put('sessions', s)),
      ...S.bodyweight.map((e) => DB.put('bodyweight', e))
    ]);
  } catch (err) { saveFail(err); }
}

/* ============================================================
   Sync between phones (optional; Supabase REST, no libraries)
   Each profile is stored as one snapshot per sync space. Phones merge
   record by record (newest edit wins, deletions are remembered), so the
   app keeps working offline and catches up when it next has signal.
   ============================================================ */
async function rpc(fn, body, cfg) {
  cfg = cfg || syncCfg;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 20000) : 0;
  let res;
  try {
    res = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl ? ctl.signal : undefined
    });
  } catch (err) {
    throw new Error(navigator.onLine === false ? 'No connection' : 'Could not reach the sync server');
  } finally { clearTimeout(timer); }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).message || ''; } catch (e) { /* ignore */ }
    throw new Error(msg || `Sync server error ${res.status}`);
  }
  return res.json();
}

const snapshot = () => ({
  v: 1, progMod: meta.progMod, program: S.program, library: S.library,
  sessions: S.sessions, bodyweight: S.bodyweight, delS: meta.delS, delB: meta.delB
});

function mergeList(local, remote, delL, delR, stamp) {
  const del = Object.assign({}, delL);
  let ahead = false;
  Object.keys(delR).forEach((id) => { if (!(del[id] >= delR[id])) del[id] = delR[id]; });
  Object.keys(delL).forEach((id) => { if (!(delR[id] >= delL[id])) ahead = true; });
  const map = new Map(local.map((x) => [x.id, x]));
  const localIds = new Set(map.keys());
  const remoteIds = new Set();
  const put = [];
  remote.forEach((r) => {
    if (!r || !r.id) return;
    remoteIds.add(r.id);
    const l = map.get(r.id);
    if (!l) { if (!(del[r.id] >= stamp(r))) { map.set(r.id, r); put.push(r); } }
    else if (stamp(r) > stamp(l)) { map.set(r.id, r); put.push(r); }
    else if (stamp(l) > stamp(r)) ahead = true;
  });
  const remove = [];
  map.forEach((x, id) => {
    if (del[id] >= stamp(x)) { map.delete(id); if (localIds.has(id)) remove.push(id); }
    else if (!remoteIds.has(id)) ahead = true;
  });
  return { list: Array.from(map.values()), del, put: put.filter((x) => map.has(x.id)), remove, ahead };
}

function mergeRemote(r) {
  const ops = [];
  let changed = false, ahead = false;
  if ((r.progMod || 0) > meta.progMod && r.program && Array.isArray(r.program.days)) {
    S.program = r.program; S.library = Array.isArray(r.library) ? r.library : [];
    meta.progMod = r.progMod; changed = true;
  } else if (meta.progMod > (r.progMod || 0)) ahead = true;

  const a = mergeList(S.sessions, (r.sessions || []).filter((x) => x && Array.isArray(x.exercises)), meta.delS, r.delS || {}, (x) => x.mod || x.end || 0);
  const b = mergeList(S.bodyweight, r.bodyweight || [], meta.delB, r.delB || {}, (x) => x.mod || 0);
  S.sessions = a.list; meta.delS = a.del;
  S.bodyweight = b.list; meta.delB = b.del;
  a.put.forEach((x) => ops.push(DB.put('sessions', x)));
  a.remove.forEach((id) => ops.push(DB.del('sessions', id)));
  b.put.forEach((x) => ops.push(DB.put('bodyweight', x)));
  b.remove.forEach((id) => ops.push(DB.del('bodyweight', id)));
  if (a.put.length || a.remove.length || b.put.length || b.remove.length) changed = true;
  if (a.ahead || b.ahead) ahead = true;

  // Make sure exercises from sessions logged on the other phone can be picked here too.
  a.put.forEach((x) => x.exercises.forEach((e) => { if (e.exId && !libById(e.exId)) S.library.push({ id: e.exId, name: e.name || 'Exercise' }); }));
  normalise();
  if (changed) ops.push(DB.put('kv', S.program, 'program'), DB.put('kv', S.library, 'library'));
  return { changed, ahead, done: Promise.all(ops) };
}

function syncStatusText() {
  if (!syncCfg) return 'Off';
  if (sync.busy) return 'Syncing…';
  if (sync.error) return `Last attempt failed: ${sync.error}`;
  if (!meta.lastSync) return 'Not synced yet';
  const same = dateKey(meta.lastSync) === dateKey(Date.now());
  return `Last synced ${same ? 'today' : fmtDate(meta.lastSync)} at ${fmtTime(meta.lastSync)}${meta.dirty ? ' · changes waiting' : ''}`;
}
function updateSyncUI() { const el = $('#syncStatus'); if (el) el.textContent = syncStatusText(); }

async function syncNow(manual) {
  if (!syncCfg || !ready || !user) return;
  if (!DB.db) { if (manual) toast('Storage unavailable, cannot sync'); return; }
  if (sync.busy) return;
  clearTimeout(sync.timer);
  sync.busy = true; sync.error = '';
  updateSyncUI();
  let changedAny = false;
  try {
    for (let attempt = 0; ; attempt++) {
      const rows = await rpc('liftlog_pull', { p_space: syncCfg.space, p_user: user.id });
      const row = Array.isArray(rows) ? rows[0] : rows;
      let ahead = true, version = 0;
      if (row && row.data) {
        version = row.version;
        const m = mergeRemote(row.data);
        ahead = m.ahead;
        if (m.changed) changedAny = true;
        await m.done;
      }
      const seq = meta.seq;
      if (ahead) {
        const v = await rpc('liftlog_push', { p_space: syncCfg.space, p_user: user.id, p_data: snapshot(), p_version: version });
        if (v === -2) throw new Error('The sync server rejected the data');
        if (!(v > 0)) { // the other phone saved in between: pull again and re-merge
          if (attempt >= 3) throw new Error('Both phones are saving at once, try again shortly');
          continue;
        }
      }
      meta.dirty = meta.seq !== seq;
      meta.lastSync = Date.now();
      break;
    }
    if (manual) toast('Synced');
  } catch (err) {
    sync.error = (err && err.message) || 'Sync failed';
    if (manual) toast(sync.error);
  }
  sync.busy = false;
  saveMeta();
  if (changedAny) {
    const ae = document.activeElement;
    const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA');
    if (!typing && sheetEl.hidden && modalEl.hidden && !drag) render();
  }
  updateSyncUI();
  if (meta.dirty && !sync.error) scheduleSync(4000);
}

const b64 = {
  enc: (str) => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (str) => decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/'))))
};
const inviteCode = () => 'LL1.' + b64.enc(JSON.stringify({ u: syncCfg.url, k: syncCfg.key, s: syncCfg.space }));
function parseInvite(text) {
  try {
    const m = String(text || '').replace(/\s+/g, '').match(/LL1\.([A-Za-z0-9_-]+)/);
    const o = JSON.parse(b64.dec(m[1]));
    return o && o.u && o.k && o.s ? { url: o.u, key: o.k, space: o.s } : null;
  } catch (e) { return null; }
}
async function enableSync(cfg) {
  toast('Connecting…');
  try {
    await rpc('liftlog_pull', { p_space: cfg.space, p_user: user.id }, cfg);
  } catch (err) {
    toast(`Could not connect: ${err.message}`);
    return false;
  }
  syncCfg = cfg;
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(cfg)); } catch (e) { toast('Could not save sync settings on this phone'); }
  closeSheet();
  render();
  await syncNow(true);
  return true;
}

/* ============================================================
   Actions (click)
   ============================================================ */
const curDay = () => { const t = topView(); return t && t.type === 'day' ? dayById(t.id) : null; };
const curSession = () => { const t = topView(); return t && t.type === 'session' ? sessionById(t.id) : null; };

const actions = {
  'user-pick'(el) { const u = USERS.find((x) => x.id === el.dataset.id); if (u && !user) startUser(u); },
  'user-switch'() { location.reload(); }, // the user picker shows on every start
  'update-reload'() {
    // Come straight back to the same profile after loading the new version.
    try { if (user) sessionStorage.setItem('liftlog-resume-user', user.id); } catch (e) { /* ignore */ }
    location.reload();
  },
  tab(el) { if (ready) go(el.dataset.tab); },
  back() { back(); },
  'sheet-close'() { closeSheet(); },
  'modal-ok'() { closeModal(true); },
  'modal-cancel'() { closeModal(null); },
  'modal-prompt-ok'() { const i = $('#promptInput'); closeModal(i ? i.value.trim() : null); },

  /* Today / workout */
  start(el) { startWorkout(el.dataset.id || null); },
  'wk-finish'() { finishWorkout(); },
  async 'wk-discard'() {
    const ok = await confirmDialog({ title: 'Discard workout?', message: 'Everything logged in this session will be lost.', ok: 'Discard' });
    if (ok) discardWorkout();
  },
  'wk-add'() {
    openPicker('Add exercise', (exId) => {
      let tpl = null;
      S.program.days.some((d) => (tpl = d.exercises.find((e) => e.exId === exId)));
      S.active.exercises.push(tpl ? makeActiveEx(exId, tpl.sets, tpl.reps, tpl.rest, tpl.cue) : makeActiveEx(exId, 2, '8–12', S.settings.defaultRest, ''));
      persist.active();
      render();
      const cards = mainEl.querySelectorAll('.ex');
      if (cards.length) cards[cards.length - 1].scrollIntoView({ block: 'center' });
    });
  },
  'ex-menu'(el) {
    const i = +el.dataset.i;
    const ex = S.active.exercises[i];
    const n = S.active.exercises.length;
    openSheet(`<h3>${esc(ex.name)}</h3>
      <div class="card list">
        <button class="li" data-action="wk-swap"><span class="li-body"><b>Swap exercise</b><span>For this session only</span></span>${I.swap}</button>
        <button class="li" data-action="wk-skip"><span class="li-body"><b>Skip exercise</b><span>Leave it out today</span></span>${I.skip}</button>
        ${i > 0 ? `<button class="li" data-action="wk-up"><span class="li-body"><b>Move up</b></span>${I.up}</button>` : ''}
        ${i < n - 1 ? `<button class="li" data-action="wk-down"><span class="li-body"><b>Move down</b></span>${I.down}</button>` : ''}
        <button class="li" data-action="wk-remove"><span class="li-body danger"><b>Remove from this session</b></span></button>
      </div>
      <button class="btn btn-ghost" data-action="sheet-close">Cancel</button>`, { i });
  },
  async 'wk-swap'() {
    const i = sheetCtx.i;
    closeSheet();
    const ex = S.active.exercises[i];
    if (ex.sets.some((s) => s.done)) {
      const ok = await confirmDialog({ title: 'Swap exercise?', message: 'Sets already ticked for this exercise will be cleared.', ok: 'Swap', danger: false });
      if (!ok) return;
    }
    openPicker('Swap exercise', (exId) => {
      const target = S.active.exercises[i];
      if (!target) return;
      target.exId = exId; target.name = exName(exId); target.cue = '';
      target.sets = prefillSets(exId, Math.max(1, target.sets.length));
      persist.active();
      render();
      toast('Swapped for this session');
    });
  },
  'wk-skip'() {
    const ex = S.active.exercises[sheetCtx.i];
    closeSheet();
    ex.skipped = true;
    persist.active(); render();
  },
  'wk-unskip'(el) { S.active.exercises[+el.dataset.i].skipped = false; persist.active(); render(); },
  'wk-up'() { const i = sheetCtx.i; closeSheet(); if (move(S.active.exercises, i, i - 1)) { persist.active(); render(); } },
  'wk-down'() { const i = sheetCtx.i; closeSheet(); if (move(S.active.exercises, i, i + 1)) { persist.active(); render(); } },
  async 'wk-remove'() {
    const i = sheetCtx.i;
    closeSheet();
    const ex = S.active.exercises[i];
    const ok = await confirmDialog({ title: 'Remove exercise?', message: `${ex.name} will be removed from this session.`, ok: 'Remove' });
    if (!ok) return;
    S.active.exercises.splice(S.active.exercises.indexOf(ex), 1);
    persist.active(); render();
  },
  tick(el) {
    const row = el.closest('.set-row');
    const ex = S.active.exercises[+row.dataset.i];
    const set = ex.sets[+row.dataset.s];
    if (!set.done) {
      if (String(set.r).trim() === '' || !(num(set.r) > 0)) {
        row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake');
        const r = row.querySelector('[data-f="r"]');
        if (r) r.focus();
        toast('Enter your reps first');
        return;
      }
      set.done = true;
      unlockAudio();
      vib(15);
      startRest(ex);
      const prior = bestsFor(ex.exId);
      if (prior.count && e1rm(num(set.w), Math.round(num(set.r))) > prior.maxE1 + 0.01) toast('New personal best!');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    } else {
      set.done = false;
    }
    persist.active();
    row.classList.toggle('done', set.done);
    el.setAttribute('aria-pressed', String(set.done));
    const card = row.closest('.ex');
    if (card) card.classList.toggle('complete', ex.sets.every((s) => s.done));
    updateWkProgress();
  },
  'set-add'(el) {
    const ex = S.active.exercises[+el.dataset.i];
    const prev = ex.sets[ex.sets.length - 1];
    ex.sets.push({ w: prev ? prev.w : '', r: prev ? prev.r : '', done: false });
    persist.active(); render();
  },
  async 'set-remove'(el) {
    const ex = S.active.exercises[+el.dataset.i];
    if (ex.sets.length <= 1) { toast('Use the ⋯ menu to skip or remove the exercise'); return; }
    if (ex.sets[ex.sets.length - 1].done) {
      const ok = await confirmDialog({ title: 'Delete completed set?', message: 'The last set is already ticked.', ok: 'Delete' });
      if (!ok) return;
    }
    ex.sets.pop();
    persist.active(); render();
  },
  'toggle-notes'(el) {
    const i = +el.dataset.i;
    const ex = S.active.exercises[i];
    ex.showNotes = !(ex.showNotes || ex.notes);
    if (!ex.showNotes && ex.notes) { ex.showNotes = true; }
    persist.active(); render();
    const ta = mainEl.querySelector(`textarea[data-input="ex-notes"][data-i="${i}"]`);
    if (ta && ex.showNotes) ta.focus();
  },
  'rest-add'() { const r = S.active && S.active.rest; if (r) { r.endsAt += 15000; r.total += 15000; persist.active(); tickUI(); vib(10); } },
  'rest-skip'() { if (S.active) { S.active.rest = null; persist.active(); tickUI(); } },

  /* Program */
  sched(el) {
    const wd = +el.dataset.wd;
    const cur = S.program.schedule[wd];
    openSheet(`<h3>${DAYS[wd]}</h3>
      <div class="card list">
        ${S.program.days.map((d) => `<button class="li${cur === d.id ? ' sel' : ''}" data-action="sched-set" data-id="${d.id}"><span class="li-body"><b>${esc(d.name)}</b></span>${cur === d.id ? I.check : ''}</button>`).join('')}
        <button class="li${cur ? '' : ' sel'}" data-action="sched-set" data-id=""><span class="li-body"><b>Rest day</b></span>${cur ? '' : I.check}</button>
      </div>
      <button class="btn btn-ghost" data-action="sheet-close">Cancel</button>`, { wd });
  },
  'sched-set'(el) {
    S.program.schedule[sheetCtx.wd] = el.dataset.id || null;
    persist.program();
    closeSheet(); render();
  },
  'day-open'(el) { push({ type: 'day', id: el.dataset.id }); },
  async 'day-add'() {
    const name = await promptText({ title: 'New session', placeholder: 'e.g. Full body', ok: 'Create' });
    if (!name) return;
    const day = { id: 'd' + uid(), name, exercises: [] };
    S.program.days.push(day);
    persist.program();
    push({ type: 'day', id: day.id });
  },
  'day-up'(el) { const i = +el.dataset.i; if (move(S.program.days, i, i - 1)) { persist.program(); render(); } },
  'day-down'(el) { const i = +el.dataset.i; if (move(S.program.days, i, i + 1)) { persist.program(); render(); } },
  'day-wd'(el) {
    const d = curDay(); if (!d) return;
    const wd = +el.dataset.wd;
    S.program.schedule[wd] = S.program.schedule[wd] === d.id ? null : d.id;
    persist.program(); render();
  },
  async 'day-delete'() {
    const d = curDay(); if (!d) return;
    const ok = await confirmDialog({ title: 'Delete session?', message: `“${d.name}” will be removed from your program. Past workouts stay in your history.`, ok: 'Delete' });
    if (!ok) return;
    S.program.days = S.program.days.filter((x) => x.id !== d.id);
    S.program.schedule = S.program.schedule.map((id) => (id === d.id ? null : id));
    persist.program();
    back();
  },
  'pe-add'() {
    const d = curDay(); if (!d) return;
    openPicker('Add exercise', (exId) => {
      d.exercises.push({ id: uid(), exId, sets: 2, reps: '8–12', rest: S.settings.defaultRest, cue: '' });
      persist.program(); render();
      openPeSheet(d, d.exercises.length - 1);
    });
  },
  'pe-edit'(el) { const d = curDay(); if (d) openPeSheet(d, +el.dataset.i); },
  'pe-up'(el) { const d = curDay(); const i = +el.dataset.i; if (d && move(d.exercises, i, i - 1)) { persist.program(); render(); } },
  'pe-down'(el) { const d = curDay(); const i = +el.dataset.i; if (d && move(d.exercises, i, i + 1)) { persist.program(); render(); } },
  'pe-sets'(el) {
    const e = sheetCtx.day.exercises[sheetCtx.idx];
    e.sets = Math.min(10, Math.max(1, e.sets + (+el.dataset.d)));
    $('#peSets').textContent = e.sets;
    persist.program();
    vib(8);
  },
  'pe-change'() {
    const { day, idx } = sheetCtx;
    closeSheet();
    openPicker('Change exercise', (exId) => {
      if (!day.exercises[idx]) return;
      day.exercises[idx].exId = exId;
      persist.program(); render();
    });
  },
  async 'pe-remove'() {
    const { day, idx } = sheetCtx;
    const e = day.exercises[idx];
    closeSheet();
    const ok = await confirmDialog({ title: 'Remove exercise?', message: `${exName(e.exId)} will be removed from “${day.name}”.`, ok: 'Remove' });
    if (!ok) return;
    day.exercises.splice(day.exercises.indexOf(e), 1);
    persist.program(); render();
  },
  'lib-open'() { push({ type: 'library' }); },
  async 'lib-add'() {
    const name = await promptText({ title: 'New exercise', placeholder: 'Exercise name', ok: 'Add' });
    if (!name) return;
    const before = S.library.length;
    addToLibrary(name);
    if (S.library.length === before) toast('Already in your library');
    render();
  },
  async 'lib-rename'(el) {
    const l = libById(el.dataset.id); if (!l) return;
    const name = await promptText({ title: 'Rename exercise', value: l.name });
    if (!name || name === l.name) return;
    if (S.library.some((x) => x.id !== l.id && x.name.toLowerCase() === name.toLowerCase())) { toast('That name is already used'); return; }
    l.name = name;
    persist.library();
    S.sessions.forEach((s) => { let hit = false; s.exercises.forEach((e) => { if (e.exId === l.id) { e.name = name; hit = true; } }); if (hit) persist.session(s); });
    if (S.active) { S.active.exercises.forEach((e) => { if (e.exId === l.id) e.name = name; }); persist.active(); }
    render();
  },
  async 'lib-delete'(el) {
    const l = libById(el.dataset.id); if (!l) return;
    if (S.program.days.some((d) => d.exercises.some((e) => e.exId === l.id))) { toast('Remove it from your program first'); return; }
    const ok = await confirmDialog({ title: 'Delete exercise?', message: `“${l.name}” will be removed from the library. Past workouts keep their history.`, ok: 'Delete' });
    if (!ok) return;
    S.library = S.library.filter((x) => x.id !== l.id);
    persist.library(); render();
  },
  'pick-ex'(el) { const cb = sheetCtx.onPick; closeSheet(); cb(el.dataset.id); },
  'pick-new'() {
    const cb = sheetCtx.onPick;
    const lib = addToLibrary(sheetCtx.q);
    closeSheet();
    if (lib) cb(lib.id);
  },

  /* History */
  'cal-prev'() { cal.m--; if (cal.m < 0) { cal.m = 11; cal.y--; } render(); },
  'cal-next'() { cal.m++; if (cal.m > 11) { cal.m = 0; cal.y++; } render(); },
  'session-open'(el) { push({ type: 'session', id: el.dataset.id }); },
  async 'hs-del'(el) {
    const s = curSession(); if (!s) return;
    const e = s.exercises[+el.dataset.e];
    const st = e.sets[+el.dataset.s];
    const ok = await confirmDialog({ title: 'Delete set?', message: `${e.name}: ${setLabel(st)}`, ok: 'Delete' });
    if (!ok) return;
    e.sets.splice(e.sets.indexOf(st), 1);
    if (!e.sets.length) s.exercises.splice(s.exercises.indexOf(e), 1);
    persist.session(s); render();
  },
  'hs-add'(el) {
    const s = curSession(); if (!s) return;
    const e = s.exercises[+el.dataset.e];
    const prev = e.sets[e.sets.length - 1];
    e.sets.push({ w: prev ? prev.w : 0, r: prev ? prev.r : 0 });
    persist.session(s); render();
  },
  async 'hs-delete'() {
    const s = curSession(); if (!s) return;
    const ok = await confirmDialog({ title: 'Delete session?', message: `${s.name} on ${fmtDate(s.start)} will be permanently deleted.`, ok: 'Delete' });
    if (!ok) return;
    S.sessions = S.sessions.filter((x) => x.id !== s.id);
    persist.sessionDel(s.id);
    back();
  },

  /* Progress */
  'exercise-open'(el) { push({ type: 'exercise', exId: el.dataset.id }); },
  'bw-add'() {
    const input = $('#bwInput');
    const kg = num(input && input.value);
    if (!(kg > 0) || kg > 500) { toast('Enter your weight in kg'); if (input) input.focus(); return; }
    const date = dateKey(Date.now());
    const entry = { id: date, date, kg: Math.round(kg * 100) / 100 };
    S.bodyweight = S.bodyweight.filter((e) => e.id !== date);
    S.bodyweight.push(entry);
    S.bodyweight.sort((a, b) => (a.date < b.date ? -1 : 1));
    persist.bw(entry);
    vib(15);
    render();
    toast('Body weight logged');
  },
  async 'bw-del'(el) {
    const e = S.bodyweight.find((x) => x.id === el.dataset.id); if (!e) return;
    const ok = await confirmDialog({ title: 'Delete entry?', message: `${fmtKg(e.kg)} kg on ${fmtDate(new Date(e.date + 'T12:00:00').getTime())}`, ok: 'Delete' });
    if (!ok) return;
    S.bodyweight = S.bodyweight.filter((x) => x.id !== e.id);
    persist.bwDel(e.id); render();
  },
  'bw-all'() { bwShowAll = !bwShowAll; render(); },

  'partner-open'() {
    const other = otherUser();
    const p = partner && partner.last;
    openSheet(`<h3>${esc(other.name)}'s last workout</h3>
      ${p ? `<p class="muted small">${esc(p.name)} · ${DAYS_S[new Date(p.start).getDay()]} ${fmtDate(p.start)} · ${fmtDur(p.end - p.start)} · ${fmtInt(sessionVolume(p))} kg${p.pbs ? ` · ${p.pbs} new personal ${p.pbs === 1 ? 'best' : 'bests'}` : ''}</p>
      <div class="card list">${p.exercises.map((e) => `<div class="li"><span class="li-body"><b>${esc(e.name)}</b><span>${e.sets.map(setLabel).join(', ')}</span></span></div>`).join('')}</div>
      ${p.notes ? `<p class="muted small">“${esc(p.notes)}”</p>` : ''}`
      : `<p class="muted">Nothing to show yet.</p>`}
      <button class="btn" data-action="partner-profile">Open ${esc(other.name)}'s profile</button>
      <button class="btn btn-ghost" data-action="sheet-close">Close</button>`, {});
  },
  'partner-profile'() {
    try { sessionStorage.setItem('liftlog-resume-user', otherUser().id); } catch (e) { /* ignore */ }
    location.reload();
  },

  /* Screen fit */
  'fit-open'() {
    const cur = getLayout();
    openSheet(`<h3>Screen fit</h3>
      <p class="muted small">If the tab bar floats above the bottom edge or is cut off, try another layout. You will be asked to confirm, and it switches back by itself if you do not.</p>
      <div class="card list">${Object.keys(LAYOUTS).map((k) =>
        `<button class="li${k === cur ? ' sel' : ''}" data-action="fit-set" data-mode="${k}"><span class="li-body"><b>${LAYOUTS[k]}</b></span>${k === cur ? I.check : ''}</button>`).join('')}</div>
      <p class="muted small">Measurements for troubleshooting (screenshot this):</p>
      <pre class="diag" id="diag">${esc(screenReport())}</pre>
      <button class="btn btn-ghost" data-action="sheet-close">Close</button>`, {});
  },
  async 'fit-set'(el) {
    const mode = el.dataset.mode;
    const before = getLayout();
    closeSheet();
    if (mode === before) return;
    applyLayout(mode);
    const timer = setTimeout(() => closeModal(null), 12000);
    const keep = await confirmDialog({
      title: `Keep “${LAYOUTS[mode]}”?`,
      message: 'Look at the tab bar behind this box. Keep this layout only if the bar sits at the bottom edge and nothing is cut off. Otherwise it switches back in 12 seconds.',
      ok: 'Keep', danger: false
    });
    clearTimeout(timer);
    if (keep) { try { localStorage.setItem(LAYOUT_KEY, mode); } catch (e) { /* ignore */ } }
    else applyLayout(before);
    render();
  },

  /* Sync */
  'sync-setup'() {
    openSheet(`<h3>Sync between phones</h3>
      <p class="muted small">Joining? Paste the invite code sent from the other phone.</p>
      <textarea class="field" id="syncInvite" rows="3" placeholder="Invite code (starts with LL1.)" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
      <button class="btn btn-accent" data-action="sync-join">Join with invite code</button>
      <p class="muted small">First phone? Enter your Supabase project details (see supabase-setup.sql).</p>
      <input class="field" id="syncUrl" type="url" inputmode="url" placeholder="Project URL, e.g. https://abcd.supabase.co" autocapitalize="off" autocomplete="off" spellcheck="false">
      <input class="field" id="syncKey" placeholder="Publishable (anon) key" autocapitalize="off" autocomplete="off" spellcheck="false">
      <button class="btn" data-action="sync-create">Start syncing</button>
      <button class="btn btn-text" data-action="sheet-close">Cancel</button>`, {}, false);
  },
  async 'sync-join'() {
    const cfg = parseInvite($('#syncInvite').value);
    if (!cfg) { toast('That invite code is not valid'); return; }
    await enableSync(cfg);
  },
  async 'sync-create'() {
    const url = $('#syncUrl').value.trim().replace(/\/+$/, '');
    const key = $('#syncKey').value.trim();
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) { toast('Enter the project URL, starting with https://'); return; }
    if (key.length < 20) { toast('Paste the publishable (anon) key'); return; }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const space = Array.from(bytes, (x) => pad2(x.toString(16))).join('');
    await enableSync({ url, key, space });
  },
  'sync-now'() { syncNow(true); },
  'sync-invite'() {
    openSheet(`<h3>Invite the other phone</h3>
      <p class="muted small">Send this code to the other phone. There, open Settings, tap Set up sync, paste it and tap Join. Anyone with this code can read and change your synced data, so only share it with each other.</p>
      <textarea class="field" id="inviteText" rows="5" readonly>${esc(inviteCode())}</textarea>
      <button class="btn btn-accent" data-action="sync-share">Send code</button>
      <button class="btn btn-ghost" data-action="sheet-close">Done</button>`, {});
  },
  async 'sync-share'() {
    const code = inviteCode();
    try {
      if (navigator.share) { await navigator.share({ text: code }); return; }
      await navigator.clipboard.writeText(code);
      toast('Invite code copied');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      const t = $('#inviteText');
      if (t) { t.focus(); t.select(); }
      toast('Select and copy the code');
    }
  },
  async 'sync-off'() {
    const ok = await confirmDialog({ title: 'Turn off sync?', message: 'This phone stops syncing both profiles. Everything already on this phone stays here.', ok: 'Turn off' });
    if (!ok) return;
    syncCfg = null;
    clearTimeout(sync.timer);
    try { localStorage.removeItem(SYNC_KEY); } catch (e) { /* ignore */ }
    render();
  },

  /* Settings */
  'export-json'() { exportJson(); },
  'export-csv'() { exportCsv(); },
  async reset() {
    const ok = await confirmDialog({ title: 'Reset all data?', message: `This erases ${user.name}'s program changes, workouts, body-weight entries and settings${syncCfg ? ', on both synced phones' : ''}. The other profile is not touched. It cannot be undone.`, ok: 'Continue' });
    if (!ok) return;
    const sure = await confirmDialog({ title: 'Are you absolutely sure?', message: 'Export a backup first if you might want this data again.', ok: 'Erase everything' });
    if (!sure) return;
    const now = Date.now();
    S.sessions.forEach((x) => { meta.delS[x.id] = now; });
    S.bodyweight.forEach((x) => { meta.delB[x.id] = now; });
    meta.progMod = now;
    S.settings = Object.assign({}, DEFAULT_SETTINGS);
    S.sessions = []; S.bodyweight = []; S.active = null;
    seedProgram();
    await writeEverything();
    markDirty();
    syncWake();
    toast('All data reset');
    go('today');
  }
};

/* ============================================================
   Input handlers
   ============================================================ */
const inputs = {
  set(el) {
    const row = el.closest('.set-row');
    if (!row || !S.active) return;
    S.active.exercises[+row.dataset.i].sets[+row.dataset.s][el.dataset.f] = el.value;
    persist.active();
  },
  'ex-notes'(el) { if (S.active) { S.active.exercises[+el.dataset.i].notes = el.value; persist.active(); } },
  'wk-notes'(el) { if (S.active) { S.active.notes = el.value; persist.active(); } },
  'day-name'(el) { const d = curDay(); if (d) { d.name = el.value.trim() || 'Untitled session'; persist.program(); } },
  pe(el) {
    if (!sheetCtx || !sheetCtx.day) return;
    const e = sheetCtx.day.exercises[sheetCtx.idx];
    const f = el.dataset.f;
    if (f === 'rest') e.rest = Math.min(3600, Math.round(num(el.value)));
    else e[f] = el.value.trim();
    persist.program();
  },
  'pick-search'(el) { if (sheetCtx) { sheetCtx.q = el.value; renderPickList(); } },
  hs(el) {
    const s = curSession(); if (!s) return;
    const st = s.exercises[+el.dataset.e].sets[+el.dataset.s];
    if (el.dataset.f === 'w') st.w = num(el.value); else st.r = Math.round(num(el.value));
    persist.session(s);
    const v = $('#hsVol'); if (v) v.textContent = fmtInt(sessionVolume(s));
  },
  'hs-notes'(el) { const s = curSession(); if (s) { s.notes = el.value; persist.session(s); } },
  'set-rest'(el) { S.settings.defaultRest = Math.min(3600, Math.max(0, Math.round(num(el.value)))); persist.settings(); }
};

const changes = {
  'set-toggle'(el) {
    S.settings[el.dataset.k] = el.checked;
    persist.settings();
    if (el.dataset.k === 'sound' && el.checked) { unlockAudio(); beep(); }
    if (el.dataset.k === 'vibrate' && el.checked) vib(30);
    syncWake();
  },
  import(el) { const f = el.files && el.files[0]; el.value = ''; if (f) importJson(f); }
};

/* ============================================================
   Drag to reorder (pointer events; up/down buttons are the fallback)
   ============================================================ */
let drag = null;
function reorder(kind, from, to) {
  if (kind === 'days') { if (move(S.program.days, from, to)) persist.program(); }
  else if (kind === 'pe') { const d = curDay(); if (d && move(d.exercises, from, to)) persist.program(); }
}
document.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest && e.target.closest('.drag-handle');
  if (!handle || drag) return;
  const item = handle.closest('.drag-item');
  const list = item && item.parentElement;
  if (!list || !list.dataset.drag) return;
  const items = Array.from(list.children).filter((c) => c.classList.contains('drag-item'));
  const rects = items.map((c) => c.getBoundingClientRect());
  const from = items.indexOf(item);
  const gap = items.length > 1 ? rects[1].top - rects[0].bottom : 0;
  drag = { handle, item, list, items, rects, from, to: from, gap, startY: e.clientY, pid: e.pointerId };
  try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  item.classList.add('dragging');
  vib(10);
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  const dy = e.clientY - drag.startY;
  const r = drag.rects[drag.from];
  drag.item.style.transform = `translateY(${dy}px)`;
  const centre = r.top + r.height / 2 + dy;
  let to = drag.from;
  drag.items.forEach((el, i) => {
    if (i === drag.from) return;
    const ri = drag.rects[i];
    const mid = ri.top + ri.height / 2;
    let shift = 0;
    if (i > drag.from && centre > mid) { shift = -(r.height + drag.gap); to = Math.max(to, i); }
    else if (i < drag.from && centre < mid) { shift = r.height + drag.gap; to = Math.min(to, i); }
    el.style.transform = shift ? `translateY(${shift}px)` : '';
  });
  drag.to = to;
  e.preventDefault();
});
const endDrag = (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  const d = drag;
  drag = null;
  d.items.forEach((el) => { el.style.transform = ''; });
  d.item.classList.remove('dragging');
  if (e.type === 'pointerup' && d.to !== d.from) { reorder(d.list.dataset.drag, d.from, d.to); vib(10); }
  render();
};
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

/* ============================================================
   Global event wiring
   ============================================================ */
document.addEventListener('click', (e) => {
  const el = e.target.closest && e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  try {
    const out = fn(el, e);
    if (out && out.catch) out.catch((err) => console.error(err));
  } catch (err) { console.error(err); }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  const fn = el && el.dataset && inputs[el.dataset.input];
  if (fn) { try { fn(el); } catch (err) { console.error(err); } }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  const fn = el && el.dataset && changes[el.dataset.change];
  if (fn) { try { fn(el); } catch (err) { console.error(err); } }
});
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el && el.classList && el.classList.contains('num')) setTimeout(() => { try { el.select(); } catch (err) { /* ignore */ } }, 0);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target && e.target.id === 'promptInput') { e.preventDefault(); actions['modal-prompt-ok'](); }
  else if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('num')) e.target.blur();
  else if (e.key === 'Escape') { if (!modalEl.hidden) closeModal(null); else if (!sheetEl.hidden) closeSheet(); }
});
document.addEventListener('visibilitychange', () => {
  if (ready && document.visibilityState === 'hidden' && meta.dirty) syncNow(false);
  if (ready && document.visibilityState === 'visible') { tickUI(); syncWake(); syncNow(false); loadPartner(false); if (!topView() && nav.tab === 'today' && !S.active) render(); }
});

window.addEventListener('online', () => { if (ready) syncNow(false); });

/* Screen sizing.
   Sheets and dialogs are kept above the on-screen keyboard (--vvh).
   Some iPhones report the installed app as shorter than the screen, leaving a
   gap under the tab bar. Stretching the app blindly made it worse (the bar got
   cut off), so the layout is now a per-phone choice in Settings > Screen fit,
   with measurements shown there and an automatic revert if a choice is not kept. */
const LAYOUT_KEY = 'liftlog-layout';
const LAYOUTS = { standard: 'Standard', tall: 'Tall page', lvh: 'Large viewport' };
function getLayout() { try { const v = localStorage.getItem(LAYOUT_KEY); return LAYOUTS[v] ? v : 'standard'; } catch (e) { return 'standard'; } }
function applyLayout(mode) {
  const root = document.documentElement;
  Object.keys(LAYOUTS).forEach((k) => root.classList.toggle('lay-' + k, k === mode && k !== 'standard'));
  fitScreen();
}
function fitScreen() {
  const root = document.documentElement;
  root.style.setProperty('--screen-h', Math.max(screen.width, screen.height) + 'px');
  const vv = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  root.style.setProperty('--vvh', vv + 'px');
}
function screenReport() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const insets = `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
  probe.remove();
  const app = $('#app').getBoundingClientRect();
  const tabs = $('#tabs').getBoundingClientRect();
  const vv = window.visualViewport;
  const r = (n) => Math.round(n * 10) / 10;
  const ios = (navigator.userAgent.match(/OS (\d+[_.]\d+)/) || [])[1] || '?';
  return [
    `layout: ${getLayout()}`,
    `standalone: ${navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)}`,
    `screen: ${screen.width} x ${screen.height} @${window.devicePixelRatio}`,
    `inner: ${window.innerWidth} x ${window.innerHeight}`,
    `outer: ${window.outerWidth} x ${window.outerHeight}`,
    `doc: ${document.documentElement.clientWidth} x ${document.documentElement.clientHeight}`,
    `visual: ${vv ? `${r(vv.width)} x ${r(vv.height)} top ${r(vv.offsetTop)} page ${r(vv.pageTop)} scale ${r(vv.scale)}` : 'n/a'}`,
    `insets t r b l: ${insets}`,
    `app: top ${r(app.top)} height ${r(app.height)}`,
    `tabs: top ${r(tabs.top)} bottom ${r(tabs.bottom)}`,
    `scroll: ${r(window.scrollY)} of ${document.documentElement.scrollHeight}`,
    `ios: ${ios}`
  ].join('\n');
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitScreen);
window.addEventListener('resize', fitScreen);
window.addEventListener('orientationchange', () => setTimeout(fitScreen, 300));
window.addEventListener('pageshow', fitScreen);
applyLayout(getLayout());

/* ============================================================
   Boot
   ============================================================ */
function showUserPicker() {
  $('#tabs').hidden = true;
  mainEl.innerHTML = `<div class="page picker enter">
    <div class="picker-head"><div class="title-xl">Who's training?</div><p class="muted">Each profile has its own program, history and settings.</p></div>
    ${USERS.map((u) => `<button class="card user" data-action="user-pick" data-id="${u.id}">
      <span class="avatar">${esc(u.name[0])}</span><b>${esc(u.name)}</b>${I.chev}</button>`).join('')}
  </div>`;
}

async function startUser(u) {
  user = u;
  mainEl.innerHTML = '<div class="boot">Loading…</div>';
  await loadAll();
  ready = true;
  $('#tabs').hidden = false;
  nav.tab = 'today'; nav.stack = [];
  render(true);
  setInterval(tickUI, 250);
  syncWake();
  vib(10);
  syncNow(false);
  loadPartner(true);
}

/* ---------- App updates ----------
   The service worker shows the saved copy first and fetches new files in the
   background. When it finds a newer version it tells the page, which offers a
   one-tap reload instead of waiting for the next launch. */
let updateTimer = 0;
function updateReady() {
  clearTimeout(updateTimer);
  updateTimer = setTimeout(() => { const b = $('#update'); if (b) b.hidden = false; }, 1500); // let all files finish saving
}
function watchForUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'liftlog-update') updateReady(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) updateReady(); });
}

function boot() {
  watchForUpdates();
  let resume = null;
  try { resume = sessionStorage.getItem('liftlog-resume-user'); sessionStorage.removeItem('liftlog-resume-user'); } catch (e) { /* ignore */ }
  const resumeUser = resume && USERS.find((u) => u.id === resume);
  if (resumeUser) { $('#tabs').hidden = true; startUser(resumeUser); } else
  showUserPicker();
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* ignore */ }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered', err));
  }
}
boot();

})();
