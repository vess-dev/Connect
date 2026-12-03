// Builds js/bank.js — the category bank the puzzle generator draws from.
//
//   node tools/build.mjs --sources tools/sources          (Node 18+)
//   deno run -A tools/build.mjs --sources tools/sources   (Deno)
//
// Inputs
//   tools/bank/*.txt    curated categories and seed sets
//   tools/lists/*.txt   allow/stop lists
//   tools/curation.txt  per-category fixes applied after mining
//   <sources>           open word data, fetched by tools/fetch-sources.sh (not committed)
//
// The site itself never needs this script: js/bank.js is committed.

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const argOf = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const SOURCES = path.resolve(argOf('--sources', path.join(HERE, 'sources')));
const REPORT = argOf('--report', path.join(HERE, 'report.txt'));
const OUT = argOf('--out', path.join(ROOT, 'js', 'bank.js'));
const BANK_VERSION = 1;

// ---------------------------------------------------------------- helpers

function findFile(name) {
  const stack = [[SOURCES, 0]];
  while (stack.length) {
    const [dir, depth] = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isFile() && e.name === name) return p;
      if (e.isDirectory() && depth < 4) stack.push([p, depth + 1]);
    }
  }
  return null;
}
function need(name) {
  const p = findFile(name);
  if (!p) { console.error(`Missing source file "${name}" under ${SOURCES}. Run tools/fetch-sources.sh first.`); process.exit(1); }
  return p;
}
const read = (p) => fs.readFileSync(p, 'utf8');
const lines = (p) => read(p).split(/\r?\n/);
const wordsOf = (p) => new Set(lines(p).filter((l) => !l.startsWith('#')).join(' ').toLowerCase().split(/\s+/).filter((w) => /^[a-z]+$/.test(w)));
const sortKey = (w) => w.split('').sort().join('');
const uniq = (a) => [...new Set(a)];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isAlpha = (w) => /^[a-z]+$/.test(w);

// ---------------------------------------------------------------- sources

console.log('Loading sources from', SOURCES);
const enable = new Set(lines(need('enable1.txt')).map((w) => w.trim()).filter(Boolean));

const uni = new Map(); // web unigram counts
let NTOT = 0;
for (const l of lines(need('count_1w.txt'))) {
  const t = l.indexOf('\t'); if (t < 0) continue;
  const w = l.slice(0, t), c = +l.slice(t + 1);
  NTOT += c;
  if (isAlpha(w)) uni.set(w, c);
}
const rankWeb = new Map(); { let r = 0; for (const w of uni.keys()) if (enable.has(w)) rankWeb.set(w, ++r); }
const rankSub = new Map(); {
  let r = 0;
  for (const l of lines(need('en_50k.txt'))) { const w = l.split(' ')[0]; if (isAlpha(w) && enable.has(w)) rankSub.set(w, ++r); }
}

const left = new Map(), right = new Map(); // bigram neighbours
for (const l of lines(need('count_2w.txt'))) {
  const t = l.indexOf('\t'); if (t < 0) continue;
  const [a, b] = l.slice(0, t).split(' ');
  if (!b || !isAlpha(a) || !isAlpha(b)) continue;
  const c = +l.slice(t + 1);
  (right.get(a) || right.set(a, []).get(a)).push([b, c]);
  (left.get(b) || left.set(b, []).get(b)).push([a, c]);
}
const biCount = (a, b) => { for (const [x, c] of right.get(a) || []) if (x === b) return c; return 0; };

const cmu = new Map(); // word -> [phoneme arrays]
for (let l of lines(need('cmudict.dict'))) {
  const h = l.indexOf('#'); if (h >= 0) l = l.slice(0, h);
  const p = l.trim().split(/\s+/); if (p.length < 2) continue;
  const w = p[0].replace(/\(\d+\)$/, '');
  if (!isAlpha(w)) continue;
  (cmu.get(w) || cmu.set(w, []).get(w)).push(p.slice(1));
}

const L = (f) => path.join(HERE, 'lists', f);
const THREE = wordsOf(L('three.txt'));
const KEEP = wordsOf(L('keep.txt'));
const BLOCK = wordsOf(L('block.txt'));
const JUNK = wordsOf(L('junk.txt'));
const NAMES = wordsOf(L('names.txt'));
const FUNC = wordsOf(L('function.txt'));
// An optional public profanity list tightens the mined vocabulary further. Only its single-word
// entries are used, and it never overrides the curated lists.
const BLOCK_EXTRA = new Set();
{ const extra = findFile('badwords.txt') || findFile('en.txt'); if (extra) for (const l of lines(extra)) { const w = l.trim().toLowerCase(); if (isAlpha(w)) BLOCK_EXTRA.add(w); } }

// ---------------------------------------------------------------- WordNet (optional but recommended)

const wn = { syn: new Map(), lemma: new Map() };
{
  const dataNoun = findFile('data.noun');
  if (dataNoun) {
    const dir = path.dirname(dataNoun);
    for (const pos of ['noun', 'verb', 'adj', 'adv']) {
      for (const l of lines(path.join(dir, 'data.' + pos))) {
        if (!l || l[0] === ' ') continue;
        const bar = l.indexOf(' | ');
        const f = (bar >= 0 ? l.slice(0, bar) : l).split(' ');
        const p = f[2] === 's' ? 'a' : f[2];
        const key = p + f[0];
        const wcnt = parseInt(f[3], 16);
        const words = []; let i = 4;
        for (let k = 0; k < wcnt; k++, i += 2) words.push(f[i].toLowerCase().replace(/\(.*\)$/, ''));
        const pcnt = +f[i]; i++;
        const hyper = [];
        for (let k = 0; k < pcnt; k++, i += 4) if (f[i] === '@' || f[i] === '@i') hyper.push(f[i + 2] + f[i + 1]);
        let inst = false;
        for (let k = 0, j = i - pcnt * 4; k < pcnt; k++, j += 4) if (f[j] === '@i') inst = true;
        wn.syn.set(key, { words, hyper, inst, gloss: bar >= 0 ? l.slice(bar + 3).toLowerCase() : '' });
        for (const w of words) (wn.lemma.get(w) || wn.lemma.set(w, []).get(w)).push(key);
      }
    }
    console.log(`wordnet: ${wn.syn.size} synsets`);
  } else console.log('wordnet: not found, skipping automatic overlap detection');
}
const ancCache = new Map();
function ancestors(key) { // synset + all hypernym ancestors
  let a = ancCache.get(key); if (a) return a;
  a = new Set();
  const stack = [key]; // iterative: WordNet's verb hierarchy contains a few cycles
  while (stack.length) {
    const k = stack.pop(); if (a.has(k)) continue;
    a.add(k);
    const s = wn.syn.get(k);
    if (s) for (const h of s.hyper) if (!a.has(h)) stack.push(h);
  }
  ancCache.set(key, a); return a;
}
const lemmaAnc = (w) => { const out = new Set(); for (const k of wn.lemma.get(w) || []) for (const x of ancestors(k)) out.add(x); return out; };
// Is `word` transparently built on `seed` (ARMCHAIR on ARM, BULLDOG on DOG)?
function relatedTo(word, seed) {
  const re = new RegExp(`\\b${seed}(s|es)?\\b`);
  for (const k of wn.lemma.get(word) || []) {
    if (re.test(wn.syn.get(k).gloss.split('"')[0])) return true;
    for (const a of ancestors(k)) if (a !== k && wn.syn.get(a).words.includes(seed)) return true;
  }
  return false;
}

// WordNet as a sanity check on the frequency lists: a "word" it has never heard of is usually an
// abbreviation or a name, and a word whose every sense is a named person or place is a name.
const WN_SUFFIXES = [['ies', 'y'], ['es', ''], ['s', ''], ['ied', 'y'], ['ed', ''], ['ed', 'e'], ['d', ''], ['ing', ''], ['ing', 'e'], ['er', ''], ['er', 'e'], ['est', ''], ['est', 'e'], ['ier', 'y'], ['iest', 'y'], ['ly', ''], ['n', ''], ['en', '']];
function knownToWordNet(w) {
  if (!wn.syn.size || wn.lemma.has(w) || FUNC.has(w)) return true;
  for (const [suf, rep] of WN_SUFFIXES) if (w.endsWith(suf)) {
    const b = w.slice(0, w.length - suf.length) + rep;
    if (wn.lemma.has(b) || (b.length > 2 && b.at(-1) === b.at(-2) && wn.lemma.has(b.slice(0, -1)))) return true;
  }
  return false;
}
const properOnly = (w) => wn.lemma.has(w) && !FUNC.has(w) && wn.lemma.get(w).every((k) => k[0] === 'n' && wn.syn.get(k).inst);

// ---------------------------------------------------------------- vocabulary

// A word's commonness is its WORSE rank across web text and film subtitles, which keeps out
// tokens that are only common in one of them (abbreviations on the web, names in dialogue).
const score = new Map();
for (const w of enable) {
  const a = rankWeb.get(w), b = rankSub.get(w);
  if (a === undefined && b === undefined) continue;
  score.set(w, Math.max(a ?? 100000, b ?? 40000));
}
const T1 = 6000, T2 = 14000, T3 = 30000;
const tierOf = (w) => { const s = score.get(w); return s === undefined ? 9 : s <= T1 ? 1 : s <= T2 ? 2 : s <= T3 ? 3 : 4; };

function inflBase(w) {
  if (KEEP.has(w)) return null;
  const known = (b) => (b.length >= 3 && (rankWeb.get(b) || 1e9) < 40000 ? b : null);
  if (/(ss|us|is)$/.test(w)) return null;
  let b;
  if (w.endsWith('ies') && (b = known(w.slice(0, -3) + 'y'))) return b;
  if (w.endsWith('es') && (b = known(w.slice(0, -2))) && /(s|x|z|ch|sh|o)$/.test(b)) return b;
  if (w.endsWith('s') && (b = known(w.slice(0, -1)))) return b;
  if (w.endsWith('ied') && (b = known(w.slice(0, -3) + 'y'))) return b;
  if (w.endsWith('ed')) {
    if ((b = known(w.slice(0, -2))) || (b = known(w.slice(0, -1)))) return b;
    const s = w.slice(0, -2); if (s.length >= 4 && s.at(-1) === s.at(-2) && (b = known(s.slice(0, -1)))) return b;
  }
  if (w.endsWith('ing')) {
    const s = w.slice(0, -3);
    if ((b = known(s)) || (b = known(s + 'e'))) return b;
    if (s.length >= 4 && s.at(-1) === s.at(-2) && (b = known(s.slice(0, -1)))) return b;
  }
  return null;
}
const inflCache = new Map();
const isInfl = (w) => { let v = inflCache.get(w); if (v === undefined) inflCache.set(w, (v = inflBase(w) !== null)); return v; };

// Words usable in mined groups.
const okWord = (w) => w.length >= 3 && w.length <= 12 && tierOf(w) <= 3 && !BLOCK.has(w) && !BLOCK_EXTRA.has(w) && !JUNK.has(w) && !NAMES.has(w) &&
  (w.length === 3 ? THREE.has(w) : knownToWordNet(w) && (!properOnly(w) || inflBase(w) !== null));
const VOCAB = [...score.keys()].filter(okWord).sort((a, b) => score.get(a) - score.get(b));
const PLAIN = VOCAB.filter((w) => !isInfl(w));
const plainSet = new Set(PLAIN), vocabSet = new Set(VOCAB);
console.log(`vocabulary: ${VOCAB.length} words (${PLAIN.length} uninflected)`);

// ---------------------------------------------------------------- bank DSL

const cats = [];      // every category, curated and mined
const seedSets = [];

function parseMembers(str) {
  const out = [];
  str.split(';').forEach((chunk, ti) => {
    for (const tok of chunk.trim().split(/\s+/).filter(Boolean)) {
      const [w, note] = tok.split(':');
      out.push({ w: w.toUpperCase(), tier: Math.min(3, ti + 1), note: note ? note.toUpperCase().replace(/_/g, ' ') : undefined });
    }
  });
  return out;
}

for (const file of fs.readdirSync(path.join(HERE, 'bank')).filter((f) => f.endsWith('.txt')).sort()) {
  let fam = [];
  lines(path.join(HERE, 'bank', file)).forEach((raw, ln) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const where = `${file}:${ln + 1}`;
    if (line.startsWith('@fam')) { fam = line.slice(4).split(',').map((s) => s.trim()).filter(Boolean); return; }
    if (line.startsWith('@seeds')) {
      const [plural, singular, tags, seeds] = line.slice(6).split('|').map((s) => s.trim());
      seedSets.push({ plural, singular, fam: tags.split(',').map((s) => s.trim()).filter(Boolean), seeds: seeds.toLowerCase().split(/\s+/) });
      return;
    }
    const parts = line.split('|').map((s) => s.trim());
    if (parts.length < 3) throw new Error(`${where}: expected "Label | level | MEMBERS"`);
    const cat = { id: slug(parts[0]), kind: 'theme', label: parts[0], level: +parts[1], fam: [...fam], members: parseMembers(parts[2]), also: [], src: where };
    for (const opt of parts.slice(3)) {
      const m = /^(\w+)\s*([:=])\s*(.*)$/.exec(opt);
      if (!m) throw new Error(`${where}: bad option "${opt}"`);
      const [, key, op, val] = m;
      if (key === 'also') cat.also = val.toUpperCase().split(/\s+/).filter(Boolean);
      else if (key === 'fam') { const t = val.split(',').map((s) => s.trim()).filter(Boolean); cat.fam = op === '=' ? t : uniq([...cat.fam, ...t]); }
      else if (key === 'kind') cat.kind = val;
      else throw new Error(`${where}: unknown option "${key}"`);
    }
    if (!(cat.level >= 1 && cat.level <= 4)) throw new Error(`${where}: level must be 1-4`);
    if (cat.kind === 'blank') {
      const m = /^(?:___ ([A-Z]+)|([A-Z]+) ___)$/.exec(cat.label);
      if (!m) throw new Error(`${where}: a blank label must look like "___ CARD" or "FIRE ___"`);
      const key = (m[1] || m[2]).toLowerCase(), side = m[1] ? 1 : 0;
      Object.assign(cat, { id: side === 0 ? `blank-${key}_` : `blank-_${key}`, key, side, fam: uniq([...cat.fam, `key-${key}`]), fits: (w) => blankFits(key, side, w) });
    }
    const seen = new Set();
    for (const m of cat.members) { if (seen.has(m.w)) throw new Error(`${where}: duplicate member ${m.w}`); seen.add(m.w); }
    cat.also = cat.also.filter((w) => !seen.has(w));
    if (cats.some((c) => c.id === cat.id)) throw new Error(`${where}: duplicate category id ${cat.id}`);
    cats.push(cat);
  });
}
const curated = cats.slice();
console.log(`curated: ${curated.length} categories, ${seedSets.length} seed sets`);

// Words that belong to a topic, by family tag (used to keep e.g. CATFISH out of "Start with an animal").
const famWords = new Map();
for (const c of curated) for (const f of c.fam) {
  const s = famWords.get(f) || famWords.set(f, new Set()).get(f);
  for (const m of c.members) s.add(m.w.toLowerCase());
  for (const w of c.also) s.add(w.toLowerCase());
}

// ---------------------------------------------------------------- miners

const mined = [];
const M = (w, note) => ({ w: w.toUpperCase(), tier: Math.min(3, tierOf(w)), note: note ? note.toUpperCase() : undefined });
const byScore = (a, b) => score.get(a) - score.get(b);
function pushMined(cat) {
  cat.members.sort((a, b) => a.tier - b.tier || (score.get(a.w.toLowerCase()) || 0) - (score.get(b.w.toLowerCase()) || 0));
  cat.also = cat.also || [];
  mined.push(cat);
}

// --- 1. fill in the blank: K ___ / ___ K, from closed compounds and strong two-word phrases
const AFFIXY = new Set(('dis sub over con out under inter pro super bio mid trans anti non pre mis semi multi mega micro mini uni tri fore counter ultra ' +
  'able ness ion less ally ted ling ping per ship fully ant ate ding king led ish ism ist ment hood ward wise like some ful ous ive ary ery ory ity ' +
  'the and for not are was all can but one his has had its her she him our you your their this that with from have were been will would could should ' +
  'they them then than what when where which while who why how also just only very more most much many some any each every both few other another such ' +
  'into onto upon about above after again against among around because before behind below between beyond during except inside outside since through ' +
  'toward under until within without get got let put set say see use way may did does done new old own off per via yes yet too two now').split(' '));
const GENERIC = new Set('new old good bad big small little great large long short high low first last next best own same other different free real full main major general public local national total special original official online available additional recent current final personal private single various whole common basic simple standard similar annual daily related international black white red blue green'.split(' '));
const BLANK_STOP = new Set('out over under some any every one off up less able per pro con sub mid fore ward men wives most ness ling let like non for with from after upon then has got shelves children fully ability highly'.split(' '));
function blankCandidates(K, side) {
  const out = new Map();
  for (const X of PLAIN) {
    if (tierOf(X) > 2 || X === K || BLANK_STOP.has(X)) continue;
    const comp = side === 0 ? K + X : X + K;
    if (comp.length > 14 || !enable.has(comp) || (uni.get(comp) || 0) < 150000 || isInfl(comp)) continue;
    out.set(X, { note: comp, c: uni.get(comp), closed: true });
  }
  for (const [X, c] of (side === 0 ? right.get(K) : left.get(K)) || []) {
    if (out.has(X) || !plainSet.has(X) || tierOf(X) > 2 || X === K || GENERIC.has(X) || AFFIXY.has(X) || BLANK_STOP.has(X)) continue;
    const pmi = Math.log((c * NTOT) / (uni.get(X) * uni.get(K)));
    if (pmi < 5.2 || c < 120000) continue;
    out.set(X, { note: side === 0 ? `${K} ${X}` : `${X} ${K}`, c, pmi });
  }
  return out;
}
// every word that could plausibly complete the blank (looser than the member test)
function blankFits(K, side, X) {
  const comp = side === 0 ? K + X : X + K;
  if (enable.has(comp) || (uni.get(comp) || 0) >= 400000) return true;
  const c = side === 0 ? biCount(K, X) : biCount(X, K);
  if (!c || !uni.get(X)) return false;
  return Math.log((c * NTOT) / (uni.get(X) * uni.get(K))) >= 3.2;
}
{
  let n = 0;
  for (const K of PLAIN) {
    if (tierOf(K) > 1 || K.length < 3 || K.length > 7 || AFFIXY.has(K) || GENERIC.has(K)) continue;
    for (const side of [0, 1]) {
      if (curated.some((c) => c.id === (side === 0 ? `blank-${K}_` : `blank-_${K}`))) continue; // the written-out version wins
      const cand = blankCandidates(K, side);
      if (cand.size < 7) continue;
      const members = [...cand].sort((a, b) => b[1].c - a[1].c).slice(0, 30).map(([X, info]) => M(X, info.note));
      const KU = K.toUpperCase();
      pushMined({
        id: side === 0 ? `blank-${K}_` : `blank-_${K}`, kind: 'blank', label: side === 0 ? `${KU} ___` : `___ ${KU}`, level: 3, fam: [`key-${K}`],
        members, key: K, side, closedShare: [...cand.values()].filter((v) => v.closed).length / cand.size,
        fits: (w) => blankFits(K, side, w),
      });
      n++;
    }
  }
  console.log(`blanks: ${n}`);
}

// --- 2/3. plain prefixes and suffixes
const DULL_PRE = new Set('un re in im dis de pre pro con com ex en em mis non sub out over inter anti auto semi super trans under fore co bi tri mid up down ir il ab ad'.split(' '));
const DULL_SUF = new Set('s es ed ing er ers est ly ion tion sion ions ness ment ments able ible less ful ous ious ive al ial ic ical ity ate ize ise ism ist ant ent ance ence ary ory ure ish dom ship hood ward ally ates ated ting ies ied ier ors or ty ry cy ia an en le te ce se ge ne ve re ar on st nt ct ss'.split(' '));
const CLUSTERS = new Set('str thr scr spr shr chr squ sch phr spl ight ough tch nch ack ock ick uck ump unk ank ink ash ush atch itch udge edge'.split(' '));
function affix(kind) {
  const groups = new Map();
  for (const w of PLAIN) {
    if (tierOf(w) > 2) continue;
    for (const n of [3, 4]) {
      if (w.length < n + 2) continue;
      const k = kind === 'pre' ? w.slice(0, n) : w.slice(-n);
      (groups.get(k) || groups.set(k, []).get(k)).push(w);
    }
  }
  let count = 0;
  for (const [k, ws] of groups) {
    if ((kind === 'pre' ? DULL_PRE : DULL_SUF).has(k) || ws.length < 10) continue;
    // a longer affix that explains almost every member makes this one redundant
    const longer = new Map();
    for (const w of ws) { const k2 = kind === 'pre' ? w.slice(0, k.length + 1) : w.slice(-k.length - 1); longer.set(k2, (longer.get(k2) || 0) + 1); }
    if (Math.max(...longer.values()) > ws.length * 0.6) continue;
    if (kind === 'suf' && [...DULL_SUF].some((d) => d.length >= 2 && k.endsWith(d) && d.length >= k.length - 1)) continue;
    const isWord = plainSet.has(k) && tierOf(k) <= 2 && !AFFIXY.has(k);
    if (!isWord && !CLUSTERS.has(k)) continue;
    const KU = k.toUpperCase();
    pushMined({
      id: `${kind}-${k}`, kind, label: kind === 'pre' ? `Start with ${KU}` : `End with ${KU}`, level: 2, fam: [`${kind}-${k.slice(0, 2)}`, kind === 'pre' ? `pre1-${k[0]}` : `suf1-${k.at(-1)}`],
      members: ws.sort(byScore).slice(0, 40).map((w) => M(w)), rule: [kind, KU], isWord, total: ws.length,
    });
    count++;
  }
  console.log(`${kind}: ${count}`);
}
affix('pre'); affix('suf');

// --- 4. double letters
for (const ch of 'bcdfgmnprtz') {
  const dd = ch + ch;
  const ws = PLAIN.filter((w) => tierOf(w) <= 2 && w.includes(dd));
  if (ws.length < 7) continue;
  pushMined({ id: `dbl-${dd}`, kind: 'double', label: `Double ${ch.toUpperCase()}`, level: 2, fam: ['double'], members: ws.slice(0, 40).map((w) => M(w)), rule: ['has', dd.toUpperCase()] });
}

// --- 5. one-letter-apart patterns: B_LL
{
  const groups = new Map();
  for (const w of VOCAB) {
    if (tierOf(w) > 2 || w.length < 4 || w.length > 7) continue;
    if (isInfl(w)) continue;
    for (let i = 1; i < w.length - 1; i++) { const k = w.slice(0, i) + '_' + w.slice(i + 1); (groups.get(k) || groups.set(k, []).get(k)).push(w); }
  }
  let n = 0;
  for (const [k, ws] of groups) {
    if (ws.length < 4) continue;
    pushMined({ id: `pat-${k}`, kind: 'pattern', label: k.toUpperCase().replace('_', '•'), level: 2, fam: ['pattern', `pat-${k.replace('_', '').slice(0, 2)}`], members: ws.map((w) => M(w)), rule: ['pat', k.toUpperCase()] });
    n++;
  }
  console.log(`patterns: ${n}`);
}

// --- 6. rhymes (CMUdict, General American)
const VOWEL = /^[AEIOU]/;
function rhymeKeys(phones, loose) {
  // strict: from the last primary stress. loose: also from the last secondary stress, with cot/caught merged.
  const keys = new Set();
  const cut = (idx) => phones.slice(idx).map((p) => p.replace(/\d/, '')).map((p) => (loose && p === 'AO' ? 'AA' : p)).join(' ');
  let last1 = -1, last12 = -1, lastV = -1;
  phones.forEach((p, i) => { if (VOWEL.test(p)) { lastV = i; if (p.endsWith('1')) last1 = i; if (p.endsWith('1') || p.endsWith('2')) last12 = i; } });
  if (last1 < 0) last1 = lastV;
  if (last1 >= 0) keys.add(cut(last1));
  if (loose && last12 >= 0) keys.add(cut(last12));
  return keys;
}
// Rhymes that hold in some accents only: BATH/MATH, MERRY/MARRY/HAIRY, SURE/PURE.
const TRAP_BATH = /^(AE (F|TH|S|N T|N S|N CH|N D|M P)( |$)|EH R [AEIOU]|UH R)/;
{
  const groups = new Map();
  for (const w of PLAIN) {
    if (tierOf(w) > 2) continue;
    const prons = cmu.get(w); if (!prons) continue;
    const ks = uniq(prons.flatMap((p) => [...rhymeKeys(p, false)]));
    if (ks.length !== 1) continue; // more than one way to say it: not safe as a member
    (groups.get(ks[0]) || groups.set(ks[0], []).get(ks[0])).push(w);
  }
  let n = 0;
  for (const [k, ws] of groups) {
    if (ws.length < 7 || TRAP_BATH.test(k) || /R$/.test(k) && k.split(' ').length === 1) continue;
    ws.sort(byScore);
    const spellings = new Set(ws.map((w) => w.replace(/^[^aeiouy]*/, '').slice(-4)));
    if (spellings.size < 3) continue; // otherwise it is just a suffix group
    const exemplar = ws.find((w) => w.length >= 3 && w.length <= 6) || ws[0];
    const looseKey = [...rhymeKeys(cmu.get(exemplar)[0], true)][0];
    pushMined({
      id: `rhy-${exemplar}`, kind: 'rhyme', label: `Rhyme with ${exemplar.toUpperCase()}`, level: 3, fam: ['rhyme', `rhy-${k.split(' ')[0]}`],
      members: ws.filter((w) => w !== exemplar).slice(0, 40).map((w) => M(w)), exemplar,
      fits: (w) => w === exemplar || (cmu.get(w) || []).some((p) => rhymeKeys(p, true).has(looseKey)),
    });
    n++;
  }
  console.log(`rhymes: ${n}`);
}

// --- 7. sets of mutual anagrams
{
  const groups = new Map();
  for (const w of VOCAB) { if (w.length < 3) continue; const k = sortKey(w); (groups.get(k) || groups.set(k, []).get(k)).push(w); }
  let n = 0;
  for (const [k, all] of groups) {
    // drop a plural when its singular's anagram family is the same set minus s (keeps STOP/POTS/TOPS, which are different words)
    const ws = all.filter((w) => tierOf(w) <= 3);
    if (ws.length < 3 || ws.filter((w) => tierOf(w) <= 2).length < 3) continue;
    pushMined({ id: `ana-${k}`, kind: 'anagram', label: 'Anagrams of each other', level: 3, fam: ['anagram'], members: ws.map((w) => M(w)), rule: ['ana', k.toUpperCase()] });
    n++;
  }
  console.log(`anagram sets: ${n}`);
}

// --- 8. twists on a real category: start with / end with / hidden / anagrams of / missing a letter
// FOOTBALL, HANDBAG, WEEKEND: both halves are words and people also write them apart.
const transparent = (a, b) => vocabSet.has(a) && vocabSet.has(b) && tierOf(a) <= 2 && tierOf(b) <= 2 && ((a.length >= 4 && b.length >= 4) || biCount(a, b) > 0);
const DERIV_SUF = new Set('s es ed d ing er ers y ly ish like less ful ness hood ling let ie ies ier iest en ern ward wards wise dom'.split(' '));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
for (const set of seedSets) {
  const seeds = set.seeds.filter((s) => s.length >= 3);
  const seedSet = new Set(seeds);
  const fam = new Set(); for (const f of set.fam) for (const w of famWords.get(f) || []) fam.add(w);
  const usable = (w) => !seedSet.has(w) && !fam.has(w);
  const sid = slug(set.plural);
  const seedsU = seeds.map((s) => s.toUpperCase());

  const pick = (mode) => {
    const perSeed = new Map();
    for (const w of PLAIN) {
      if (tierOf(w) > 2 || !usable(w)) continue;
      for (const s of seeds) {
        if (w.length < s.length + 2) continue;
        let rest;
        if (mode === 'start') { if (!w.startsWith(s)) continue; rest = w.slice(s.length); if (DERIV_SUF.has(rest)) continue; }
        else if (mode === 'end') { if (!w.endsWith(s)) continue; rest = w.slice(0, -s.length); }
        else { const i = w.indexOf(s, 1); if (i < 1 || i + s.length >= w.length) continue; }
        if (inflBase(w) === s || FUNC.has(w) || /sel(f|ves)$/.test(w) || relatedTo(w, s)) continue;
        if (rest !== undefined && transparent(mode === 'start' ? s : rest, mode === 'start' ? rest : s)) continue;
        (perSeed.get(s) || perSeed.set(s, []).get(s)).push(w);
      }
    }
    const members = [];
    for (const [s, ws] of perSeed) for (const w of ws.sort(byScore).slice(0, mode === 'hid' ? 2 : 3)) if (!members.some((m) => m.w === w.toUpperCase())) members.push(M(w, s));
    return { members, seedsUsed: perSeed.size };
  };
  for (const [mode, label, level, rule] of [
    ['start', `Start with ${set.singular}`, 3, 'st'],
    ['end', `End with ${set.singular}`, 3, 'en'],
    ['hid', `Hidden ${set.plural}`, 4, 'in'],
  ]) {
    const { members, seedsUsed } = pick(mode);
    if (seedsUsed < 4 || members.length < 6) continue;
    pushMined({ id: `${mode}-${sid}`, kind: mode === 'hid' ? 'hidden' : mode, label, level, fam: [...set.fam, 'seeded'], members, rule: [rule, seedsU.join(' ')] });
  }

  // anagrams of members
  {
    const byKey = new Map(seeds.map((s) => [sortKey(s), s]));
    const best = new Map();
    for (const w of VOCAB) {
      if (tierOf(w) > 2 || !usable(w) || w.length < 3) continue;
      const s = byKey.get(sortKey(w)); if (!s || s === w) continue;
      if (!best.has(s) || (isInfl(best.get(s)) && !isInfl(w))) best.set(s, w);
    }
    if (best.size >= 4) pushMined({ id: `anag-${sid}`, kind: 'anagramOf', label: `Anagrams of ${set.plural}`, level: 4, fam: [...set.fam, 'seeded', 'anagram'], members: [...best].map(([s, w]) => M(w, s)), rule: ['an', uniq(seeds.map(sortKey)).join(' ').toUpperCase(), seedsU.join(' ')] });
  }
  // missing first / last letter
  for (const [mode, label, cut] of [['behead', `${cap(set.plural)} missing their first letter`, (s) => s.slice(1)], ['curtail', `${cap(set.plural)} missing their last letter`, (s) => s.slice(0, -1)]]) {
    const members = [], fitsSet = new Set();
    for (const s of seeds) {
      const w = cut(s); fitsSet.add(w);
      if (w.length < 3 || !plainSet.has(w) || tierOf(w) > 2 || !usable(w) || s === w + 's') continue;
      members.push(M(w, s));
    }
    if (members.length >= 4) pushMined({ id: `${mode}-${sid}`, kind: mode, label, level: 4, fam: [...set.fam, 'seeded'], members, fits: (w) => fitsSet.has(w) });
  }
}

// --- 9. letter tricks
function trick(id, label, level, test, rule, opts = {}) {
  const ws = (opts.pool || PLAIN).filter((w) => tierOf(w) <= (opts.maxTier || 3) && w.length >= (opts.min || 4) && test(w));
  if (ws.length < 4) return;
  pushMined({ id: `trick-${id}`, kind: 'trick', label, level, fam: ['trick', ...(opts.fam || [])], members: ws.slice(0, 48).map((w) => M(w)), rule, fits: opts.fits });
}
const rev = (w) => w.split('').reverse().join('');
trick('palindromes', 'Palindromes', 3, (w) => w === rev(w), ['pal'], { min: 3, pool: VOCAB });
trick('reversible', 'Spell another word backwards', 4, (w) => w !== rev(w) && vocabSet.has(rev(w)) && tierOf(rev(w)) <= 2, null, { maxTier: 2, pool: VOCAB, fits: (w) => w !== rev(w) && enable.has(rev(w)) && (score.get(rev(w)) || 1e9) < 60000 });
trick('no-vowels', 'No A, E, I, O or U', 4, (w) => !/[aeiou]/.test(w), ['re', '^[^AEIOU]+$'], { min: 3 });
for (const v of 'aeiou') trick(`only-${v}`, `Only vowel is ${v.toUpperCase()}`, 4, (w) => new RegExp(`^[^aeiouy]*(${v}[^aeiouy]*){3,}$`).test(w), ['re', `^[^AEIOUY]*(${v.toUpperCase()}[^AEIOUY]*){3,}$`], { min: 5, fam: ['univocal'] });
trick('alphabetical', 'Letters in alphabetical order', 4, (w) => w.split('').every((c, i) => i === 0 || c >= w[i - 1]) && new Set(w).size >= 4, ['abc'], { min: 5 });
trick('top-row', 'Typed on the top row of a keyboard', 4, (w) => /^[qwertyuiop]+$/.test(w), ['re', '^[QWERTYUIOP]+$'], { min: 5, fam: ['keyboard'] });
trick('home-row', 'Typed on the middle row of a keyboard', 4, (w) => /^[asdfghjkl]+$/.test(w), ['re', '^[ASDFGHJKL]+$'], { min: 4, fam: ['keyboard'] });
trick('notes', 'Spelled with musical notes (A to G)', 4, (w) => /^[a-g]+$/.test(w), ['re', '^[A-G]+$'], { min: 4 });
trick('roman', 'Spelled with Roman numerals', 4, (w) => /^[ivxlcdm]+$/.test(w), ['re', '^[IVXLCDM]+$'], { min: 3 });
trick('two-doubles', 'Two sets of double letters', 4, (w) => (w.match(/(.)\1/g) || []).length >= 2, ['re', '(.)\\1.*(.)\\2'], { min: 6 });
trick('five-vowels', 'Contain A, E, I, O and U', 4, (w) => [...'aeiou'].every((v) => w.includes(v)), ['re', '^(?=.*A)(?=.*E)(?=.*I)(?=.*O)(?=.*U)'], { min: 7 });
trick('bookends', 'Start and end with the same two letters', 4, (w) => w.slice(0, 2) === w.slice(-2) && w.length >= 5, ['re', '^(..).+\\1$'], { min: 5 });
trick('halves', 'Two identical halves', 4, (w) => w.length % 2 === 0 && w.slice(0, w.length / 2) === w.slice(w.length / 2), ['re', '^(.+)\\1$'], { min: 4, pool: VOCAB });

// ---------------------------------------------------------------- curation

const cur = { drop: new Set(), keep: new Set(), cut: new Map(), add: new Map(), label: new Map(), level: new Map(), us: new Set(), noauto: new Map() };
{
  const p = path.join(HERE, 'curation.txt');
  if (fs.existsSync(p)) for (const raw of lines(p)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    let m;
    if ((m = /^drop:\s*(.*)$/.exec(line))) m[1].split(/\s+/).forEach((x) => cur.drop.add(x));
    else if ((m = /^keep:\s*(.*)$/.exec(line))) m[1].split(/\s+/).forEach((x) => cur.keep.add(x));
    else if ((m = /^region us:\s*(.*)$/.exec(line))) m[1].split(/\s+/).forEach((x) => cur.us.add(x));
    else if ((m = /^cut (\S+):\s*(.*)$/.exec(line))) cur.cut.set(m[1], new Set([...(cur.cut.get(m[1]) || []), ...m[2].toUpperCase().split(/\s+/)]));
    else if ((m = /^add (\S+):\s*(.*)$/.exec(line))) cur.add.set(m[1], [...(cur.add.get(m[1]) || []), ...m[2].split(/\s+/)]);
    else if ((m = /^noauto (\S+):\s*(.*)$/.exec(line))) cur.noauto.set(m[1], new Set(m[2].toUpperCase().split(/\s+/)));
    else if ((m = /^label (\S+)\s*=\s*(.*)$/.exec(line))) cur.label.set(m[1], m[2]);
    else if ((m = /^level (\S+)\s*=\s*(\d)$/.exec(line))) cur.level.set(m[1], +m[2]);
    else throw new Error(`curation.txt: cannot parse "${line}"`);
  }
}
// "keep:" lines turn a kind into allow-list mode: e.g. any "keep: blank-..." means only listed blanks survive.
const keepKinds = new Set([...cur.keep].map((id) => id.split('-')[0]));
const survivors = mined.filter((c) => !cur.drop.has(c.id) && (!keepKinds.has(c.id.split('-')[0]) || cur.keep.has(c.id)));
for (const c of [...curated, ...survivors]) {
  const cut = cur.cut.get(c.id);
  if (cut) c.members = c.members.filter((m) => !cut.has(m.w));
  for (const tok of cur.add.get(c.id) || []) { const [w, note] = tok.split(':'); if (!c.members.some((m) => m.w === w.toUpperCase())) c.members.push({ w: w.toUpperCase(), tier: 2, note: note && note.toUpperCase().replace(/_/g, ' ') }); }
  if (cur.label.has(c.id)) c.label = cur.label.get(c.id);
  if (cur.level.has(c.id)) c.level = cur.level.get(c.id);
  if (cur.us.has(c.id)) c.us = 1;
}
const all = [...curated.filter((c) => !cur.drop.has(c.id)), ...survivors];
for (const c of all) for (const m of c.members) if (BLOCK.has(m.w.toLowerCase())) throw new Error(`${c.id}: blocked word ${m.w}`);

// ---------------------------------------------------------------- overlap knowledge ("also")

const V = new Set(); for (const c of all) for (const m of c.members) V.add(m.w);
const Vlow = [...V].map((w) => w.toLowerCase());
console.log(`board vocabulary: ${V.size} tiles across ${all.length} categories`);

// data-backed kinds: test every tile in the vocabulary
for (const c of all) {
  if (!c.fits) continue;
  const mem = new Set(c.members.map((m) => m.w));
  c.also = Vlow.filter((w) => isAlpha(w) && !mem.has(w.toUpperCase()) && c.fits(w)).map((w) => w.toUpperCase());
}

// curated lists: add what WordNet knows
const auto = new Map();
if (wn.syn.size) {
  const under = new Map(); // synset -> number of vocabulary lemmas beneath it (how generic it is)
  const ancOf = new Map();
  for (const w of Vlow) { const a = lemmaAnc(w); ancOf.set(w, a); for (const s of a) under.set(s, (under.get(s) || 0) + 1); }
  for (const c of curated) {
    if (cur.drop.has(c.id) || c.kind !== 'theme' || c.fam.includes('famous') || c.fam.includes('thingswith')) continue;
    const mem = c.members.map((m) => m.w.toLowerCase());
    const known = new Set([...mem, ...c.also.map((w) => w.toLowerCase())]);
    const found = new Set();
    // (a) shared hypernym: most members sit under one concept. Take the most specific such
    // concept, and ignore it if it is so broad that it would sweep in unrelated tiles.
    const cov = new Map();
    for (const w of mem) for (const s of ancOf.get(w) || []) cov.set(s, (cov.get(s) || 0) + 1);
    const tooBroad = Math.max(60, mem.length * 4);
    let best = null;
    for (const [s, n] of cov) {
      if (n < Math.max(4, mem.length * 0.6) || (under.get(s) || 0) > tooBroad || s[0] !== 'n') continue;
      if (!best || under.get(s) < under.get(best.s) || (under.get(s) === under.get(best.s) && n > best.n)) best = { s, n };
    }
    if (best) for (const w of Vlow) if (!known.has(w) && ancOf.get(w).has(best.s)) found.add(w);
    // (b) synonyms: shares a synset with two or more members
    const votes = new Map();
    for (const w of mem) { const seen = new Set(); for (const k of wn.lemma.get(w) || []) for (const x of wn.syn.get(k).words) if (!seen.has(x)) { seen.add(x); votes.set(x, (votes.get(x) || 0) + 1); } }
    for (const [w, n] of votes) if (n >= 2 && !known.has(w) && V.has(w.toUpperCase())) found.add(w);
    const veto = cur.noauto.get(c.id) || new Set();
    const list = veto.has('*') ? [] : [...found].map((w) => w.toUpperCase()).filter((w) => !veto.has(w));
    // Kept apart from the written-out "also": these are guesses, good enough to rule a board
    // out but not to plant a red herring on.
    if (list.length) { auto.set(c.id, { list, via: best ? wn.syn.get(best.s).words.slice(0, 3).join('/') : 'synonyms' }); c.maybe = list; }
  }
}

// ---------------------------------------------------------------- write

const outCats = all.map((c) => {
  const members = c.members.filter((m) => m.w.replace(/_/g, '').length <= 14);
  const o = { i: c.id, k: c.kind, l: c.label, v: c.level, f: c.fam, m: members.map((m) => m.w).join(' '), t: [members.filter((m) => m.tier <= 1).length, members.filter((m) => m.tier <= 2).length] };
  if (c.also && c.also.length) o.a = c.also.join(' ');
  if (c.maybe && c.maybe.length) o.b = c.maybe.join(' ');
  if (c.rule) o.r = c.rule;
  if (members.some((m) => m.note) && c.kind !== 'blank') o.n = members.map((m) => m.note || '').join('|');
  if (c.kind === 'blank') o.x = [c.key.toUpperCase(), c.side];
  if (c.us) o.us = 1;
  return o;
});
const banner = `// Generated by tools/build.mjs. Do not edit by hand: change tools/bank/*.txt or tools/curation.txt and rebuild.\n`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, `${banner}globalThis.AKIN_BANK = ${JSON.stringify({ v: BANK_VERSION, cats: outCats })};\n`);
console.log(`wrote ${path.relative(ROOT, OUT)}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);

// ---------------------------------------------------------------- report (for the curator)

const rep = [];
const kinds = uniq(all.map((c) => c.kind));
rep.push(`categories: ${all.length}   tiles: ${V.size}`);
for (const k of kinds) rep.push(`  ${k.padEnd(10)} ${all.filter((c) => c.kind === k).length}`);
for (const k of kinds) {
  rep.push('', `==================== ${k} ====================`);
  for (const c of all.filter((x) => x.kind === k)) {
    const t = (n) => c.members.filter((m) => m.tier === n).map((m) => (m.note && k !== 'blank' ? `${m.w}(${m.note})` : m.w)).join(' ');
    rep.push(`[${c.id}] ${c.label}  L${c.level}  {${c.fam.join(',')}}${c.us ? ' US' : ''}`);
    rep.push(`    1: ${t(1)}`); if (t(2)) rep.push(`    2: ${t(2)}`); if (t(3)) rep.push(`    3: ${t(3)}`);
    if (c.also && c.also.length && !c.rule) rep.push(`    also(${c.also.length}): ${c.also.slice(0, 60).join(' ')}${c.also.length > 60 ? ' ...' : ''}`);
    if (auto.has(c.id)) rep.push(`    auto via ${auto.get(c.id).via}: ${auto.get(c.id).list.join(' ')}`);
  }
}
fs.writeFileSync(REPORT, rep.join('\n') + '\n');
console.log(`wrote ${path.relative(ROOT, REPORT)}`);
