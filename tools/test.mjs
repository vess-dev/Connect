// Engine checks. Run with:  node tools/test.mjs   or   deno run -A tools/test.mjs
// Options: --show N  prints N sample boards per difficulty; --seeds N  boards generated per cell.
import process from 'node:process';
await import('../js/bank.js');
await import('../js/engine.js');
const { Akin, AKIN_BANK } = globalThis;
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 ? +args[i + 1] : d; };
const SEEDS = argOf('--seeds', 40), SHOW = argOf('--show', 0);
let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.log('  FAIL', msg); } };

const bank = Akin.compileBank(AKIN_BANK);
console.log(`bank v${bank.v}: ${bank.cats.length} categories`);

// Independent uniqueness check: count the ways to deal the tiles into the groups so that every
// tile fits its group. The generator claims exactly one.
function countSolutions(p, limit = 2) {
  const cats = p.groups.map((g) => bank.byId.get(g.id));
  const words = p.groups.flatMap((g) => g.words.map((w) => w.replace(/ /g, '_')));
  const fitsOf = words.map((w) => cats.map((c, i) => (Akin.fit(c, w) ? i : -1)).filter((i) => i >= 0));
  const orderIdx = words.map((_, i) => i).sort((a, b) => fitsOf[a].length - fitsOf[b].length);
  const room = cats.map(() => p.size);
  let found = 0;
  (function go(k) {
    if (found >= limit) return;
    if (k === orderIdx.length) { found++; return; }
    for (const c of fitsOf[orderIdx[k]]) if (room[c] > 0) { room[c]--; go(k + 1); room[c]++; }
  })(0);
  return found;
}

console.log('\n== generation');
const t0 = Date.now();
const summary = [];
for (const diff of Akin.DIFFS) {
  for (let size = 3; size <= 10; size++) {
    let attempts = 0, herr = 0, decoys = 0, worst = 0, ms = 0;
    const kinds = new Map();
    for (let s = 0; s < SEEDS; s++) {
      const seed = Akin.hash32(`t${s}`);
      const a = Date.now();
      let p;
      try { p = Akin.generate(bank, { size, diff, seed, us: s % 2 === 0 }); } catch (e) { ok(false, `${diff} ${size} seed ${s}: ${e.message}`); continue; }
      const dt = Date.now() - a; ms += dt; worst = Math.max(worst, dt);
      attempts += p.stats.attempts; herr += p.stats.herrings; if (p.stats.decoy) decoys++;
      ok(p.groups.length === size && p.groups.every((g) => g.words.length === size), `${diff} ${size}: shape`);
      ok(new Set(p.tiles).size === size * size, `${diff} ${size}: duplicate tiles`);
      ok(p.tiles.every((w) => w.replace(/[^A-Z]/g, '').length <= 14), `${diff} ${size}: long tile`);
      if (s < 12) ok(countSolutions(p) === 1, `${diff} ${size} seed ${s}: not exactly one solution`);
      if (s < 3) { const q = Akin.generate(bank, { size, diff, seed, us: s % 2 === 0 }); ok(JSON.stringify(q) === JSON.stringify(p), `${diff} ${size}: not deterministic`); }
      for (const g of p.groups) kinds.set(g.kind, (kinds.get(g.kind) || 0) + 1);
      if (SHOW && s < SHOW && (size === 4 || size === 6)) {
        console.log(`\n--- ${diff} ${size}x${size} seed ${s}  (herrings ${p.stats.herrings}${p.stats.decoy ? ', decoy: ' + p.stats.decoy : ''})`);
        for (const g of p.groups) console.log(`  [${g.kind}] ${g.label}: ${g.words.map((w, i) => (g.notes && g.notes[i] ? `${w}(${g.notes[i]})` : w)).join(', ')}`);
      }
    }
    summary.push(`${diff.padEnd(8)} ${size}x${size}  tries ${(attempts / SEEDS).toFixed(1).padStart(5)}  herrings ${(herr / SEEDS).toFixed(1).padStart(4)}  decoy ${String(Math.round((100 * decoys) / SEEDS)).padStart(3)}%  ${(ms / SEEDS).toFixed(0).padStart(4)}ms avg ${String(worst).padStart(4)}ms max  ${[...kinds].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  }
}
console.log(summary.join('\n'));
console.log(`total ${(Date.now() - t0) / 1000}s`);

console.log('\n== codes');
{
  const p = Akin.generate(bank, { size: 7, diff: 'hard', seed: 123456789, us: true });
  const code = Akin.codec.encodeGenerated(p);
  const d = await Akin.codec.decode('https://example.org/akin/#p=' + code);
  ok(d.type === 'gen' && d.size === 7 && d.diff === 'hard' && d.seed === 123456789 && d.us === true && d.v === bank.v, 'generated code round trip');
  console.log('  generated:', code);
  let threw = false; try { await Akin.codec.decode(code.slice(0, -1) + (code.at(-1) === 'A' ? 'B' : 'A')); } catch { threw = true; }
  ok(threw, 'damaged generated code is rejected');
  const custom = { title: 'Crème de la crème', author: 'Zoë', groups: [
    { label: 'Fruits 🍎', words: ['apple', 'pear', 'fig'] }, { label: 'Ünïcode', words: ['naïve', 'café', 'jalapeño'] }, { label: '___ ball', words: ['foot', 'base', 'snow'] } ] };
  ok(Akin.validateCustom(custom).length === 0, 'custom validates');
  const cc = await Akin.codec.encodeCustom(custom);
  const cd = await Akin.codec.decode(cc);
  ok(cd.type === 'custom' && JSON.stringify(cd.data) === JSON.stringify(custom), 'custom code round trip');
  ok(!/apple|pear|foot/i.test(cc) && !/apple|pear|foot/i.test(atob(cc.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(cc.length / 4) * 4, '='))), 'custom code hides its words');
  console.log(`  custom (${cc.length} chars):`, cc.slice(0, 60) + '...');
  const big = { title: '', author: '', groups: Array.from({ length: 10 }, (_, g) => ({ label: `Group number ${g}`, words: Array.from({ length: 10 }, (_, k) => `WORD${g}X${k}`) })) };
  const bc = await Akin.codec.encodeCustom(big); const bd = await Akin.codec.decode(bc);
  ok(JSON.stringify(bd.data) === JSON.stringify(big), 'large custom round trip');
  console.log(`  10x10 custom code length: ${bc.length} chars`);
  ok(Akin.validateCustom({ groups: [{ label: 'a', words: ['x', 'y'] }, { label: 'b', words: ['x', 'z'] }] }).length > 0, 'duplicate tile is caught');
}

console.log('\n== palette');
for (let n = 3; n <= 10; n++) {
  const seps = [];
  for (const seed of [1, 77, 12345, 987654321]) seps.push(Akin.palette(n, seed).minSeparation);
  const pal = Akin.palette(n, 77);
  ok(new Set(pal.map((c) => c.bg)).size === n, `palette ${n}: duplicate colours`);
  ok(new Set(Akin.emojiFor(pal)).size === n, `palette ${n}: duplicate emoji`);
  console.log(`  ${String(n).padStart(2)} colours  min separation ${seps.map((x) => x.toFixed(3)).join(' ')}  ${pal.map((c) => c.bg).join(' ')}  ${Akin.emojiFor(pal).join('')}`);
}

console.log('\n== rules');
{
  const p = Akin.generate(bank, { size: 4, diff: 'easy', seed: 5 });
  const st = Akin.Game.create(p, {});
  const idsOf = (g) => p.tiles.map((_, i) => i).filter((i) => st.groupOf[i] === g);
  ok(st.limit === 4, 'four mistakes on a 4x4');
  const mixed = [...idsOf(0).slice(0, 3), idsOf(1)[0]];
  let r = Akin.Game.submit(p, st, mixed); ok(r.result === 'wrong' && r.away === 1, 'one away');
  r = Akin.Game.submit(p, st, mixed.slice().reverse()); ok(r.result === 'repeat' && st.mistakes === 1, 'repeat guess is free');
  r = Akin.Game.submit(p, st, idsOf(0)); ok(r.result === 'correct' && st.solved[0] === 0 && st.order.length === 12, 'correct group');
  const h1 = Akin.Game.hint(p, st), h2 = Akin.Game.hint(p, st), h3 = Akin.Game.hint(p, st);
  ok(h1.type === 'tile' && h2.type === 'tile' && h3.type === 'label' && h1.group === 1 && st.hints.used === 3, 'hints step tile, tile, title');
  for (let i = 0; i < 3; i++) Akin.Game.submit(p, st, [idsOf(1)[i], idsOf(2)[0], idsOf(2)[1], idsOf(3)[i]]);
  ok(st.status === 'lost' && st.mistakes === 4, 'out of mistakes');
  Akin.Game.keepGoing(st); ok(st.status === 'playing' && st.overLimit, 'can keep going');
  for (const g of [1, 2, 3]) Akin.Game.submit(p, st, idsOf(g));
  ok(st.status === 'won', 'finishes');
  console.log(Akin.shareText(p, st, { title: 'Akin 4×4 · Easy', time: '1:23', paletteSeed: p.seed, link: 'https://example.org/#p=' + Akin.codec.encodeGenerated(p) }).split('\n').map((l) => '  ' + l).join('\n'));
  ok(Akin.mistakesFor(3) === 4 && Akin.mistakesFor(10) === 10, 'mistake allowance scales');

  // a finished game survives being packed for the calendar and unpacked again
  const same = (a, b) => ['order', 'solved', 'guesses', 'mistakes', 'status', 'overLimit', 'revealed', 'groupOf'].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k])) && a.limit === b.limit && a.hints.used === b.hints.used;
  const packed = JSON.parse(JSON.stringify(Akin.Game.pack(st)));
  ok(same(Akin.Game.unpack(p, packed), st), 'a won game packs and unpacks');
  ok(JSON.stringify(packed).length < 400, 'and packs small');
  const st2 = Akin.Game.create(p, { unlimited: true });
  Akin.Game.submit(p, st2, mixed); Akin.Game.submit(p, st2, idsOf(2)); Akin.Game.hint(p, st2);
  Akin.Game.giveUp(p, st2);
  const back = Akin.Game.unpack(p, JSON.parse(JSON.stringify(Akin.Game.pack(st2))));
  ok(same(back, st2) && back.limit === Infinity && back.revealed.length === 3 && back.order.length === 0, 'so does one given up with unlimited mistakes');
  ok(Akin.Game.unpack(p, { s: [9], rv: [], gs: [], st: 'won' }) === null && Akin.Game.unpack(p, { s: [], rv: [], gs: [[0, 1, 2, 99]], st: 'won' }) === null && Akin.Game.unpack(p, null) === null, 'a record that does not fit the puzzle is refused');
}

console.log('\n== daily');
{
  // 7 December 2026 is a Monday
  const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
  const want = ['beginner', 'easy', 'easy', 'medium', 'medium', 'hard', 'hard'];
  const codes = new Set();
  week.forEach((key, i) => {
    const plan = Akin.dailyPlan(key);
    ok(plan.size === 4 && plan.us === false && plan.diff === want[i], `${key}: a 4×4 ${want[i]} without US trivia`);
    ok(plan.seed === Akin.dailySeed(key, 4, want[i]), `${key}: the same puzzle as that date's 4×4 ${want[i]} daily`);
    const puz = Akin.generate(bank, plan);
    ok(puz.size === 4 && puz.diff === want[i] && !puz.us && countSolutions(puz) === 1, `${key}: generates, with one solution`);
    ok(JSON.stringify(Akin.generate(bank, Akin.dailyPlan(key))) === JSON.stringify(puz), `${key}: the same board every time`);
    codes.add(Akin.codec.encodeGenerated(puz));
  });
  ok(codes.size === 7, 'a different puzzle each day');
  ok(Akin.dailyPlan('2024-02-29').diff === 'medium' && Akin.dailyPlan('2000-01-01').diff === 'hard', 'weekdays are right in other years (29 Feb 2024 was a Thursday, 1 Jan 2000 a Saturday)');
  ok(Akin.dateKey(new Date(2026, 11, 4)) === '2026-12-04', 'date keys are local dates');
  console.log('  ' + week.map((k, i) => `${k.slice(5)} ${want[i]}`).join(' · '));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll checks passed.');
if (failures) process.exit(1);
