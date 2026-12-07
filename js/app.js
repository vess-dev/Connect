/* Akin: the interface. Rules, generation and codes live in engine.js. */
(function () {
  'use strict';

  const A = window.Akin;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const svg = (id, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); if (cls) s.setAttribute('class', cls); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.appendChild(u); return s; };
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: play on without saving */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const DIFF_NOTES = {
    beginner: 'Plain categories and everyday words. No tile fits two groups.',
    easy: 'Broader categories, and now and then a visible letter pattern.',
    medium: 'Missing words, rhymes and a few red herrings.',
    hard: 'Planned decoys, double meanings and trickier wordplay.',
  };

  // ------------------------------------------------------------------ settings

  const settings = Object.assign({
    theme: 'system', timer: true, autoPause: true, unlimited: false, tools: 'auto', shapes: true, motion: false, sound: false,
    size: 4, diff: 'easy', us: /^en-US$/i.test(navigator.language || ''), histOpen: true,
  }, LS.get('akin.settings', {}));
  const saveSettings = () => { LS.set('akin.settings', settings); applySettings(); };
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const reduced = () => settings.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;

  function applySettings() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : settings.theme;
    root.classList.toggle('less-motion', !!settings.motion);
    document.body.classList.toggle('no-shapes', !settings.shapes);
    renderClock();
    renderTools();
  }
  systemDark.addEventListener('change', applySettings);

  const bank = A.compileBank(window.AKIN_BANK);
  let G = null;          // the game in play
  let openDialogs = 0;
  const tileEls = new Map();

  // ------------------------------------------------------------------ small pieces

  let toastTimer = 0;
  function toast(msg, ms) {
    const zone = $('toasts');
    zone.textContent = '';
    const t = el('div', 'toast', msg);
    zone.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.add('out'); setTimeout(() => { if (t.parentNode) t.remove(); }, 260); }, ms || 1900);
  }

  let audio = null;
  function beep(kind) {
    if (!settings.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const notes = { pick: [[520, 0.05]], drop: [[380, 0.05]], right: [[523, 0.09], [659, 0.09], [784, 0.14]], wrong: [[196, 0.12], [165, 0.16]], win: [[523, 0.1], [659, 0.1], [784, 0.1], [1047, 0.28]] }[kind];
      let t = audio.currentTime;
      for (const [f, d] of notes) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g).connect(audio.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.9;
      }
    } catch (e) { /* no audio: fine */ }
  }
  const buzz = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };

  function fmtTime(ms) {
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0');
  }
  const todayKey = () => A.dateKey(new Date());
  const keyDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  const shiftKey = (key, days) => { const d = keyDate(key); d.setDate(d.getDate() + days); return A.dateKey(d); };
  function niceDate(key, long) { // the year is only said when it is not this one
    const d = keyDate(key), o = long ? { weekday: 'long', month: 'long', day: 'numeric' } : { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return d.toLocaleDateString(undefined, o);
  }
  function puzzleTitle() {
    const p = G.puzzle;
    if (p.kind === 'custom') return p.title || 'Custom puzzle';
    return `${p.size}×${p.size} · ${cap(p.diff)}`;
  }
  function puzzleLink() {
    if (location.protocol === 'file:') return null;
    return location.origin + location.pathname + '#p=' + G.code;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = el('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      (document.querySelector('dialog[open]') || document.body).appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove(); return ok;
    }
  }

  // ------------------------------------------------------------------ starting and restoring puzzles

  const isPlaying = () => G && !G.done && G.state.status === 'playing';
  const running = () => isPlaying() && !G.pause && openDialogs === 0;
  const inProgress = () => isPlaying() && G.started && (G.state.guesses.length > 0 || G.elapsed > 20000);

  // opts: daily (a date), cover (wait behind a Start card), restore (a saved game, or a function
  // that makes one from the puzzle), same (that saved game is the board's own), open (carry
  // straight on, with no Resume card), fresh (start over even where a daily was left unfinished)
  async function startPuzzle(desc, opts) {
    opts = opts || {};
    let puzzle, code;
    if (desc.type === 'gen') {
      puzzle = A.generate(bank, desc);
      code = A.codec.encodeGenerated(puzzle);
    } else {
      puzzle = A.makeCustom(desc.data);
      code = desc.code || (await A.codec.encodeCustom(desc.data));
    }
    let restore = typeof opts.restore === 'function' ? opts.restore(puzzle) : opts.restore;
    const canon = canonOf(puzzle, opts.daily || (restore && restore.canon));
    // what this takes the place of: the game on the board or, on a page just opened, the one saved last
    const prev = opts.same ? null : G ? blob() : LS.get('akin.game', null);
    let kept = null;
    if (canon && !restore && !opts.fresh) {
      // a daily left unfinished carries on from where it stopped, however it is opened again
      kept = (dailyStore().days[canon] || {}).cur;
      if (keepable(prev) && prev.code === code) restore = prev;
      else if (keepable(kept) && kept.code === code) restore = kept;
    }
    const aside = restore && restore === prev ? null : setAside(prev);
    if (canon && canon !== aside && (opts.fresh || (restore && restore === kept))) dropAside(canon);
    const paletteSeed = desc.type === 'gen' ? desc.seed : A.hash32(puzzle.tiles.join('|'));
    const markers = Math.min(9, Math.max(3, puzzle.groupCount));
    G = {
      desc: desc.type === 'gen' ? { type: 'gen', size: puzzle.size, diff: puzzle.diff, seed: puzzle.seed, us: puzzle.us } : { type: 'custom', data: desc.data },
      puzzle, code, paletteSeed,
      daily: opts.daily || canon || (desc.type === 'gen' && desc.seed === A.dailySeed(todayKey(), puzzle.size, puzzle.diff) ? todayKey() : null),
      canon, // the date, when this is the daily of the calendar
      replay: !!(canon && !restore && (dailyStore().days[canon] || {}).r), // a second go at a daily counts for nothing
      state: A.Game.create(puzzle, { unlimited: settings.unlimited }),
      selected: [], elapsed: 0, last: performance.now(),
      pause: opts.cover ? 'cover' : null, coverKind: opts.coverKind || 'shared',
      started: !opts.cover, done: false, recorded: false, busy: false, blockedKey: null, find: '', focusId: null,
      pal: A.palette(puzzle.groupCount, paletteSeed),
      markPal: A.palette(markers, (paletteSeed ^ 0x9e3779b9) >>> 0), markers,
    };
    G.hist = newHistory();
    let limbo = false;
    if (restore) {
      const r = restore, s = G.state;
      Object.assign(s, { order: r.state.order, solved: r.state.solved, guesses: r.state.guesses, mistakes: r.state.mistakes, status: r.state.status, overLimit: r.state.overLimit, hints: r.state.hints, marks: r.state.marks || {}, revealed: r.state.revealed || [] });
      s.limit = r.unlimited ? Infinity : A.mistakesFor(puzzle.groupCount);
      G.elapsed = r.elapsed || 0; G.done = !!r.done; G.recorded = !!r.recorded; G.daily = r.daily || G.daily; G.started = !!r.started; G.replay = !!r.replay;
      G.selected = (r.selected || []).filter((id) => s.order.includes(id));
      G.hist = savedHistory(r.hist) || newHistory();
      // coming back to a game in progress: keep it hidden until asked for, so the clock stays honest
      if (!G.done && G.started && (s.guesses.length || G.elapsed > 3000)) { G.pause = 'cover'; G.coverKind = 'back'; } else if (G.done || G.started) G.pause = null;
      if (opts.open && !G.done) { G.pause = null; G.started = true; }
      // left while "out of mistakes" was still waiting for an answer: ask again
      limbo = !G.done && s.status === 'lost';
      if (limbo) G.pause = null;
    }
    $('find').value = '';
    try { history.replaceState(null, '', '#p=' + code); } catch (e) { /* file: urls on some browsers */ }
    buildBoard();
    renderAll();
    save();
    if (aside) toast(`The daily for ${niceDate(aside)} is put aside. Carry on with it from the calendar.`, 3600);
    if (limbo) askOut();
  }

  // The game as it is kept between visits.
  function blob() {
    const s = G.state;
    return {
      desc: G.desc, code: G.code, v: bank.v, daily: G.daily, canon: G.canon, replay: G.replay, unlimited: s.limit === Infinity,
      state: { order: s.order, solved: s.solved, guesses: s.guesses, mistakes: s.mistakes, status: s.status, overLimit: s.overLimit, hints: s.hints, marks: s.marks, revealed: s.revealed },
      elapsed: Math.round(G.elapsed), done: G.done, recorded: G.recorded, started: G.started, selected: G.selected,
      hist: G.done ? null : G.hist,
    };
  }

  // ------------------------------------------------------------------ history
  //
  // Everything done to the tiles, one line a move: G.hist = { at, base, list }, where each entry of
  // list is how the board stood after a move, { label, kind, order, marks, sel }, the first being the
  // start. at is the entry the board stands at; entries after it have been undone and can be gone
  // forward to until a new move takes their place. base counts entries dropped off the front.
  // Going to an entry puts back the order, markers and selection of the tiles still on the board.
  // It never takes back a guess or a hint (kind 'fixed'): those are listed, and stay made.

  const HIST_MAX = 200;
  const snapshot = (label, kind) => ({ label, kind, order: G.state.order.slice(), marks: Object.assign({}, G.state.marks), sel: G.selected.slice() });
  const newHistory = () => ({ at: 0, base: 0, list: [snapshot('Start', 'start')] });
  function savedHistory(h) {
    const ids = (a) => Array.isArray(a) && a.every((id) => Number.isInteger(id) && id >= 0 && id < G.puzzle.tiles.length);
    if (!h || !Array.isArray(h.list) || !h.list.length || h.list.length > HIST_MAX) return null;
    if (!Number.isInteger(h.at) || h.at < 0 || h.at >= h.list.length) return null;
    if (!h.list.every((e) => e && typeof e.label === 'string' && ids(e.order) && ids(e.sel) && e.marks && typeof e.marks === 'object')) return null;
    return { at: h.at, base: Math.max(0, h.base | 0), list: h.list };
  }
  const wordsOf = (ids) => { const w = ids.map((id) => G.puzzle.tiles[id]); return w.length > 3 ? w.slice(0, 3).join(', ') + ' +' + (w.length - 3) : w.join(', '); };

  // Note a move just made. kind 'fixed' is for what cannot be taken back.
  function record(label, kind) {
    if (!G || !G.hist || G.done) return;
    const h = G.hist;
    h.list.length = h.at + 1;
    h.list.push(snapshot(label, kind || 'move'));
    if (h.list.length > HIST_MAX) { h.list.shift(); h.base++; }
    h.at = h.list.length - 1;
    renderHist();
  }

  function histGo(k) {
    if (!live()) return;
    const h = G.hist, s = G.state;
    k = Math.max(0, Math.min(h.list.length - 1, k));
    if (k === h.at) return;
    const e = h.list[k], here = new Set(s.order);
    // tiles only ever leave the board, so every one on it now was on it then
    const order = e.order.filter((id) => here.has(id));
    for (const id of s.order) if (!order.includes(id)) order.push(id);
    s.order = order;
    s.marks = {};
    for (const id of Object.keys(e.marks)) if (here.has(+id)) s.marks[id] = e.marks[id];
    G.selected = e.sel.filter((id) => here.has(id));
    h.at = k;
    reorderTiles(); renderTiles(); renderStatus(); renderActions(); renderHist(); save();
  }
  const undo = () => { if (G && G.hist) histGo(G.hist.at - 1); };
  const redo = () => { if (G && G.hist) histGo(G.hist.at + 1); };

  function renderHist() {
    const box = $('hist'), list = $('hist-list'), h = G.hist;
    // hidden with the board while it is veiled: the lines name its words
    box.hidden = G.done || !!G.pause;
    list.textContent = '';
    if (box.hidden) return;
    const moves = h.list.length - 1;
    $('hist-title').textContent = !moves ? 'History' : h.at < moves ? `History (${h.at} of ${moves})` : `History (${moves})`;
    $('hist-undo').disabled = h.at <= 0;
    $('hist-redo').disabled = h.at >= moves;
    let current = null;
    h.list.forEach((e, k) => {
      const li = el('li');
      const b = el('button', 'hist-item' + (k === h.at ? ' is-now' : k > h.at ? ' is-undone' : '') + (e.kind === 'fixed' ? ' is-fixed' : '')); b.type = 'button'; b.dataset.k = k;
      b.appendChild(el('span', 'hist-n', k || h.base ? String(h.base + k) : ''));
      b.appendChild(el('span', 'hist-text', e.label));
      if (k === h.at) { b.setAttribute('aria-current', 'step'); current = b; }
      b.title = k === h.at ? 'The board as it stands' : k < h.at ? 'Put the tiles back as they were here' : 'Go forward to here';
      li.appendChild(b); list.appendChild(li);
    });
    // keep the line the board stands at in sight, without moving the page
    if (current && typeof current.offsetTop === 'number') {
      const top = current.offsetTop, bottom = top + current.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }
  function save() { if (G) LS.set('akin.game', blob()); }

  function randomSeed() {
    const a = new Uint32Array(1);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else a[0] = Math.floor(Math.random() * 4294967296);
    return a[0] >>> 0;
  }
  const newRandom = () => startPuzzle({ type: 'gen', size: settings.size, diff: settings.diff, seed: randomSeed(), us: settings.us });
  // the puzzle a date has for the size and difficulty chosen (the calendar's daily is further down)
  const newDated = (key) => startPuzzle({ type: 'gen', size: settings.size, diff: settings.diff, seed: A.dailySeed(key, settings.size, settings.diff), us: settings.us }, { daily: key });

  // ------------------------------------------------------------------ the daily
  //
  // One 4×4 a day, the same for everyone (Akin.dailyPlan). What has been done with each is kept as
  // akin.daily: { streak, best, last, days: { 'YYYY-MM-DD': { r, fin, cur } } }
  //   r    the first result for that day, which later goes at it never change:
  //        { o: 'won' | 'over' (finished past the mistake limit) | 'lost', t: ms, m: mistakes, h: hints,
  //          g: groups found, n: groups, on: the day it was played, v: word bank }
  //   fin  that finished game, packed small, so its board and result can be shown again
  //   cur  a game left unfinished, as akin.game keeps one, to carry on with
  // streak and best count days in a row solved within the mistake limit, each on its own day;
  // last is the latest such day.

  const DAILY_FROM = '2000-01-01';
  const dailyDesc = (key) => Object.assign({ type: 'gen' }, A.dailyPlan(key));
  function dailyStore() {
    const d = LS.get('akin.daily', null) || {};
    return { streak: d.streak | 0, best: d.best | 0, last: typeof d.last === 'string' ? d.last : null, days: d.days && typeof d.days === 'object' ? d.days : {} };
  }
  function putDaily(D) {
    // room for years of results, a year or so of finished boards, and the dozen games put aside last
    const keys = Object.keys(D.days).sort().reverse();
    keys.filter((k) => D.days[k].cur).sort((a, b) => (D.days[b].cur.at || 0) - (D.days[a].cur.at || 0)).slice(12).forEach((k) => { delete D.days[k].cur; });
    let boards = 0, results = 0;
    for (const k of keys) {
      const day = D.days[k];
      if (day.r && ++results > 1500) delete day.r;
      if (day.fin && (!day.r || ++boards > 400)) delete day.fin;
      if (!day.r && !day.cur) delete D.days[k];
    }
    LS.set('akin.daily', D);
  }
  const liveStreak = (D) => (D.last === todayKey() || D.last === shiftKey(todayKey(), -1) ? D.streak : 0);
  const dailyWins = (D) => Object.keys(D.days).filter((k) => D.days[k].r && D.days[k].r.o === 'won').length;

  // Which day's daily a puzzle is, if it is one. A seed does not say, so the date is looked for.
  function canonOf(puzzle, guess) {
    if (puzzle.kind !== 'gen' || puzzle.size !== A.DAILY_SIZE || puzzle.us) return null;
    const is = (key) => { const p = A.dailyPlan(key); return p.diff === puzzle.diff && p.seed === puzzle.seed; };
    if (guess && guess <= todayKey() && is(guess)) return guess;
    const d = new Date();
    for (let i = 0; i < 3660; i++) { const key = A.dateKey(d); if (is(key)) return key; d.setDate(d.getDate() - 1); }
    return null;
  }

  // An unfinished daily with something done on it is worth keeping when another puzzle takes the board.
  const keepable = (b) => !!(b && b.canon && !b.done && b.v === bank.v && b.started && b.state && Array.isArray(b.state.guesses) && b.state.hints
    && (b.state.guesses.length || b.elapsed > 3000 || b.state.hints.used || Object.keys(b.state.marks || {}).length));
  function setAside(b) {
    if (!keepable(b)) return null;
    const D = dailyStore();
    (D.days[b.canon] || (D.days[b.canon] = {})).cur = Object.assign({}, b, { at: Date.now() });
    putDaily(D);
    return (dailyStore().days[b.canon] || {}).cur ? b.canon : null; // null where the browser would not keep it
  }
  function dropAside(key) {
    const D = dailyStore();
    if (D.days[key] && D.days[key].cur) { delete D.days[key].cur; putDaily(D); }
  }
  // What is known about a day: its result, its finished board, a game put aside, or one on the board now.
  function dayInfo(D, key) {
    const day = D.days[key] || {};
    return {
      r: day.r || null, fin: day.r && day.fin && day.fin.v === bank.v ? day.fin : null,
      cur: keepable(day.cur) ? day.cur : null, live: !!(G && G.canon === key && keepable(blob())),
    };
  }

  // The first finish of a daily goes in the calendar; the streak moves only for a daily played on its day.
  function recordDaily(o) {
    const D = dailyStore(), key = G.canon, today = todayKey(), s = G.state;
    const day = D.days[key] || (D.days[key] = {});
    delete day.cur;
    if (day.r) G.notes.push('A second go: your first result for this day stands.');
    else {
      day.r = { o: o.clean ? 'won' : o.all ? 'over' : 'lost', t: Math.round(G.elapsed), m: s.mistakes, h: s.hints.used, g: s.solved.length, n: G.puzzle.groupCount, on: today, v: bank.v };
      day.fin = Object.assign({ v: bank.v }, A.Game.pack(s));
      if (key !== today) { if (o.clean) G.notes.push('From the archive: the streak only counts a daily solved on its own day.'); }
      else if (!o.clean) D.streak = 0;
      else {
        D.streak = D.last === shiftKey(today, -1) ? D.streak + 1 : 1; D.last = today; D.best = Math.max(D.best, D.streak);
        if (D.streak > 1) G.notes.push(`Daily streak: ${D.streak} days in a row.`);
      }
    }
    putDaily(D);
  }
  // A saved game made from a day's packed result, for looking at the finished board again.
  const finishedGame = (key, day) => (puzzle) => {
    const st = day && day.r && day.fin && day.fin.v === bank.v ? A.Game.unpack(puzzle, day.fin) : null;
    if (!st) throw new Error('That finished board could not be opened');
    return { daily: key, canon: key, unlimited: st.limit === Infinity, elapsed: day.r.t, done: true, recorded: true, started: true, selected: [], state: st };
  };

  // act: play, continue, replay or view
  function playDaily(key, act) {
    const here = G && G.canon === key, shut = () => { $('dlg-daily').close(); $('dlg-new').close(); };
    calPoint(key);
    if (act === 'view') {
      if (here && G.done && !G.replay) { shut(); showResult(); return; } // it is on the board already
      const day = dailyStore().days[key];
      go(async () => { await startPuzzle(dailyDesc(key), { daily: key, restore: finishedGame(key, day) }); showResult(); });
    } else if (act === 'replay') go(() => startPuzzle(dailyDesc(key), { daily: key, fresh: true }));
    else if (here && !G.done) { shut(); if (G.pause) resume(); }
    else go(() => startPuzzle(dailyDesc(key), { daily: key, open: true }));
  }

  function renderDot() {
    const waiting = !(dailyStore().days[todayKey()] || {}).r;
    $('daily-dot').hidden = !waiting;
    $('btn-daily').setAttribute('aria-label', waiting ? 'Daily puzzles. Today’s is waiting' : 'Daily puzzles');
  }

  // ------------------------------------------------------------------ board

  const longestToken = (w) => Math.max(...w.split(/[\s-]+/).map((t) => t.length), 1);

  function buildBoard() {
    const tiles = $('tiles'), solved = $('solved');
    tiles.textContent = ''; solved.textContent = ''; tileEls.clear();
    G.puzzle.tiles.forEach((w, id) => {
      const b = el('button', 'tile'); b.type = 'button'; b.dataset.id = id;
      b.appendChild(el('span', 'tile-word', w));
      tileEls.set(id, b);
    });
    for (const g of G.state.solved) solved.appendChild(groupEl(g, false));
    for (const g of G.state.revealed) solved.appendChild(groupEl(g, true));
    for (const id of G.state.order) tiles.appendChild(tileEls.get(id));
    layout();
  }

  function groupEl(gi, missed) {
    const g = G.puzzle.groups[gi], c = G.pal[gi];
    const d = el('div', 'group' + (missed ? ' was-missed' : ''));
    d.style.setProperty('--g', c.bg); d.style.setProperty('--g-ink', c.ink); d.style.setProperty('--g-deep', c.deep);
    const label = el('div', 'group-label');
    label.appendChild(svg('shape-' + (gi % 10), 'group-shape'));
    label.appendChild(el('span', '', g.label));
    d.appendChild(label);
    const words = el('div', 'group-words');
    g.words.forEach((w, i) => {
      if (i) words.appendChild(document.createTextNode(' · '));
      const note = g.notes && g.notes[i];
      if (note && (g.kind === 'start' || g.kind === 'end' || g.kind === 'hidden')) {
        const at = g.kind === 'start' ? 0 : g.kind === 'end' ? w.length - note.length : w.indexOf(note, 1);
        if (at >= 0 && w.substr(at, note.length) === note) {
          words.appendChild(document.createTextNode(w.slice(0, at)));
          words.appendChild(el('b', '', note));
          words.appendChild(document.createTextNode(w.slice(at + note.length)));
          return;
        }
      }
      words.appendChild(document.createTextNode(w));
      if (note) words.appendChild(el('i', '', ' (' + note.toLowerCase() + ')'));
    });
    d.appendChild(words);
    return d;
  }

  // Tile text is sized by measuring it, not guessing: every word has to fit its tile on one line.
  const ruler = el('span');
  ruler.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;font-weight:750;font-size:14px;letter-spacing:0.01em;text-transform:uppercase';
  document.body.appendChild(ruler);
  const widthCache = new Map();
  function wordWidth(word) { // widest unbroken piece, in px at a 14px font (system fonts space letters differently at display sizes)
    let v = widthCache.get(word);
    if (v !== undefined) return v;
    v = 0;
    for (const tok of word.split(/\s+/)) { ruler.textContent = tok; v = Math.max(v, ruler.getBoundingClientRect().width); }
    widthCache.set(word, v);
    return v;
  }

  function layout() {
    if (!G) return;
    const k = G.puzzle.size;
    const capW = [0, 0, 420, 480, 560, 660, 760, 860, 960, 1060, 1140][k] || 560;
    $('main').style.setProperty('--board-max', capW + 'px');
    const board = $('board');
    const W = board.clientWidth || capW;
    const gap = W < 430 ? (k <= 5 ? 6 : 5) : k <= 5 ? 8 : k <= 7 ? 6 : 5;
    const widthFor = (c) => (W - gap * (c - 1)) / c;
    const MIN = 68; // narrower than this and long words stop being readable
    let cols = k;
    if (widthFor(k) < MIN) {
      cols = 2;
      for (let c = k - 1; c >= 2; c--) if (widthFor(c) >= MIN) { cols = c; break; }
      if (cols > 2 && k % cols !== 0 && k % (cols - 1) === 0 && cols - 1 >= 3) cols--; // a tidy last row when it costs one column
    }
    const widths = G.puzzle.tiles.map(wordWidth);
    const widest = Math.max(...widths);
    // if the longest word would need unreadably small type, give every tile more room instead
    while (cols > 3 && ((widthFor(cols) - 13) * 14) / (widest * 1.04) < 7.5) cols--;
    const tw = widthFor(cols);
    const th = Math.round(Math.max(46, Math.min(86, tw * 0.56)));
    const typical = widths.slice().sort((a, b) => a - b)[Math.floor(widths.length * 0.8)];
    const avail = tw - 13;
    const base = Math.max(10, Math.min(tw < 90 ? 15 : tw < 130 ? 17 : 19, (avail * 14) / (typical * 1.04)));
    board.style.setProperty('--cols', cols); board.style.setProperty('--gap', gap + 'px');
    board.style.setProperty('--tile-h', th + 'px'); board.style.setProperty('--tile-fs', base.toFixed(2) + 'px');
    const fit = G.puzzle.tiles.map((w, id) => Math.max(7.5, Math.min(base, (avail * 14) / (widths[id] * 1.04))) / base);
    const apply = () => G.puzzle.tiles.forEach((w, id) => tileEls.get(id).style.setProperty('--fit', fit[id].toFixed(3)));
    apply();
    // check the real thing: any single word still wider than its tile gets nudged down
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const id of G.state.order) {
        const word = tileEls.get(id).firstElementChild;
        if (/\s/.test(G.puzzle.tiles[id])) continue;
        const lines = word.getBoundingClientRect().height / (base * fit[id] * 1.08);
        if (lines > 1.6 && base * fit[id] > 7.5) { fit[id] *= 0.92; changed = true; }
      }
      if (!changed) break;
      apply();
    }
    G.cols = cols;
  }
  let layoutTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(layoutTimer); layoutTimer = setTimeout(() => { layout(); growWords(); }, 60); });

  // Move elements smoothly from where they were to where they are now.
  function flip(mutate) {
    const els = [...tileEls.values()].filter((e) => e.isConnected);
    const first = new Map(els.map((e) => [e, e.getBoundingClientRect()]));
    mutate();
    if (reduced()) return;
    for (const e of els) {
      if (!e.isConnected) continue;
      const a = first.get(e), b = e.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) e.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  function reorderTiles() {
    const tiles = $('tiles'), had = document.activeElement;
    flip(() => { for (const id of G.state.order) tiles.appendChild(tileEls.get(id)); });
    // a tile that is moved drops the focus: hand it back, or the keyboard is left with no tile to work from
    if (had && had !== document.activeElement && tiles.contains(had)) had.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ rendering

  function renderAll() { renderHud(); renderTiles(); renderStatus(); renderActions(); renderTools(); renderLog(); renderVeil(); renderClock(); renderHintbar(); }
  // (renderVeil draws the history too, which is hidden whenever the board is)

  function renderHud() {
    const p = G.puzzle;
    let title = puzzleTitle();
    if (p.kind === 'custom' && p.author) title += ' · by ' + p.author;
    $('hud-title').textContent = title;
    document.title = 'Akin · ' + puzzleTitle();
    $('hud-code-text').textContent = G.daily ? 'Daily · ' + niceDate(G.daily) : p.kind === 'custom' ? 'Custom · copy link' : G.code;
    renderDot();
  }

  function renderTiles() {
    const q = G.find;
    const sel = new Set(G.selected), hinted = new Set(G.state.hints.tiles);
    if (G.focusId === null || !G.state.order.includes(G.focusId)) G.focusId = G.state.order.length ? G.state.order[0] : null;
    for (const id of G.state.order) {
      const b = tileEls.get(id), w = G.puzzle.tiles[id];
      const on = sel.has(id);
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.classList.toggle('is-hinted', hinted.has(id));
      b.classList.toggle('is-found', !!q && w.replace(/[^A-Z0-9]/gi, '').toUpperCase().includes(q));
      b.classList.toggle('is-dim', !!q && !w.replace(/[^A-Z0-9]/gi, '').toUpperCase().includes(q));
      b.tabIndex = id === G.focusId ? 0 : -1;
      const m = G.state.marks[id];
      let badge = b.querySelector('.tile-mark');
      if (m) {
        if (!badge) { badge = el('span', 'tile-mark'); b.appendChild(badge); }
        badge.textContent = m;
        b.classList.add('has-mark');
        b.style.setProperty('--mark', G.markPal[m - 1].bg); b.style.setProperty('--mark-deep', G.markPal[m - 1].deep);
      } else { if (badge) badge.remove(); b.classList.remove('has-mark'); }
      b.setAttribute('aria-label', w + (m ? ', marker ' + m : '') + (hinted.has(id) ? ', hinted' : ''));
    }
  }

  function renderStatus() {
    const s = G.state, box = $('mistakes');
    box.textContent = '';
    if (s.limit === Infinity || s.overLimit || s.limit > 12) {
      box.appendChild(el('span', '', (s.mistakes === 1 ? '1 mistake' : s.mistakes + ' mistakes') + (s.overLimit ? ' (past the limit)' : '')));
    } else {
      const left = Math.max(0, s.limit - s.mistakes);
      box.appendChild(el('span', '', 'Mistakes left'));
      const dots = el('span', 'dots'); dots.setAttribute('role', 'img'); dots.setAttribute('aria-label', left + ' of ' + s.limit);
      for (let i = 0; i < s.limit; i++) dots.appendChild(el('span', 'dot' + (i < left ? '' : ' spent')));
      box.appendChild(dots);
    }
    const p = $('picked');
    if (!isPlaying()) { p.textContent = `${s.solved.length} of ${G.puzzle.groupCount} groups`; p.classList.remove('full'); }
    else { p.textContent = `${G.selected.length} of ${G.puzzle.size} selected`; p.classList.toggle('full', G.selected.length === G.puzzle.size); }
  }

  function selectionKey() { return G.selected.slice().sort((a, b) => a - b).join(','); }
  function renderActions() {
    const live = isPlaying() && !G.pause && !G.busy;
    const full = G.selected.length === G.puzzle.size;
    $('btn-shuffle').disabled = !live || G.state.order.length < 2;
    $('btn-organize').disabled = !live;
    $('btn-clear').disabled = !live || !G.selected.length;
    $('btn-hint').disabled = !live;
    $('btn-submit').disabled = !live || !full || G.blockedKey === selectionKey();
    $('btn-pause').disabled = !isPlaying() || G.pause === 'cover';
    for (const id of ['actions', 'status']) document.querySelector('.' + id).hidden = false;
    document.querySelector('.actions').hidden = G.done;
    $('endbar').hidden = !G.done;
    $('btn-pause').firstElementChild.firstElementChild.setAttribute('href', G.pause && G.pause !== 'cover' ? '#i-play' : '#i-pause');
  }

  function renderTools() {
    if (!G) return;
    const show = !G.done && (settings.tools === 'always' || (settings.tools === 'auto' && G.puzzle.tiles.length >= 25));
    $('tools').hidden = !show;
    if (!show) return;
    const box = $('markers');
    if (box.dataset.for !== G.code) {
      box.textContent = ''; box.dataset.for = G.code;
      for (let m = 1; m <= G.markers; m++) {
        const b = el('button', 'marker', String(m)); b.type = 'button'; b.dataset.m = m;
        b.style.setProperty('--mark', G.markPal[m - 1].bg); b.style.setProperty('--mark-deep', G.markPal[m - 1].deep);
        b.title = `Marker ${m}: tag the selected tiles, or select the tiles already tagged`;
        b.setAttribute('aria-label', 'Marker ' + m);
        box.appendChild(b);
      }
      const c = el('button', 'marker clear'); c.type = 'button'; c.dataset.m = 0; c.title = 'Remove markers (0)'; c.setAttribute('aria-label', 'Remove markers');
      c.appendChild(svg('i-clear', 'ico'));
      box.appendChild(c);
    }
  }

  function renderLog() {
    const list = $('log-list'), s = G.state;
    list.textContent = '';
    const misses = s.guesses.filter((g) => !g.ok);
    $('log').hidden = !s.guesses.length;
    $('log-title').textContent = `Guesses (${s.guesses.length})` + (misses.length ? ` · ${misses.length} missed` : '');
    const show = G.done;
    s.guesses.forEach((g) => {
      const li = el('li');
      const words = el('span', 'words');
      for (const id of g.tiles) {
        const sp = el('span', '', G.puzzle.tiles[id]);
        if (show || g.ok) { sp.className = 'c'; sp.style.setProperty('--g', G.pal[s.groupOf[id]].bg); }
        words.appendChild(sp);
      }
      li.appendChild(words);
      if (g.ok) li.appendChild(el('span', 'badge ok', G.puzzle.groups[g.group].label));
      else if (g.away <= A.Game.closeEnough(G.puzzle.size)) li.appendChild(el('span', 'badge near', g.away === 1 ? 'one away' : g.away + ' away'));
      else li.appendChild(el('span', 'badge', 'not close'));
      list.appendChild(li);
    });
  }

  function renderHintbar() {
    let bar = $('hintbar');
    const h = G.state.hints;
    const show = isPlaying() && h.group >= 0 && (h.tiles.length || h.label);
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) { bar = el('div', 'hintbar'); bar.id = 'hintbar'; document.querySelector('.status').after(bar); }
    bar.textContent = '';
    bar.appendChild(svg('i-hint', 'ico'));
    if (h.label) { bar.appendChild(document.createTextNode('The circled tiles belong to ')); bar.appendChild(el('b', '', G.puzzle.groups[h.group].label)); }
    else bar.appendChild(document.createTextNode(h.tiles.length === 1 ? 'The circled tile belongs to the easiest group left.' : 'The circled tiles belong together.'));
  }

  function renderClock() {
    const c = $('clock');
    if (!c || !G) return;
    c.classList.toggle('is-hidden', !settings.timer);
    $('clock-text').textContent = settings.timer ? fmtTime(G.elapsed) : 'Timer hidden';
    c.setAttribute('aria-label', settings.timer ? 'Timer ' + fmtTime(G.elapsed) + '. Click to hide.' : 'Timer hidden. Click to show.');
  }
  setInterval(() => {
    if (!G) return;
    const now = performance.now();
    if (running()) { G.elapsed += Math.min(1000, now - G.last); if (settings.timer) $('clock-text').textContent = fmtTime(G.elapsed); }
    G.last = now;
  }, 250);
  setInterval(() => { if (running()) save(); }, 5000);

  // ------------------------------------------------------------------ pausing and hiding

  function renderVeil() {
    const veiled = !!G.pause && !G.done;
    $('board').classList.toggle('is-veiled', veiled);
    $('veil').hidden = !veiled;
    renderHist();
    if (!veiled) return;
    const p = G.puzzle;
    const shape = p.kind === 'custom' ? `${p.groupCount} groups of ${p.size}` : `${p.size} groups of ${p.size}`;
    const limit = G.state.limit === Infinity ? 'unlimited mistakes' : `${G.state.limit} mistakes allowed`;
    if (G.pause === 'cover') {
      $('veil-kicker').textContent = G.coverKind === 'back' ? 'Welcome back' : p.kind === 'custom' ? 'Someone made you a puzzle' : 'Shared puzzle';
      $('veil-title').textContent = puzzleTitle();
      $('veil-text').textContent = (p.kind === 'custom' && p.author ? 'By ' + p.author + '. ' : '') + cap(shape) + ', ' + limit + '.' + (G.coverKind === 'back' ? ' ' + fmtTime(G.elapsed) + ' on the clock.' : ' The clock starts when you do.');
      $('veil-btn').textContent = G.coverKind === 'back' ? 'Resume' : 'Start';
    } else {
      $('veil-kicker').textContent = '';
      $('veil-title').textContent = 'Paused';
      $('veil-text').textContent = 'The board is hidden and the clock is stopped.';
      $('veil-btn').textContent = 'Resume';
    }
  }
  function setPause(kind) {
    if (!isPlaying() || G.pause === 'cover') return;
    G.pause = kind; renderVeil(); renderActions(); save();
  }
  function resume() {
    if (!G || !G.pause) return;
    G.pause = null; G.started = true; G.last = performance.now();
    renderVeil(); renderActions();
    const t = tileEls.get(G.focusId); if (t && openDialogs === 0) t.focus({ preventScroll: true });
  }
  const canAutoPause = () => settings.autoPause && isPlaying() && !G.pause && G.started;
  window.addEventListener('blur', () => { if (canAutoPause()) setPause('away'); });
  window.addEventListener('focus', () => { if (G && G.pause === 'away') resume(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (canAutoPause()) setPause('away'); save(); }
    else if (G && G.pause === 'away' && document.hasFocus()) resume();
    if (!document.hidden) renderDot(); // midnight may have passed while the page was away
  });
  window.addEventListener('pagehide', save);

  // ------------------------------------------------------------------ playing

  const live = () => isPlaying() && !G.pause && !G.busy && openDialogs === 0;

  function toggle(id) {
    if (!live()) return;
    const i = G.selected.indexOf(id);
    if (i >= 0) { G.selected.splice(i, 1); beep('drop'); }
    else {
      if (G.selected.length >= G.puzzle.size) { const b = $('btn-submit'); b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge'); return; }
      G.selected.push(id); beep('pick');
    }
    G.focusId = id;
    record((i >= 0 ? 'Deselect ' : 'Select ') + G.puzzle.tiles[id]);
    renderTiles(); renderStatus(); renderActions();
  }
  function deselect() { if (!live() || !G.selected.length) return; G.selected = []; record('Deselect all'); renderTiles(); renderStatus(); renderActions(); }

  function shuffle() {
    if (!live()) return;
    const o = G.state.order;
    for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = o[i]; o[i] = o[j]; o[j] = t; }
    record('Shuffle');
    reorderTiles(); save();
  }

  // The board as Organize leaves it: each marker's tiles side by side, in the order of the markers,
  // then the tiles that are only selected, then the rest. Within each of those, tiles keep the
  // order they stood in. Every set starts a row of its own, so that a possible group reads across
  // the board: the row before it is filled out with loose tiles, where enough of them are left.
  function organized() {
    const s = G.state, sel = new Set(G.selected), cols = G.cols || G.puzzle.size;
    const sets = new Map(), loose = [];
    for (const id of s.order) {
      const k = s.marks[id] || (sel.has(id) ? 99 : 0); // a marker's number, or 99: after every marker
      if (!k) loose.push(id); else if (sets.has(k)) sets.get(k).push(id); else sets.set(k, [id]);
    }
    const out = [];
    let spare = 0;
    for (const k of [...sets.keys()].sort((a, b) => a - b)) {
      const gap = (cols - (out.length % cols)) % cols;
      if (gap <= loose.length - spare) for (let i = 0; i < gap; i++) out.push(loose[spare++]);
      out.push(...sets.get(k));
    }
    return out.concat(loose.slice(spare));
  }
  function organize() {
    if (!live()) return;
    const s = G.state, to = organized();
    if (to.join() === s.order.join()) {
      toast(G.selected.length || Object.keys(s.marks).length ? 'Already organized' : $('tools').hidden ? 'Select some tiles first' : 'Select or mark some tiles first');
      return;
    }
    s.order = to;
    record('Organize');
    reorderTiles(); save();
  }

  function mark(m) {
    if (!live()) return;
    const s = G.state;
    let did = '';
    if (m === 0) {
      if (G.selected.length) { did = 'Unmark ' + wordsOf(G.selected); for (const id of G.selected) delete s.marks[id]; G.selected = []; }
      else if (Object.keys(s.marks).length) { s.marks = {}; did = 'Markers cleared'; toast('Markers cleared'); }
    } else if (G.selected.length) {
      const all = G.selected.every((id) => s.marks[id] === m);
      did = (all ? 'Unmark ' : `Marker ${m}: `) + wordsOf(G.selected);
      for (const id of G.selected) { if (all) delete s.marks[id]; else s.marks[id] = m; }
      G.selected = [];
    } else {
      const ids = s.order.filter((id) => s.marks[id] === m).slice(0, G.puzzle.size);
      if (!ids.length) { toast('Select some tiles, then tap a marker to tag them'); return; }
      G.selected = ids;
      did = `Select marker ${m}`;
    }
    if (did) record(did);
    renderTiles(); renderStatus(); renderActions(); save();
  }

  function hint() {
    if (!live()) return;
    const r = A.Game.hint(G.puzzle, G.state);
    if (!r) { toast('No more hints for this group'); return; }
    toast(r.type === 'label' ? 'Hint: ' + G.puzzle.groups[r.group].label : 'Hint: a tile is circled', 2600);
    record(r.type === 'label' ? 'Hint: the group’s title' : 'Hint: a tile circled', 'fixed');
    renderTiles(); renderHintbar(); save();
  }

  function submit() {
    if (!live()) return;
    const k = G.puzzle.size;
    if (G.selected.length !== k) { toast(`Select ${k} tiles`); return; }
    const ids = G.selected.slice();
    const r = A.Game.submit(G.puzzle, G.state, ids);
    if (r.result === 'repeat') { toast('Already tried that'); shake(ids); G.blockedKey = selectionKey(); renderActions(); return; }
    if (r.result === 'correct') onCorrect(r.group, ids); else if (r.result === 'wrong') onWrong(r, ids);
    save();
  }

  function shake(ids) {
    for (const id of ids) { const b = tileEls.get(id); b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake'); }
  }

  function onWrong(r, ids) {
    beep('wrong'); buzz(60);
    shake(ids);
    G.blockedKey = selectionKey();
    const left = G.state.limit - G.state.mistakes;
    const near = r.away <= A.Game.closeEnough(G.puzzle.size);
    let msg = near ? (r.away === 1 ? 'One away' : r.away === 2 ? 'Two away' : r.away + ' away') : 'Not a group';
    if (G.state.limit !== Infinity && !G.state.overLimit && left > 0) msg += ` · ${left} ${left === 1 ? 'mistake' : 'mistakes'} left`;
    toast(msg, 2400);
    record('Guess: ' + (near ? (r.away === 1 ? 'one away' : r.away + ' away') : 'not a group'), 'fixed');
    renderStatus(); renderActions(); renderLog();
    if (r.out) { G.busy = true; setTimeout(() => { G.busy = false; askOut(); }, 700); }
  }
  function askOut() { $('out-text').textContent = `You found ${G.state.solved.length} of ${G.puzzle.groupCount} groups.`; openDlg('dlg-out'); }

  function onCorrect(group, ids) {
    beep('right'); buzz(20);
    G.busy = true; G.selected = []; G.blockedKey = null;
    for (const id of ids) delete G.state.marks[id];
    ids.forEach((id, i) => { const b = tileEls.get(id); b.style.animationDelay = i * 45 + 'ms'; b.classList.add('hop'); });
    renderActions();
    const wait = reduced() ? 0 : 380 + ids.length * 45;
    setTimeout(() => {
      const row = groupEl(group, false); row.classList.add('enter');
      flip(() => {
        for (const id of ids) { const b = tileEls.get(id); b.classList.remove('hop'); b.style.animationDelay = ''; b.remove(); }
        $('solved').appendChild(row);
      });
      G.busy = false;
      toast(G.puzzle.groups[group].label, 1700);
      if (G.state.status === 'won') { renderAll(); finish(); return; }
      record('Found: ' + G.puzzle.groups[group].label, 'fixed');
      renderAll();
      const t = tileEls.get(G.focusId); if (t) t.focus({ preventScroll: true });
    }, wait);
  }

  function revealRest() {
    const left = A.Game.giveUp(G.puzzle, G.state);
    G.busy = true; G.selected = [];
    renderTiles(); renderActions();
    const step = reduced() ? 0 : 480;
    left.forEach((g, i) => setTimeout(() => {
      const row = groupEl(g, true); row.classList.add('enter');
      flip(() => { G.state.groupOf.forEach((gg, id) => { if (gg === g) tileEls.get(id).remove(); }); $('solved').appendChild(row); });
      if (i === left.length - 1) { G.busy = false; finish(); }
    }, step * (i + 1)));
    if (!left.length) { G.busy = false; finish(); }
  }

  // ------------------------------------------------------------------ finishing, results, statistics

  const emptyStats = () => ({ played: 0, won: 0, flawless: 0, streak: 0, bestStreak: 0, cells: {} });
  const loadStats = () => Object.assign(emptyStats(), LS.get('akin.stats', {}));

  function outcome() {
    const s = G.state;
    const all = s.solved.length === G.puzzle.groupCount;
    return { all, clean: all && !s.overLimit, flawless: all && !s.overLimit && s.mistakes === 0 && s.hints.used === 0 };
  }

  function finish() {
    const o = outcome();
    G.done = true; G.pause = null; G.selected = [];
    G.notes = [];
    if (G.puzzle.kind === 'gen' && !G.recorded && !G.replay) {
      const st = loadStats(), key = G.puzzle.size + ':' + G.puzzle.diff;
      const cell = st.cells[key] || (st.cells[key] = { p: 0, w: 0, best: null });
      st.played++; cell.p++;
      if (o.clean) {
        st.won++; cell.w++; st.streak++; st.bestStreak = Math.max(st.bestStreak, st.streak);
        if (o.flawless) st.flawless++;
        if (cell.best === null || G.elapsed < cell.best) { if (cell.best !== null) G.notes.push('Your fastest ' + puzzleTitle() + ' yet.'); cell.best = Math.round(G.elapsed); }
      } else st.streak = 0;
      LS.set('akin.stats', st);
    }
    if (G.canon && !G.recorded) { recordDaily(o); calPoint(G.canon); }
    G.recorded = true;
    save();
    renderAll();
    if (o.all) { beep('win'); if (o.clean) confetti(); }
    setTimeout(showResult, o.all && !reduced() ? 1100 : 350);
  }

  function showResult() {
    if (!G || !G.done) return;
    const s = G.state, p = G.puzzle, o = outcome();
    const frac = s.limit === Infinity ? (s.mistakes ? 0.5 : 0) : s.mistakes / s.limit;
    $('res-title').textContent = !o.all ? 'Not this time' : s.overLimit ? 'Got there in the end' : o.flawless ? 'Flawless' : s.mistakes === 0 ? 'Clean sweep' : frac <= 0.34 ? 'Nicely done' : frac <= 0.67 ? 'Solved' : 'That was close';
    $('res-sub').textContent = puzzleTitle() + (G.daily ? ' · Daily, ' + niceDate(G.daily) : '');
    const stats = $('res-stats'); stats.textContent = '';
    const stat = (v, label) => { const d = el('div', 'stat'); d.appendChild(el('b', '', v)); d.appendChild(el('span', '', label)); stats.appendChild(d); };
    stat(fmtTime(G.elapsed), 'time');
    stat(`${s.solved.length}/${p.groupCount}`, 'groups');
    stat(String(s.mistakes), s.mistakes === 1 ? 'mistake' : 'mistakes');
    if (s.hints.used) stat(String(s.hints.used), s.hints.used === 1 ? 'hint' : 'hints');
    const grid = $('res-grid'); grid.textContent = '';
    grid.style.setProperty('--sq', Math.max(12, Math.min(22, Math.floor(300 / p.size))) + 'px');
    for (const g of s.guesses) {
      const row = el('div', 'res-row');
      for (const id of g.tiles) {
        const gi = s.groupOf[id], sq = el('span', 'sq');
        sq.style.setProperty('--g', G.pal[gi].bg); sq.style.setProperty('--g-deep', G.pal[gi].deep);
        sq.appendChild(svg('shape-' + (gi % 10)));
        row.appendChild(sq);
      }
      grid.appendChild(row);
    }
    const notes = $('res-notes'); notes.textContent = '';
    const list = (G.notes || []).slice();
    if (o.clean && p.kind === 'gen' && s.solved.length > 1 && s.solved[0] === p.groupCount - 1) list.push('You found the hardest group first.');
    if (p.kind === 'gen' && p.stats && p.stats.decoy) list.push(`The trap: ${p.stats.decoySize} tiles pointed at “${p.stats.decoy}”, which was never a group.`);
    if (!o.all) list.push('The groups you missed are outlined on the board.');
    for (const t of list) notes.appendChild(el('li', '', t));
    $('res-next').textContent = p.kind === 'gen' ? 'Next puzzle' : 'New puzzle';
    $('res-cal').hidden = !G.canon;
    openDlg('dlg-result');
  }

  async function shareResult() {
    const p = G.puzzle;
    const title = 'Akin ' + (G.canon ? `Daily · ${niceDate(G.canon)} · ` : '') + (p.kind === 'gen' ? `${p.size}×${p.size} ${cap(p.diff)}` : '· ' + (p.title || 'custom puzzle')) + (G.daily && !G.canon ? ' · ' + niceDate(G.daily) : '');
    const link = puzzleLink();
    const text = A.shareText(p, G.state, { title, time: fmtTime(G.elapsed), paletteSeed: G.paletteSeed, link: link || (p.kind === 'gen' ? 'Code: ' + G.code : '') });
    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    toast((await copyText(text)) ? 'Result copied' : 'Could not copy');
  }
  async function copyLink() {
    const link = puzzleLink();
    const ok = await copyText(link || G.code);
    toast(!ok ? 'Could not copy' : link ? 'Link copied' : 'Code copied (links work once the site is hosted)', 2400);
  }

  function renderStatsDialog() {
    const st = loadStats();
    const top = $('st-top'); top.textContent = '';
    const stat = (v, label) => { const d = el('div', 'stat'); d.appendChild(el('b', '', v)); d.appendChild(el('span', '', label)); top.appendChild(d); };
    stat(String(st.played), 'played'); stat(st.played ? Math.round((100 * st.won) / st.played) + '%' : '–', 'solved');
    stat(String(st.flawless), 'flawless'); stat(String(st.streak), 'streak'); stat(String(st.bestStreak), 'best streak');
    const D = dailyStore(), daily = $('st-daily'); daily.textContent = '';
    for (const [v, label] of [[liveStreak(D), 'daily streak'], [D.best, 'best daily streak'], [dailyWins(D), 'dailies solved']]) { const d = el('div', 'stat'); d.appendChild(el('b', '', String(v))); d.appendChild(el('span', '', label)); daily.appendChild(d); }
    const table = $('st-table'); table.textContent = '';
    const head = el('tr'); head.appendChild(el('th', '', 'Size'));
    for (const d of A.DIFFS) head.appendChild(el('th', '', cap(d)));
    const thead = el('thead'); thead.appendChild(head); table.appendChild(thead);
    const body = el('tbody');
    for (let n = 3; n <= 10; n++) {
      const tr = el('tr'); tr.appendChild(el('th', '', `${n}×${n}`));
      for (const d of A.DIFFS) {
        const c = st.cells[n + ':' + d], td = el('td');
        if (!c) { td.className = 'none'; td.textContent = '·'; }
        else { td.appendChild(document.createTextNode(`${c.w}/${c.p}`)); td.appendChild(el('small', '', c.best !== null ? fmtTime(c.best) : '–')); }
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
    table.appendChild(body);
  }

  // ------------------------------------------------------------------ confetti

  function confetti() {
    if (reduced()) return;
    const cv = $('confetti'), ctx = cv.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.scale(dpr, dpr);
    const colors = G.pal.map((c) => c.bg);
    const rect = $('board').getBoundingClientRect();
    const parts = [];
    for (let i = 0; i < 150; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.9, sp = 6 + Math.random() * 11;
      parts.push({ x: rect.left + rect.width * (0.15 + Math.random() * 0.7), y: rect.top + rect.height * 0.5, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.5, c: colors[i % colors.length], life: 0 });
    }
    const t0 = performance.now();
    (function frame(t) {
      const age = (t - t0) / 1000;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.globalAlpha = Math.max(0, 1 - age / 2.4);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 1.3))); ctx.restore();
      }
      if (age < 2.5) requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })(t0);
  }

  // ------------------------------------------------------------------ dialogs

  function openDlg(id) {
    const d = $(id);
    if (d.open) return;
    if (id === 'dlg-new') prepareNew();
    if (id === 'dlg-create') prepareCreate();
    if (id === 'dlg-stats') renderStatsDialog();
    if (id === 'dlg-settings') prepareSettings();
    if (id === 'dlg-daily') prepareDaily();
    d.showModal();
    openDialogs++;
    if (id === 'dlg-create') growWords(); // text can only be measured once it is on the page
    if (id === 'dlg-daily') { const b = $('cal-grid').querySelector('[aria-pressed="true"]'); if (b) b.focus(); }
  }
  for (const d of document.querySelectorAll('dialog')) {
    d.addEventListener('close', () => { openDialogs = Math.max(0, openDialogs - 1); if (G) { G.last = performance.now(); renderActions(); } });
    d.addEventListener('click', (e) => { if (e.target === d && d.id !== 'dlg-out') d.close('cancel'); });
  }
  $('dlg-out').addEventListener('cancel', (e) => e.preventDefault()); // a choice has to be made
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) openDlg(b.dataset.open); });

  // A question with one or two ways to say yes. Resolves to 'ok', 'alt', or something else for no.
  function ask(q) {
    return new Promise((res) => {
      const d = $('dlg-confirm'), alt = $('cf-alt');
      $('cf-title').textContent = q.title; $('cf-text').textContent = q.text; $('cf-ok').textContent = q.ok;
      alt.hidden = !q.alt; alt.textContent = q.alt || '';
      d.returnValue = ''; // Esc leaves the last answer in place otherwise
      d.addEventListener('close', () => res(d.returnValue), { once: true });
      openDlg('dlg-confirm');
    });
  }
  function confirmLeave() {
    if (!inProgress() || G.canon) return Promise.resolve(true); // an unfinished daily is put aside, not lost
    return ask({ title: 'Leave this puzzle?', text: 'Your progress on it will be lost.', ok: 'Leave it' }).then((a) => a === 'ok');
  }

  function seg(box, options, value, onPick) {
    box.textContent = '';
    for (const [val, label] of options) {
      const b = el('button', '', label); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(val === value));
      b.addEventListener('click', () => { for (const x of box.children) x.setAttribute('aria-checked', 'false'); b.setAttribute('aria-checked', 'true'); onPick(val); });
      box.appendChild(b);
    }
  }

  // ---- new puzzle
  function prepareNew() {
    const hints = () => {
      $('new-size-hint').textContent = `${settings.size} groups of ${settings.size} · ${A.mistakesFor(settings.size)} mistakes allowed`;
      $('new-diff-hint').textContent = DIFF_NOTES[settings.diff];
      $('new-date-label').textContent = `${settings.size}×${settings.size} ${cap(settings.diff)} puzzle for a date`;
    };
    seg($('new-size'), [3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)]), settings.size, (n) => { settings.size = n; saveSettings(); hints(); });
    seg($('new-diff'), A.DIFFS.map((d) => [d, cap(d)]), settings.diff, (d) => { settings.diff = d; saveSettings(); hints(); });
    hints();
    $('new-us').checked = settings.us;
    $('new-err').textContent = '';
    $('new-date').min = DAILY_FROM; $('new-date').max = todayKey(); $('new-date').value = todayKey();
    // today's daily: what it is, how it stands, and the next thing to do with it
    const key = todayKey(), info = dayInfo(dailyStore(), key), act = dailyActs(info, key)[0];
    $('new-daily-desc').textContent = `${niceDate(key, true)} · 4×4 ${cap(A.dailyPlan(key).diff)} · ${dailyStatus(info, key)}`;
    $('new-daily').textContent = act[1]; $('new-daily').dataset.act = act[0];
  }
  $('new-us').addEventListener('change', (e) => { settings.us = e.target.checked; saveSettings(); });
  async function go(start) {
    for (const id of ['dlg-new', 'dlg-result', 'dlg-create', 'dlg-daily']) $(id).close();
    if (!(await confirmLeave())) return;
    try { await start(); } catch (e) { toast(e.message || 'Something went wrong'); }
  }
  $('new-random').addEventListener('click', () => go(newRandom));
  $('new-daily').addEventListener('click', (e) => playDaily(todayKey(), e.currentTarget.dataset.act));
  $('new-cal').addEventListener('click', () => { $('dlg-new').close(); openDlg('dlg-daily'); });
  $('res-cal').addEventListener('click', () => { $('dlg-result').close(); openDlg('dlg-daily'); });
  $('new-date-go').addEventListener('click', () => {
    const k = $('new-date').value;
    if (!/^\d{4}-\d\d-\d\d$/.test(k) || k > todayKey() || k < DAILY_FROM) { $('new-err').textContent = 'Pick today or an earlier date.'; return; }
    go(() => newDated(k));
  });
  async function loadFromText(text, cover) {
    const d = await A.codec.decode(text);
    if (d.type === 'gen') {
      if (d.v !== bank.v) throw new Error('That code was made with a different version of the word bank, so the puzzle cannot be rebuilt here.');
      await startPuzzle({ type: 'gen', size: d.size, diff: d.diff, seed: d.seed, us: d.us }, { cover });
    } else await startPuzzle({ type: 'custom', data: d.data, code: d.code }, { cover });
  }
  $('new-load').addEventListener('click', async () => {
    const text = $('new-code').value.trim();
    if (!text) { $('new-err').textContent = 'Paste a code or link, or type any word to use as a seed.'; return; }
    const code = A.codec.extract(text);
    const looksLikeCode = /[#?&]p=/.test(text) || /^E[Q-Zg-n][A-Za-z0-9\-_]{9,}$/.test(code);
    if (looksLikeCode) {
      try { await A.codec.decode(text); } catch (e) { $('new-err').textContent = e.message; return; }
      go(() => loadFromText(text, false));
    } else go(() => startPuzzle({ type: 'gen', size: settings.size, diff: settings.diff, seed: A.hash32(text.toLowerCase()), us: settings.us }));
  });
  $('new-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('new-load').click(); } });

  // ---- the daily calendar
  const WEEK_STARTS = (() => { // 0 for Sunday, as Date counts days
    try {
      const loc = new Intl.Locale(navigator.language), w = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
      if (w && w.firstDay >= 1 && w.firstDay <= 7) return w.firstDay % 7; // Intl counts Monday as 1 and Sunday as 7
    } catch (e) { /* older browsers: guess from the language */ }
    return /^en-US$/i.test(navigator.language || '') ? 0 : 1;
  })();
  const cal = { y: 0, m: 0, sel: '', seen: '' }; // the month on show, the day picked (always in it), and the day it was last looked at
  const clampKey = (key) => (key > todayKey() ? todayKey() : key < DAILY_FROM ? DAILY_FROM : key);
  const calShow = (key) => { const d = keyDate(key); cal.sel = key; cal.y = d.getFullYear(); cal.m = d.getMonth(); };
  // a daily just started or finished is where the calendar opens next
  const calPoint = (key) => { calShow(clampKey(key)); cal.seen = todayKey(); };
  // the same day of another month, or that month's last day if it is shorter
  const monthsOn = (key, by) => { const d = keyDate(key), last = new Date(d.getFullYear(), d.getMonth() + by + 1, 0).getDate(); return A.dateKey(new Date(d.getFullYear(), d.getMonth() + by, Math.min(d.getDate(), last))); };
  const weekday = (key) => (keyDate(key).getDay() - WEEK_STARTS + 7) % 7; // 0 for the first column

  function dailyStatus(info, key) {
    const r = info.r, going = info.live || info.cur, n = (k, word) => (k === 1 ? '1 ' + word : k + ' ' + word + 's');
    if (r) {
      const tail = (r.h ? ' · ' + n(r.h, 'hint') : '') + (r.on && r.on !== key ? ' · played ' + niceDate(r.on) : '') + (going ? '. A second go is under way.' : '');
      if (r.o === 'won') return (r.m || r.h ? 'Solved' : 'Flawless') + ' in ' + fmtTime(r.t) + ' · ' + (r.m ? n(r.m, 'mistake') : 'no mistakes') + tail;
      if (r.o === 'over') return 'Finished after running out of mistakes · ' + fmtTime(r.t) + ' · ' + n(r.m, 'mistake') + tail;
      return `Missed, with ${r.g} of ${r.n} groups found · ` + fmtTime(r.t) + tail;
    }
    if (going) {
      const b = info.live ? blob() : info.cur, found = b.state.solved.length;
      return 'In progress · ' + fmtTime(b.elapsed) + ' on the clock' + (found ? ` · ${found} of ${A.DAILY_SIZE} groups found` : '');
    }
    return key === todayKey() ? 'Not played yet' : 'Not played';
  }
  // What can be done with a day, the likeliest first: [act, label].
  function dailyActs(info, key) {
    const going = info.live || info.cur, acts = [];
    if (going) acts.push(['continue', 'Continue']);
    if (info.r && (info.fin || (G && G.canon === key && G.done && !G.replay))) acts.push(['view', 'View result']);
    if (info.r && !going) acts.push(['replay', 'Play again']);
    if (!info.r && !going) acts.push(['play', 'Play']);
    return acts;
  }

  // The first look of a day goes to today's puzzle; after that the calendar stays where it was left.
  function prepareDaily() {
    const today = todayKey();
    if (cal.seen !== today || !cal.sel) { cal.seen = today; calShow(today); } else calShow(clampKey(cal.sel));
    renderCal();
  }

  function renderCal(focus) {
    const D = dailyStore(), today = todayKey(), now = keyDate(today);
    const stats = $('cal-stats'); stats.textContent = '';
    for (const [v, label] of [[liveStreak(D), 'streak'], [D.best, 'best'], [dailyWins(D), 'solved']]) { const d = el('div', 'stat'); d.appendChild(el('b', '', String(v))); d.appendChild(el('span', '', label)); stats.appendChild(d); }
    $('cal-month').textContent = new Date(cal.y, cal.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    $('cal-prev').disabled = A.dateKey(new Date(cal.y, cal.m, 1)) <= DAILY_FROM;
    $('cal-next').disabled = cal.y * 12 + cal.m >= now.getFullYear() * 12 + now.getMonth();
    $('cal-today').disabled = cal.sel === today;
    const dow = $('cal-dow');
    if (!dow.childElementCount) for (let i = 0; i < 7; i++) dow.appendChild(el('span', '', new Date(2023, 0, 1 + WEEK_STARTS + i).toLocaleDateString(undefined, { weekday: 'short' }))); // 1 January 2023 was a Sunday
    const grid = $('cal-grid'); grid.textContent = '';
    const lead = weekday(A.dateKey(new Date(cal.y, cal.m, 1))), days = new Date(cal.y, cal.m + 1, 0).getDate();
    for (let i = 0; i < lead; i++) grid.appendChild(el('span'));
    for (let n = 1; n <= days; n++) {
      const key = A.dateKey(new Date(cal.y, cal.m, n)), info = dayInfo(D, key);
      const kind = info.r ? (info.r.o === 'won' ? 'won' : 'miss') : info.live || info.cur ? 'live' : 'none';
      const flawless = kind === 'won' && !info.r.m && !info.r.h;
      const b = el('button', 'cal-day is-' + kind + (flawless ? ' is-flawless' : '') + (key === today ? ' is-today' : '')); b.type = 'button'; b.dataset.key = key;
      b.disabled = key > today || key < DAILY_FROM;
      b.appendChild(el('span', 'cal-num', String(n)));
      // the state is a shape as well as a colour: a star, a tick, a cross, three dots, or nothing
      const icon = flawless ? 'i-star' : { won: 'i-check', miss: 'i-clear', live: 'i-dots' }[kind];
      b.appendChild(icon ? svg(icon, 'ico cal-ico') : el('span', 'cal-ico'));
      b.setAttribute('aria-pressed', String(key === cal.sel));
      if (key === today) b.setAttribute('aria-current', 'date');
      b.tabIndex = key === cal.sel ? 0 : -1;
      b.setAttribute('aria-label', niceDate(key, true) + (key === today ? ', today' : '') + ': ' + (flawless ? 'solved without a mistake' : { won: 'solved', miss: 'missed', live: 'in progress', none: 'not played' }[kind]));
      grid.appendChild(b);
    }
    const info = dayInfo(D, cal.sel), acts = dailyActs(info, cal.sel), goBtn = $('cal-go'), alt = $('cal-alt');
    $('cal-d-date').textContent = niceDate(cal.sel, true) + (cal.sel === today ? ' · today' : '');
    $('cal-d-desc').textContent = `4×4 · ${cap(A.dailyPlan(cal.sel).diff)}`;
    $('cal-d-status').textContent = dailyStatus(info, cal.sel);
    goBtn.textContent = acts[0][1]; goBtn.dataset.act = acts[0][0];
    alt.hidden = acts.length < 2;
    if (acts[1]) { alt.textContent = acts[1][1]; alt.dataset.act = acts[1][0]; }
    if (focus) { const b = grid.querySelector('[aria-pressed="true"]'); if (b) b.focus(); }
  }
  $('cal-prev').addEventListener('click', () => { calShow(clampKey(monthsOn(cal.sel, -1))); renderCal(); });
  $('cal-next').addEventListener('click', () => { calShow(clampKey(monthsOn(cal.sel, 1))); renderCal(); });
  $('cal-today').addEventListener('click', () => { calShow(todayKey()); renderCal(true); });
  $('cal-grid').addEventListener('click', (e) => { const b = e.target.closest('.cal-day'); if (!b || b.disabled) return; calShow(b.dataset.key); renderCal(true); });
  // arrows walk the days, Page Up and Down the months (with Shift, the years)
  $('cal-grid').addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    let key = cal.sel;
    if (step) key = shiftKey(key, step);
    else if (e.key === 'PageUp' || e.key === 'PageDown') key = monthsOn(key, (e.key === 'PageUp' ? -1 : 1) * (e.shiftKey ? 12 : 1));
    else if (e.key === 'Home') key = shiftKey(key, -weekday(key));
    else if (e.key === 'End') key = shiftKey(key, 6 - weekday(key));
    else return;
    e.preventDefault();
    calShow(clampKey(key)); renderCal(true);
  });
  for (const id of ['cal-go', 'cal-alt']) $(id).addEventListener('click', (e) => playDaily(cal.sel, e.currentTarget.dataset.act));

  // ---- make your own
  // The editor holds one draft, remembered as akin.draft; id says which saved puzzle it is, if any.
  // "My puzzles" is akin.sets, where drafts are kept by name, finished or not:
  //   [{ id, title, author, groups, size, rows: [{ label, words }], made, at }]   (times in ms)
  const clampN = (n) => Math.min(10, Math.max(2, n | 0 || 4));
  const draft = Object.assign({ id: null, title: '', author: '', groups: 4, size: 4, rows: [] }, LS.get('akin.draft', {}));
  draft.title = String(draft.title || ''); draft.author = String(draft.author || ''); draft.groups = clampN(draft.groups); draft.size = clampN(draft.size);
  if (!Array.isArray(draft.rows)) draft.rows = [];
  let mySets = [];
  const readSets = () => { const a = LS.get('akin.sets', null); mySets = Array.isArray(a) ? a.filter((s) => s && typeof s.id === 'string' && Array.isArray(s.rows)) : []; };
  // false when the browser would not keep it (a private window, or no room left)
  const writeSets = (list) => { const want = JSON.stringify(list); LS.set('akin.sets', list); let ok = false; try { ok = localStorage.getItem('akin.sets') === want; } catch (e) { /* not kept */ } readSets(); return ok; };
  const splitWords = (s) => s.split(/[,;\n]+/).map((w) => w.trim()).filter(Boolean);
  // a draft's rows without the empty ones at the end
  const rowsOf = (d) => {
    const rows = (Array.isArray(d.rows) ? d.rows : []).map((r) => ({ label: String((r && r.label) || ''), words: String((r && r.words) || '') }));
    while (rows.length && !rows[rows.length - 1].label.trim() && !rows[rows.length - 1].words.trim()) rows.pop();
    return rows;
  };
  const contentOf = (d) => JSON.stringify([d.title || '', d.author || '', clampN(d.groups), clampN(d.size), rowsOf(d)]);
  const setName = (d) => (d.title || '').trim() || rowsOf(d).map((r) => r.label.trim()).find(Boolean) || 'Untitled puzzle';
  const stamp = (t) => { const d = new Date(t || 0), o = { month: 'short', day: 'numeric' }; if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric'; return d.toLocaleDateString(undefined, o); };
  // a draft as the puzzle it describes, and a puzzle as a draft
  function dataOf(d) {
    const rows = rowsOf(d);
    return { title: (d.title || '').trim(), author: (d.author || '').trim(), groups: Array.from({ length: clampN(d.groups) }, (_, i) => ({ label: ((rows[i] || {}).label || '').trim(), words: splitWords((rows[i] || {}).words || '').map((w) => w.toUpperCase()) })) };
  }
  const draftData = () => dataOf(draft);
  const fromData = (data) => ({ title: data.title || '', author: data.author || '', groups: data.groups.length, size: data.groups[0].words.length, rows: data.groups.map((g) => ({ label: g.label, words: g.words.join(', ') })) });
  const sig = (data) => JSON.stringify([(data.title || '').trim(), (data.author || '').trim(), data.groups.map((g) => [g.label.trim(), g.words.map((w) => w.trim().toUpperCase())])]);
  // empty, new (never saved), saved, or changed since it was saved
  function draftState() {
    const mine = draft.id && mySets.find((s) => s.id === draft.id);
    if (mine) return contentOf(mine) === contentOf(draft) ? 'saved' : 'changed';
    return rowsOf(draft).length || draft.title.trim() || draft.author.trim() ? 'new' : 'empty';
  }
  const mkNote = (text) => { $('mk-note').textContent = text; };

  function prepareCreate() {
    readSets();
    if (draft.id && !mySets.some((s) => s.id === draft.id)) draft.id = null; // deleted somewhere else: what is here is a new puzzle again
    const gs = $('mk-groups'), ks = $('mk-size');
    if (!gs.options.length) for (let n = 2; n <= 10; n++) { gs.add(new Option(String(n), n)); ks.add(new Option(String(n), n)); }
    mkNote(''); $('mk-lib-err').textContent = ''; $('mk-code').value = '';
    syncMaker();
    // open the ways in when one is likely wanted: nothing is being written, or the board has a puzzle to edit
    $('mk-lib').open = (mySets.length > 0 && draftState() === 'empty') || !$('mk-from-board').hidden;
  }
  // put the draft on the form
  function syncMaker() {
    $('mk-groups').value = draft.groups; $('mk-size').value = draft.size; $('mk-title').value = draft.title; $('mk-author').value = draft.author;
    lastState = '';
    renderMaker();
  }
  // the words box grows with what is in it, so a long group can be read on a narrow screen
  const growBox = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 3 + 'px'; };
  function growWords() { if ($('dlg-create').open) for (const t of $('mk-list').querySelectorAll('textarea')) growBox(t); }
  function renderMaker() {
    const list = $('mk-list'); list.textContent = '';
    const pal = A.palette(draft.groups, 2024);
    for (let i = 0; i < draft.groups; i++) {
      const row = draft.rows[i] || (draft.rows[i] = { label: '', words: '' });
      const r = el('div', 'mk-row');
      const sw = el('span', 'sw'); sw.style.setProperty('--g', pal[i].bg); sw.style.setProperty('--g-deep', pal[i].deep); sw.appendChild(svg('shape-' + (i % 10)));
      const label = el('input'); label.type = 'text'; label.placeholder = `Group ${i + 1} title`; label.value = row.label; label.maxLength = 60; label.setAttribute('aria-label', `Group ${i + 1} title`);
      const words = el('textarea', 'mk-words'); words.rows = 1; words.placeholder = `${draft.size} words, separated by commas`; words.value = row.words; words.setAttribute('aria-label', `Group ${i + 1} words, separated by commas`); words.setAttribute('autocapitalize', 'characters'); words.spellcheck = false;
      const count = el('span', 'mk-count');
      const upd = () => { const n = splitWords(words.value).length; count.textContent = `${n}/${draft.size}`; count.className = 'mk-count ' + (n === draft.size ? 'ok' : n > draft.size ? 'bad' : ''); };
      label.addEventListener('input', () => { row.label = label.value; checkMaker(); });
      words.addEventListener('input', () => { row.words = words.value; growBox(words); upd(); checkMaker(); });
      upd();
      r.append(sw, label, words, count);
      list.appendChild(r);
    }
    growWords();
    checkMaker();
  }
  function checkMaker(showAll) {
    LS.set('akin.draft', draft);
    const data = draftData();
    const started = data.groups.some((g) => g.label || g.words.length);
    const errs = started || showAll ? A.validateCustom(data) : [];
    const box = $('mk-err'); box.textContent = '';
    for (const e of errs.slice(0, showAll ? 6 : 3)) box.appendChild(el('li', '', e));
    const tips = $('mk-tips'); tips.textContent = '';
    if (!errs.length && started) for (const t of A.adviseCustom(data)) tips.appendChild(el('li', '', t));
    renderMakerState();
    return errs.length ? null : data;
  }
  // Where the draft stands with My puzzles, said in words and on the Save button.
  let lastState = '';
  function renderMakerState() {
    const st = draftState(), line = $('mk-state'), name = setName(draft), save = $('mk-save');
    line.className = 'mk-state is-' + st;
    line.textContent = st === 'saved' ? `“${name}” is saved in My puzzles.` : st === 'changed' ? `“${name}” has changes that are not saved.` : st === 'new' ? 'Not in My puzzles yet. The editor keeps it for now.' : 'A new puzzle.';
    save.disabled = st === 'saved' || st === 'empty';
    save.lastElementChild.textContent = st === 'changed' ? 'Save changes' : st === 'saved' ? 'Saved' : 'Save';
    $('mk-save-new').hidden = st !== 'saved' && st !== 'changed';
    if (st !== lastState) { lastState = st; renderLibrary(); }
  }
  function renderLibrary() {
    const list = $('mk-sets'), st = draftState();
    list.textContent = '';
    $('mk-lib-title').textContent = mySets.length ? `My puzzles (${mySets.length})` : 'My puzzles';
    $('mk-sets-empty').hidden = mySets.length > 0;
    for (const s of mySets.slice().sort((a, b) => (b.at || 0) - (a.at || 0))) {
      const here = s.id === draft.id, name = setName(s), data = dataOf(s);
      const li = el('li', 'lib-item' + (here ? ' is-current' : ''));
      const text = el('div', 'lib-text');
      text.appendChild(el('strong', '', name));
      text.appendChild(el('small', '', `${data.groups.length} groups of ${clampN(s.size)} · ${A.validateCustom(data).length ? 'unfinished' : 'ready'} · saved ${stamp(s.at)}`));
      // the one in the editor can only be gone back to, and only once it has been changed
      const load = el('button', 'btn', !here ? 'Load' : st === 'changed' ? 'Revert' : 'Editing'); load.type = 'button'; load.dataset.act = 'load'; load.dataset.id = s.id; load.disabled = here && st !== 'changed';
      const del = el('button', 'btn ghost icon'); del.type = 'button'; del.dataset.act = 'del'; del.dataset.id = s.id; del.title = 'Delete'; del.setAttribute('aria-label', 'Delete ' + name);
      del.appendChild(svg('i-trash', 'ico'));
      li.append(text, load, del);
      list.appendChild(li);
    }
    $('mk-from-board').hidden = !(G && G.puzzle.kind === 'custom' && sig(G.desc.data) !== sig(draftData()));
  }

  // Keep the draft in My puzzles: over the saved puzzle it came from, or as a new one.
  function saveDraft(asNew) {
    readSets();
    const now = Date.now(), was = draft.id && mySets.find((s) => s.id === draft.id);
    let mine = asNew ? null : was;
    // two with one name would be hard to tell apart
    if (asNew && was && draft.title.trim() && draft.title.trim() === (was.title || '').trim()) { draft.title = draft.title.trim() + ' (copy)'; $('mk-title').value = draft.title; }
    if (!mine) { mine = { id: now.toString(36) + Math.random().toString(36).slice(2, 6), made: now }; mySets.push(mine); }
    Object.assign(mine, { title: draft.title, author: draft.author, groups: draft.groups, size: draft.size, rows: rowsOf(draft), at: now });
    if (!writeSets(mySets)) { mkNote('Could not save: this browser is not keeping anything for this page (a private window, or its storage is full).'); return false; }
    draft.id = mine.id; LS.set('akin.draft', draft);
    lastState = ''; renderMakerState();
    return true;
  }
  // Put a puzzle in the editor. Ask guardDraft first.
  function fillEditor(d, id) {
    Object.assign(draft, { id: id || null, title: String(d.title || ''), author: String(d.author || ''), groups: clampN(d.groups), size: clampN(d.size), rows: rowsOf(d) });
    syncMaker();
  }
  // into the editor as the saved puzzle it is, where there is one just like it
  function editData(data, note) {
    const twin = mySets.find((s) => sig(dataOf(s)) === sig(data));
    if (twin) fillEditor(twin, twin.id); else fillEditor(fromData(data), null);
    mkNote(twin ? `That is “${setName(twin)}” from My puzzles.` : note);
  }
  // Something is about to take the editor over: nothing unsaved may go without a say.
  async function guardDraft() {
    const st = draftState();
    if (st === 'empty' || st === 'saved') return true;
    const a = await ask({ title: 'Keep what is in the editor?', text: st === 'changed' ? `“${setName(draft)}” has changes that are not saved.` : 'The puzzle you are writing is not saved in My puzzles.', ok: 'Save it first', alt: 'Discard it' });
    return a === 'ok' ? saveDraft(false) : a === 'alt';
  }

  $('mk-groups').addEventListener('change', (e) => { draft.groups = +e.target.value; renderMaker(); });
  $('mk-size').addEventListener('change', (e) => { draft.size = +e.target.value; renderMaker(); });
  $('mk-title').addEventListener('input', (e) => { draft.title = e.target.value; LS.set('akin.draft', draft); renderMakerState(); });
  $('mk-author').addEventListener('input', (e) => { draft.author = e.target.value; LS.set('akin.draft', draft); renderMakerState(); });
  $('mk-save').addEventListener('click', () => { if (saveDraft(false)) mkNote(`Saved. “${setName(draft)}” is kept under My puzzles in this browser.`); });
  $('mk-save-new').addEventListener('click', () => { if (saveDraft(true)) mkNote(`Saved as a new puzzle, “${setName(draft)}”.`); });
  $('mk-clear').addEventListener('click', async () => {
    if (!(await guardDraft())) return;
    fillEditor({ groups: draft.groups, size: draft.size, rows: [] }, null); mkNote('');
  });
  $('mk-fill').addEventListener('click', async () => {
    if (rowsOf(draft).length && draftState() !== 'saved' && (await ask({ title: 'Replace these groups?', text: 'The example takes the place of the groups in the editor, and they are not saved.', ok: 'Replace them' })) !== 'ok') return;
    const n = Math.max(3, draft.groups, draft.size);
    const p = A.generate(bank, { size: n, diff: 'medium', seed: randomSeed(), us: settings.us });
    draft.rows = p.groups.slice(0, draft.groups).map((g) => ({ label: g.label, words: g.words.slice(0, draft.size).join(', ') }));
    renderMaker();
  });
  $('mk-sets').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const s = mySets.find((x) => x.id === b.dataset.id); if (!s) { renderLibrary(); return; }
    if (b.dataset.act === 'del') {
      if ((await ask({ title: 'Delete this puzzle?', text: `“${setName(s)}” goes from My puzzles in this browser. A link to it that you have already sent still works.`, ok: 'Delete it' })) !== 'ok') return;
      readSets();
      if (!writeSets(mySets.filter((x) => x.id !== s.id))) { mkNote('Could not delete it: this browser is not keeping changes for this page.'); return; }
      if (draft.id === s.id) { draft.id = null; LS.set('akin.draft', draft); } // what is in the editor stays, as a puzzle not yet saved
      lastState = ''; renderMakerState();
      return;
    }
    if (s.id === draft.id) { if ((await ask({ title: 'Go back to the saved copy?', text: 'The changes made since it was last saved will be lost.', ok: 'Go back' })) !== 'ok') return; }
    else if (!(await guardDraft())) return;
    fillEditor(s, s.id); mkNote(`“${setName(s)}” is in the editor.`);
  });
  $('mk-code-load').addEventListener('click', async () => {
    const text = $('mk-code').value.trim(), err = $('mk-lib-err');
    err.textContent = '';
    if (!text) { err.textContent = 'Paste a puzzle code or link first.'; return; }
    let data, made = false;
    try {
      const d = await A.codec.decode(text);
      if (d.type === 'custom') data = d.data;
      else {
        // a generated puzzle can be a place to start from
        if (d.v !== bank.v) throw new Error('That code was made with a different version of the word bank, so the puzzle cannot be rebuilt here.');
        const p = A.generate(bank, d);
        data = { title: '', author: '', groups: p.groups.map((g) => ({ label: g.label, words: g.words.slice() })) }; made = true;
      }
    } catch (e) { err.textContent = e.message || 'That code could not be read.'; return; }
    if (!(await guardDraft())) return;
    $('mk-code').value = '';
    editData(data, made ? 'A generated puzzle, loaded as a place to start. It is not in My puzzles until you save it.' : 'Loaded from the code. It is not in My puzzles until you save it.');
  });
  $('mk-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('mk-code-load').click(); } });
  $('mk-code').addEventListener('input', () => { $('mk-lib-err').textContent = ''; });
  $('mk-from-board').addEventListener('click', async () => {
    if (!G || G.puzzle.kind !== 'custom') return;
    if (!G.done && (await ask({ title: 'Open it in the editor?', text: 'That shows every answer of the puzzle on the board.', ok: 'Show them' })) !== 'ok') return;
    if (!(await guardDraft())) return;
    editData(G.desc.data, 'The puzzle from the board is in the editor. It is not in My puzzles until you save it.');
  });
  $('mk-copy').addEventListener('click', async () => {
    const data = checkMaker(true); if (!data) return;
    const code = await A.codec.encodeCustom(data);
    const link = location.protocol === 'file:' ? null : location.origin + location.pathname + '#p=' + code;
    const ok = await copyText(link || code);
    mkNote(!ok ? 'Could not copy. Here is the code: ' + code : link ? `Link copied (${link.length} characters). Anyone who opens it gets your puzzle.` : `Code copied (${code.length} characters). Once the site is hosted, this becomes a link.`);
  });
  $('mk-play').addEventListener('click', () => { const data = checkMaker(true); if (!data) return; go(() => startPuzzle({ type: 'custom', data })); });
  for (const id of ['dlg-create', 'dlg-new']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') e.preventDefault(); });

  // ---- settings
  function prepareSettings() {
    seg($('set-theme'), [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], settings.theme, (v) => { settings.theme = v; saveSettings(); });
    seg($('set-tools'), [['auto', 'Big boards'], ['always', 'Always'], ['never', 'Never']], settings.tools, (v) => { settings.tools = v; saveSettings(); });
    for (const [id, key] of [['set-timer', 'timer'], ['set-autopause', 'autoPause'], ['set-unlimited', 'unlimited'], ['set-shapes', 'shapes'], ['set-motion', 'motion'], ['set-sound', 'sound']]) $(id).checked = !!settings[key];
  }
  for (const [id, key] of [['set-timer', 'timer'], ['set-autopause', 'autoPause'], ['set-unlimited', 'unlimited'], ['set-shapes', 'shapes'], ['set-motion', 'motion'], ['set-sound', 'sound']]) {
    $(id).addEventListener('change', (e) => { settings[key] = e.target.checked; saveSettings(); if (key === 'sound' && e.target.checked) beep('right'); });
  }
  // resetting takes two presses, and clears the calendar's results with the rest (a daily put aside stays)
  let resetArmed = 0;
  $('st-reset').addEventListener('click', (e) => {
    const b = e.currentTarget, disarm = () => { clearTimeout(resetArmed); resetArmed = 0; b.textContent = 'Reset statistics'; };
    if (!resetArmed) { b.textContent = 'Really reset? Press again'; resetArmed = setTimeout(disarm, 4000); return; }
    disarm();
    LS.del('akin.stats');
    const D = dailyStore();
    for (const k of Object.keys(D.days)) { delete D.days[k].r; delete D.days[k].fin; }
    D.streak = 0; D.best = 0; D.last = null;
    putDaily(D);
    renderStatsDialog(); renderDot();
  });

  // ------------------------------------------------------------------ wiring

  $('btn-submit').addEventListener('click', submit);
  $('btn-shuffle').addEventListener('click', shuffle);
  $('btn-organize').addEventListener('click', organize);
  $('btn-clear').addEventListener('click', deselect);
  $('btn-hint').addEventListener('click', hint);
  $('hist-undo').addEventListener('click', undo);
  $('hist-redo').addEventListener('click', redo);
  $('hist-list').addEventListener('click', (e) => { const b = e.target.closest('.hist-item'); if (b) histGo(+b.dataset.k); });
  $('hist').open = settings.histOpen !== false;
  $('hist').addEventListener('toggle', () => { const open = $('hist').open; if (open !== settings.histOpen) { settings.histOpen = open; LS.set('akin.settings', settings); } });
  $('btn-pause').addEventListener('click', () => { if (G.pause) resume(); else setPause('manual'); });
  $('veil-btn').addEventListener('click', resume);
  $('clock').addEventListener('click', () => { settings.timer = !settings.timer; saveSettings(); });
  $('hud-code').addEventListener('click', copyLink);
  $('markers').addEventListener('click', (e) => { const b = e.target.closest('.marker'); if (b) mark(+b.dataset.m); });
  $('find').addEventListener('input', (e) => { G.find = e.target.value.replace(/[^A-Z0-9]/gi, '').toUpperCase(); renderTiles(); });
  $('find').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; G.find = ''; renderTiles(); e.target.blur(); } });
  $('btn-results').addEventListener('click', showResult);
  $('btn-next').addEventListener('click', () => { if (G.puzzle.kind === 'gen') go(newRandom); else openDlg('dlg-new'); });
  $('res-next').addEventListener('click', () => { if (G.puzzle.kind === 'gen') go(newRandom); else { $('dlg-result').close(); openDlg('dlg-new'); } });
  $('res-share').addEventListener('click', shareResult);
  $('res-link').addEventListener('click', copyLink);
  $('out-keep').addEventListener('click', () => { A.Game.keepGoing(G.state); $('dlg-out').close(); G.blockedKey = selectionKey(); renderAll(); save(); toast('Carry on: no limit now'); });
  $('out-reveal').addEventListener('click', () => { $('dlg-out').close(); revealRest(); });

  // tiles: click to select, drag to swap, right-click to cycle a marker
  const tilesEl = $('tiles');
  let drag = null, swallowClick = false;
  tilesEl.addEventListener('click', (e) => {
    const b = e.target.closest('.tile'); if (!b) return;
    if (swallowClick) { swallowClick = false; return; }
    toggle(+b.dataset.id);
  });
  tilesEl.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('.tile'); if (!b) return;
    e.preventDefault();
    if (!live() || (drag && drag.type !== 'mouse')) return;
    const id = +b.dataset.id, cur = G.state.marks[id] || 0, next = (cur + 1) % (G.markers + 1);
    if (next) G.state.marks[id] = next; else delete G.state.marks[id];
    record((next ? `Marker ${next}: ` : 'Unmark ') + G.puzzle.tiles[id]);
    renderTiles(); save();
  });
  function beginDrag() {
    if (!drag || drag.active || !live()) return;
    drag.active = true; drag.el.classList.add('is-dragging');
    if (drag.type !== 'mouse') buzz(12);
  }
  function endDrag(commit) {
    if (!drag) return;
    clearTimeout(drag.timer);
    const d = drag; drag = null;
    if (d.target) d.target.classList.remove('is-target');
    if (!d.active) return;
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 60);
    d.el.classList.remove('is-dragging');
    const from = d.el.getBoundingClientRect();
    d.el.style.transform = '';
    if (commit && d.target && live()) {
      const o = G.state.order, a = o.indexOf(d.id), b = o.indexOf(+d.target.dataset.id);
      if (a >= 0 && b >= 0) {
        const before = d.target.getBoundingClientRect();
        o[a] = o[b]; o[b] = d.id;
        record('Swap ' + G.puzzle.tiles[d.id] + ' ↔ ' + G.puzzle.tiles[o[a]]);
        for (const id of o) tilesEl.appendChild(tileEls.get(id));
        if (!reduced()) {
          const to = d.el.getBoundingClientRect(), after = d.target.getBoundingClientRect();
          d.el.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
          d.target.animate([{ transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
        save();
      }
    }
  }
  tilesEl.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.tile'); if (!b || e.button !== 0 || !live()) return;
    drag = { id: +b.dataset.id, el: b, x: e.clientX, y: e.clientY, active: false, type: e.pointerType, target: null, timer: 0 };
    if (e.pointerType !== 'mouse') drag.timer = setTimeout(beginDrag, 330); // press and hold on touch
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < 9) return;
      if (drag.type === 'mouse') beginDrag(); else { clearTimeout(drag.timer); drag = null; return; } // a moving finger is a scroll
      if (!drag || !drag.active) return;
    }
    drag.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.04)`;
    drag.el.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    drag.el.style.pointerEvents = '';
    const t = under && under.closest ? under.closest('.tile') : null;
    if (t !== drag.target) { if (drag.target) drag.target.classList.remove('is-target'); drag.target = t && t !== drag.el ? t : null; if (drag.target) drag.target.classList.add('is-target'); }
  });
  window.addEventListener('pointerup', () => endDrag(true));
  window.addEventListener('pointercancel', () => endDrag(false));
  tilesEl.addEventListener('touchmove', (e) => { if (drag && drag.active) e.preventDefault(); }, { passive: false });

  // keyboard
  tilesEl.addEventListener('keydown', (e) => {
    const b = e.target.closest('.tile'); if (!b || !live()) return;
    const o = G.state.order, i = o.indexOf(+b.dataset.id), cols = G.cols || G.puzzle.size;
    let j = i;
    if (e.key === 'ArrowRight') j = Math.min(o.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') j = Math.max(0, i - 1);
    else if (e.key === 'ArrowDown') j = i + cols < o.length ? i + cols : i;
    else if (e.key === 'ArrowUp') j = i - cols >= 0 ? i - cols : i;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = o.length - 1;
    else if (e.key === 'Enter' && G.selected.length === G.puzzle.size) { e.preventDefault(); submit(); return; }
    else return;
    e.preventDefault();
    if (e.altKey && j !== i) { const t = o[i]; o[i] = o[j]; o[j] = t; record('Swap ' + G.puzzle.tiles[o[j]] + ' ↔ ' + G.puzzle.tiles[o[i]]); reorderTiles(); save(); } // Alt+arrow moves the tile itself
    G.focusId = o[j];
    renderTiles();
    tileEls.get(o[j]).focus();
  });
  document.addEventListener('keydown', (e) => {
    if (!G || e.ctrlKey || e.metaKey || e.altKey) return;
    if (openDialogs > 0) return;
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (G.pause) { if (k === ' ' || k === 'enter' || k === 'p') { e.preventDefault(); resume(); } return; }
    if (k === 'n') { openDlg('dlg-new'); return; }
    if (k === 'd') { openDlg('dlg-daily'); return; }
    if (k === '?') { openDlg('dlg-help'); return; }
    if (!isPlaying()) return;
    if (k === 'enter' && !e.target.closest('button')) { e.preventDefault(); submit(); }
    else if (k === 'escape' || k === 'backspace') deselect();
    else if (k === 's') shuffle();
    else if (k === 'h') hint();
    else if (k === 'o') organize();
    else if (k === 'z') undo();
    else if (k === 'y') redo();
    else if (k === 'p') setPause('manual');
    else if (k === '/') { e.preventDefault(); if (!$('tools').hidden) $('find').focus(); }
    else if (/^[0-9]$/.test(k) && +k <= G.markers) {
      if (!G.selected.length && +k > 0 && e.target.closest('.tile')) { const id = +e.target.closest('.tile').dataset.id, on = G.state.marks[id] !== +k; if (on) G.state.marks[id] = +k; else delete G.state.marks[id]; record((on ? `Marker ${k}: ` : 'Unmark ') + G.puzzle.tiles[id]); renderTiles(); save(); }
      else mark(+k);
    }
  });

  // ------------------------------------------------------------------ first load

  async function boot() {
    applySettings();
    const saved = LS.get('akin.game', null);
    const hash = /[#&]p=([A-Za-z0-9\-_]+)/.exec(location.hash);
    const again = () => startPuzzle(saved.desc.type === 'gen' ? saved.desc : Object.assign({ code: saved.code }, saved.desc), { restore: saved, same: true });
    const today = () => startPuzzle(dailyDesc(todayKey()), { daily: todayKey() }); // with nothing to come back to, the day's daily
    try {
      if (hash) {
        if (saved && saved.code === hash[1] && saved.v === bank.v) await again();
        else await loadFromText(hash[1], true);
      } else if (saved && saved.v === bank.v) await again();
      else await today();
    } catch (e) {
      await today();
      toast(e.message || 'That puzzle could not be opened', 4200);
    }
    if (!LS.get('akin.seen', false)) { LS.set('akin.seen', true); openDlg('dlg-help'); }
  }
  window.addEventListener('hashchange', async () => {
    const hash = /[#&]p=([A-Za-z0-9\-_]+)/.exec(location.hash);
    if (!hash || (G && hash[1] === G.code)) return;
    if (!(await confirmLeave())) { try { history.replaceState(null, '', '#p=' + G.code); } catch (e) { /* ignore */ } return; }
    try { await loadFromText(hash[1], true); } catch (e) { toast(e.message, 4200); }
  });

  // offline play once hosted (https only, so local development is never served stale files)
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  window.AkinApp = { get game() { return G; }, startPuzzle, settings, histGo };
  boot();
})();
