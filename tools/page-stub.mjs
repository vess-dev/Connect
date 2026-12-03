// A stand-in for the browser, just enough to run Akin's js/app.js under Node or Deno with no
// downloads: an HTML parser, elements, a few selectors, bubbling events, dialogs, storage, a clock
// that can be moved. No layout. It catches wrong ids, broken handlers and bad bookkeeping, not looks.
import { readFileSync } from 'node:fs';
const ROOT = new URL('../', import.meta.url);
const VOID = new Set(['meta', 'link', 'input', 'br', 'img', 'hr']);
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');

export class Ev {
  constructor(type, init) { this.type = type; this.bubbles = true; this.defaultPrevented = false; this.stopped = false; Object.assign(this, init || {}); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}
class Target {
  constructor() { this.listeners = {}; }
  addEventListener(type, fn, opts) { (this.listeners[type] = this.listeners[type] || []).push({ fn, once: !!(opts && opts.once) }); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((l) => l.fn !== fn); }
  dispatchEvent(e) {
    if (!e.target) e.target = this;
    for (let node = this; node; node = node.parentNode || node.above) {
      e.currentTarget = node;
      for (const l of (node.listeners[e.type] || []).slice()) {
        if (l.once) node.listeners[e.type] = node.listeners[e.type].filter((x) => x !== l);
        l.fn.call(node, e);
      }
      if (e.stopped || !e.bubbles) break;
    }
    return !e.defaultPrevented;
  }
}
class Text { constructor(data) { this.nodeType = 3; this.data = String(data); this.parentNode = null; } get textContent() { return this.data; } }

// one compound selector: tag, .class, #id, [attr], [attr="v"], :disabled, :not(x)
function matchOne(el, sel) {
  const re = /^([a-zA-Z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:=(["']?)([^\]"']*)\5)?\]|:(disabled)|:not\(([^)]+)\)/y;
  let i = 0;
  while (i < sel.length) {
    re.lastIndex = i;
    const m = re.exec(sel);
    if (!m) throw new Error('stub: selector not understood: ' + sel);
    i = re.lastIndex;
    if (m[1] && el.localName !== m[1].toLowerCase()) return false;
    if (m[2] && !el.classList.contains(m[2])) return false;
    if (m[3] && el.attrs.id !== m[3]) return false;
    if (m[4] && (!(m[4] in el.attrs) || (m[6] !== undefined && el.attrs[m[4]] !== m[6]))) return false;
    if (m[7] && !el.disabled) return false;
    if (m[8] && matchOne(el, m[8])) return false;
  }
  return true;
}
function matches(el, selector) {
  return selector.split(',').some((alt) => {
    const parts = alt.trim().split(/\s+/);
    if (!matchOne(el, parts[parts.length - 1])) return false;
    let node = el.parentNode;
    for (let k = parts.length - 2; k >= 0; k--) {
      while (node && node.nodeType === 1 && !matchOne(node, parts[k])) node = node.parentNode;
      if (!node || node.nodeType !== 1) return false;
      node = node.parentNode;
    }
    return true;
  });
}
function walk(node, fn) { for (const c of node.childNodes) if (c.nodeType === 1) { fn(c); walk(c, fn); } }

const STR = ['id', 'type', 'title', 'placeholder', 'href', 'min', 'max', 'name', 'role'];
const BOOL = ['hidden', 'disabled', 'open', 'checked'];
export class El extends Target {
  constructor(tag, doc) {
    super();
    this.nodeType = 1; this.localName = tag.toLowerCase(); this.tagName = tag.toUpperCase(); this.ownerDocument = doc;
    this.parentNode = null; this.childNodes = []; this.attrs = {}; this.returnValue = ''; this.tabIndex = -1;
    const props = {};
    this.style = { setProperty: (k, v) => { props[k] = String(v); }, getPropertyValue: (k) => props[k] || '', removeProperty: (k) => { delete props[k]; } };
    const attrs = this.attrs;
    this.dataset = new Proxy({}, {
      get: (_, k) => attrs['data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())],
      set: (_, k, v) => { attrs['data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())] = String(v); return true; },
    });
    const el = this;
    this.classList = {
      list: () => (el.attrs.class || '').split(/\s+/).filter(Boolean),
      contains: (c) => el.classList.list().includes(c),
      add: (...cs) => { const l = el.classList.list(); for (const c of cs) if (!l.includes(c)) l.push(c); el.attrs.class = l.join(' '); },
      remove: (...cs) => { el.attrs.class = el.classList.list().filter((c) => !cs.includes(c)).join(' '); },
      toggle: (c, on) => { const want = on === undefined ? !el.classList.contains(c) : !!on; if (want) el.classList.add(c); else el.classList.remove(c); return want; },
    };
  }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = String(v); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  get value() {
    if (this.localName === 'select') { if (this._value !== undefined) return this._value; const o = this.children[0]; return o ? o.value : ''; }
    return this._value !== undefined ? this._value : this.attrs.value || '';
  }
  set value(v) { this._value = String(v); }
  get options() { return this.children; }
  add(option) { this.appendChild(option); }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get isConnected() { for (let n = this; n; n = n.parentNode) if (n === this.ownerDocument.documentElement) return true; return false; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; if (v !== '' && v != null) this.appendChild(new Text(v)); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  appendChild(n) { if (n.parentNode) n.remove(); n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === 'string' ? new Text(n) : n); }
  insertBefore(n, ref) { if (n.parentNode) n.remove(); const i = ref ? this.childNodes.indexOf(ref) : -1; n.parentNode = this; if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n); return n; }
  remove() { const p = this.parentNode; if (!p) return; p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; }
  after(n) { const p = this.parentNode; if (n.parentNode) n.remove(); n.parentNode = p; p.childNodes.splice(p.childNodes.indexOf(this) + 1, 0, n); }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  querySelectorAll(sel) { const out = []; walk(this, (e) => { if (matches(e, sel)) out.push(e); }); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  get clientWidth() { return 0; }
  get offsetWidth() { return 0; }
  get scrollHeight() { return 0; }
  animate() { return {}; }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  select() {}
  getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
  showModal() { if (this.open) throw new Error('stub: showModal on an open dialog'); this.attrs.open = ''; this.ownerDocument.modals.push(this); }
  close(v) {
    if (!this.open) return;
    if (v !== undefined) this.returnValue = String(v);
    delete this.attrs.open;
    this.ownerDocument.modals = this.ownerDocument.modals.filter((d) => d !== this);
    this.dispatchEvent(new Ev('close', { bubbles: false }));
  }
  // a press, with the default actions the page leans on
  click() {
    if (this.disabled) return;
    const top = this.ownerDocument.modals[this.ownerDocument.modals.length - 1];
    if (top && !top.contains(this)) throw new Error('stub: click on #' + (this.id || this.localName) + ' behind the modal dialog #' + top.id);
    for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (n.hidden) throw new Error('stub: click on hidden #' + (this.id || this.localName));
    const e = new Ev('click');
    this.dispatchEvent(e);
    if (e.defaultPrevented) return;
    const b = this.closest('button');
    if (b && (b.attrs.type || 'submit') === 'submit') { const f = b.closest('form'); const d = f && f.attrs.method === 'dialog' ? f.closest('dialog') : null; if (d) d.close(b.value); }
    if (this.localName === 'input' && this.attrs.type === 'checkbox') { this.checked = !this.checked; this.dispatchEvent(new Ev('change')); }
  }
}
for (const k of STR) Object.defineProperty(El.prototype, k, { get() { return this.attrs[k] || ''; }, set(v) { this.attrs[k] = String(v); } });
for (const k of BOOL) Object.defineProperty(El.prototype, k, { get() { return k in this.attrs; }, set(v) { if (v) this.attrs[k] = ''; else delete this.attrs[k]; } });

function parse(html, doc) {
  const root = new El('html', doc);
  let cur = root, i = 0;
  const tagRe = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    if (m.index > i) { const t = html.slice(i, m.index); if (t.trim()) cur.appendChild(new Text(decode(t))); }
    i = tagRe.lastIndex;
    if (m[1]) { // closing
      const tag = m[1].toLowerCase();
      if (tag === 'html') continue;
      if (cur.localName !== tag) throw new Error(`stub: </${tag}> closes <${cur.localName}> near ${html.slice(m.index - 60, m.index + 20)}`);
      cur = cur.parentNode;
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      if (tag === 'html') { for (const a of m[3].matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) root.attrs[a[1]] = decode(a[2] ?? a[3] ?? a[4] ?? ''); continue; }
      const e = new El(tag, doc);
      for (const a of m[3].matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) e.attrs[a[1]] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      cur.appendChild(e);
      if (tag === 'script' || tag === 'style') { const end = html.toLowerCase().indexOf('</' + tag, i); i = html.indexOf('>', end) + 1; tagRe.lastIndex = i; }
      else if (!m[4] && !VOID.has(tag)) cur = e;
    }
  }
  if (cur !== root) throw new Error('stub: unclosed <' + cur.localName + '>');
  return root;
}

const html = readFileSync(new URL('index.html', ROOT), 'utf8');
const appSrc = readFileSync(new URL('js/app.js', ROOT), 'utf8');
await import('../js/bank.js');
await import('../js/engine.js');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// opts: store (a Map shared between "visits"), hash, clock ({ offset } in ms, shared too), lang
export function openPage(opts) {
  opts = Object.assign({ store: new Map(), hash: '', clock: { offset: 0 }, lang: 'en-US' }, opts);
  const win = new Target(), doc = new Target();
  doc.modals = []; doc.activeElement = null; doc.hidden = false; doc.title = '';
  doc.documentElement = parse(html, doc);
  doc.documentElement.above = doc; doc.above = win;
  doc.body = doc.documentElement.querySelector('body');
  doc.createElement = (t) => new El(t, doc);
  doc.createElementNS = (_, t) => new El(t, doc);
  doc.createTextNode = (t) => new Text(t);
  doc.getElementById = (id) => { let hit = null; walk(doc.documentElement, (e) => { if (!hit && e.attrs.id === id) hit = e; }); return hit; };
  doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s);
  doc.querySelector = (s) => doc.documentElement.querySelector(s);
  doc.hasFocus = () => true;
  doc.execCommand = () => false;
  doc.elementFromPoint = () => null;
  const ids = new Set(); walk(doc.documentElement, (e) => { if (e.attrs.id) { if (ids.has(e.attrs.id)) throw new Error('stub: duplicate id ' + e.attrs.id); ids.add(e.attrs.id); } });

  const store = opts.store;
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { if (opts.readOnly) throw new Error('quota'); store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const location = { protocol: 'https:', origin: 'https://example.org', pathname: '/akin/', hash: opts.hash, get href() { return this.origin + this.pathname + this.hash; } };
  const history = { replaceState: (_s, _t, h) => { location.hash = h; } };
  const navigator = { language: opts.lang, userAgent: 'stub' };
  const clock = opts.clock;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(Date.now() + clock.offset); }
    static now() { return Date.now() + clock.offset; }
  }
  // timers die with the page, so an old "visit" cannot write over a newer one's storage
  let dead = false; const intervals = [];
  const sTimeout = (fn, ms, ...a) => setTimeout(() => { if (!dead) fn(...a); }, ms);
  const sInterval = (fn, ms) => { const t = setInterval(() => { if (!dead) fn(); }, ms); intervals.push(t); return t; };
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const Option = function (text, value) { const o = new El('option', doc); o.textContent = text; o.value = value; return o; };
  Object.assign(win, { document: doc, localStorage, location, history, navigator, matchMedia, crypto: globalThis.crypto, performance: globalThis.performance,
    innerWidth: 390, innerHeight: 800, devicePixelRatio: 2, Akin: globalThis.Akin, AKIN_BANK: globalThis.AKIN_BANK, isSecureContext: true });
  const errors = [];
  const names = ['window', 'document', 'localStorage', 'location', 'history', 'navigator', 'matchMedia', 'Date', 'setTimeout', 'setInterval', 'Option', 'requestAnimationFrame', 'innerWidth', 'innerHeight'];
  const values = [win, doc, localStorage, location, history, navigator, matchMedia, FakeDate, sTimeout, sInterval, Option, (fn) => sTimeout(() => fn(performance.now()), 16), 390, 800];
  new Function(...names, appSrc)(...values);

  const $ = (id) => { const e = doc.getElementById(id); if (!e) throw new Error('stub: no #' + id); return e; };
  const page = {
    win, doc, $, store, clock, errors, location, opts,
    get game() { return win.AkinApp.game; },
    get app() { return win.AkinApp; },
    json: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    kill() { dead = true; intervals.forEach(clearInterval); },
    openDialogs: () => doc.querySelectorAll('dialog[open]').map((d) => d.id),
    key(key, el, extra) { const e = new Ev('keydown', Object.assign({ key }, extra)); (el || doc.body).dispatchEvent(e); return e; },
    type(el, text) { el.value = text; el.dispatchEvent(new Ev('input')); },
    pick(el, v) { el.value = v; el.dispatchEvent(new Ev('change')); },
    tiles: () => $('tiles').querySelectorAll('.tile'),
    tile: (id) => $('tiles').querySelectorAll('.tile').find((t) => +t.dataset.id === id),
    today: () => win.Akin.dateKey(new FakeDate()),
    // select exactly these tiles and submit
    async guess(ids) {
      const G = page.game;
      for (const id of G.selected.slice()) page.tile(id).click();
      for (const id of ids) { const t = page.tile(id); if (!t) throw new Error('stub: no tile ' + id + ' of ' + JSON.stringify(ids) + '; order ' + JSON.stringify(G.state.order) + ' status ' + G.state.status + ' solved ' + JSON.stringify(G.state.solved) + ' dialogs ' + page.openDialogs() + ' canon ' + G.canon + ' done ' + G.done); t.click(); }
      $('btn-submit').click();
      await sleep(30);
    },
    idsOf(g) { const s = page.game.state; return s.order.filter((id) => s.groupOf[id] === g); },
    async solveGroup(g) { await page.guess(page.idsOf(g)); },
    // a wrong guess not tried before: three of one group and one of another
    async miss(n) {
      const s = page.game.state, left = [...new Set(s.order.map((id) => s.groupOf[id]))];
      const a = page.idsOf(left[0]), b = page.idsOf(left[1]);
      await page.guess([a[0], a[1], a[2], b[n || 0]]);
    },
    async solveAll() { for (const g of [...new Set(page.game.state.order.map((id) => page.game.state.groupOf[id]))]) await page.solveGroup(g); await sleep(420); },
  };
  return page;
}
