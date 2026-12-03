/* Akin engine: everything that is not user interface.
 *
 *   Akin.generate(bank, {size, diff, seed, us})   -> a puzzle, the same one for the same inputs
 *   Akin.codec                                     -> puzzle codes for sharing
 *   Akin.palette(n, seed)                          -> n colours chosen to be told apart
 *   Akin.Game                                      -> rules: guesses, mistakes, hints
 *   Akin.dailyPlan(dateKey)                        -> the one daily puzzle for a date
 *
 * Plain script, no dependencies. Runs in a browser or under Node/Deno (for tests and the build).
 */
(function (root) {
  'use strict';

  const Akin = {};
  const DIFFS = ['beginner', 'easy', 'medium', 'hard'];
  Akin.DIFFS = DIFFS;
  Akin.MIN_SIZE = 3;
  Akin.MAX_SIZE = 10;

  // ------------------------------------------------------------------ small utilities

  function hash32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  }
  Akin.hash32 = hash32;

  // Deterministic random numbers (mulberry32). Only integer maths and one division, so every
  // browser produces the same sequence: a seed must mean the same puzzle everywhere.
  function makeRng(seed) {
    let a = seed >>> 0;
    const next = function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.int = (n) => Math.floor(next() * n);
    next.pick = (arr) => arr[next.int(arr.length)];
    next.chance = (p) => next() < p;
    next.shuffle = (arr) => {
      const a2 = arr.slice();
      for (let i = a2.length - 1; i > 0; i--) { const j = next.int(i + 1); const t = a2[i]; a2[i] = a2[j]; a2[j] = t; }
      return a2;
    };
    next.weighted = (items, weightOf) => {
      let total = 0; const ws = items.map((x, i) => { const w = Math.max(0, weightOf(x, i)); total += w; return w; });
      if (total <= 0) return items.length ? items[next.int(items.length)] : undefined;
      let r = next() * total;
      for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r < 0) return items[i]; }
      return items[items.length - 1];
    };
    return next;
  }
  Akin.makeRng = makeRng;

  const letters = (w) => w.replace(/[^A-Z]/g, '');
  const sortLetters = (w) => w.split('').sort().join('');
  const reverse = (w) => w.split('').reverse().join('');
  const display = (w) => w.replace(/_/g, ' ');

  // ------------------------------------------------------------------ the category bank

  function compileRule(r) {
    const t = r[0], a = r[1], b = r[2];
    switch (t) {
      case 'pre': return (w) => w.length > a.length && w.startsWith(a);
      case 'suf': return (w) => w.length > a.length && w.endsWith(a);
      case 'has': return (w) => w.includes(a);
      case 'pat': { const re = new RegExp('^' + a.replace('_', '[A-Z]') + '$'); return (w) => re.test(w); }
      case 'ana': return (w) => w.length === a.length && sortLetters(w) === a;
      case 'st': { const s = a.split(' '); return (w) => s.some((x) => w.length > x.length && w.startsWith(x)); }
      case 'en': { const s = a.split(' '); return (w) => s.some((x) => w.length > x.length && w.endsWith(x)); }
      case 'in': { const s = a.split(' '); return (w) => s.some((x) => w.length > x.length && w.includes(x)); }
      case 'an': { const keys = new Set(a.split(' ')), seeds = new Set(b.split(' ')); return (w) => !seeds.has(w) && keys.has(sortLetters(w)); }
      case 'pal': return (w) => w.length >= 3 && w === reverse(w);
      case 'abc': return (w) => { if (w.length < 5) return false; for (let i = 1; i < w.length; i++) if (w[i] < w[i - 1]) return false; return new Set(w).size >= 4; };
      case 're': { const re = new RegExp(a); return (w) => re.test(w); }
      default: return () => false;
    }
  }

  // Which kinds of group count as which "slot" when laying out a board.
  //   A obvious set   B everyday set   C tricky set or trivia   D fill in the blank
  //   E visible letter pattern   F sound and shape wordplay   G hardest wordplay
  function slotOf(cat) {
    switch (cat.kind) {
      case 'theme': return cat.level <= 1 ? 'A' : cat.level === 2 ? 'B' : 'C';
      case 'lore': return cat.level >= 4 ? 'G' : 'C';
      case 'homophone': return cat.level >= 4 ? 'G' : 'F';
      case 'blank': return cat.level >= 4 ? 'G' : 'D';
      case 'pre': case 'suf': case 'double': case 'pattern': return 'E';
      case 'rhyme': case 'anagram': case 'start': case 'end': return 'F';
      case 'trick': return cat.level <= 3 ? 'F' : 'G';
      default: return 'G';
    }
  }
  // Rough order groups are revealed in: how hard the link is to see.
  const SLOT_RANK = { A: 0, B: 1, E: 2, C: 3, D: 4, F: 5, G: 6 };

  function compileBank(data) {
    const cats = data.cats.map((c, idx) => {
      const members = c.m ? c.m.split(' ') : [];
      const cat = {
        idx, id: c.i, kind: c.k, label: c.l, level: c.v, fam: c.f || [], members,
        t1: c.t[0], t2: c.t[1],
        memberSet: new Set(members),
        also: new Set(c.a ? c.a.split(' ') : []),
        maybe: new Set(c.b ? c.b.split(' ') : []),
        notes: c.n ? c.n.split('|') : null,
        rule: c.r ? compileRule(c.r) : null,
        us: !!c.us, x: c.x || null,
        cache: new Map(),
      };
      cat.slot = slotOf(cat);
      // words that must not sit on a board next to this label ("players hate a tile that is in the title")
      cat.labelWords = new Set((c.l.toUpperCase().match(/[A-Z]{3,}/g) || []));
      if (c.k === 'rhyme') cat.labelWords.add(c.l.split(' ').pop().toUpperCase());
      return cat;
    });
    const index = new Map(); // tile -> categories that list it (members or hand-checked "also")
    for (const cat of cats) {
      for (const w of cat.members) (index.get(w) || index.set(w, []).get(w)).push(cat.idx);
      for (const w of cat.also) (index.get(w) || index.set(w, []).get(w)).push(cat.idx);
    }
    return { v: data.v, cats, index, byId: new Map(cats.map((c) => [c.id, c])), ruleCats: cats.filter((c) => c.rule) };
  }
  Akin.compileBank = compileBank;

  // 2: fits for sure.  1: might fit (an automatic guess).  0: does not fit.
  function fit(cat, w) {
    let v = cat.cache.get(w);
    if (v !== undefined) return v;
    if (cat.memberSet.has(w) || cat.also.has(w) || (cat.rule && cat.rule(letters(w)))) v = 2;
    else v = cat.maybe.has(w) ? 1 : 0;
    cat.cache.set(w, v);
    return v;
  }
  Akin.fit = fit;

  // ------------------------------------------------------------------ generator

  const MIX = {
    beginner: { A: 1 },
    easy: { A: 0.52, B: 0.36, E: 0.12 },
    medium: { A: 0.2, B: 0.3, C: 0.16, D: 0.14, E: 0.06, F: 0.14 },
    hard: { B: 0.16, C: 0.28, D: 0.22, F: 0.14, G: 0.2 },
  };
  const FALLBACK = { A: 'BCD', B: 'ACD', C: 'BDA', D: 'CFB', E: 'BAC', F: 'DCB', G: 'FDC' };
  const SUFFIXES = new Set(['S', 'ES', 'D', 'ED', 'ING', 'R', 'ER', 'LY', 'Y', 'N', 'EN', 'NESS', 'AL', 'IC', 'ICAL', 'FUL', 'LESS', 'MENT', 'ION', 'IVE', 'OR', 'IST', 'ISH', 'ABLE', 'AGE', 'ITY', 'ISM']);

  // Same word in another form (PLAY / PLAYER / PLAYS): never both on one board.
  function related(a, b) {
    if (a.length > b.length) { const t = a; a = b; b = t; }
    if (a === b) return true;
    if (b.startsWith(a) && SUFFIXES.has(b.slice(a.length))) return true;
    if (a.endsWith('E') && b.startsWith(a.slice(0, -1)) && ['ING', 'ED', 'ER'].includes(b.slice(a.length - 1))) return true;
    return false;
  }

  const maxLenFor = (n) => (n <= 5 ? 14 : n <= 7 ? 12 : 11);
  Akin.mistakesFor = (groups) => Math.max(4, groups);

  function usableMembers(cat, diff, n) {
    let lim = diff === 'beginner' ? cat.t1 : diff === 'hard' ? cat.members.length : cat.t2;
    if (lim < n && cat.members.length <= n + 2) lim = cat.members.length; // small fixed sets come as a whole
    if (lim < n && diff === 'beginner') lim = cat.t2;
    const maxLen = maxLenFor(n);
    const out = [];
    for (let i = 0; i < lim; i++) if (letters(cat.members[i]).length <= maxLen) out.push(cat.members[i]);
    return out;
  }

  function allocateSlots(mix, n, rng) {
    const keys = Object.keys(mix);
    const exact = keys.map((k) => mix[k] * n);
    const count = exact.map(Math.floor);
    const frac = exact.map((x, i) => x - count[i]);
    let left = n - count.reduce((a, b) => a + b, 0);
    while (left-- > 0) {
      const i = rng.weighted(keys.map((_, j) => j), (j) => frac[j] + 1e-6);
      count[i]++; frac[i] = 0;
    }
    const slots = [];
    keys.forEach((k, i) => { for (let j = 0; j < count[i]; j++) slots.push(k); });
    return slots;
  }

  function hasCycle(n, edges) { // edges: array of Sets, edges[a] has b when some tile of a fits b
    const state = new Array(n).fill(0);
    const visit = (u) => {
      state[u] = 1;
      for (const v of edges[u]) { if (state[v] === 1) return true; if (state[v] === 0 && visit(v)) return true; }
      state[u] = 2; return false;
    };
    for (let i = 0; i < n; i++) if (state[i] === 0 && visit(i)) return true;
    return false;
  }
  Akin.hasCycle = hasCycle;

  // Within a slot, how often each kind of group should turn up (rhymes are plentiful in the bank,
  // so without this they would be on every board).
  const KIND_W = { theme: 1, lore: 2, homophone: 1.5, blank: 2, pre: 1, suf: 1, double: 1, pattern: 1, rhyme: 2.5, anagram: 1, start: 3, end: 3, trick: 1.5, hidden: 2, anagramOf: 1.2, behead: 1.5, curtail: 1 };

  function attempt(bank, opts, rng, relax) {
    const n = opts.size, diff = opts.diff;
    const cats = bank.cats;
    const kindCap = Math.max(1, Math.ceil(n / 4));

    // ---- 1. what is available at this size and difficulty
    const pool = new Map(); // slot -> eligible categories
    const usable = new Map();
    for (const c of cats) {
      if (c.us && !opts.us) continue;
      const u = usableMembers(c, diff, n);
      if (u.length < n) continue;
      usable.set(c.idx, u);
      (pool.get(c.slot) || pool.set(c.slot, []).get(c.slot)).push(c);
    }
    let mix = MIX[diff];
    if (relax >= 2 && diff === 'beginner') mix = { A: 0.7, B: 0.3 };
    let slots = rng.shuffle(allocateSlots(mix, n, rng));

    const chosen = [];
    const famUsed = new Set(), kindUsed = new Map();
    const bridge = new Map(); // category idx -> how many tiles it shares with the groups chosen so far
    const compatible = (c) => {
      if (chosen.includes(c)) return false;
      for (const f of c.fam) if (famUsed.has(f)) return false;
      if (c.kind !== 'theme' && (kindUsed.get(c.kind) || 0) >= (c.kind === 'blank' ? Math.ceil(n / 3) : kindCap)) return false;
      return true;
    };
    const choose = (c) => {
      chosen.push(c);
      for (const f of c.fam) famUsed.add(f);
      kindUsed.set(c.kind, (kindUsed.get(c.kind) || 0) + 1);
      if (diff === 'beginner' || diff === 'easy') return;
      for (const w of usable.get(c.idx)) {
        for (const pi of bank.index.get(w) || []) if (pi !== c.idx && !cats[pi].rule) bridge.set(pi, (bridge.get(pi) || 0) + 1);
        for (const r of bank.ruleCats) if (r !== c && fit(r, w) === 2) bridge.set(r.idx, (bridge.get(r.idx) || 0) + 1);
      }
    };

    // ---- 2. a decoy, planned first the way a human setter does it: an absent category (say
    // "Birds") whose members are scattered through other groups under their other meanings.
    let decoy = null;
    const forced = new Map(); // category idx -> word it must contribute
    const wantDecoy = diff === 'hard' ? (rng.chance(0.85) ? Math.min(n - 1, n >= 7 ? 4 : 3) : 0) : diff === 'medium' ? (rng.chance(0.4) ? 2 : 0) : 0;
    const slotOk = (c) => 'ABC'.includes(c.slot) || mix[c.slot] !== undefined;
    if (wantDecoy >= 2) {
      const decoyPool = cats.filter((c) => c.kind === 'theme' && !c.fam.includes('famous') && !c.fam.includes('thingswith') && (opts.us || !c.us) && c.members.length >= 6);
      for (let tries = 0; tries < 14 && !decoy; tries++) {
        const P = rng.pick(decoyPool);
        const famLocal = new Set(P.fam);
        const picks = [];
        const kindLocal = new Map();
        for (const w of rng.shuffle(P.members.concat([...P.also]))) {
          if (picks.length >= wantDecoy) break;
          const options = (bank.index.get(w) || []).map((i) => cats[i]).filter((c) => c !== P && usable.has(c.idx) && usable.get(c.idx).includes(w) && slotOk(c) &&
            !picks.some((p) => p.c === c) && c.fam.every((f) => !famLocal.has(f)) &&
            (c.kind === 'theme' || (kindLocal.get(c.kind) || 0) < (c.kind === 'blank' ? Math.ceil(n / 3) : kindCap)));
          if (!options.length) continue;
          const c = rng.pick(options);
          picks.push({ c, w });
          for (const f of c.fam) famLocal.add(f);
          kindLocal.set(c.kind, (kindLocal.get(c.kind) || 0) + 1);
        }
        if (picks.length < Math.max(2, wantDecoy - 1)) continue;
        decoy = P;
        for (const f of P.fam) famUsed.add(f); // nothing on the board may come from the decoy's own topic
        for (const { c, w } of picks) {
          choose(c); forced.set(c.idx, w);
          let i = slots.indexOf(c.slot);
          if (i < 0) i = slots.findIndex((s) => 'ABC'.includes(s));
          slots.splice(i < 0 ? 0 : i, 1);
        }
      }
    }

    // ---- 3. fill the remaining slots
    const boost = diff === 'hard' ? 5 : diff === 'medium' ? 1.5 : 0;
    for (const slot of slots) {
      let cands = [];
      for (const s of slot + FALLBACK[slot]) {
        cands = (pool.get(s) || []).filter((c) => c !== decoy && compatible(c));
        if (cands.length) break;
      }
      if (!cands.length) return null;
      const perKind = new Map(); for (const c of cands) perKind.set(c.kind, (perKind.get(c.kind) || 0) + 1);
      choose(rng.weighted(cands, (c) => {
        const b = bridge.get(c.idx) || 0;
        return ((KIND_W[c.kind] || 1) / perKind.get(c.kind)) * (c.fam.includes('famous') ? 0.35 : 1) * (1 + boost * Math.min(b, 3)) * (b > Math.max(4, n) ? 0.05 : 1);
      }));
    }

    // ---- 4. order them so overlaps can only point one way (which is what makes the answer unique)
    // A tile may also fit a LATER group but never an earlier one. Groups that catch lots of
    // stray words (hidden words, double letters) go last, so strays point at them.
    const breadth = (c) => (c.rule ? 2 : 0) + (c.slot === 'G' ? 1 : 0) + rng() * 1.5;
    const order = chosen.map((c) => ({ c, b: breadth(c) })).sort((x, y) => x.b - y.b).map((x) => x.c);

    // ---- 5. deal the tiles
    const labelWords = new Set(); for (const c of order) for (const w of c.labelWords) labelWords.add(w);
    const budgetTotal = diff === 'hard' ? Akin.mistakesFor(n) - 1 : diff === 'medium' ? Math.max(1, Math.round(n / 2)) : 0;
    const capIn = diff === 'hard' ? Math.min(n - 1, 3) : 2;
    let herrings = 0;
    const incoming = new Map();
    const board = [], boardLetters = [];
    const groups = [];
    const typical = diff === 'beginner' ? 6 : diff === 'easy' ? 10 : diff === 'medium' ? 24 : 1e9;

    for (let pos = 0; pos < order.length; pos++) {
      const c = order[pos];
      const clean = [], spicy = [];
      usable.get(c.idx).forEach((w, rank) => {
        const lw = letters(w);
        if (labelWords.has(lw) || labelWords.has(lw + 'S') || (lw.endsWith('S') && labelWords.has(lw.slice(0, -1)))) return;
        for (let i = 0; i < boardLetters.length; i++) if (related(lw, boardLetters[i])) return;
        for (let j = 0; j < pos; j++) if (fit(order[j], w)) return; // would point backwards
        const later = []; let maybeLater = false;
        for (let j = pos + 1; j < order.length; j++) { const f = fit(order[j], w); if (f === 2) later.push(order[j].idx); else if (f === 1) maybeLater = true; }
        if (diff === 'beginner' && (later.length || maybeLater)) return;
        (later.length ? spicy : clean).push({ w, lw, rank, later });
      });
      const picked = [];
      const noteOf = c.notes ? (w) => c.notes[c.members.indexOf(w)] : null;
      const take = (item) => {
        for (const p of picked) if (related(item.lw, p.lw) || (noteOf && noteOf(p.w) && noteOf(p.w) === noteOf(item.w))) return false;
        picked.push(item);
        for (const t of item.later) incoming.set(t, (incoming.get(t) || 0) + 1);
        if (item.later.length) herrings++;
        return true;
      };
      const allowed = (item) => herrings < budgetTotal && item.later.every((t) => (incoming.get(t) || 0) < capIn);
      const f = forced.get(c.idx);
      if (f) { const item = clean.find((x) => x.w === f) || spicy.find((x) => x.w === f && allowed(x)); if (item) take(item); }
      if (budgetTotal > 0) {
        const want = diff === 'hard' ? 1 + rng.int(2) : rng.int(2); // red herrings to plant from this group
        for (const item of rng.shuffle(spicy)) {
          if (picked.filter((p) => p.later.length).length >= want) break;
          if (!picked.includes(item) && allowed(item)) take(item);
        }
      }
      const rest = clean.filter((x) => !picked.includes(x));
      while (picked.length < n && rest.length) {
        const item = rng.weighted(rest, (x) => 1 / (1 + x.rank / typical));
        rest.splice(rest.indexOf(item), 1);
        take(item);
      }
      if (picked.length < n) return null;
      for (const p of picked) { board.push(p.w); boardLetters.push(p.lw); }
      groups.push({ cat: c, words: picked.map((p) => p.w) });
    }

    // ---- 6. verify: one solution only, and nothing absent that could pass for a full group
    const where = new Map(); groups.forEach((g, gi) => g.words.forEach((w) => where.set(w, gi)));
    const edges = groups.map(() => new Set());
    groups.forEach((g, gi) => g.words.forEach((w) => groups.forEach((h, hi) => { if (hi !== gi && fit(h.cat, w)) edges[gi].add(hi); })));
    if (hasCycle(groups.length, edges)) return null;

    const counts = new Map();
    const bump = (pi, w) => { const e = counts.get(pi) || counts.set(pi, { n: 0, g: new Set() }).get(pi); e.n++; e.g.add(where.get(w)); };
    for (const w of board) for (const pi of bank.index.get(w) || []) if (!chosen.includes(cats[pi])) bump(pi, w);
    for (const p of bank.ruleCats) if (!chosen.includes(p)) for (const w of board) if (!p.memberSet.has(w) && !p.also.has(w) && p.rule(letters(w))) bump(p.idx, w);
    const gentle = diff === 'beginner' || diff === 'easy';
    for (const [pi, e] of counts) {
      if (e.g.size < 2) continue; // all inside one real group: the same group seen another way
      const p = cats[pi];
      if (e.n >= n) return null;
      if (gentle && p.kind === 'theme' && e.n >= Math.max(2, n - 1) && relax < 1) return null;
    }
    const decoySize = decoy && counts.get(decoy.idx) ? counts.get(decoy.idx).n : 0;

    // ---- 7. package
    groups.sort((x, y) => SLOT_RANK[x.cat.slot] - SLOT_RANK[y.cat.slot] || x.cat.level - y.cat.level || x.cat.idx - y.cat.idx);
    const outGroups = groups.map((g) => {
      const c = g.cat;
      const notes = c.notes ? g.words.map((w) => c.notes[c.members.indexOf(w)] || '') : null;
      return { id: c.id, label: c.label, kind: c.kind, level: c.level, words: g.words.map(display), notes };
    });
    let tiles = rng.shuffle(board.map(display));
    // do not open with a row that is already a finished group
    for (let tries = 0; tries < 6; tries++) {
      let solvedRow = false;
      for (let r = 0; r < n && !solvedRow; r++) {
        const row = tiles.slice(r * n, r * n + n);
        if (outGroups.some((g) => row.every((w) => g.words.includes(w)))) solvedRow = true;
      }
      if (!solvedRow) break;
      tiles = rng.shuffle(tiles);
    }
    return {
      kind: 'gen', v: bank.v, size: n, groupCount: n, diff, seed: opts.seed >>> 0, us: !!opts.us,
      groups: outGroups, tiles,
      stats: { herrings, decoy: decoySize >= 2 ? decoy.label : null, decoySize: decoySize >= 2 ? decoySize : 0 },
    };
  }

  Akin.generate = function (bank, opts) {
    const o = { size: Math.min(10, Math.max(3, opts.size | 0)), diff: DIFFS.includes(opts.diff) ? opts.diff : 'medium', seed: opts.seed >>> 0, us: !!opts.us };
    const rng = makeRng(hash32(['akin', bank.v, o.size, o.diff, o.seed, o.us ? 1 : 0].join(':')));
    for (let i = 0; i < 400; i++) {
      const relax = i < 120 ? 0 : i < 260 ? 1 : 2;
      const p = attempt(bank, o, rng, relax);
      if (p) { p.stats.attempts = i + 1; return p; }
    }
    throw new Error('Could not build a puzzle for these settings');
  };

  Akin.dailySeed = (dateKey, size, diff) => hash32('daily:' + dateKey + ':' + size + ':' + diff);
  Akin.dateKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  // The daily everybody gets: one 4×4 for each date, gentle on Monday and hardest at the weekend.
  // It is the same puzzle as that date's daily for its size and difficulty, with no US-only trivia.
  const DAILY_DIFFS = ['hard', 'beginner', 'easy', 'easy', 'medium', 'medium', 'hard']; // Sunday first, as Date counts days
  Akin.DAILY_SIZE = 4;
  Akin.dailyPlan = function (dateKey) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    const diff = DAILY_DIFFS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] || 'easy';
    return { size: Akin.DAILY_SIZE, diff, us: false, seed: Akin.dailySeed(dateKey, Akin.DAILY_SIZE, diff) };
  };

  // Checks a hand-made puzzle. Returns a list of problems (empty when fine).
  Akin.validateCustom = function (p) {
    const errs = [];
    const g = p.groups || [];
    if (g.length < 2 || g.length > 10) errs.push('Use between 2 and 10 groups.');
    const k = g.length ? g[0].words.length : 0;
    if (k < 2 || k > 10) errs.push('Each group needs between 2 and 10 words.');
    const seen = new Map();
    g.forEach((grp, gi) => {
      if (!grp.label || !grp.label.trim()) errs.push(`Group ${gi + 1} needs a title.`);
      if (grp.words.length !== k) errs.push(`Group ${gi + 1} has ${grp.words.length} words; every group needs ${k}.`);
      grp.words.forEach((w) => {
        const key = w.trim().toUpperCase();
        if (!key) errs.push(`Group ${gi + 1} has an empty word.`);
        else if (key.length > 28) errs.push(`"${w}" is too long (28 characters at most).`);
        else if (seen.has(key)) errs.push(`"${key}" appears twice (groups ${seen.get(key) + 1} and ${gi + 1}).`);
        else seen.set(key, gi);
      });
    });
    return errs;
  };
  // Softer advice for puzzle authors.
  Akin.adviseCustom = function (p) {
    const tips = [];
    const tiles = new Set(); for (const g of p.groups) for (const w of g.words) tiles.add(w.trim().toUpperCase());
    for (const g of p.groups) for (const tok of g.label.toUpperCase().match(/[A-Z]{3,}/g) || []) {
      if (tiles.has(tok)) tips.push(`The tile "${tok}" also appears in the title "${g.label}". Solvers tend to find that unfair.`);
    }
    return tips;
  };

  Akin.makeCustom = function (data) {
    const groups = data.groups.map((g) => ({ id: null, label: g.label.trim(), kind: 'custom', level: 0, words: g.words.map((w) => w.trim().toUpperCase()), notes: null }));
    const size = groups[0].words.length;
    const all = []; for (const g of groups) for (const w of g.words) all.push(w);
    const rng = makeRng(hash32(all.join('|')));
    return { kind: 'custom', size, groupCount: groups.length, title: (data.title || '').trim(), author: (data.author || '').trim(), groups, tiles: rng.shuffle(all), stats: {} };
  };

  // ------------------------------------------------------------------ puzzle codes

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function toB64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
      out += B64[b0 >> 2] + B64[((b0 & 3) << 4) | ((b1 || 0) >> 4)];
      if (i + 1 < bytes.length) out += B64[((b1 & 15) << 2) | ((b2 || 0) >> 6)];
      if (i + 2 < bytes.length) out += B64[b2 & 63];
    }
    return out;
  }
  function fromB64(str) {
    const clean = str.replace(/[^A-Za-z0-9\-_]/g, '');
    const out = [];
    let buf = 0, bits = 0;
    for (const ch of clean) {
      buf = (buf << 6) | B64.indexOf(ch); bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return new Uint8Array(out);
  }
  function check8(bytes, len) { let h = 0x811c9dc5; for (let i = 0; i < len; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); } return ((h >>> 0) ^ (h >>> 8) ^ (h >>> 16) ^ (h >>> 24)) & 255; }
  function check16(bytes) { let h = 0x811c9dc5; for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); } h >>>= 0; return (h ^ (h >>> 16)) & 0xffff; }

  const TYPE_GEN = 0x11, TYPE_CUSTOM = 0x12;

  async function pipe(bytes, stream) {
    const w = stream.writable.getWriter(); w.write(bytes); w.close();
    return new Uint8Array(await new Response(stream.readable).arrayBuffer());
  }
  const canDeflate = typeof CompressionStream !== 'undefined' && typeof Response !== 'undefined';

  // Scrambles bytes with a stream derived from a per-puzzle nonce. This is not encryption: the
  // aim is only that a puzzle's answers cannot be read off the link by eye or by a quick decode.
  function scramble(bytes, nonce) {
    const r = makeRng(Math.imul(nonce + 1, 0x9e3779b1) ^ 0x5bd1e995);
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ r.int(256);
    return out;
  }

  Akin.codec = {
    encodeGenerated(p) {
      const b = new Uint8Array(8);
      b[0] = TYPE_GEN; b[1] = p.v & 255;
      b[2] = ((p.size - 3) << 3) | (DIFFS.indexOf(p.diff) << 1) | (p.us ? 1 : 0);
      b[3] = p.seed >>> 24; b[4] = (p.seed >>> 16) & 255; b[5] = (p.seed >>> 8) & 255; b[6] = p.seed & 255;
      b[7] = check8(b, 7);
      return toB64(b);
    },
    async encodeCustom(p) {
      const lines = [p.title || '', p.author || '', ''];
      for (const g of p.groups) lines.push([g.label, ...g.words].join('\t'));
      const plain = new TextEncoder().encode(lines.join('\n'));
      let body = plain, flags = 0;
      if (canDeflate) {
        try { const z = await pipe(plain, new CompressionStream('deflate-raw')); if (z.length < plain.length) { body = z; flags |= 1; } } catch (e) { /* keep plain */ }
      }
      const nonce = (hash32(lines.join('\n')) ^ (Date.now() & 0xffff)) & 0xffff;
      const scr = scramble(body, nonce);
      const sum = check16(plain);
      const out = new Uint8Array(scr.length + 6);
      out[0] = TYPE_CUSTOM; out[1] = flags; out[2] = nonce >> 8; out[3] = nonce & 255;
      out.set(scr, 4);
      out[out.length - 2] = sum >> 8; out[out.length - 1] = sum & 255;
      return toB64(out);
    },
    // Accepts a bare code or a whole link.
    extract(text) {
      const t = String(text || '').trim();
      const m = /[#&?]p=([A-Za-z0-9\-_]+)/.exec(t);
      return m ? m[1] : t.replace(/\s+/g, '');
    },
    async decode(text) {
      const code = Akin.codec.extract(text);
      if (!/^[A-Za-z0-9\-_]{8,}$/.test(code)) throw new Error('That does not look like a puzzle code.');
      const b = fromB64(code);
      if (b[0] === TYPE_GEN) {
        if (b.length !== 8 || check8(b, 7) !== b[7]) throw new Error('That puzzle code is damaged.');
        const size = (b[2] >> 3) + 3, diff = DIFFS[(b[2] >> 1) & 3];
        if (size > 10) throw new Error('That puzzle code is damaged.');
        return { type: 'gen', v: b[1], size, diff, us: !!(b[2] & 1), seed: ((b[3] << 24) | (b[4] << 16) | (b[5] << 8) | b[6]) >>> 0, code };
      }
      if (b[0] === TYPE_CUSTOM) {
        if (b.length < 12) throw new Error('That puzzle code is damaged.');
        const nonce = (b[2] << 8) | b[3];
        let body = scramble(b.subarray(4, b.length - 2), nonce);
        if (b[1] & 1) {
          if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to open that puzzle.');
          try { body = await pipe(body, new DecompressionStream('deflate-raw')); } catch (e) { throw new Error('That puzzle code is damaged.'); }
        }
        if (check16(body) !== ((b[b.length - 2] << 8) | b[b.length - 1])) throw new Error('That puzzle code is damaged.');
        const lines = new TextDecoder().decode(body).split('\n');
        const groups = lines.slice(3).filter(Boolean).map((l) => { const f = l.split('\t'); return { label: f[0], words: f.slice(1) }; });
        const data = { title: lines[0], author: lines[1], groups };
        if (Akin.validateCustom(data).length) throw new Error('That puzzle code is damaged.');
        return { type: 'custom', data, code };
      }
      throw new Error('That puzzle code is not one this version understands.');
    },
  };

  // ------------------------------------------------------------------ colours

  // Work in OKLCH so that equal steps look equal, then choose the set whose closest pair is as far
  // apart as possible, both for typical vision and for simulated red-green colour blindness.
  function oklch2lab(L, C, h) { const r = (h * Math.PI) / 180; return [L, C * Math.cos(r), C * Math.sin(r)]; }
  function lab2lin(lab) {
    const l = Math.pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3);
    const m = Math.pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3);
    const s = Math.pow(lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2], 3);
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  function lin2lab(c) {
    const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  const gam = (x) => { const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055; return Math.round(Math.min(1, Math.max(0, v)) * 255); };
  const ungam = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  const hex = (lin) => '#' + lin.map((x) => gam(x).toString(16).padStart(2, '0')).join('');
  const hexToLab = (h) => lin2lab([1, 3, 5].map((i) => ungam(parseInt(h.slice(i, i + 2), 16))));
  const inGamut = (lin) => lin.every((x) => x >= -0.0005 && x <= 1.0005);
  // Machado, Oliveira & Fernandes (2009), severity 1.0
  const PROTAN = [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998];
  const DEUTAN = [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881];
  const mul = (m, c) => [m[0] * c[0] + m[1] * c[1] + m[2] * c[2], m[3] * c[0] + m[4] * c[1] + m[5] * c[2], m[6] * c[0] + m[7] * c[1] + m[8] * c[2]].map((x) => Math.min(1, Math.max(0, x)));
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const paletteCache = new Map();
  Akin.palette = function (n, seed) {
    const key = n + ':' + (seed >>> 0);
    if (paletteCache.has(key)) return paletteCache.get(key);
    const Ls = n <= 4 ? [0.8, 0.84, 0.88] : n <= 6 ? [0.74, 0.78, 0.82, 0.86, 0.9] : [0.68, 0.72, 0.76, 0.8, 0.84, 0.88, 0.92];
    const cands = [];
    for (const L of Ls) for (const C of [0.08, 0.1, 0.12, 0.14]) for (let h = 0; h < 360; h += 5) {
      const lab = oklch2lab(L, C, h), lin = lab2lin(lab);
      if (!inGamut(lin)) continue;
      cands.push({ L, C, h, lab, lin, p: lin2lab(mul(PROTAN, lin)), d: lin2lab(mul(DEUTAN, lin)) });
    }
    // perceived separation: typical vision, with colour-blind separation counted at a discount
    const sep = (a, b) => Math.min(dist(a.lab, b.lab), 1.7 * dist(a.d, b.d), 1.7 * dist(a.p, b.p));
    const h0 = (seed >>> 0) % 360;
    const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
    let first = cands[0];
    for (const c of cands) if (hueGap(c.h, h0) + Math.abs(c.L - 0.84) * 200 + Math.abs(c.C - 0.135) * 300 < hueGap(first.h, h0) + Math.abs(first.L - 0.84) * 200 + Math.abs(first.C - 0.135) * 300) first = c;
    const sel = [first];
    while (sel.length < n) {
      let best = null, bestD = -1;
      for (const c of cands) { let d = Infinity; for (const s of sel) d = Math.min(d, sep(c, s)); if (d > bestD) { bestD = d; best = c; } }
      sel.push(best);
    }
    // polish: move one colour at a time if that widens the narrowest gap
    const minSep = (arr, skip, c) => { let d = Infinity; for (let i = 0; i < arr.length; i++) if (i !== skip) d = Math.min(d, sep(c, arr[i])); return d; };
    for (let round = 0; round < 3; round++) for (let i = 1; i < sel.length; i++) {
      let best = sel[i], bestD = minSep(sel, i, sel[i]);
      for (const c of cands) { const d = minSep(sel, i, c); if (d > bestD + 1e-9) { bestD = d; best = c; } }
      sel[i] = best;
    }
    sel.sort((a, b) => ((a.h - h0 + 360) % 360) - ((b.h - h0 + 360) % 360));
    const out = sel.map((c) => ({
      bg: hex(c.lin),
      ink: '#1c1b22',
      deep: hex(lab2lin(oklch2lab(Math.max(0.3, c.L - 0.34), Math.min(c.C, 0.12), c.h)).map((x) => Math.min(1, Math.max(0, x)))),
      soft: hex(lab2lin(oklch2lab(Math.min(0.96, c.L + 0.07), c.C * 0.5, c.h)).map((x) => Math.min(1, Math.max(0, x)))),
      lab: c.lab,
    }));
    let worst = Infinity; for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) worst = Math.min(worst, sep(sel[i], sel[j]));
    out.minSeparation = worst;
    paletteCache.set(key, out);
    return out;
  };

  // Square emoji for the shareable result grid: each colour takes the emoji nearest to it in hue,
  // and once the six coloured squares are used up the rest take the neutral ones.
  const EMOJI_HUES = [['🟥', 25], ['🟧', 60], ['🟨', 100], ['🟩', 145], ['🟦', 245], ['🟪', 310]];
  const EMOJI_SPARE = ['🟫', '⬜', '⬛', '🔳'];
  Akin.emojiFor = function (pal) {
    const hueOf = (lab) => ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
    const pairs = [];
    pal.forEach((p, i) => EMOJI_HUES.forEach(([, h], j) => { const d = Math.abs(hueOf(p.lab) - h) % 360; pairs.push({ i, j, d: d > 180 ? 360 - d : d }); }));
    pairs.sort((a, b) => a.d - b.d || a.i - b.i);
    const out = new Array(pal.length).fill(null), used = new Set();
    for (const p of pairs) if (out[p.i] === null && !used.has(p.j)) { out[p.i] = EMOJI_HUES[p.j][0]; used.add(p.j); }
    let k = 0;
    return out.map((e) => e || EMOJI_SPARE[k++ % EMOJI_SPARE.length]);
  };

  // ------------------------------------------------------------------ rules of play

  const Game = {};
  // tile ids are positions in puzzle.tiles; groupOf[id] is the group a tile belongs to
  Game.create = function (puzzle, opts) {
    const groupOf = puzzle.tiles.map((w) => puzzle.groups.findIndex((g) => g.words.includes(w)));
    return {
      groupOf,
      order: puzzle.tiles.map((_, i) => i), // board order of unsolved tiles
      solved: [],                            // group indexes in the order found
      guesses: [],                           // {tiles:[ids], ok, away, group, at}
      mistakes: 0,
      limit: opts && opts.unlimited ? Infinity : Akin.mistakesFor(puzzle.groupCount),
      status: 'playing',                     // playing | won | lost
      overLimit: false,                      // kept going after running out of mistakes
      hints: { used: 0, group: -1, tiles: [], label: false },
      marks: {},                             // tile id -> marker number (the player's own notes)
      revealed: [],                          // groups shown after giving up
    };
  };
  // How close a guess is: tiles missing from its best-matching group.
  Game.away = function (puzzle, state, ids) {
    const count = new Map();
    for (const id of ids) count.set(state.groupOf[id], (count.get(state.groupOf[id]) || 0) + 1);
    let best = 0, group = -1;
    for (const [g, c] of count) if (c > best) { best = c; group = g; }
    return { away: puzzle.size - best, group };
  };
  Game.closeEnough = (size) => Math.max(1, Math.floor(size / 4)); // "N away" is announced up to this many
  Game.submit = function (puzzle, state, ids) {
    if (state.status !== 'playing' || ids.length !== puzzle.size) return { result: 'invalid' };
    const key = ids.slice().sort((a, b) => a - b).join(',');
    if (state.guesses.some((g) => g.key === key)) return { result: 'repeat' };
    const { away, group } = Game.away(puzzle, state, ids);
    const guess = { key, tiles: ids.slice(), ok: away === 0, away, group: away === 0 ? group : -1 };
    state.guesses.push(guess);
    if (guess.ok) {
      state.solved.push(group);
      state.order = state.order.filter((id) => state.groupOf[id] !== group);
      if (state.hints.group === group) state.hints = { used: state.hints.used, group: -1, tiles: [], label: false };
      if (state.solved.length === puzzle.groupCount) state.status = 'won';
      return { result: 'correct', group };
    }
    state.mistakes++;
    if (state.mistakes >= state.limit && !state.overLimit) { state.status = 'lost'; return { result: 'wrong', away, out: true }; }
    return { result: 'wrong', away };
  };
  Game.keepGoing = function (state) { if (state.status === 'lost') { state.status = 'playing'; state.overLimit = true; } };
  Game.giveUp = function (puzzle, state) {
    state.status = 'lost';
    const left = []; for (let g = 0; g < puzzle.groupCount; g++) if (!state.solved.includes(g)) left.push(g);
    state.revealed = left; state.order = [];
    return left;
  };
  // Stepped hints for the easiest unsolved group: a tile, another tile, its title, then more tiles.
  Game.hint = function (puzzle, state) {
    if (state.status !== 'playing') return null;
    let g = state.hints.group;
    if (g < 0 || state.solved.includes(g)) {
      g = -1; for (let i = 0; i < puzzle.groupCount; i++) if (!state.solved.includes(i)) { g = i; break; }
      if (g < 0) return null;
      state.hints.group = g; state.hints.tiles = []; state.hints.label = false;
    }
    const h = state.hints;
    const members = state.order.filter((id) => state.groupOf[id] === g && !h.tiles.includes(id));
    const wantLabel = !h.label && h.tiles.length >= Math.min(2, puzzle.size - 1);
    if (!wantLabel && h.tiles.length >= puzzle.size - 1) { if (h.label) return null; h.label = true; h.used++; return { type: 'label', group: g }; }
    h.used++;
    if (wantLabel) { h.label = true; return { type: 'label', group: g }; }
    const id = members[hash32(puzzle.tiles.join('|') + ':' + h.used) % members.length];
    h.tiles.push(id);
    return { type: 'tile', group: g, tile: id };
  };
  // A finished game boiled down to what cannot be worked out again, small enough to keep one for
  // every day of a calendar, and the way back. unpack returns null for a record that does not fit.
  Game.pack = function (state) {
    return {
      u: state.limit === Infinity ? 1 : 0, st: state.status, ov: state.overLimit ? 1 : 0, mi: state.mistakes, hu: state.hints.used,
      s: state.solved.slice(), rv: state.revealed.slice(), gs: state.guesses.map((g) => g.tiles.slice()),
    };
  };
  Game.unpack = function (puzzle, rec) {
    const ints = (a, n) => Array.isArray(a) && a.every((x) => Number.isInteger(x) && x >= 0 && x < n);
    if (!rec || !ints(rec.s, puzzle.groupCount) || !ints(rec.rv, puzzle.groupCount) || !Array.isArray(rec.gs)) return null;
    if (!rec.gs.every((t) => ints(t, puzzle.tiles.length) && t.length === puzzle.size) || !['won', 'lost', 'playing'].includes(rec.st)) return null;
    const state = Game.create(puzzle, { unlimited: !!rec.u });
    state.guesses = rec.gs.map((tiles) => {
      const a = Game.away(puzzle, state, tiles);
      return { key: tiles.slice().sort((x, y) => x - y).join(','), tiles: tiles.slice(), ok: a.away === 0, away: a.away, group: a.away === 0 ? a.group : -1 };
    });
    state.solved = rec.s.slice(); state.revealed = rec.rv.slice();
    state.order = state.order.filter((id) => !state.solved.includes(state.groupOf[id]) && !state.revealed.includes(state.groupOf[id]));
    state.mistakes = rec.mi | 0; state.status = rec.st; state.overLimit = !!rec.ov; state.hints.used = rec.hu | 0;
    return state;
  };
  Akin.Game = Game;

  // Text for sharing a result.
  Akin.shareText = function (puzzle, state, info) {
    const pal = Akin.palette(puzzle.groupCount, info.paletteSeed);
    const emoji = Akin.emojiFor(pal);
    const rows = state.guesses.map((g) => g.tiles.map((id) => emoji[state.groupOf[id]]).join(''));
    const lines = [info.title];
    const won = state.solved.length === puzzle.groupCount && !state.revealed.length;
    const bits = [won ? (state.overLimit ? 'Solved after running out of mistakes' : 'Solved') : `${state.solved.length}/${puzzle.groupCount} groups`];
    if (info.time) bits.push(info.time);
    bits.push(state.mistakes === 1 ? '1 mistake' : `${state.mistakes} mistakes`);
    if (state.hints.used) bits.push(state.hints.used === 1 ? '1 hint' : `${state.hints.used} hints`);
    lines.push(bits.join(' · '));
    if (rows.length <= 24) lines.push(...rows);
    if (info.link) lines.push(info.link);
    return lines.join('\n');
  };

  root.Akin = Akin;
})(typeof globalThis !== 'undefined' ? globalThis : this);
