import * as R from './rules.js';
import * as db from './db.js';
import * as fx from './fx.js';

/* ---------- basics ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const COLORS = { red: '#d3302a', blue: '#2b62d9', white: '#ffffff', orange: '#ef7d1a', green: '#2c9a4b', brown: '#7a4a26' };
const colorOf = (pl) => COLORS[pl.color] || '#888';
const dot = (pl) => `<span class="dot" style="--c:${colorOf(pl)}"></span>`;
const pay = (r, n, sign) => `<span class="pay ${r}">${sign && n > 0 ? '+' : ''}${n}${ico(r)}</span>`;
const pays = (bag, sign) => R.RES.filter((r) => bag[r]).map((r) => pay(r, bag[r], sign)).join('');
const tint = (r) => `var(--${r})`;

const dark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : dark.matches; };
const app = new Framework7({ el: '#app', name: 'cat&', theme: 'ios', darkMode: isDark(), touch: { tapHold: false }, colors: { primary: '#0b4f7a' } });
const syncTheme = () => app.setDarkMode(isDark());
dark.addEventListener('change', syncTheme);
new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/** Resource names from the 2025 edition. A choice for this phone, not part of a game. */
const NAMES = 'catan-companion:new-names';
const words = { on: false, port: 'harbour' };
function setNames(on) {
  words.on = on; words.port = on ? 'port' : 'harbour';
  Object.assign(R.RES_NAME, on ? { wood: 'Wood', wheat: 'Wheat' } : { wood: 'Lumber', wheat: 'Grain' });
}
try { setNames(localStorage.getItem(NAMES) === '1'); } catch { /* keeps the classic names */ }
const Port = () => words.port[0].toUpperCase() + words.port.slice(1);

/** How the screens are laid out. A choice for this phone or iPad, not part of a game. */
const VIEW = 'catan-companion:view';
const view = { compact: true, steppers: false, track: true, sites: true, motion: null };
try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW) || '{}')); } catch { /* keeps the standard view */ }
fx.motion(view.motion);
const motionText = () => (view.motion != null ? 'Rolling dice, flying cards and falling tiles.' : fx.reduced() ? 'Off because Reduce Motion is on for this device. Switch on to see rolling dice and flying cards anyway.' : 'Rolling dice, flying cards and falling tiles. Follows the Reduce Motion setting of this device until you change it.');
const VIEWS = {
  compact: ['Short Play screen', 'Dice, building and cards share one panel with tabs, so you hardly scroll. Off: everything on one long page.'],
  steppers: ['+ and − on every card', 'Correct your hand with one tap. Off: tap a card to correct it, which saves space.'],
  track: ['Victory point track', 'The row of tiles under your points. Small screens leave it out.'],
  sites: ['List of what places collect', 'Shown under the board.'],
};

let games = [], G = null, st = null, log = [];
const ui = { p: 0, mode: 'look', pick: null, back: false, robberBy: null, peek: false, dock: 'roll', preCard: false, holder: null, filter: 'all', bumped: [] };
const LAST = 'catan-companion:last';
const lastGame = { get() { try { return localStorage.getItem(LAST); } catch { return null; } }, set(v) { try { localStorage.setItem(LAST, v); } catch { /* optional */ } } };

let toastNow;
function toast(text) { toastNow?.close(); toastNow = app.toast.create({ text: esc(text), closeTimeout: 2600, position: 'center', cssClass: 'note' }); toastNow.open(); }

let saveFailed = false;
async function save() {
  try { await db.put(G); saveFailed = false; } catch (e) {
    console.error(e);
    if (!saveFailed) toast('This device refused to save. Copy a backup from the menu.');
    saveFailed = true;
  }
}
function load(game) {
  G = game;
  ({ st, log } = R.replay(G));
  cover(); ui.holder = null;
  if (passing()) { G.flow ||= newFlow(); ui.p = active().id; }
  if (!R.player(st, ui.p)) ui.p = st.players[0].id;
  lastGame.set(G.id);
}
/** Every change to a game goes through here. */
function act(ev) {
  const before = R.player(st, ui.p).hand;
  const from = dealFrom(ev);
  const ts = Date.now(), tail = G.events.at(-1);
  if (ev.t === 'adj' && tail?.t === 'adj' && tail.p === ev.p && ts - tail.ts < 8000) { // quick taps become one entry
    for (const r in ev.d) tail.d[r] = (tail.d[r] || 0) + ev.d[r];
    tail.ts = ts;
    if (!Object.values(tail.d).some(Boolean)) G.events.pop();
  } else G.events.push({ ...ev, ts, ...(passing() && { turn: G.flow.turn }) });
  G.updated = ts;
  ({ st, log } = R.replay(G));
  if (passing() && (!G.flow || ev.t === 'start')) G.flow = newFlow(); // the game has just started
  const now = R.player(st, ui.p).hand;
  ui.bumped = from ? [] : R.RES.filter((r) => now[r] > before[r]); // dealt cards bump when they land
  cover(); save(); render();
  ui.bumped = [];
  if (from) dealCards(from);
  celebrate();
}
/** Where dealt cards start: the number that was tapped, or the middle of the screen for starting cards. */
function dealFrom(ev) {
  if (ev.t === 'start' && !G.pass) return { x: innerWidth / 2, y: innerHeight * 0.6 };
  if (ev.t !== 'roll') return null;
  const b = $(`#dock [data-a=roll][data-v="${ev.n}"], #dock [data-n="${ev.n}"]`)?.getBoundingClientRect();
  return b?.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null;
}
/** Cards fly to the visible hand, and to the name of everyone else who was paid. */
function dealCards(from) {
  const moves = [];
  for (const [id, bag] of log.at(-1).delta) for (const r of R.RES) {
    const n = bag[r] || 0, mine = id === ui.p, to = $(mine ? `#tab-play .hand .rcard.${r}` : `#tab-play .who [data-p="${id}"]`);
    if (!to) continue;
    const num = mine ? $('strong', to) : null;
    if (num) num.textContent = R.player(st, id).hand[r] - n; // count up as the cards arrive
    for (let i = 0; i < n; i++) moves.push({ res: r, to, onLand: () => { if (num) { num.textContent = +num.textContent + 1; to.classList.remove('bump'); void to.offsetWidth; to.classList.add('bump'); } } });
  }
  fx.deal(from, moves);
}
/** Shows the winner screen once per win. Undoing the winning entry re-arms it. */
function celebrate() {
  const w = winner(), id = w ? w.id : null;
  if ((G.won ?? null) === id) return;
  G.won = id; save();
  if (!w) return;
  const game = G.id;
  setTimeout(() => {
    if (G.id !== game || winner()?.id !== id) return;
    const x = R.points(st, id), got = st.gained[id], best = [...R.RES].sort((a, b) => got[b] - got[a])[0];
    const parts = [x.settle && plural(x.settle, 'settlement'), x.city && (x.city === 2 ? '1 city' : `${x.city / 2} cities`), x.vp && plural(x.vp, 'point card'), x.road && 'longest road', x.army && 'largest army'].filter(Boolean).join(', ');
    const rest = st.players.filter((p) => p.id !== id).sort((a, b) => openPoints(b.id) - openPoints(a.id));
    $('#app').inert = true;
    fx.winner(colorOf(w), `<h1>${esc(w.name)} wins</h1><p class="win-pts"><b>${x.total}</b> victory points after ${plural(st.rolls.length, 'roll')}</p><p>${parts}</p>
      ${got[best] ? `<p class="win-best">Most collected ${pay(best, got[best])}</p>` : ''}
      ${rest.length ? `<ul class="win-rest">${rest.map((p) => `<li>${dot(p)}<span>${esc(p.name)}</span><b>${openPoints(p.id)}</b></li>`).join('')}</ul>${rest.some((p) => p.dev.length) ? '<p class="fine">The others are shown without hidden cards.</p>' : ''}` : ''}
      <button class="btn gold wide" data-w="new">New game</button><button class="btn ghost wide" data-w="back">Back to this game</button>`,
    (v) => { $('#app').inert = !$('#cover').hidden; if (v === 'new') { hideCover(); newGame(false); } });
  }, 650); // let the winning piece land first
}
function undo() {
  if (!G?.events.length) return;
  if (final()) return toast('Dice rolls, drawn cards and thefts are final in a simulation.');
  const f = passing() ? G.flow : null;
  if (f && G.events.length <= f.from) return toast('Earlier turns are closed. Switch off "Pass one phone around" in the menu to go back further.');
  const gone = log.at(-1);
  if (f) {
    if (gone.t === 'roll') Object.assign(f, { step: 'roll', queue: [], robber: false });
    if (gone.t === 'knight') f.robber = false;
    if (gone.t === 'robber') f.robber = true;
    if (gone.t === 'discard') f.queue = [gone.p];
  }
  G.events.pop(); G.updated = Date.now();
  ({ st, log } = R.replay(G));
  ui.mode = 'look'; ui.pick = null; cover();
  save(); render(); toast(`Undone: ${gone.text}`); celebrate();
  if (f?.queue.length) resume();
}

/* ---------- secrets: card types and hidden points stay covered until someone taps Show ---------- */
/** Points everyone at the table can see. */
const openPoints = (id) => { const x = R.points(st, id); return x.total - x.vp; };
let peekTimer;
function cover() { clearTimeout(peekTimer); ui.peek = false; }
function peek() {
  const show = !ui.peek;
  if (show && view.compact && !passing()) ui.dock = 'cards'; // that is where they can be played
  cover(); ui.peek = show; render();
  if (show) peekTimer = setTimeout(() => { cover(); render(); }, 15000);
}
/** A win is announced on the winner's own turn, as in the rules, so it never gives away a hidden card early. */
function winner() {
  const turn = st.players.length > 1 ? active()?.id : st.players[0].id;
  return st.players.find((p) => openPoints(p.id) >= G.target || (p.id === turn && R.points(st, p.id).total >= G.target));
}

/* ---------- pass the phone: one player at a time, step by step ----------
   G.pass  the setting, G.flow the place in the current turn (both saved with the game):
   turn, step (roll, trade, build, cards), from (first entry of this turn), prev (same for the turn before),
   queue (players who still discard after a 7), robber (it still has to move), ends (entry count when each player last finished) */
/** Simulation: the app is the whole game. Otherwise it only keeps track of a real one. */
const sim = () => Boolean(G?.sim && st.players.length > 1);
const simSetup = () => sim() && st.phase === 'setup';
const noPieces = () => !Object.keys(st.b).length;
/** Dice, drawn cards and thefts are final in a simulation, or a bad result could be tried again. */
const final = () => sim() && ['roll', 'dev', 'steal', 'start'].includes(log.at(-1)?.t);
const passing = () => Boolean(G?.pass && st.phase === 'play' && st.players.length > 1);
const newFlow = () => ({ turn: st.rolls.length || 1, step: st.rolls.length ? 'trade' : 'roll', from: G.events.length, prev: null, queue: [], robber: false, ends: {} });
const active = () => (passing() ? st.players[(G.flow.turn - 1) % st.players.length] : R.roller(st));
const following = () => st.players[G.flow.turn % st.players.length];
const playedCard = () => passing() && G.events.slice(G.flow.from).some((e) => ['knight', 'roads', 'plenty', 'mono'].includes(e.t));
/** Why a held card cannot be played right now, or '' if it can. */
const cardBlock = (cards) => (!passing() ? '' : playedCard() ? 'One card per turn, already played' : cards.every((d) => d.turn === st.rolls.length) ? 'Bought this turn, playable next turn' : '');

function showCover(p, text, then, back) {
  toastNow?.close(); document.querySelectorAll('.toast').forEach((x) => x.remove()); // it may name a stolen card
  const pl = R.player(st, p), c = $('#cover');
  c.innerHTML = `<div class="cv"><svg class="cv-hex" viewBox="0 0 100 112" aria-hidden="true"><path d="M50 4 94 30v52L50 108 6 82V30z" fill="${colorOf(pl)}" stroke="#fff" stroke-width="5"/><use href="#settle" x="26" y="30" width="48" height="48" fill="#fff" stroke="#0c2534" stroke-width="1.200"/></svg>
    <h1>Pass the phone to ${esc(pl.name)}</h1><p>${text}</p>
    <button class="btn gold wide" data-c="go">I am ${esc(pl.name)}</button>${back ? `<button class="btn ghost wide" data-c="back">Not done yet, back to ${esc(back)}</button>` : ''}</div>`;
  c.hidden = false;
  $('#app').inert = true;
  c.onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    if (b.dataset.c === 'back') return handBack();
    then(); hideCover();
  };
  $('[data-c=go]', c).focus({ preventScroll: true });
}
function hideCover() { $('#cover').hidden = true; $('#app').inert = false; }

/** Gives the phone to whoever has to act next, and opens what they have to do. */
function resume() {
  if (!passing()) return hideCover();
  G.flow ||= newFlow();
  const f = G.flow, turn = active(), p = f.queue[0] ?? turn.id;
  const go = () => {
    ui.holder = p; ui.p = p; ui.preCard = false; ui.mode = 'look'; ui.pick = null; cover(); render(); celebrate();
    if (f.queue.length) return discardSheet(p, () => { f.queue.shift(); save(); resume(); });
    if (f.robber) askRobber(p);
  };
  if (ui.holder === p) return go();
  const need = Math.floor(R.sum(R.player(st, p).hand) / 2);
  const fresh = !f.queue.length && f.step === 'roll' && G.events.length === f.from;
  showCover(p, f.queue.length ? `A 7 was rolled and ${need} cards have to go. Nobody else should look.` : f.robber ? 'Move the robber and take a card.' : f.step === 'roll' ? `Turn ${f.turn}. Nobody else should look.` : `Continue turn ${f.turn}.`, go,
    fresh && f.prev != null ? st.players[(f.turn - 2 + st.players.length) % st.players.length].name : null);
}
function endTurn() {
  ui.preCard = false;
  const f = G.flow, n = G.events.length;
  Object.assign(f, { ends: { ...f.ends, [active().id]: n }, prev: f.from, from: n, turn: f.turn + 1, step: 'roll', queue: [], robber: false });
  ui.holder = null; cover(); save(); resume();
}
function handBack() {
  const f = G.flow;
  Object.assign(f, { from: f.prev, prev: null, turn: f.turn - 1, step: 'build' });
  ui.holder = null; save(); resume();
}
function setPass(onOff) {
  G.pass = onOff;
  if (!onOff) { if (G.flow) G.flow.at = G.events.length; } // switched back on with nothing added: carry on in the same turn
  else if (st.phase !== 'play') G.flow = null;
  else if (!G.flow || G.flow.at !== G.events.length) G.flow = newFlow();
  ui.holder = null; ui.mode = 'look'; cover(); save(); render();
}
/** Net change to a player's hand since they last held the phone. */
function sinceLast(p) {
  const f = G.flow, bag = {};
  for (const l of log.slice(f.ends[p] ?? 0, f.from)) for (const [id, d] of l.delta) if (id === p) for (const x in d) bag[x] = (bag[x] || 0) + d[x];
  return clean(bag);
}
/** What a log entry may show: stolen cards and corrections stay between the players involved. */
const openDelta = (l) => (passing() && ['steal', 'adj'].includes(l.t) && !l.delta.some(([id]) => id === ui.p) ? [] : l.delta);

/* ---------- sheets ---------- */
function sheet(view, on, hard = false) {
  const s = app.sheet.create({ content: '<div class="sheet-modal s"><div class="s-in"></div></div>', backdrop: true, closeByBackdropClick: !hard });
  const box = $('.s-in', s.el), ctl = { close: () => s.close(), draw: () => { box.innerHTML = view(); } };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-s]');
    if (!b || b.disabled) return;
    if (b.dataset.s === 'x') return s.close();
    on[b.dataset.s]?.(b.dataset.v, ctl);
    if (s.opened !== false) ctl.draw();
  });
  s.on('closed', () => { on.closed?.(); s.destroy(); box.closest('.sheet-modal')?.remove(); });
  ctl.draw(); s.open();
  return ctl;
}
const top = (t, hard) => `<div class="s-top"><h2>${t}</h2>${hard ? '' : '<button class="x" data-s="x" aria-label="Close">×</button>'}</div>`;
const picker = (bag, key, max = () => 99) => `<div class="hand">${R.RES.map((r) => `<div class="rcard ${r} ${bag[r] ? '' : 'none'}"><button data-s="${key}+" data-v="${r}" aria-label="One more ${R.RES_NAME[r]}" ${(bag[r] || 0) < max(r) ? '' : 'disabled'}>+</button><div class="face">${ico(r)}<strong>${bag[r] || 0}</strong><small>${R.RES_NAME[r]}</small></div><button data-s="${key}-" data-v="${r}" aria-label="One less ${R.RES_NAME[r]}" ${bag[r] ? '' : 'disabled'}>−</button></div>`).join('')}</div>`;
const steps = (bag, key) => ({ [`${key}+`]: (r) => { bag[r] = (bag[r] || 0) + 1; }, [`${key}-`]: (r) => { bag[r] = Math.max(0, (bag[r] || 0) - 1); } });
const chip = (key, v, label, on) => `<button class="chip" data-s="${key}" data-v="${v}" aria-pressed="${!!on}">${label}</button>`;
const clean = (bag) => Object.fromEntries(Object.entries(bag).filter((x) => x[1]));

function tradeSheet() {
  const p = ui.p, me = R.player(st, p), give = {}, get = {};
  let w = 'bank';
  const check = () => {
    const g = R.sum(give), t = R.sum(get);
    if (!g && !t) return [false, ''];
    if (R.RES.some((r) => give[r] && get[r])) return [false, 'The same resource is on both sides.'];
    if (w !== 'bank') return g && t ? [true, ''] : [false, 'Both sides need at least one card.'];
    let worth = 0;
    for (const r of R.RES) if (give[r]) { const x = R.rate(st, p, r); if (give[r] % x) return [false, `The bank takes ${R.RES_NAME[r].toLowerCase()} in lots of ${x}.`]; worth += give[r] / x; }
    if (!g) return [false, 'Choose what you give.'];
    return worth === t ? [true, ''] : [false, `That buys ${plural(worth, 'card')}. You picked ${t}.`];
  };
  sheet(() => {
    const [ok, why] = check();
    return `${top('Trade')}
      <div class="chips">${chip('w', 'bank', `Bank or ${words.port}`, w === 'bank')}${st.players.filter((x) => x.id !== p).map((x) => chip('w', x.id, dot(x) + esc(x.name), w === x.id)).join('')}${passing() ? '' : chip('w', 'other', 'Someone else', w === 'other')}</div>
      <div class="sec"><h3>You give</h3>${picker(give, 'g', (r) => me.hand[r])}
      ${w === 'bank' ? `<p class="fine">Your rates: ${R.RES.map((r) => `${R.RES_NAME[r].toLowerCase()} ${R.rate(st, p, r)}:1`).join(', ')}</p>` : ''}</div>
      <div class="sec"><h3>You get</h3>${picker(get, 't', (r) => (typeof w === 'number' && !passing() ? R.player(st, w).hand[r] : sim() && w === 'bank' ? R.bank(st, r) : 19))}</div>
      ${why ? `<p class="bad">${why}</p>` : ''}<button class="btn wide" data-s="ok" ${ok ? '' : 'disabled'}>Trade</button>`;
  }, {
    ...steps(give, 'g'), ...steps(get, 't'),
    w: (v) => { w = v === 'bank' || v === 'other' ? v : +v; for (const r of R.RES) delete get[r]; },
    ok: (_, c) => {
      if (typeof w === 'number' && !R.canPay(R.player(st, w).hand, get)) return toast(`${R.player(st, w).name} does not have those cards.`);
      c.close(); act({ t: 'trade', p, w, give: clean(give), get: clean(get) });
    },
  });
}

const DEV_TEXT = { knight: 'Move the robber and steal a card.', vp: 'One victory point. Keep it covered until you win.', roads: 'Build two roads for free.', plenty: 'Take any two cards from the bank.', mono: 'Name a resource and collect all of it from everyone.' };
const DEV_ICON = { knight: 'robber', vp: 'settle', roads: 'road', plenty: 'trade', mono: 'hexes' };
function buyDev() {
  if (!R.deckSize(st)) return toast('All 25 development cards are gone.');
  afford('dev', sim() ? drawDev : devSheet);
}
/** Draws from what is left of the 25 cards. Saved before it is shown, so reloading does not draw again. */
function drawDev() {
  const pool = Object.entries(R.deck(st)).flatMap(([k, n]) => Array(n).fill(k));
  if (!pool.length) return toast('No known cards are left to draw.');
  const k = pool[Math.floor(Math.random() * pool.length)];
  act({ t: 'dev', p: ui.p, k });
  setTimeout(() => sheet(() => `${top('You drew')}<div class="drawn"><span>${ico(DEV_ICON[k])}</span><h3>${R.DEV[k]}</h3><p>${DEV_TEXT[k]}</p></div>
    <button class="btn wide" data-s="x">Keep it face down</button>`, {}), 380);
}
function devSheet() {
  const p = ui.p;
  sheet(() => `${top('Which card did you draw?')}
    <button class="btn gold wide" data-s="rnd">${ico('dice')}Draw a random card</button>
    <p class="fine">Or pick the real card you drew. It stays covered on the Play screen until you tap Show. Choose face-down if you are tracking someone else.</p>
    <div class="devs">${Object.entries(R.DEV).map(([k, n]) => `<button class="btn ghost wide" data-s="k" data-v="${k}">${n}</button>`).join('')}</div>`,
  { k: (k, c) => { c.close(); act({ t: 'dev', p, k }); }, rnd: (_, c) => { c.close(); drawDev(); } });
}

function playDev(k, p = ui.p) {
  if (k === 'knight') { if (passing()) G.flow.robber = true; act({ t: 'knight', p }); return askRobber(p); }
  if (k === 'roads') { act({ t: 'roads', p }); setMode('road'); return toast('Place two free roads.'); }
  if (k === 'unknown') return sheet(() => `${top('Which card is played?')}<div class="devs">${['knight', 'roads', 'plenty', 'mono'].map((x) => `<button class="btn ghost wide" data-s="k" data-v="${x}">${R.DEV[x]}</button>`).join('')}</div>`, { k: (x, c) => { c.close(); playDev(x, p); } });
  const bag = {};
  if (k === 'plenty') return sheet(() => `${top('Take two cards')}${picker(bag, 'g', (r) => (R.sum(bag) >= 2 ? 0 : sim() ? R.bank(st, r) : 9))}<button class="btn wide" data-s="ok" ${R.sum(bag) === 2 ? '' : 'disabled'}>Take cards</button>`,
    { ...steps(bag, 'g'), ok: (_, c) => { c.close(); act({ t: 'plenty', p, get: clean(bag) }); } });
  let r = 'wood', extra = 0;
  const others = () => st.players.filter((x) => x.id !== p).reduce((a, x) => a + x.hand[r], 0);
  sheet(() => `${top('Monopoly')}<div class="chips">${R.RES.map((x) => chip('r', x, R.RES_NAME[x], x === r)).join('')}</div>
    <p>${passing() ? 'Every other player hands over all of theirs.' : others() ? `Takes ${others()} from the players on this phone.` : 'Nobody tracked on this phone holds any.'}</p>
    ${passing() ? '' : `<div class="s-top"><h3>Extra from players not tracked here</h3><div class="chips"><button class="btn ghost" data-s="n" data-v="-1" aria-label="One less">−</button><strong style="align-self:center">${extra}</strong><button class="btn ghost" data-s="n" data-v="1" aria-label="One more">+</button></div></div>`}
    <button class="btn wide" data-s="ok">Collect ${passing() ? 'all' : others() + extra} ${R.RES_NAME[r].toLowerCase()}</button>`,
  { r: (x) => { r = x; }, n: (v) => { extra = Math.max(0, extra + +v); }, ok: (_, c) => { c.close(); act({ t: 'mono', p, r, extra }); } });
}

/* ---------- a seven: discard, robber, steal ---------- */
function roll(n) {
  if (st.phase !== 'play') return;
  const robs = n === 7 && !R.calm(st);
  if (passing()) {
    const f = G.flow, me = active().id;
    if (f.step !== 'roll' || f.robber) return;
    f.step = 'trade'; ui.preCard = false;
    if (robs) { f.robber = true; f.queue = st.players.filter((p) => R.sum(p.hand) > 7).map((p) => p.id).sort((a, b) => (b === me) - (a === me)); }
    act({ t: 'roll', n });
    if (robs) resume();
    return;
  }
  act({ t: 'roll', n });
  if (!robs) return;
  const by = st.players.length > 1 ? R.roller(st).id : null;
  const over = st.players.filter((p) => R.sum(p.hand) > 7).map((p) => p.id);
  const next = () => (over.length ? discardSheet(over.shift(), next) : askRobber(by));
  next();
}
function discardSheet(p, then) {
  const me = R.player(st, p), need = Math.floor(R.sum(me.hand) / 2), bag = {};
  // However the sheet is closed, the robber still has to move.
  sheet(() => `${top(`${esc(me.name)} discards ${need}`, passing())}<p class="fine">${R.sum(me.hand)} cards in hand. Chosen so far: ${R.sum(bag)}.</p>${picker(bag, 'g', (r) => (R.sum(bag) < need ? me.hand[r] : bag[r] || 0))}
    <button class="btn wide" data-s="ok" ${R.sum(bag) === need ? '' : 'disabled'}>Discard ${need}</button>${sim() ? '' : '<button class="btn ghost wide" data-s="x">Skip</button>'}`,
  { ...steps(bag, 'g'), ok: (_, c) => { c.close(); if (R.sum(bag) === need && !bag.done) { act({ t: 'discard', p, lose: clean(bag) }); Object.defineProperty(bag, 'done', { value: true }); } }, closed: then }, passing());
}
function askRobber(by) { ui.robberBy = by; setMode('robber'); }
function stealSheet(h) {
  const near = [...new Set(R.HEX[h].v.map((v) => st.b[v]?.p).filter((x) => x != null))];
  let to = ui.robberBy ?? (st.players.length > 1 ? R.roller(st)?.id : null) ?? 'other';
  let from = near.find((x) => x !== to) ?? 'other';
  if (to === 'other' && from === 'other') to = near.length ? 'other' : ui.p;
  const tile = st.hexes[h];
  if (passing()) {
    const prey = near.filter((x) => x !== active().id).map((id) => R.player(st, id));
    to = active().id; from = prey.find((x) => R.sum(x.hand))?.id;
    if (from == null) { toast(prey.length ? 'Nobody on that tile has cards.' : 'Nobody to steal from on that tile.'); return goBack(); }
    const take = (r, c) => { c.close(); act({ t: 'steal', to, from, r }); toast(`You took ${R.RES_NAME[r].toLowerCase()}`); };
    return sheet(() => `${top('Steal a card', sim())}<div class="chips">${prey.map((x) => chip('from', x.id, `${dot(x)}${esc(x.name)}, ${plural(R.sum(x.hand), 'card')}`, from === x.id)).join('')}</div>
      <button class="btn gold wide" data-s="rnd" ${R.sum(R.player(st, from).hand) ? '' : 'disabled'}>Draw a random card</button>
      ${sim() ? '' : `<div class="sec"><h3>Playing with real cards? Tap the one you drew</h3><div class="pal" style="grid-template-columns:repeat(5,minmax(0,1fr))">${R.RES.map((r) => `<button class="${r}" data-s="r" data-v="${r}">${ico(r)}${R.RES_NAME[r]}</button>`).join('')}</div></div>
      <button class="btn ghost wide" data-s="x">No card taken</button>`}`,
    { from: (v) => { from = +v; }, r: take, rnd: (_, c) => { const h = R.player(st, from).hand, all = R.RES.flatMap((r) => Array(h[r]).fill(r)); take(all[Math.floor(Math.random() * all.length)], c); }, closed: goBack }, sim());
  }
  sheet(() => `${top('Was a card stolen?')}<p class="fine">Robber is now on ${tile.r ? R.RES_NAME[tile.r].toLowerCase() : 'this tile'}${tile.n ? ' ' + tile.n : ''}.</p>
    <div class="sec"><h3>Thief</h3><div class="chips">${st.players.map((x) => chip('to', x.id, dot(x) + esc(x.name), to === x.id)).join('')}${chip('to', 'other', 'Someone else', to === 'other')}</div></div>
    <div class="sec"><h3>Victim</h3><div class="chips">${near.map((id) => R.player(st, id)).map((x) => chip('from', x.id, dot(x) + esc(x.name), from === x.id)).join('')}${chip('from', 'other', 'Someone else', from === 'other')}</div></div>
    ${to === from ? '<p class="bad">Thief and victim must be different.</p>' : `<div class="sec"><h3>Tap the card taken</h3><div class="pal" style="grid-template-columns:repeat(5,minmax(0,1fr))">${R.RES.map((r) => `<button class="${r}" data-s="r" data-v="${r}">${ico(r)}${R.RES_NAME[r]}</button>`).join('')}</div></div>`}
    <button class="btn ghost wide" data-s="x">No card taken</button>`,
  { to: (v) => { to = v === 'other' ? v : +v; }, from: (v) => { from = v === 'other' ? v : +v; }, r: (r, c) => { c.close(); act({ t: 'steal', to: to === 'other' ? null : to, from: from === 'other' ? null : from, r }); }, closed: goBack });
}

/* ---------- building ---------- */
const WORD = { road: 'road', settle: 'settlement', city: 'city', dev: 'development card' };
function afford(kind, go) {
  const me = R.player(st, ui.p);
  if (st.phase === 'setup' || (kind === 'road' && me.free > 0) || R.canPay(me.hand, R.COST[kind])) return go();
  const short = R.missing(me.hand, R.COST[kind]);
  const m = Object.entries(short).map(([r, n]) => `${n} ${R.RES_NAME[r].toLowerCase()}`).join(', ');
  if (sim()) return toast(`You still need ${m}.`);
  app.dialog.create({ title: 'Not enough cards', text: `The tracked hand is missing ${m}. Build the ${WORD[kind]} anyway if the real hand has it.`, buttons: [{ text: 'Cancel' }, { text: 'Build anyway', strong: true, onClick: go }] }).open();
}
const left = (kind) => {
  const b = R.buildings(st, ui.p);
  return R.LIMIT[kind] - (kind === 'road' ? R.roadCount(st, ui.p) : b.filter((x) => x.t === (kind === 'city' ? 'c' : 's')).length);
};
function setMode(m) {
  if (sim() && st.phase === 'play' && R.COST[m]) {
    const me = R.player(st, ui.p);
    if (!(m === 'road' && me.free) && !R.canPay(me.hand, R.COST[m])) return afford(m);
    if (m === 'settle' && left('settle') && !R.linkedSettle(st, ui.p).length) return toast('No free corner touches your roads. Build a road first.');
  }
  if (['road', 'settle', 'city'].includes(m)) {
    if (!left(m)) { toast(`All ${R.LIMIT[m]} ${m === 'city' ? 'cities' : WORD[m] + 's'} are on the board.`); m = 'look'; }
    else if (m === 'city' && !R.buildings(st, ui.p).some((b) => b.t === 's')) { toast('A city replaces a settlement. Place one first.'); m = 'look'; }
  }
  if (activeTab() === 'tab-play' && m !== 'look') ui.back = true;
  ui.mode = m; ui.pick = null;
  render();
  if (m === 'look' && ui.back) return goBack();
  if (m !== 'look' || activeTab() !== 'tab-play') showBoard();
}
function placePick() {
  const p = ui.p, m = ui.mode, i = ui.pick?.i;
  if (i == null) return;
  afford(m, () => {
    const more = st.phase === 'setup' || (m === 'road' && R.player(st, p).free > 1);
    ui.pick = null;
    if (!more || left(m) < 2) ui.mode = 'look';
    act(m === 'road' ? { t: 'road', p, e: i } : { t: m, p, v: i });
    if (ui.mode === 'look') goBack();
  });
}
function tapBoard(kind, i) {
  const m = ui.mode;
  if (kind !== 'h') { ui.pick = { k: kind, i }; return render(); }
  if (kind === 'h' && m === 'robber') {
    if (i === st.robber) return toast('The robber has to move to a different tile.');
    const safe = st.rules.shield && R.HEX[i].v.map((v) => st.b[v]?.p).find((x) => x != null && x !== ui.robberBy && openPoints(x) <= 2);
    if (safe != null && safe !== false) return toast(`${R.player(st, safe).name} has 2 points or fewer, so this tile is protected.`);
    if (passing()) G.flow.robber = false;
    ui.mode = 'look'; act({ t: 'robber', h: i });
    return stealSheet(i);
  }
  if (kind === 'h' && m === 'look') {
    const h = st.hexes[i];
    if (!h.r) return editBoard();
    if (h.r === 'desert') return toast('Desert. Pays nothing.');
    const got = st.players.map((x) => [x, R.HEX[i].v.reduce((a, v) => a + (st.b[v]?.p === x.id ? (st.b[v].t === 'c' ? 2 : 1) : 0), 0)]).filter((x) => x[1]).map(([x, n]) => `${x.name} ${n}`);
    toast(`${R.RES_NAME[h.r]} ${h.n ?? ''}${i === st.robber ? ', blocked by the robber' : ''}. ${got.length ? 'Pays ' + got.join(', ') + '.' : 'Nobody is on it.'}`);
  }
}

/* ---------- board drawing ---------- */
const U = 40; // px per hex side in the viewBox
const pt = (o) => `${(o.x * U).toFixed(1)},${(o.y * U).toFixed(1)}`;
const corners = (h, k = 1) => h.v.map((v) => pt({ x: h.x + (R.VERT[v].x - h.x) * k, y: h.y + (R.VERT[v].y - h.y) * k })).join(' ');
function token(x, y, n) {
  const red = n === 6 || n === 8, c = red ? '#c4201f' : '#0c2534', k = R.pips(n);
  return `<circle cx="${x}" cy="${y}" r="14" fill="#fff3d1" stroke="#0c2534" stroke-width="1"/><text x="${x}" y="${y + 4}" font-size="17" fill="${c}">${n}</text>${Array.from({ length: k }, (_, i) => `<circle cx="${x + (i - (k - 1) / 2) * 3.600}" cy="${y + 8.500}" r="1.300" fill="${c}"/>`).join('')}`;
}
function boardSVG(b, o = {}) {
  const spots = [];
  const tiles = R.HEX.map((h, i) => {
    const t = b.hexes[i], x = h.x * U, y = h.y * U;
    return `<g class="hx" data-h="${i}" role="button" aria-label="${t.r ? R.RES_NAME[t.r] : 'Empty tile'} ${t.n || ''}"><polygon points="${corners(h)}" fill="${t.r ? tint(t.r) : '#7fb4d1'}" stroke="#f3e2b3" stroke-width="4"/>
      ${t.r ? `<use href="#${t.r}" x="${x - 10}" y="${y - 29}" width="20" height="20" fill="${['sheep', 'wheat', 'desert'].includes(t.r) ? '#0c2534' : '#fff'}" opacity=".8"/>` : `<text x="${x}" y="${y + 8}" font-size="24" fill="#083c5e">?</text>`}
      ${t.n ? token(x, y + 10, t.n) : ''}${b.robber === i ? `<use href="#robber" x="${x + (t.n ? 9 : -14)}" y="${y - 10}" width="28" height="28" fill="#111" stroke="#fff" stroke-width="1.500"/>` : ''}</g>`;
  }).join('');
  const ports = Object.entries(b.ports).filter(([, k]) => k).map(([e, k]) => {
    const E = R.EDGE[e], h = R.HEX[E.h[0]], x = E.x + (E.x - h.x) * 0.620, y = E.y + (E.y - h.y) * 0.620;
    return `<path d="M${pt(R.VERT[E.a])}L${pt({ x, y })}L${pt(R.VERT[E.b])}" fill="none" stroke="#f3e2b3" stroke-width="3" stroke-dasharray="4 3"/><circle cx="${x * U}" cy="${y * U}" r="13" fill="${k === 'any' ? '#fff' : tint(k)}" stroke="#fff" stroke-width="2"/>${k === 'any' ? `<text x="${x * U}" y="${y * U + 5}" font-size="13" fill="#0c2534">3:1</text>` : `<use href="#${k}" x="${x * U - 8}" y="${y * U - 8}" width="16" height="16" fill="${['sheep', 'wheat'].includes(k) ? '#0c2534' : '#fff'}"/>`}`;
  }).join('');
  const roads = Object.entries(b.roads || {}).map(([e, p]) => {
    const E = R.EDGE[e], A = R.VERT[E.a], B = R.VERT[E.b], f = (k) => pt({ x: A.x + (B.x - A.x) * k, y: A.y + (B.y - A.y) * k });
    return `<path d="M${f(0.200)}L${f(0.800)}" stroke="#0c2534" stroke-width="10" stroke-linecap="round"/><path d="M${f(0.200)}L${f(0.800)}" stroke="${colorOf(R.player(st, p))}" stroke-width="6.500" stroke-linecap="round"/>`;
  }).join('');
  const homes = Object.entries(b.b || {}).map(([v, x]) => {
    const V = R.VERT[v], s = x.t === 'c' ? 27 : 21;
    return `<use href="#${x.t === 'c' ? 'city' : 'settle'}" x="${V.x * U - s / 2}" y="${V.y * U - s / 2 - 1}" width="${s}" height="${s}" fill="${colorOf(R.player(st, x.p))}" stroke="#0c2534" stroke-width="2"/>`;
  }).join('');
  const spot = (k, i, at, label) => spots.push(`<g class="spot" data-${k}="${i}" data-x="${at.x * U}" data-y="${at.y * U}" role="button" aria-label="${label}"><circle class="t" cx="${at.x * U}" cy="${at.y * U}" r="19"/><circle cx="${at.x * U}" cy="${at.y * U}" r="7.500" fill="#ffcf4d" stroke="#0c2534" stroke-width="2"/></g>`);
  if (o.mode === 'settle') (sim() && st.phase === 'play' ? R.linkedSettle(st, ui.p) : R.legalSettle(st)).forEach((v) => spot('v', v, R.VERT[v], 'Place settlement here'));
  if (o.mode === 'city') R.buildings(st, ui.p).filter((x) => x.t === 's').forEach((x) => spot('v', x.v, R.VERT[x.v], 'Upgrade this settlement'));
  if (o.mode === 'road') {
    const net = new Set(R.buildings(st, ui.p).map((x) => x.v));
    Object.entries(st.roads).forEach(([e, p]) => { if (p === ui.p) { net.add(R.EDGE[e].a); net.add(R.EDGE[e].b); } });
    const ok = (v) => net.has(v) && (!st.b[v] || st.b[v].p === ui.p);
    const last = simSetup() ? R.player(st, ui.p).last : null; // a starting road leads away from the settlement just placed
    R.EDGE.forEach((E, i) => { if (last != null && E.a !== last && E.b !== last) return; if (st.roads[i] == null && (!net.size || ok(E.a) || ok(E.b))) spot('e', i, E, 'Place road here'); });
  }
  if (o.mode === 'port') R.COAST.forEach((e) => { if (!b.ports[e]) { const E = R.EDGE[e], h = R.HEX[E.h[0]]; spot('e', e, { x: E.x + (E.x - h.x) * 0.350, y: E.y + (E.y - h.y) * 0.350 }, `${Port()} here`); } else { const E = R.EDGE[e], h = R.HEX[E.h[0]], x = E.x + (E.x - h.x) * 0.620, y = E.y + (E.y - h.y) * 0.620; spots.push(`<g class="spot" data-e="${e}" data-x="${x * U}" data-y="${y * U}" role="button" aria-label="Remove ${words.port}"><circle class="t" cx="${x * U}" cy="${y * U}" r="19"/></g>`); } });
  if (o.pick) { // preview of the chosen spot
    const { k, i } = o.pick, c = colorOf(R.player(st, ui.p)), at = k === 'e' ? R.EDGE[i] : R.VERT[i], x = at.x * U, y = at.y * U;
    spots.push(`<circle cx="${x}" cy="${y}" r="21" fill="#ffcf4d" stroke="#0c2534" stroke-width="2.500"/>`);
    if (k === 'e') { const A = R.VERT[at.a], B = R.VERT[at.b], f = (z) => pt({ x: A.x + (B.x - A.x) * z, y: A.y + (B.y - A.y) * z }); spots.push(`<path d="M${f(0.150)}L${f(0.850)}" stroke="#0c2534" stroke-width="11" stroke-linecap="round"/><path d="M${f(0.150)}L${f(0.850)}" stroke="${c}" stroke-width="7" stroke-linecap="round"/>`); }
    else spots.push(`<use href="#${o.mode === 'city' ? 'city' : 'settle'}" x="${x - 14}" y="${y - 15}" width="28" height="28" fill="${c}" stroke="#0c2534" stroke-width="2"/>`);
  }
  return `<svg class="board" viewBox="-216 -196 432 392" role="group" aria-label="Game board">${ports}${tiles}${roads}${homes}${spots.join('')}</svg>`;
}

/** The free spot closest to the finger, so a tap does not have to hit the dot itself. */
function nearSpot(e) {
  const svg = e.target.closest('.board'), all = svg ? [...svg.querySelectorAll('.spot')] : [];
  if (!all.length) return null;
  const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const [d, el] = all.map((s) => [Math.hypot(s.dataset.x - at.x, s.dataset.y - at.y), s]).sort((a, b) => a[0] - b[0])[0];
  return d < 34 ? el : null;
}

/* ---------- views ---------- */
const who = () => (st.players.length < 2 ? '' : passing() ? `<div class="who">${st.players.map((p) => `<span data-p="${p.id}" class="tag ${p.id === ui.p ? 'on' : ''}">${dot(p)}${esc(p.name)} <b>${openPoints(p.id)}</b><small>${plural(R.sum(p.hand), 'card')}</small></span>`).join('')}</div>` : `<div class="who">${st.players.map((p) => `<button data-a="who" data-p="${p.id}" data-v="${p.id}" aria-pressed="${p.id === ui.p}">${dot(p)}${esc(p.name)} <b>${openPoints(p.id)}</b></button>`).join('')}</div>`);

function viewSetup() {
  const ready = R.boardIssues(st).ready;
  const placed = st.players.map((p) => [p, R.buildings(st, p.id).length, R.roadCount(st, p.id)]);
  const any = placed.some((x) => x[1] >= 2);
  const step = (n, done, title, text, btn) => `<div class="step ${done ? 'done' : ''}"><span class="n">${done ? '✓' : n}</span><div><h3>${title}</h3><p class="fine">${text}</p></div>${btn}</div>`;
  return `<div class="wrap"><div class="sec"><h1 style="font-size:32px;color:#fff">Set up the table</h1><p>${sim() ? 'The app shuffles, rolls and deals. Place your starting pieces in turn, then play.' : 'Copy your real board once. After that, one tap per dice roll does the bookkeeping.'}</p></div>
    <div class="steps">
      ${step(1, ready, 'The island', ready ? 'All 19 tiles are set.' : `Terrain, numbers and ${words.port}s.`, `<button class="btn ${ready ? 'ghost' : 'gold'}" data-a="edit" ${sim() && !noPieces() ? 'disabled' : ''}>${sim() ? 'Shuffle' : ready ? 'Edit' : 'Set'}</button>`)}
      ${step(2, placed.every((x) => x[1] >= 2 && x[2] >= 2), 'Starting pieces', placed.map(([p, a, b]) => `${esc(p.name)}: ${a} of 2 settlements, ${b} of 2 roads`).join('<br>'), `<button class="btn ${ready && !any ? 'gold' : 'ghost'}" data-a="mode" data-v="settle" ${ready ? '' : 'disabled'}>Place</button>`)}
      ${step(3, false, 'First roll', 'Deals starting cards from the settlement each player placed last.', `<button class="btn ${any ? 'gold' : 'ghost'}" data-a="start" ${ready && !(sim() && R.setupTurn(st)) ? '' : 'disabled'}>Start</button>`)}
    </div></div>`;
}

function buildActs(me) {
  const cost = (k) => `<span class="cost">${R.RES.flatMap((r) => Array.from({ length: R.COST[k][r] || 0 }, (_, i) => `<i class="${r} ${me.hand[r] > i ? '' : 'no'}">${ico(r)}</i>`)).join('')}</span>`;
  const actB = (k, label, a, v) => { const free = k === 'road' && me.free; return `<button class="act ${free || R.canPay(me.hand, R.COST[k]) ? 'can' : ''}" data-a="${a}" data-v="${v || ''}">${ico(k)}<b>${label}</b>${free ? `<span class="cost">${me.free} free</span>` : cost(k)}</button>`; };
  return actB('road', 'Road', 'mode', 'road') + actB('settle', 'Settlement', 'mode', 'settle') + actB('city', 'City', 'mode', 'city') + actB('dev', 'Dev card', 'buydev');
}

/** One resource in the hand: with + and −, as a button that opens the editor, or plain in a simulation. */
function handCard(me, r) {
  const n = me.hand[r], cls = `rcard ${r} ${n ? '' : 'none'} ${ui.bumped.includes(r) ? 'bump' : ''}`, face = `<div class="face">${ico(r)}<strong>${n}</strong><small>${R.RES_NAME[r]}</small></div>`;
  if (sim()) return `<div class="${cls}">${face}</div>`;
  if (!view.steppers) return `<button class="${cls}" data-a="fixhand" aria-label="${n} ${R.RES_NAME[r]}, tap to correct">${face}</button>`;
  return `<div class="${cls}"><button data-a="adj" data-v="${r}" data-n="1" aria-label="Add one ${R.RES_NAME[r]}">+</button>${face}<button data-a="adj" data-v="${r}" data-n="-1" aria-label="Remove one ${R.RES_NAME[r]}" ${n ? '' : 'disabled'}>−</button></div>`;
}
function handSheet() {
  const p = ui.p, me = R.player(st, p), bag = { ...me.hand };
  const diff = () => clean(Object.fromEntries(R.RES.map((r) => [r, bag[r] - me.hand[r]])));
  sheet(() => `${top(st.players.length > 1 ? `Correct ${esc(me.name)}'s hand` : 'Correct your hand')}<p class="fine">Match this to the real cards. The change is noted in the log.</p>${picker(bag, 'g', () => 19)}
    <button class="btn wide" data-s="ok" ${R.sum(clean(Object.fromEntries(Object.entries(diff()).map(([k, v]) => [k, Math.abs(v)])))) ? '' : 'disabled'}>Save hand</button>`,
  { ...steps(bag, 'g'), ok: (_, c) => { const d = diff(); c.close(); act({ t: 'adj', p, d }); } });
}

function viewPlay() {
  if (st.phase === 'setup') return viewSetup();
  const p = ui.p, me = R.player(st, p), pts = R.points(st, p), shown = ui.peek ? pts.total : pts.total - pts.vp, cards = R.sum(me.hand);
  const marks = [...Array(pts.settle).fill('settle'), ...Array(pts.city).fill('city'), ...Array(pts.road).fill('road'), ...Array(pts.army).fill('robber'), ...Array(ui.peek ? pts.vp : 0).fill('dev')];
  const from = [pts.settle && plural(pts.settle, 'settlement'), pts.city && (pts.city === 2 ? '1 city' : `${pts.city / 2} cities`), ui.peek && pts.vp && plural(pts.vp, 'hidden point'), pts.road && 'longest road', pts.army && 'largest army'].filter(Boolean).join(', ');
  const held = Object.keys(R.DEV).map((k) => [k, me.dev.filter((d) => d.k === k)]).filter((x) => x[1].length);
  const len = R.roadLength(st, p);
  const peekBtn = `<button class="btn ghost peek" data-a="peek" aria-pressed="${ui.peek}">${ui.peek ? 'Hide' : 'Show cards'}</button>`;
  return `<div class="wrap play"><div class="full">${who()}</div>
    <div class="sec">
    <div class="vp"><div class="vp-top"><b>${shown}</b><p>of ${G.target} victory points<br><span class="fine">${from || 'Nothing on the board yet'}</span></p>${me.dev.length ? peekBtn : ''}</div>
      ${!view.track ? '' : `<div class="track" aria-hidden="true">${Array.from({ length: Math.max(G.target, shown) }, (_, i) => `<i class="${marks[i] ? 'on' : ''}">${marks[i] ? ico(marks[i]) : ''}</i>`).join('')}</div>`}</div>
    <div class="head" style="margin-top:8px"><h2>Hand</h2><span class="${cards > 7 && !R.calm(st) ? 'warn' : 'fine'}">${cards > 7 && !R.calm(st) ? `${cards} cards, a 7 costs you ${Math.floor(cards / 2)}` : `${plural(cards, 'card')}${sim() || view.steppers ? '' : ', tap to correct'}`}</span></div>
    <div class="hand">${R.RES.map((r) => handCard(me, r)).join('')}</div></div>
    ${passing() || view.compact ? '' : `<div class="sec"><h2>Build and trade</h2><div class="acts">${buildActs(me)}
      <button class="act can" data-a="trade">${ico('trade')}<b style="grid-row:1/3">Trade</b></button><button class="act can" data-a="robber">${ico('robber')}<b style="grid-row:1/3">Move robber</b></button></div></div>`}
    ${view.compact ? '' : `<div class="sec" id="cards"><h2>Special cards</h2>
      ${held.length && !ui.peek ? `<div class="dev"><div><b>${plural(me.dev.length, 'development card')}</b><small>Face down. Show them to check hidden points or play one.</small></div><button class="btn" data-a="peek">Show</button></div>` : held.length ? `<div class="devs">${held.map(([k, l]) => `<div class="dev"><div><b>${R.DEV[k]}${l.length > 1 ? ` × ${l.length}` : ''}</b><small>${k === 'vp' ? 'Only counted while your cards are shown' : cardBlock(l) ? cardBlock(l) : l.every((d) => d.turn === st.rolls.length) ? 'Just bought, playable from your next turn' : 'Ready to play'}</small></div>${k === 'vp' ? '' : `<button class="btn" data-a="playdev" data-v="${k}" ${cardBlock(l) || (passing() && G.flow.robber) ? 'disabled' : ''}>Play</button>`}</div>`).join('')}</div>` : '<p class="fine">No development cards in hand.</p>'}
      <div class="devs">${award('road', 'Longest road', `${plural(len, 'segment')} in a row, needs 5`)}${award('army', 'Largest army', `${plural(me.knights, 'knight')} played, needs 3`)}</div></div>`}</div>`;
}
/** Number grid pinned above the tab bar on Play, with the latest entry and its undo. */
function viewDock() {
  const p = ui.p, last = log.at(-1), many = st.players.length > 1;
  const icons = (bag) => { const n = R.sum(bag); return n > 6 ? pays(bag) : R.RES.flatMap((x) => Array.from({ length: bag[x] || 0 }, () => `<i class="${x}">${ico(x)}</i>`)).join(''); };
  const tok = (n) => {
    if (n === 7) return `<button class="tok seven" data-a="roll" data-v="7" aria-label="Rolled 7, robber"><b>7</b><span></span>${ico('robber')}</button>`;
    const got = R.income(st, p, n), lost = R.sum(R.income(st, p, n, true)) - R.sum(got);
    return `<button class="tok ${n === 6 || n === 8 ? 'red' : ''} ${R.sum(got) || lost ? '' : 'idle'}" data-a="roll" data-v="${n}" aria-label="Rolled ${n}. Pays ${R.RES.filter((x) => got[x]).map((x) => `${got[x]} ${R.RES_NAME[x]}`).join(', ') || 'nothing'}${lost ? ', robber blocks ' + lost : ''}"><b>${n}</b><span class="pips">${'<i></i>'.repeat(R.pips(n))}</span><span class="gets">${icons(got)}${lost ? `<i class="lost">${ico('robber')}</i>` : ''}</span></button>`;
  };
  const got = openDelta(last).map(([id, bag]) => (many ? dot(R.player(st, id)) : '') + pays(bag, true)).join('');
  const grid = `<div class="pad">${[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(tok).join('')}<button class="tok rnd" data-a="random" aria-label="Roll the dice for me">${ico('dice')}<span>Roll</span></button></div>`;
  // In a simulation the tokens only show what each number pays. The app rolls.
  const shown = !sim() ? grid : `${grid.replace(/<button class="tok rnd".*?<\/button>/s, `<span class="tok rnd">${ico('dev')}<span>${R.deckSize(st)} left</span></span>`).replace(/<button class="tok([^>]*?)data-a="roll" data-v="(\d+)"([^>]*)>(.*?)<\/button>/gs, '<span class="tok$1data-n="$2" role="img"$3>$4</span>')}<button class="btn gold wide" data-a="random">${ico('dice')}Roll the dice</button>`;
  if (passing()) return passDock(last, got, shown);
  return `<div class="dock-in"><div class="last"><div role="status"><p>${esc(last.text)}</p><div class="pays">${got || (last.t === 'roll' && last.n !== 7 ? '<span class="fine">Nobody collected</span>' : '')}</div></div>
      <button class="btn" data-a="undo" aria-label="Undo: ${esc(last.text)}">${ico('undo')}Undo</button></div>
    ${view.compact ? helperTabs(grid) : `<div class="head"><h2>What was rolled?</h2><span class="fine">${many ? `${esc(st.players[st.rolls.length % st.players.length].name)} rolls next` : `Roll ${st.rolls.length + 1}`}</span></div>
    ${grid}`}</div>`;
}
/** Dice, building and cards as tabs in the dock, for the short Play screen. */
function helperTabs(grid) {
  const me = R.player(st, ui.p), next = st.players.length > 1 ? `Dice, ${esc(st.players[st.rolls.length % st.players.length].name)}` : 'Dice';
  const names = { roll: next, build: 'Build & trade', cards: 'Cards' };
  const body = {
    roll: () => grid,
    build: () => `<div class="acts six">${buildActs(me)}<button class="act can" data-a="trade">${ico('trade')}<b>Trade</b></button><button class="act can" data-a="robber">${ico('robber')}<b>Robber</b></button></div>`,
    cards: () => cardTab(me),
  }[ui.dock]();
  return `<div class="turnbar" style="grid-template-columns:repeat(3,minmax(0,1fr))">${Object.entries(names).map(([k, n]) => `<button data-a="dock" data-v="${k}" ${k === ui.dock ? 'aria-current="true"' : ''}>${n}</button>`).join('')}</div><div class="dock-tab">${body}</div>`;
}
/** Development cards and the two award cards, sized for the dock. */
function cardTab(me) {
  const held = Object.keys(R.DEV).map((k) => [k, me.dev.filter((d) => d.k === k)]).filter((x) => x[1].length);
  const dev = !held.length ? '<p class="none-held">No development cards in hand.</p>'
    : !ui.peek ? `<div class="dev"><div><b>${plural(me.dev.length, 'development card')}</b><small>Face down</small></div><button class="btn" data-a="peek">Show</button></div>`
      : held.map(([k, l]) => `<div class="dev"><div><b>${R.DEV[k]}${l.length > 1 ? ` × ${l.length}` : ''}</b><small>${k === 'vp' ? 'Counts while shown' : cardBlock(l) || (l.every((d) => d.turn === st.rolls.length) ? 'Just bought' : 'Ready to play')}</small></div>${k === 'vp' ? '' : `<button class="btn" data-a="playdev" data-v="${k}" ${cardBlock(l) || (passing() && G.flow.robber) ? 'disabled' : ''}>Play</button>`}</div>`).join('');
  const tile = (k, name, text) => {
    const h = st.award[k] != null ? R.player(st, st.award[k]) : null, inner = `<b>${name}</b><small>${h ? `${dot(h)} ${esc(h.name)}` : 'Nobody'}, you ${text}</small>`;
    return sim() ? `<div class="aw-t">${inner}</div>` : `<button class="aw-t" data-a="award" data-v="${k}" aria-label="${name}: ${h ? esc(h.name) : 'nobody'}. Change">${inner}</button>`;
  };
  return `<div class="held">${dev}</div><div class="two">${tile('road', 'Longest road', `${R.roadLength(st, me.id)} of 5`)}${tile('army', 'Largest army', `${me.knights} of 3`)}</div>`;
}
/** The dock while one phone goes round: the current step, then the button to the next one. */
function passDock(last, got, grid) {
  const f = G.flow, me = R.player(st, ui.p), started = G.events.length > f.from, first = f.ends[me.id] == null && !started, next = following();
  const names = { roll: 'Roll', trade: 'Trade', build: 'Build', ...(me.dev.length || view.compact ? { cards: 'Cards' } : {}) };
  const pre = f.step === 'roll' && ui.preCard && me.dev.length > 0; // looking at cards before rolling
  const step = pre ? 'cards' : names[f.step] ? f.step : 'build', order = Object.keys(names), at = order.indexOf(step), next1 = order[at + 1], after = next1 === 'cards' && !me.dev.length ? null : next1;
  const since = started ? null : sinceLast(me.id);
  const head = started ? `<div role="status"><p>${esc(last.text)}</p><div class="pays">${got || (last.t === 'roll' && last.n !== 7 ? '<span class="fine">Nobody collected</span>' : '')}</div></div>${final() ? '' : `<button class="btn" data-a="undo" aria-label="Undo: ${esc(last.text)}">${ico('undo')}Undo</button>`}`
    : `<div role="status"><p>${first ? 'Your cards so far' : 'Since your last turn'}</p><div class="pays">${pays(since, !first) || '<span class="fine">Your hand did not change</span>'}</div></div>`;
  const pass = `<button class="btn gold wide" data-a="endturn"><span class="dot" style="--c:${colorOf(next)}"></span>End turn, pass to ${esc(next.name)}</button>`;
  const go = pre ? '<button class="btn gold wide" data-a="cardback">Back to rolling</button>' : after ? `<button class="btn gold wide" data-a="step" data-v="${after}">Next: ${names[after].toLowerCase()}</button>` : pass;
  const cards = Object.keys(R.DEV).filter((k) => k !== 'vp').map((k) => [k, me.dev.filter((d) => d.k === k)]).filter((x) => x[1].length);
  const body = f.robber ? `<p>The robber has to move before you go on.</p><button class="btn gold wide" data-a="mode" data-v="robber">${ico('robber')}Move the robber</button>` : {
    roll: () => `${grid}${me.dev.length && !playedCard() ? '<button class="link" data-a="cardfirst">Play a card before rolling</button>' : ''}`,
    trade: () => `<button class="act can wide" data-a="trade">${ico('trade')}<b style="grid-row:1/3">Trade with the bank or a player</b></button>${go}`,
    build: () => `<div class="acts ${view.compact ? 'six four' : ''}">${buildActs(me)}</div>${go}`,
    cards: () => view.compact ? `${cardTab(me)}${go}` : `${!ui.peek ? '<button class="btn wide" data-a="peek">Show my cards</button>' : cards.length ? `<div class="devs">${cards.map(([k, l]) => `<div class="dev"><div><b>${R.DEV[k]}${l.length > 1 ? ` × ${l.length}` : ''}</b><small>${cardBlock(l) || 'Ready to play'}</small></div><button class="btn" data-a="playdev" data-v="${k}" ${cardBlock(l) ? 'disabled' : ''}>Play</button></div>`).join('')}</div>` : '<p>Only victory points. Nothing to play.</p>'}${go}`,
  }[step]();
  return `<div class="dock-in"><div class="last">${head}</div>
    <div class="turnbar" style="grid-template-columns:repeat(${order.length},minmax(0,1fr))">${order.map((k, i) => `<button data-a="step" data-v="${k}" ${k === step ? 'aria-current="step"' : ''} class="${i < at ? 'past' : ''}" ${f.robber || (k === 'roll') !== (f.step === 'roll') ? 'disabled' : ''}>${names[k]}</button>`).join('')}</div>${body}</div>`;
}
function award(k, name, text) {
  const h = st.award[k] != null ? R.player(st, st.award[k]) : null;
  return `<div class="dev"><div><b>${name}</b><small>${h ? `Held by ${esc(h.name)}. ` : ''}${text}</small></div>${sim() ? '' : `<button class="btn ghost" data-a="award" data-v="${k}">Change</button>`}</div>`;
}
function awardSheet(k) {
  sheet(() => `${top(k === 'road' ? 'Who holds longest road?' : 'Who holds largest army?')}<p class="fine">Automatic compares the players on this phone. If someone you are not tracking has it, choose nobody here.</p>
    <div class="chips">${chip('v', 'auto', 'Automatic', st.mode[k] === 'auto')}${st.players.map((p) => chip('v', p.id, dot(p) + esc(p.name), st.mode[k] === p.id)).join('')}${chip('v', 'none', 'Nobody here', st.mode[k] === 'none')}</div>`,
  { v: (v, c) => { c.close(); act({ t: 'award', a: k, v: v === 'auto' || v === 'none' ? v : +v }); } });
}

const MODES = [['look', 'Look', 'hexes'], ['road', 'Road', 'road'], ['settle', 'Settle', 'settle'], ['city', 'City', 'city'], ['robber', 'Robber', 'robber']];
function viewBoard() {
  const me = R.player(st, ui.p), m = ui.mode, ready = R.boardIssues(st).ready;
  const hint = { look: 'Tap a tile to see who it pays.', road: `Tap an edge for ${esc(me.name)}. ${left('road')} left${me.free ? `, ${me.free} free` : ''}.`, settle: `Tap a corner for ${esc(me.name)}. ${left('settle')} left.`, city: 'Tap the settlement to upgrade.', robber: 'Tap the tile where the robber lands.' }[m];
  const sites = R.buildings(st, ui.p);
  const allowed = (k) => simSetup() ? k === m : !passing() || k === 'look' || (k === 'robber' ? G.flow.robber : !G.flow.robber && (G.flow.step !== 'roll' || (k === 'road' && me.free > 0)));
  const spotInfo = () => {
    if (m === 'road') return 'Road goes here. Tap another edge to move it.';
    const got = R.VERT[ui.pick.i].h.map((h) => st.hexes[h]).filter((x) => x.r !== 'desert').sort((a, b) => R.pips(b.n) - R.pips(a.n));
    return got.length ? `<span class="pays">${got.map((x) => `<span class="pay ${x.r}">On ${x.n}: ${(m === 'city' ? 2 : 1) * R.pay(st, x.n)}${ico(x.r)}</span>`).join('')}</span>` : 'Only desert here.';
  };
  ui.pin = ui.pick ? `<div class="confirm"><div>${spotInfo()}</div><div class="two"><button class="btn ghost" data-a="unpick">Not here</button><button class="btn gold" data-a="place">${{ road: 'Build road', settle: 'Build settlement', city: 'Build city' }[m]}</button></div></div>` : '';
  return `<div class="wrap">${who()}
    <div class="sec">${boardSVG(st, { mode: m, pick: ui.pick })}
    <div class="seg">${MODES.map(([k, l, i]) => `<button data-a="mode" data-v="${k}" aria-pressed="${m === k}" ${(ready || k === 'look') && allowed(k) ? '' : 'disabled'}>${ico(i)}${l}</button>`).join('')}</div>
    ${`<div class="hint"><p>${ready ? hint : sim() ? 'Shuffle the island first.' : 'Set the tiles before placing pieces.'}</p>${ready && st.phase === 'setup' && (sim() ? !R.setupTurn(st) : sites.length) ? '<button class="btn gold" data-a="tab" data-v="play">Done</button>' : m === 'look' ? (sim() && !noPieces() ? '' : `<button class="btn ${ready ? 'ghost' : 'gold'}" data-a="edit">${sim() ? 'Shuffle island' : ready ? 'Edit tiles' : 'Set tiles'}</button>`) : `<button class="btn ghost" data-a="${simSetup() ? 'edit' : 'mode'}" data-v="look" ${simSetup() && !noPieces() ? 'hidden' : ''}>${simSetup() ? 'Shuffle again' : 'Cancel'}</button>`}</div>`}</div>
    ${!view.sites || (view.compact && m !== 'look') ? '' : `<div class="sec"><h2>What ${esc(me.name)}'s places collect</h2>
      ${sites.length ? `<div class="rows">${sites.map((s) => `<div class="site" style="--c:${colorOf(me)}">${ico(s.t === 'c' ? 'city' : 'settle')}<div class="pays">${R.VERT[s.v].h.map((h) => ({ ...st.hexes[h], h })).filter((x) => x.r && x.r !== 'desert').sort((a, b) => R.pips(b.n) - R.pips(a.n)).map((x) => `<span class="pay ${x.r}">On ${x.n}: ${(s.t === 'c' ? 2 : 1) * R.pay(st, x.n)}${ico(x.r)}${x.h === st.robber ? ' blocked' : ''}</span>`).join('') || '<span class="fine">Only desert or sea</span>'}</div></div>`).join('')}</div>` : '<p class="fine">Settlements and cities appear here with the numbers that pay them.</p>'}</div>`}</div>`;
}

const KIND = { all: () => true, rolls: (l) => ['roll', 'start'].includes(l.t), builds: (l) => ['road', 'settle', 'city', 'dev'].includes(l.t), trades: (l) => l.t === 'trade', cards: (l) => ['knight', 'plenty', 'mono', 'roads', 'steal', 'discard', 'robber'].includes(l.t) };
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function viewLog() {
  const list = log.filter(KIND[ui.filter]).reverse();
  let turn = null, out = '';
  for (const l of list) {
    if (l.turn !== turn) { turn = l.turn; out += `<div class="turn"><h3>${turn ? `Turn ${turn}` : 'Setup'}</h3>${turn && st.players.length > 1 ? `<span class="fine">${esc(R.roller(st, turn).name)}</span>` : ''}</div>`; }
    out += `<div class="ln"><span>${esc(l.text)}</span><time>${clock(l.ts)}</time>${openDelta(l).length ? `<div class="d">${openDelta(l).map(([p, bag]) => `<span class="g">${st.players.length > 1 ? dot(R.player(st, p)) : ''}${pays(bag, true)}</span>`).join('')}</div>` : ''}${l.awards.map((a) => `<div class="aw">${esc(a)}</div>`).join('')}</div>`;
  }
  return `<div class="wrap"><div class="who">${[['all', 'Everything'], ['rolls', 'Rolls'], ['builds', 'Building'], ['trades', 'Trades'], ['cards', 'Cards and robber']].map(([k, l]) => `<button data-a="filter" data-v="${k}" style="padding-left:14px" aria-pressed="${ui.filter === k}">${l}</button>`).join('')}</div>
    <div>${out || '<p>Nothing here yet. Rolls, builds and trades are listed as you enter them.</p>'}</div></div>`;
}

function viewStats() {
  const n = st.rolls.length, cnt = (x) => st.rolls.filter((r) => r === x).length;
  const T = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], p = (x) => (6 - Math.abs(7 - x)) / 36, max = Math.max(1, ...T.map(cnt), ...T.map((x) => p(x) * n)) * 1.180;
  const table = (f, fmt) => `<table class="tbl"><thead><tr><th>Player</th>${R.RES.map((r) => `<th><span class="pay ${r}" title="${R.RES_NAME[r]}">${ico(r)}</span></th>`).join('')}<th>All</th></tr></thead><tbody>${st.players.map((x) => { const v = R.RES.map((r) => f(x.id, r)); return `<tr><td>${esc(x.name)}</td>${v.map((y) => `<td>${fmt(y)}</td>`).join('')}<td><b>${fmt(v.reduce((a, b) => a + b, 0))}</b></td></tr>`; }).join('')}</tbody></table>`;
  const exp = (id, r) => T.reduce((a, x) => a + (x === 7 ? 0 : (R.income(st, id, x)[r] || 0) * p(x)), 0) * 10;
  return `<div class="wrap"><div class="sec"><h2>${n ? `${plural(n, 'roll')} so far` : 'No rolls yet'}</h2><p class="fine">Bars are real rolls. The red line is what fair dice would give.</p>
      <div class="bars">${T.map((x) => `<div><span class="col" role="img" aria-label="${x}: rolled ${cnt(x)} times, expected ${(p(x) * n).toFixed(1)}"><i style="height:${(cnt(x) / max) * 100}%"></i>${n ? `<em style="bottom:${((p(x) * n) / max) * 100}%"></em><span style="bottom:${(Math.max(cnt(x), p(x) * n) / max) * 100}%">${cnt(x) || ''}</span>` : ''}</span><b>${x}</b></div>`).join('')}</div></div>
    <div class="sec"><h2>Expected cards per 10 rolls</h2><p class="fine">From the pieces on the board now, robber included.</p>${table(exp, (v) => (v ? v.toFixed(1) : '0'))}</div>
    <div class="sec"><h2>Collected from rolls</h2>${table((id, r) => st.gained[id][r], (v) => v)}<p class="fine">Lost to the robber: ${st.players.map((x) => `${esc(x.name)} ${st.blocked[x.id]}`).join(', ')}</p></div></div>`;
}

function render() {
  if (!G) return;
  if (simSetup() && R.boardIssues(st).ready) { const s = R.setupTurn(st); ui.mode = s ? s.mode : 'look'; if (s) ui.p = s.p; }
  const f = document.activeElement?.closest?.('[data-a]'), key = f && [f.dataset.a, f.dataset.v, f.dataset.n];
  $('#title').textContent = G.name;
  $('#undo-b').disabled = final() || G.events.length <= (passing() ? G.flow.from : 0);
  $('#tab-play').innerHTML = viewPlay();
  $('#dock').innerHTML = st.phase === 'play' ? viewDock() : '';
  placeDock();
  $('#tab-board').innerHTML = viewBoard();
  $('#pin').innerHTML = ui.pin;
  placeDock();
  $('#tab-log').innerHTML = viewLog();
  $('#tab-stats').innerHTML = viewStats();
  if (key) [...document.querySelectorAll('.tab-active [data-a], #dock [data-a], #pin [data-a]')].find((b) => b.dataset.a === key[0] && b.dataset.v === key[1] && b.dataset.n === key[2])?.focus({ preventScroll: true });
}

/** Wide screens, such as an iPad on its side, keep the board in view next to the other tabs. Same query as in style.css. */
const wide = matchMedia('(orientation:landscape) and (min-width:1000px) and (min-height:600px)');
const showBoard = () => { if (!wide.matches) app.tab.show('#tab-board'); };
function fitWidth() {
  if (wide.matches && activeTab() === 'tab-board') app.tab.show('#tab-play', false);
  else if (!wide.matches && G && ui.mode !== 'look') { app.tab.show('#tab-board', false); ui.back = st.phase === 'play'; } // turned upright while placing a piece
  placeDock();
}
wide.addEventListener('change', fitWidth);
const activeTab = () => $('.tabs > .tab-active').id;
function placeDock() {
  const page = $('.page'), bar = $('.toolbar'), dock = $('#dock');
  dock.hidden = activeTab() !== 'tab-play' || st?.phase !== 'play';
  $('#pin').hidden = !ui.pin || !(wide.matches || activeTab() === 'tab-board');
  page.style.setProperty('--bar', `${page.getBoundingClientRect().bottom - bar.getBoundingClientRect().top}px`);
  if (!dock.hidden) page.style.setProperty('--dock', `${dock.offsetHeight}px`);
}
addEventListener('resize', placeDock);
app.on('tabShow', (el) => {
  if (!G || !el.closest('.tabs')) return;
  if (ui.peek) { cover(); render(); }
  if (el.id !== 'tab-board') { ui.back = false; if (ui.pick && !wide.matches) { ui.pick = null; render(); } }
  placeDock();
});
/** Return to Play once a step that began there is finished. */
function goBack() {
  if (!ui.back) return;
  setTimeout(() => { if (ui.back && ui.mode === 'look' && activeTab() === 'tab-board') app.tab.show('#tab-play'); }, 450); // long enough to see the piece land
}

/* ---------- popups: board editor, new game, menu ---------- */
function popup(cls, view, on, opts = {}) {
  const pop = app.popup.create({ content: `<div class="popup pop ${cls}"><div class="scroll"><div class="s-in"></div></div></div>`, closeByBackdropClick: false, closeOnEscape: !opts.stay });
  const box = $('.s-in', pop.el), ctl = { el: box, close: () => pop.close(), draw: () => { box.innerHTML = view(); } };
  box.addEventListener('click', (e) => {
    const b = nearSpot(e) || e.target.closest('[data-s],[data-h],[data-e]');
    if (!b || b.disabled) return;
    if (b.dataset.s === 'x') return pop.close();
    if (b.dataset.s) on[b.dataset.s]?.(b.dataset.v, ctl);
    else if (b.dataset.h) on.hex?.(+b.dataset.h, ctl);
    else on.edge?.(+b.dataset.e, ctl);
  });
  pop.on('closed', () => { on.closed?.(); pop.destroy(); box.closest('.popup')?.remove(); });
  ctl.draw(); pop.open();
  return ctl;
}

function editBoard() {
  if (sim()) {
    if (!noPieces()) return;
    act({ t: 'board', ...R.randomBoard() });
    return toast('Island shuffled');
  }
  const d = { hexes: st.hexes.map((h) => ({ ...h })), ports: { ...st.ports } };
  let step = 'land', brush = 'wood', num = 6, port = 'any', corner = false;
  const have = (k, v) => d.hexes.filter((h) => h[k] === v).length;
  const usedPort = (k) => Object.values(d.ports).filter((x) => x === k).length;
  const view = () => {
    const is = R.boardIssues(d);
    const pal = {
      land: () => `<p>${is.blank ? `Pick a terrain, then tap its tiles. ${plural(is.blank, 'tile')} to go.` : 'All tiles are set. Continue with the numbers.'}</p><div class="pal">${Object.keys(R.TILE_COUNT).map((r) => `<button class="${r}" data-s="brush" data-v="${r}" aria-pressed="${brush === r}" aria-label="${R.RES_NAME[r]}">${ico(r)}${have('r', r)}/${R.TILE_COUNT[r]}</button>`).join('')}</div>`,
      num: () => `<p>${corner ? 'Tap the corner tile where token A lies. The rest is filled in counter-clockwise.' : is.noNum ? `Pick a number, then tap its tiles. ${plural(is.noNum, 'tile')} to go.` : 'All numbers are set.'}</p><div class="pal n" style="grid-template-columns:repeat(5,minmax(0,1fr))">${Object.keys(R.NUM_COUNT).map((n) => `<button class="${n === '6' || n === '8' ? 'red' : ''}" data-s="num" data-v="${n}" aria-pressed="${num === +n && !corner}"><b>${n}</b>${have('n', +n)}/${R.NUM_COUNT[n]}</button>`).join('')}</div><button class="btn ghost" data-s="corner" ${is.blank ? 'disabled' : ''}>${corner ? 'Cancel auto-fill' : 'Auto-fill in standard A to R order'}</button>`,
      port: () => `<p>Optional, for 2:1 and 3:1 trade rates. Pick a type, then tap the coast. Tap a ${words.port} to remove it.</p><div class="pal">${['any', ...R.RES].map((r) => `<button class="${r}" ${r === 'any' ? 'style="--c:#fff;--on:#0c2534"' : ''} data-s="port" data-v="${r}" aria-pressed="${port === r}" aria-label="${r === 'any' ? 'Any resource, 3 to 1' : R.RES_NAME[r]}">${r === 'any' ? '<b>3:1</b>' : ico(r)}${usedPort(r)}/${r === 'any' ? 4 : 1}</button>`).join('')}</div>`,
    }[step]();
    return `<div class="s-top"><h2>Set the island</h2><button class="x" data-s="x" aria-label="Close without saving">×</button></div>
      <div class="seg">${[['land', 'Terrain'], ['num', 'Numbers'], ['port', `${Port()}s`]].map(([k, l]) => `<button data-s="step" data-v="${k}" aria-pressed="${step === k}">${l}</button>`).join('')}</div>
      ${boardSVG({ ...d, robber: null }, { mode: step === 'port' ? 'port' : null })}${pal}
      ${step !== 'port' && is.ready ? `<button class="btn ghost" data-s="step" data-v="port">Add ${words.port}s</button>` : ''}<div class="two"><button class="btn ghost" data-s="shuffle">Random island</button>${step !== 'port' && !(is.ready) ? `<button class="btn gold" data-s="next" ${step === 'land' ? (is.blank ? 'disabled' : '') : (is.noNum ? 'disabled' : '')}>Next</button>` : `<button class="btn gold" data-s="ok" ${is.ready ? '' : 'disabled'}>Save island</button>`}</div>`;
  };
  const go = (f) => (v, c) => { f(v, c); c.draw(); };
  popup('sea', view, {
    step: go((v) => { step = v; corner = false; }), brush: go((v) => { brush = v; }), num: go((v) => { num = +v; corner = false; }), port: go((v) => { port = v; }),
    next: go(() => { step = step === 'land' ? 'num' : 'port'; }), corner: go(() => { corner = !corner; }),
    shuffle: go(() => { Object.assign(d, R.randomBoard()); }),
    hex: go((i) => {
      const h = d.hexes[i];
      if (step === 'land') { h.r = h.r === brush ? null : brush; if (h.r === 'desert' || !h.r) h.n = null; }
      if (step === 'num' && corner) { if (R.CORNERS.includes(i)) { d.hexes = R.fillNumbers(d.hexes, i); corner = false; } else toast('Tap one of the six outer corner tiles.'); }
      else if (step === 'num' && h.r !== 'desert') h.n = h.n === num ? null : num;
    }),
    edge: go((e) => { if (d.ports[e]) delete d.ports[e]; else d.ports[e] = port; }),
    ok: (_, c) => { c.close(); act({ t: 'board', hexes: d.hexes, ports: d.ports }); if (st.phase === 'setup') { ui.mode = 'settle'; render(); showBoard(); } },
  });
}

const tgl = (key, on, title, text, off, v = '') => `<button class="tgl" role="switch" aria-checked="${!!on}" data-s="${key}" data-v="${v}" ${off ? 'disabled' : ''}><span><b>${title}</b><small>${off || text}</small></span><i></i></button>`;
const toggle = (key, on, off) => tgl(key, on, 'Pass one phone around', 'Guides each turn and covers the screen between players.', off);
/** Helper or Simulation. `why` explains why Simulation cannot be picked right now. */
const playAs = (on, why) => `<div class="sec"><h3>Use the app as</h3><div class="chips">${chip('as', 'helper', 'Helper', !on)}<button class="chip" data-s="as" data-v="sim" aria-pressed="${!!on}" ${why ? 'disabled' : ''}>Simulation</button></div>
  <p class="fine">${on ? 'The app is the whole game. It shuffles, rolls and deals, and one phone goes round. Hands cannot be edited.' : 'You play with the real board and cards. The app keeps track.'}${why ? ` ${why}` : ''}</p></div>`;
const rulesLabel = (rules) => { const n = Object.keys(R.HOUSE).filter((k) => rules?.[k]).length; return `House rules: ${n ? `${n} on` : 'off'}`; };
/** House rule switches. `get` returns the current rules, `flip` changes one, `then` runs once the sheet is closed. */
function rulesSheet(get, flip, count, then, playing) {
  sheet(() => `${top('House rules')}<p class="fine">Agree on these before you start. ${playing ? 'A change counts from now on, and earlier rolls stay as they were.' : 'You can change them later in the menu.'}</p>
    ${Object.entries(R.HOUSE).map(([k, [name, text]]) => tgl('flip', get()?.[k], name, text(count), '', k)).join('')}
    <button class="btn wide" data-s="x">Done</button>`, { flip, closed: then });
}

/** Home screen steps for this phone's system, or both if unknown. Empty once installed. */
function installSteps() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const list = (name, steps) => `<div><b>${name}</b><ol>${steps.map((x) => `<li>${x}</li>`).join('')}</ol></div>`;
  return `<div class="inst"><h3>Add the app to your home screen</h3>
    ${android ? '' : list('iPhone (Safari)', ['Tap Share. If you do not see it, tap the three dots first.', 'Tap Add to Home Screen.', 'Tap Add.'])}
    ${ios ? '' : list('Android (Chrome)', ['Tap the three dots.', 'Tap Add to Home screen.', 'Tap Install.'])}
    <p>${embedded ? 'This online preview cannot be installed. Use the hosted app.' : 'Do this first. The installed app may not show games from the browser.'}</p></div>`;
}

const SKIP = 'catan-companion:skip-intro';
const skipIntro = { get(s) { try { return localStorage.getItem(SKIP + (s ? '-sim' : '')) === '1'; } catch { return false; } }, set(v, s) { try { localStorage.setItem(SKIP + (s ? '-sim' : ''), v ? '1' : '0'); } catch { /* optional */ } } };
/** What new players need to know. With `start` it comes before a new game, without it it is the help page. */
function intro(pass, many, start, asSim) {
  let skip = skipIntro.get(asSim), more = !start;
  const key = asSim ? [1, 3, 4] : pass ? [0, 2, 4] : [0, 1, 2]; // what matters most comes first, the rest on request
  const points = asSim ? [
    ['hexes', 'You do not need the box', 'The app shuffles the island, rolls the dice and deals the cards.'],
    ['settle', 'Place your starting pieces in turn', 'The board shows who is next. The second settlement pays your starting cards.'],
    ['trade', 'Follow the steps of your turn', 'Roll, trade, build, then play a card if you hold one. You can go back to trading until you end your turn.'],
    ['undo', 'Some things are final', 'Dice rolls, drawn cards and thefts cannot be undone. Builds and trades can, until you end your turn.'],
    ['robber', 'Hand the phone over at the cover screen', 'End your turn first, then pass it on. If the phone locks mid-turn, it reopens on your cards.'],
    ['dev', 'Games live on this phone only', 'Clearing browser data deletes them. Copy a backup from the menu.'],
  ] : [
    ['hexes', 'Copy your real board first', 'Set the tiles, then place the starting pieces. The settlement you place last pays your starting cards.'],
    ['dice', 'Enter every roll at the table', 'Tap the number, whoever rolled it. The app adds the cards, so do not add them by hand as well.'],
    ['trade', 'Enter trades, builds and thefts too', 'The app only knows what you tap. One missed trade makes the hand wrong.'],
    ['undo', 'Fix mistakes straight away', pass ? `Undo removes the latest entry, and only within your own turn. ${view.steppers ? 'Use + and −' : 'Tap a card'} to correct a hand.` : `Undo removes the latest entry first. ${view.steppers ? 'Use + and −' : 'Tap a card'} to correct a hand.`],
    pass ? ['robber', 'Hand the phone over at the cover screen', 'End your turn first, then pass it on. If the phone locks mid-turn, it reopens on your cards.']
      : ['robber', many ? 'Hands are open to anyone with the phone' : 'Keep your screen to yourself', `${many ? 'Tapping a name shows that player\'s resources.' : 'Your resources are always visible.'} Development cards stay face down until you tap Show.`],
    ['dev', 'Games live on this phone only', 'Other phones do not see them, and clearing browser data deletes them. Copy a backup from the menu.'],
  ];
  sheet(() => `${top(start ? 'Before you play' : 'How it works', Boolean(start))}
    ${more ? installSteps() : ''}
    <ul class="tips">${(more ? points : key.map((i) => points[i])).map(([i, h, x]) => `<li>${ico(i)}<div><b>${h}</b><p>${x}</p></div></li>`).join('')}</ul>
    ${more ? '<p class="fine">Made for the base game with up to four players, without expansions.</p>' : `<button class="btn ghost wide" data-s="more">${installSteps() ? 'Home screen steps and 3 more tips' : '3 more tips'}</button>`}
    ${start ? `<button class="tgl" role="switch" aria-checked="${skip}" data-s="skip"><span><b>Do not show this again</b><small>You can still open it from the menu.</small></span><i></i></button>
    <div class="two tips-go"><button class="btn ghost" data-s="x">Back</button><button class="btn" data-s="ok">Start game</button></div>` : ''}`,
  { more: () => { more = true; }, skip: () => { skip = !skip; }, ok: (_, c) => { skipIntro.set(skip, asSim); c.close(); start(); } }, Boolean(start));
}

function newGame(first) {
  const people = [{ name: 'Me', color: 'red' }];
  let target = 10, pass = false, asSim = false, more = false;
  const rules = {};
  const free = () => Object.keys(COLORS).filter((c) => !people.some((p) => p.color === c));
  const read = (c) => c.el.querySelectorAll('input[data-i]').forEach((x) => { people[x.dataset.i].name = x.value; });
  const go = (f) => (v, c) => { read(c); f(v, c); c.draw(); };
  popup('', () => `${first ? '<p class="mark">cat&amp;</p>' : ''}<div class="s-top"><h2>New game</h2>${first ? '' : '<button class="x" data-s="x" aria-label="Close">×</button>'}</div>
    <p>Add everyone in turn order, or track only yourself.</p>
    <div class="rows">${people.map((p, i) => `<div class="prow"><button class="sw" data-s="color" data-v="${i}" aria-label="Change colour, now ${p.color}">${dot(p)}</button><input data-i="${i}" id="pl-${i}" value="${esc(p.name)}" maxlength="16" aria-label="Player ${i + 1} name" autocomplete="off">${i ? `<button class="x" data-s="drop" data-v="${i}" aria-label="Remove player">×</button>` : '<span></span>'}</div>`).join('')}</div>
    ${people.length < 4 ? '<button class="btn ghost" data-s="add">Add player</button>' : ''}
    ${playAs(asSim, people.length < 2 ? 'Simulation needs at least two players.' : '')}
    ${people.length > 1 && !asSim ? toggle('pass', pass) : ''}
    ${!more ? `<button class="btn ghost" data-s="more">${target} points to win, h${rulesLabel(rules).slice(1)}</button>` : `<div class="s-top"><h3>Points to win</h3><div class="chips"><button class="btn ghost" data-s="t" data-v="-1" aria-label="One less">−</button><strong style="align-self:center;min-width:24px;text-align:center">${target}</strong><button class="btn ghost" data-s="t" data-v="1" aria-label="One more">+</button></div></div>
    <button class="btn ghost" data-s="rules">${rulesLabel(rules)}</button>`}
    <button class="btn wide" data-s="ok">Create game</button>${first ? '<button class="btn ghost wide" data-s="restore">Restore a backup</button>' : ''}`, {
    color: go((i) => { const k = Object.keys(COLORS), at = k.indexOf(people[i].color); people[i].color = [...k.slice(at + 1), ...k.slice(0, at)].find((x) => free().includes(x)); }),
    add: go(() => { people.push({ name: `Player ${people.length + 1}`, color: free()[0] }); }),
    drop: go((i) => { people.splice(+i, 1); if (people.length < 2) asSim = false; }),
    as: go((v) => { asSim = v === 'sim'; }),
    pass: go(() => { pass = !pass; }),
    more: go(() => { more = true; }),
    rules: (_, c) => { read(c); rulesSheet(() => rules, (k) => { rules[k] = !rules[k]; }, people.length, () => { if (c.el.isConnected) { read(c); c.draw(); } }); },
    t: go((v) => { target = Math.min(20, Math.max(3, target + +v)); }),
    restore: (_, c) => restoreSheet(() => c.close()),
    ok: (_, c) => {
      read(c);
      const many = people.length > 1;
      let made = false;
      const create = () => {
      if (made) return;
      made = true;
      const now = Date.now();
      const g = { v: 1, id: `g${now.toString(36)}`, name: new Date(now).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' game', created: now, updated: now, target, pass: (pass || asSim) && people.length > 1, sim: asSim, flow: null, rules: { ...rules }, players: people.map((p, id) => ({ id, name: p.name.trim() || `Player ${id + 1}`, color: p.color })), events: [] };
      games.push(g); ui.p = 0; ui.mode = 'look'; load(g); c.close(); render(); app.tab.show('#tab-play'); save();
      };
      if (skipIntro.get(asSim)) create(); else intro(pass && many, many, create, asSim);
    },
  }, { stay: first });
}

const embedded = window.top !== window;
function restoreSheet(then) {
  let bad = '';
  const c = sheet(() => `${top('Restore a backup')}<label class="fld">Paste the backup text<textarea id="bk" rows="5"></textarea></label>${bad ? `<p class="bad">${bad}</p>` : ''}<button class="btn wide" data-s="ok">Restore games</button>`, {
    ok: async () => {
      try {
        const list = JSON.parse($('#bk').value).games;
        if (!Array.isArray(list) || !list.length) throw 0;
        for (const g of list) { if (!g.id || !Array.isArray(g.events) || !g.players?.length) throw 0; R.replay(g); }
        for (const g of list) { await db.put(g); games = games.filter((x) => x.id !== g.id).concat(g); }
        c.close(); load(list[0]); render(); if (passing()) resume(); toast(`${plural(list.length, 'game')} restored`); then?.();
      } catch { bad = 'That is not a complete cat&amp; backup. Copy the whole text and try again.'; }
    },
  });
}
function menu() {
  const backup = () => JSON.stringify({ app: 'cat&', v: 1, games });
  let tab = 'games';
  const page = {
    games: () => `<div>${[...games].sort((a, b) => b.updated - a.updated).map((g) => `<div class="game"><button data-s="open" data-v="${g.id}"><b>${esc(g.name)}${g.id === G.id ? ' (open)' : ''}</b><small>${g.players.map((p) => esc(p.name)).join(', ')}, ${plural(g.events.filter((e) => e.t === 'roll').length, 'roll')}</small></button><button class="x" data-s="del" data-v="${g.id}" aria-label="Delete ${esc(g.name)}">×</button></div>`).join('')}</div>
    <button class="btn wide" data-s="new">New game</button><div class="two"><button class="btn ghost" data-s="rename">Rename this game</button><button class="btn ghost" data-s="help">How it works</button></div>`,
    play: () => `<div class="sec">${playAs(sim(), G.players.length < 2 ? 'Simulation needs at least two players.' : !sim() && st.phase === 'setup' && !noPieces() ? 'To switch to Simulation, undo the pieces on the board first.' : '')}
      ${toggle('pass', G.pass, G.players.length < 2 ? 'Needs at least two players in the game.' : sim() ? 'Always on in a simulation.' : '')}
      <button class="btn ghost" data-s="rules">${rulesLabel(st.rules)}</button></div>`,
    view: () => `<p class="fine">For this device only. Changes show straight away.</p>${tgl('motion', !fx.calm(), 'Animations', motionText())}${Object.entries(VIEWS).map(([k, [name, text]]) => tgl('view', view[k], name, text, '', k)).join('')}
      ${tgl('names', words.on, 'New resource names', 'Wood, Wheat and Ports, as in the 2025 edition, in place of Lumber, Grain and Harbours.')}`,
    backup: () => `<div class="sec"><p class="fine">${{ indexeddb: 'Saved on this phone only (IndexedDB).', localstorage: 'Saved on this phone only (local storage).', memory: 'This browser blocks storage, so games vanish when you close the app.' }[db.kind]} Clearing browser data deletes it.</p>
      <div class="two"><button class="btn ghost" data-s="copy">Copy backup</button><button class="btn ghost" data-s="restore">Restore</button></div>${embedded ? '' : '<button class="btn ghost" data-s="file">Download backup file</button>'}</div>
      ${installSteps()}
      <p class="mark">cat&amp;</p><p class="fine">Build c58f223a9517. Unofficial helper for the board game Catan.</p>`,
  };
  popup('', () => `<div class="s-top"><h2>Menu</h2><button class="x" data-s="x" aria-label="Close">×</button></div>
    <div class="chips tabs4">${[['games', 'Games'], ['play', 'Rules'], ['view', 'View'], ['backup', 'Backup']].map(([k, n]) => chip('tab', k, n, tab === k)).join('')}</div>
    ${page[tab]()}`, {
    tab: (v, c) => { tab = v; c.draw(); },
    motion: (_, c) => { view.motion = fx.calm(); fx.motion(view.motion); try { localStorage.setItem(VIEW, JSON.stringify(view)); } catch { /* this visit only */ } c.draw(); },
    view: (k, c) => { view[k] = !view[k]; try { localStorage.setItem(VIEW, JSON.stringify(view)); } catch { /* this visit only */ } render(); c.draw(); },
    open: (id, c) => { const g = games.find((x) => x.id === id); ui.p = 0; ui.mode = 'look'; load(g); render(); if (passing()) resume(); else hideCover(); c.close(); },
    closed: () => { if (passing() && ui.holder == null && G.flow) resume(); },
    help: () => intro(G.pass && G.players.length > 1, G.players.length > 1, null, sim()),
    pass: (_, c) => { setPass(!G.pass); c.draw(); },
    as: (v, c) => { G.sim = v === 'sim'; if (G.sim && !G.pass) setPass(true); ui.mode = 'look'; ui.pick = null; save(); render(); c.draw(); },
    rules: (_, c) => rulesSheet(() => st.rules, (k) => act({ t: 'rules', k, v: !st.rules[k] }), G.players.length, () => { if (c.el.isConnected) c.draw(); }, true),
    names: (_, c) => { setNames(!words.on); try { localStorage.setItem(NAMES, words.on ? '1' : '0'); } catch { /* this visit only */ } ({ st, log } = R.replay(G)); render(); c.draw(); },
    new: (_, c) => { c.close(); setTimeout(() => newGame(false), 400); },
    rename: (_, c) => app.dialog.prompt('Name for this game', 'Rename', (v) => { if (v.trim()) { G.name = v.trim().slice(0, 40); save(); render(); c.draw(); } }, null, G.name),
    del: (id, c) => { const g = games.find((x) => x.id === id); app.dialog.confirm(`${esc(g.name)} and its log will be gone for good.`, 'Delete game?', async () => {
      await db.del(id); games = games.filter((x) => x.id !== id);
      if (id !== G.id) return c.draw();
      if (games.length) { ui.p = 0; load([...games].sort((a, b) => b.updated - a.updated)[0]); render(); c.draw(); } else { c.close(); setTimeout(() => newGame(true), 400); }
    }); },
    copy: async () => { try { await navigator.clipboard.writeText(backup()); toast('Backup copied. Paste it into a note.'); } catch { sheet(() => `${top('Copy this text')}<textarea rows="8" readonly>${esc(backup())}</textarea>`, {}); } },
    file: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([backup()], { type: 'application/json' })); a.download = 'cat-and-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); },
    restore: (_, c) => restoreSheet(() => c.close()),
  });
}

document.addEventListener('visibilitychange', () => { if (document.hidden && ui.peek) { cover(); render(); } });

/* ---------- events ---------- */
const on = {
  menu, undo, trade: tradeSheet, edit: editBoard, award: awardSheet,
  peek, place: placePick, endturn: endTurn,
  step: (v) => { G.flow.step = v; cover(); save(); render(); },
  dock: (v) => { ui.dock = v; cover(); render(); },
  fixhand: handSheet,
  cardback: () => { ui.preCard = false; cover(); render(); },
  cardfirst: () => { if (view.compact) { ui.preCard = true; if (!ui.peek) peek(); return; } if (!ui.peek) peek(); $('#cards')?.scrollIntoView({ block: 'start' }); },
  unpick: () => { ui.pick = null; render(); },
  who: (v) => { if (simSetup()) return; ui.p = +v; ui.pick = null; cover(); if (ui.mode !== 'robber' && st.phase === 'play') ui.mode = 'look'; render(); },
  tab: (v) => { ui.mode = 'look'; render(); app.tab.show(`#tab-${v}`); },
  adj: (r, b) => act({ t: 'adj', p: ui.p, d: { [r]: +b.dataset.n } }),
  roll: (v) => roll(+v),
  random: async () => {
    if (ui.rolling) return;
    const [a, b] = [0, 0].map(() => 1 + Math.floor(Math.random() * 6));
    ui.rolling = true;
    try { await fx.dice(a, b); } finally { ui.rolling = false; }
    roll(a + b);
  },
  mode: (v) => (simSetup() ? showBoard() : v === 'robber' ? askRobber(passing() ? active().id : null) : setMode(v)),
  robber: () => askRobber(ui.p),
  buydev: buyDev,
  playdev: (k) => playDev(k),
  filter: (v) => { ui.filter = v; render(); },
  start: () => {
    const short = st.players.filter((p) => R.buildings(st, p.id).length < 2);
    const go = () => { act({ t: 'start' }); if (G.pass) { G.flow = newFlow(); save(); app.tab.show('#tab-play'); resume(); } };
    if (!short.length) return go();
    app.dialog.confirm(`${short.map((p) => esc(p.name)).join(', ')} ${short.length > 1 ? 'have' : 'has'} fewer than two settlements. After starting, new pieces cost cards.`, 'Start anyway?', go);
  },
};
$('.view-main').addEventListener('click', (e) => {
  if (!G) return;
  const s = nearSpot(e) || e.target.closest('.spot,.hx');
  if (s) { const k = ['v', 'e', 'h'].find((x) => s.dataset[x] != null); return tapBoard(k, +s.dataset[k]); }
  const b = e.target.closest('[data-a]');
  if (b && !b.disabled) on[b.dataset.a]?.(b.dataset.v, b);
});

await db.open();
games = await db.all().catch(() => []);
const recent = games.find((g) => g.id === lastGame.get()) || [...games].sort((a, b) => b.updated - a.updated)[0];
if (recent) { load(recent); render(); if (passing()) resume(); } else newGame(true);
