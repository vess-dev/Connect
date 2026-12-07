// More interface checks. Run with:  node tools/page2.test.mjs   or   deno run -A tools/page2.test.mjs
// More flows: hints, unlimited mistakes, midnight, sharing text, the caps on what is kept, links arriving mid-game,
// the history, organizing the board, and the last group.
import { openPage, sleep, Ev } from './page-stub.mjs';
import process from 'node:process';
let fails = 0, checks = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; console.log('  FAIL', msg); } };
const DAY = 86400000;
const Akin = globalThis.Akin;
const bank = Akin.compileBank(globalThis.AKIN_BANK);
let clock = { offset: new Date(2026, 11, 7, 23, 59, 30).getTime() - Date.now() }; // Monday, half a minute to midnight
let store = new Map([['akin.settings', JSON.stringify({ motion: true })], ['akin.seen', 'true']]);
let p;
const reload = async (extra) => { if (p) p.kill(); p = openPage(Object.assign({ store, clock }, extra)); await sleep(60); return p; };
const daily = () => p.json('akin.daily');
const day = (k) => (daily().days || {})[k] || {};
const dayBtn = (k) => p.$('cal-grid').querySelectorAll('.cal-day').find((b) => b.dataset.key === k);
const closeAll = () => { for (const id of p.openDialogs()) p.$(id).close(); };
const openCal = () => { closeAll(); p.doc.querySelector('#btn-daily').click(); };
const text = (id) => p.$(id).textContent;

console.log('midnight in the middle of a daily');
await reload();
ok(p.game.canon === '2026-12-07', 'Monday’s daily');
await p.miss(0);
clock.offset += 60000; // now Tuesday
ok(p.today() === '2026-12-08', 'the day turns');
await p.solveAll();
ok(day('2026-12-07').r.on === '2026-12-08' && day('2026-12-07').r.o === 'won' && daily().streak === 0 && daily().last === null, 'finished after midnight: recorded for Monday, no streak');
ok(/From the archive/.test(text('res-notes')), 'and says why: ' + text('res-notes'));
closeAll();
p.doc.dispatchEvent(new Ev('visibilitychange'));
ok(!p.$('daily-dot').hidden, 'the dot is on for the new day');
openCal();
ok(dayBtn('2026-12-07').getAttribute('aria-pressed') === 'true' && dayBtn('2026-12-08').classList.contains('is-today'), 'the calendar opens on the day just finished, with Tuesday marked as today');

console.log('hints, sharing, unlimited mistakes');
dayBtn('2026-12-08').click(); p.$('cal-go').click(); await sleep(40);
p.$('btn-hint').click(); p.$('btn-hint').click();
ok(p.game.state.hints.used === 2, 'two hints');
await p.solveAll();
ok(day('2026-12-08').r.h === 2 && daily().streak === 1 && text('res-title') !== 'Flawless', 'hints are recorded: ' + JSON.stringify(day('2026-12-08').r));
let copied = '';
p.win.navigator.clipboard = { writeText: async (t) => { copied = t; } };
p.$('res-share').click(); await sleep(30);
ok(/^Akin Daily · Dec 8 · 4×4 Easy\nSolved · \d+:\d\d · 0 mistakes · 2 hints\n/.test(copied) && /#p=/.test(copied), 'the shared text says it is the daily: ' + JSON.stringify(copied.split('\n').slice(0, 2)));
p.$('res-cal').click();
ok(/^Solved in \d+:\d\d · no mistakes · 2 hints$/.test(text('cal-d-status')), 'status with hints: ' + text('cal-d-status'));
closeAll();
p.doc.querySelector('[data-open="dlg-settings"]').click(); p.$('set-unlimited').click(); closeAll();
ok(p.app.settings.unlimited === true, 'unlimited mistakes on');
openCal(); dayBtn('2026-12-06').click(); p.$('cal-go').click(); await sleep(40);
ok(p.game.state.limit === Infinity, 'the next daily has no limit');
for (let i = 0; i < 4; i++) await p.miss(i);
for (let i = 0; i < 4; i++) await p.miss(i); // repeats are free
ok(p.game.state.mistakes === 4 && p.game.state.status === 'playing' && p.openDialogs().length === 0, 'four mistakes and still going');
await p.solveAll();
ok(day('2026-12-06').r.o === 'won' && day('2026-12-06').r.m === 4 && day('2026-12-06').fin.u === 1, 'solved, with unlimited noted');
closeAll(); p.doc.querySelector('[data-open="dlg-settings"]').click(); p.$('set-unlimited').click(); closeAll();
p.key('n'); p.$('new-random').click(); await sleep(40);
openCal(); dayBtn('2026-12-06').click();
ok(text('cal-go') === 'View result', 'view offered');
p.$('cal-go').click(); await sleep(40);
ok(p.game.state.limit === Infinity && p.game.state.mistakes === 4 && p.game.state.guesses.length === 8 && p.game.done, 'the board comes back with its own rules, not the current setting');
closeAll();

console.log('a link arriving while a daily is in progress');
openCal(); dayBtn('2026-12-05').click(); p.$('cal-go').click(); await sleep(40);
await p.miss(0);
const custom = { title: 'Hand made', author: 'Me', groups: [{ label: 'A', words: ['ONE', 'TWO'] }, { label: 'B', words: ['RED', 'BLUE'] }] };
const cc = await Akin.codec.encodeCustom(custom);
p.location.hash = '#p=' + cc; p.win.dispatchEvent(new Ev('hashchange')); await sleep(80);
ok(p.game.puzzle.kind === 'custom' && p.game.pause === 'cover' && day('2026-12-05').cur && p.openDialogs().length === 0, 'the link opens, the daily goes aside, nothing is asked');
p.$('veil-btn').click();
await p.guess([p.game.state.order[0], p.game.state.order.find((id) => p.game.state.groupOf[id] !== p.game.state.groupOf[p.game.state.order[0]])]);
ok(p.game.state.mistakes === 1, 'a miss on the custom puzzle');
const satCode = day('2026-12-05').cur.code;
p.location.hash = '#p=' + satCode; p.win.dispatchEvent(new Ev('hashchange')); await sleep(40);
ok(p.openDialogs().join() === 'dlg-confirm', 'leaving the custom puzzle in progress asks');
p.$('dlg-confirm').querySelector('button[value="cancel"]').click(); await sleep(40);
ok(p.game.puzzle.kind === 'custom' && p.location.hash === '#p=' + cc, 'Cancel stays, and the address goes back');
p.location.hash = '#p=' + satCode; p.win.dispatchEvent(new Ev('hashchange')); await sleep(40);
p.$('cf-ok').click(); await sleep(60);
ok(p.game.canon === '2026-12-05' && p.game.state.mistakes === 1 && p.game.pause === 'cover' && p.game.coverKind === 'back' && !day('2026-12-05').cur, 'the daily’s link carries on with it');
p.$('veil-btn').click();

console.log('only the last dozen unfinished dailies are kept');
for (let i = 1; i <= 13; i++) {
  openCal(); p.$('cal-today').click(); p.$('cal-prev').click(); dayBtn('2026-11-' + String(i).padStart(2, '0')).click(); p.$('cal-go').click(); await sleep(30);
  await p.miss(0);
  await sleep(5);
}
p.key('n'); p.$('new-random').click(); await sleep(40);
{
  const asides = Object.keys(daily().days).filter((k) => daily().days[k].cur).sort();
  ok(asides.length === 12 && !asides.includes('2026-12-05') && asides[0] === '2026-11-02' && asides[11] === '2026-11-13', 'twelve, the oldest let go: ' + asides.join(' '));
  openCal();
  ok(text('cal-month') === 'November 2026', 'the calendar comes back to the month it was left on');
  ok(p.$('cal-grid').querySelectorAll('.is-live').length === 12 && !dayBtn('2026-11-01').classList.contains('is-live'), 'and the calendar agrees');
  closeAll();
}

console.log('a long history');
{
  // 1,700 days of results, each with a board
  const D = { streak: 3, best: 9, last: '2026-12-08', days: {} };
  const d = new Date(2026, 11, 8);
  for (let i = 0; i < 1700; i++) { const k = Akin.dateKey(d); D.days[k] = { r: { o: 'won', t: 60000, m: 0, h: 0, g: 4, n: 4, on: k, v: bank.v }, fin: { v: bank.v, u: 0, st: 'won', ov: 0, mi: 0, hu: 0, s: [0, 1, 2, 3], rv: [], gs: [] } }; d.setDate(d.getDate() - 1); }
  store.set('akin.daily', JSON.stringify(D));
  clock.offset += DAY; // Wednesday 9 December
  await reload();
  const t0 = performance.now();
  openCal();
  const tOpen = performance.now() - t0;
  ok(p.$('cal-stats').textContent.replace(/\s+/g, '') === '3streak9best1700solved', 'totals from a long history: ' + p.$('cal-stats').textContent);
  ok(p.$('cal-grid').querySelectorAll('.is-won').length === 8, 'eight days ticked this month');
  p.$('cal-go').click(); await sleep(40);
  await p.solveAll();
  const days = daily().days, keys = Object.keys(days);
  ok(daily().streak === 4 && daily().best === 9, 'the streak carries on: ' + daily().streak);
  ok(keys.filter((k) => days[k].r).length === 1500 && keys.filter((k) => days[k].fin).length === 400 && keys.length === 1500, `kept: ${keys.filter((k) => days[k].r).length} results, ${keys.filter((k) => days[k].fin).length} boards`);
  ok(days['2026-12-09'].fin && days['2026-12-09'].r && !days[keys.sort()[0]].fin, 'the newest are the ones kept');
  console.log(`  (calendar opened in ${tOpen.toFixed(1)} ms with 1,700 days stored; the store is ${(store.get('akin.daily').length / 1024).toFixed(0)} KB)`);
  closeAll(); openCal();
  for (let i = 0; i < 14; i++) p.$('cal-prev').click();
  ok(text('cal-month') === 'October 2025' && dayBtn('2025-10-09').getAttribute('aria-pressed') === 'true' && /^Flawless in 1:00 · no mistakes$/.test(text('cal-d-status')) && text('cal-go') === 'Play again' && p.$('cal-alt').hidden, 'a result older than the kept boards can be played again but not viewed: ' + text('cal-go'));
  ok(/October 9, 2025/.test(text('cal-d-date')), 'another year is named: ' + text('cal-d-date'));
  closeAll();
}

console.log('a different word bank');
{
  const D = daily();
  D.days['2026-12-09'].r.v = bank.v + 1; D.days['2026-12-09'].fin.v = bank.v + 1;
  D.days['2026-12-04'].cur = { canon: '2026-12-04', v: bank.v + 1, started: true, done: false, elapsed: 5000, code: 'x', state: { guesses: [1], hints: { used: 0 }, marks: {}, solved: [] } };
  delete D.days['2026-12-04'].r; delete D.days['2026-12-04'].fin;
  store.set('akin.daily', JSON.stringify(D));
  await reload();
  p.key('n'); p.$('new-random').click(); await sleep(40);
  openCal();
  ok(dayBtn('2026-12-09').classList.contains('is-won') && text('cal-go') === 'Play again' && p.$('cal-alt').hidden, 'a result from another bank still shows, without its board');
  dayBtn('2026-12-04').click();
  ok(!dayBtn('2026-12-04').classList.contains('is-live') && text('cal-go') === 'Play' && text('cal-d-status') === 'Not played', 'and an unfinished game from another bank is not offered');
  closeAll();
}

console.log('the history');
{
  if (p) p.kill();
  const hs = new Map([['akin.settings', JSON.stringify({ motion: true })], ['akin.seen', 'true']]);
  const open = async () => { if (p) p.kill(); p = openPage({ store: hs, clock }); await sleep(60); if (p.game.pause) p.$('veil-btn').click(); return p; };
  await open();
  const G = () => p.game, st = () => p.game.state;
  const items = () => p.$('hist-list').querySelectorAll('.hist-item');
  const lines = () => items().map((b) => b.querySelector('.hist-text').textContent);
  const now = () => items().findIndex((b) => b.classList.contains('is-now'));
  const word = (id) => G().puzzle.tiles[id];
  ok(lines().join('|') === 'Start' && p.$('hist-undo').disabled && p.$('hist-redo').disabled && text('hist-title') === 'History', 'a new board has only its start');
  const start = st().order.slice();
  const [a, b, c] = start;
  p.tile(a).click(); p.tile(b).click();
  ok(lines().join('|') === `Start|Select ${word(a)}|Select ${word(b)}` && now() === 2, 'selecting is listed, a line a tile: ' + lines().join('|'));
  p.key('2');
  ok(st().marks[a] === 2 && st().marks[b] === 2 && !G().selected.length && lines()[3] === `Marker 2: ${word(a)}, ${word(b)}`, 'so is marking: ' + lines()[3]);
  p.$('btn-shuffle').click();
  let tries = 0;
  while (st().order.join() === start.join() && tries++ < 20) p.$('btn-shuffle').click();
  const shuffled = st().order.slice(), n = lines().length;
  ok(lines()[n - 1] === 'Shuffle' && shuffled.join() !== start.join(), 'and shuffling');
  p.tile(c).click();
  ok(text('hist-title') === `History (${n})`, 'the moves are counted: ' + text('hist-title'));

  items()[2].click();
  ok(st().order.join() === start.join() && G().selected.join() === [a, b].join() && !Object.keys(st().marks).length, 'pressing a line puts order, selection and markers back as they were');
  ok(now() === 2 && items()[3].classList.contains('is-undone') && lines().length === n + 1 && text('hist-title') === `History (2 of ${n})`, 'and the later moves stay listed, as undone');
  ok(p.tiles().map((t) => +t.dataset.id).join() === start.join() && p.tile(a).classList.contains('is-selected') && !p.tile(a).classList.contains('has-mark'), 'the tiles on the page follow');
  items()[n].click();
  ok(st().order.join() === shuffled.join() && G().selected.join() === String(c) && st().marks[a] === 2, 'a later line goes forward again');
  p.key('z');
  ok(now() === n - 1 && !G().selected.length && st().order.join() === shuffled.join(), 'Z undoes one move');
  p.key('y');
  ok(now() === n && G().selected.join() === String(c), 'Y redoes it');
  p.$('hist-undo').click(); p.$('hist-undo').click();
  ok(now() === n - 2 && st().order.join() === start.join() && !p.$('hist-redo').disabled, 'the Undo button steps back');
  p.tile(c).click();
  ok(lines().length === n && lines()[n - 1] === `Select ${word(c)}` && now() === n - 1 && p.$('hist-redo').disabled, 'a new move takes the place of the undone ones');

  // a guess stays made, wherever the board is taken back to
  const before = lines().length;
  await p.miss(0);
  const afterMiss = lines();
  ok(st().mistakes === 1 && /^Guess: /.test(afterMiss[afterMiss.length - 1]) && items()[afterMiss.length - 1].classList.contains('is-fixed'), 'a wrong guess is listed: ' + afterMiss[afterMiss.length - 1]);
  const group = st().groupOf[st().order[0]], found = p.idsOf(group);
  await p.solveGroup(group); await sleep(500);
  ok(st().solved.length === 1 && lines()[lines().length - 1] === 'Found: ' + G().puzzle.groups[group].label, 'and a right one: ' + lines()[lines().length - 1]);
  items()[1].click();
  ok(st().mistakes === 1 && st().solved.length === 1 && st().guesses.length === 2, 'going back past them takes neither back');
  ok(st().order.length === 12 && !st().order.some((id) => found.includes(id)) && st().order.join() === start.filter((id) => !found.includes(id)).join(), 'the tiles left go back to the order they had');
  ok(G().selected.every((id) => st().order.includes(id)) && Object.keys(st().marks).every((id) => st().order.includes(+id)), 'and nothing found is selected or marked');
  ok(p.tiles().length === 12 && before > 1, 'with only those tiles on the page');

  // kept between visits, and hidden with the board
  items()[lines().length - 1].click();
  const kept = lines().join('|'), at = now(), order = st().order.join();
  p.$('btn-pause').click();
  ok(p.$('hist').hidden && !items().length, 'a paused board hides its history, which names the words');
  p.$('veil-btn').click();
  ok(!p.$('hist').hidden && lines().join('|') === kept, 'and shows it again');
  await open();
  ok(lines().join('|') === kept && now() === at && st().order.join() === order, 'the history comes back with the game');
  p.key('z');
  ok(now() === at - 1, 'and still undoes');
  const junk = JSON.parse(hs.get('akin.game')); junk.hist.list[1].order = ['x']; hs.set('akin.game', JSON.stringify(junk));
  await open();
  ok(lines().join('|') === 'Start' && st().solved.length === 1 && st().order.length === 12, 'a history that makes no sense is dropped, and the game kept');
  await p.solveAll();
  ok(p.game.done && p.$('hist').hidden, 'a finished board has no history to go back through');
  closeAll();
}

console.log('organizing, and the last group');
{
  if (p) p.kill();
  const os = new Map([['akin.settings', JSON.stringify({ motion: true })], ['akin.seen', 'true']]);
  p = openPage({ store: os, clock }); await sleep(60); if (p.game.pause) p.$('veil-btn').click();
  const G = () => p.game, st = () => p.game.state;
  const lines = () => p.$('hist-list').querySelectorAll('.hist-item').map((b) => b.querySelector('.hist-text').textContent);
  const onPage = () => p.tiles().map((t) => +t.dataset.id).join();
  const start = st().order.slice();
  ok(G().cols === 4 && start.length === 16 && !p.$('btn-organize').disabled, 'a 4×4, four tiles to a row, with Organize under it');
  p.$('btn-organize').click();
  ok(/Select some tiles first/.test(text('toasts')) && st().order.join() === start.join() && lines().join('|') === 'Start', 'with nothing selected or marked, Organize says what it needs: ' + text('toasts'));

  // the selection goes to the top, side by side
  const pick = [start[9], start[2], start[14]];
  for (const id of pick) p.tile(id).click();
  p.$('btn-organize').click();
  const rest = start.filter((id) => !pick.includes(id));
  ok(st().order.join() === [start[2], start[9], start[14], ...rest].join(), 'the tiles selected go to the top in the order they stood in, and the rest keep theirs: ' + st().order.join());
  ok(G().selected.join() === pick.join() && lines()[lines().length - 1] === 'Organize' && onPage() === st().order.join(), 'they stay selected, the move is in the history, and the page follows');
  const n = lines().length;
  p.$('btn-organize').click();
  ok(/Already organized/.test(text('toasts')) && lines().length === n, 'a second press changes nothing, and says so: ' + text('toasts'));

  // markers get a row each, in their own order, above the tiles that are only selected
  p.key('2'); // the three selected become marker 2
  p.tile(rest[5]).click(); p.tile(rest[1]).click(); p.key('1');
  p.tile(rest[8]).click();
  const before = st().order.slice();
  p.key('o');
  const want = [rest[1], rest[5], rest[0], rest[2], start[2], start[9], start[14], rest[3], rest[8], rest[4], rest[6], rest[7], rest[9], rest[10], rest[11], rest[12]];
  ok(st().order.join() === want.join(), 'O organizes too: marker 1, marker 2 and the selection each start a row, filled out with loose tiles in the order those stood in: ' + st().order.join());
  ok(onPage() === want.join() && st().marks[rest[1]] === 1 && st().marks[start[9]] === 2 && G().selected.join() === String(rest[8]), 'markers and selection are left as they were');
  p.key('z');
  ok(st().order.join() === before.join() && onPage() === before.join(), 'Z takes it back');
  p.key('y');
  ok(st().order.join() === want.join(), 'and Y does it again');
  p.tile(rest[1]).click(); // a marked tile, selected as well
  p.$('btn-organize').click();
  ok(st().order.join() === want.join() && /Already organized/.test(text('toasts')), 'a marked tile stays in its marker’s row when it is selected too');
  p.$('btn-pause').click();
  ok(p.$('btn-organize').disabled, 'a paused board cannot be organized');
  p.$('veil-btn').click();
  ok(!p.$('btn-organize').disabled, 'and can again once it is back');

  // with too few loose tiles to fill a row out, the sets just follow each other
  p.key('Escape'); p.key('0');
  ok(!G().selected.length && !Object.keys(st().marks).length, 'selection and markers cleared');
  const groups = [...new Set(st().order.map((id) => st().groupOf[id]))];
  await p.solveGroup(groups[0]); await p.solveGroup(groups[1]);
  const o8 = st().order.slice();
  ok(o8.length === 8 && !G().selected.length, 'two groups found, eight tiles left');
  p.tile(o8[6]).click(); p.tile(o8[1]).click(); p.key('1');
  p.tile(o8[0]).click(); p.tile(o8[4]).click(); p.key('2');
  p.tile(o8[2]).click(); p.tile(o8[3]).click(); p.tile(o8[7]).click(); p.key('3');
  p.$('btn-organize').click();
  ok(st().order.join() === [o8[1], o8[6], o8[0], o8[4], o8[2], o8[3], o8[7], o8[5]].join(), 'one loose tile cannot fill the gap after marker 1, so it goes last: ' + st().order.join());

  // the last group is left for the player to pick out
  await p.solveGroup(groups[2]); await sleep(60);
  ok(st().solved.length === 3 && st().order.length === 4, 'three groups found, one to go');
  ok(!G().selected.length && !p.tiles().some((t) => t.classList.contains('is-selected')), 'the last four are not selected for you');
  ok(p.$('btn-submit').disabled && text('picked') === '0 of 4 selected' && /^Found: /.test(lines()[lines().length - 1]), 'so Submit waits for them: ' + text('picked'));
  for (const id of st().order.slice(0, 3)) p.tile(id).click();
  ok(p.$('btn-submit').disabled && text('picked') === '3 of 4 selected', 'three of them are not enough');
  await p.solveAll();
  ok(p.game.done && st().status === 'won' && st().mistakes === 0 && p.$('btn-organize').disabled, 'picking all four and submitting finishes the puzzle');
  closeAll();
}

console.log(fails ? `\n${fails} of ${checks} checks FAILED` : `\nAll ${checks} checks passed.`);
process.exit(fails ? 1 : 0);
