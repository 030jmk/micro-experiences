// Pure game logic: board geometry, event replay, scoring. No DOM, no storage.
// A game is a list of events. State is always rebuilt by replaying them, so undo = drop the last event.

export const RES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
export const RES_NAME = { wood: 'Lumber', brick: 'Brick', sheep: 'Wool', wheat: 'Grain', ore: 'Ore', desert: 'Desert' };
export const TILE_COUNT = { wood: 4, brick: 3, sheep: 4, wheat: 4, ore: 3, desert: 1 };
export const NUM_COUNT = { 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 8: 2, 9: 2, 10: 2, 11: 2, 12: 1 };
export const COST = {
  road: { wood: 1, brick: 1 },
  settle: { wood: 1, brick: 1, sheep: 1, wheat: 1 },
  city: { wheat: 2, ore: 3 },
  dev: { sheep: 1, wheat: 1, ore: 1 },
};
export const DEV = { knight: 'Knight', vp: 'Victory point', roads: 'Road building', plenty: 'Year of plenty', mono: 'Monopoly', unknown: 'Face-down card' };
export const DECK = { knight: 14, vp: 5, roads: 2, plenty: 2, mono: 2 }; // 25 cards
/** Cards still in the draw pile, as far as they are known. */
export const deck = (st) => Object.fromEntries(Object.entries(DECK).map(([k, n]) => [k, Math.max(0, n - (st.used[k] || 0) - st.players.reduce((a, p) => a + p.dev.filter((d) => d.k === k).length, 0))]));
export const deckSize = (st) => Math.max(0, 25 - st.bought);
export const bank = (st, r) => 19 - st.players.reduce((a, p) => a + p.hand[r], 0);
export const LIMIT = { road: 15, settle: 5, city: 4 };
export const pips = (n) => (n ? 6 - Math.abs(7 - n) : 0);

/* ---------- geometry (pointy-top hexes, radius 2, unit side length) ---------- */
const S3 = Math.sqrt(3);
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]; // counter-clockwise on screen
export const HEX = [];
for (let r = -2; r <= 2; r++) for (let q = -2; q <= 2; q++) if (Math.abs(q + r) <= 2) HEX.push({ q, r, x: S3 * (q + r / 2), y: 1.5 * r, v: [] });
const hexAt = (q, r) => HEX.findIndex((h) => h.q === q && h.r === r);
export const VERT = [];
export const EDGE = [];
{
  const vk = new Map(), ek = new Map();
  HEX.forEach((h, hi) => {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 90);
      const x = h.x + Math.cos(a), y = h.y + Math.sin(a);
      const k = `${Math.round(x * 50)},${Math.round(y * 50)}`;
      if (!vk.has(k)) { vk.set(k, VERT.length); VERT.push({ x, y, h: [], e: [] }); }
      const v = vk.get(k);
      VERT[v].h.push(hi);
      h.v.push(v);
    }
    for (let i = 0; i < 6; i++) {
      const a = h.v[i], b = h.v[(i + 1) % 6], k = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!ek.has(k)) {
        ek.set(k, EDGE.length);
        EDGE.push({ a, b, h: [], x: (VERT[a].x + VERT[b].x) / 2, y: (VERT[a].y + VERT[b].y) / 2 });
        VERT[a].e.push(EDGE.length - 1);
        VERT[b].e.push(EDGE.length - 1);
      }
      EDGE[ek.get(k)].h.push(hi);
    }
  });
}
export const COAST = EDGE.map((e, i) => i).filter((i) => EDGE[i].h.length === 1)
  .sort((a, b) => Math.atan2(EDGE[a].y, EDGE[a].x) - Math.atan2(EDGE[b].y, EDGE[b].x));
export const CORNERS = DIRS.map(([q, r]) => hexAt(q * 2, r * 2));
const neighbours = (v) => VERT[v].e.map((e) => (EDGE[e].a === v ? EDGE[e].b : EDGE[e].a));

/* ---------- board helpers ---------- */
export const emptyBoard = () => ({ hexes: HEX.map(() => ({ r: null, n: null })), ports: {} });

export function spiral(corner) {
  const d = CORNERS.indexOf(corner), out = [];
  for (const k of [2, 1]) {
    let [q, r] = [DIRS[d][0] * k, DIRS[d][1] * k];
    for (let side = 0; side < 6; side++) for (let s = 0; s < k; s++) {
      out.push(hexAt(q, r));
      const m = DIRS[(d + 2 + side) % 6];
      q += m[0]; r += m[1];
    }
  }
  return [...out, hexAt(0, 0)];
}
const LETTERS = [5, 2, 6, 3, 8, 10, 9, 12, 11, 4, 8, 10, 9, 4, 5, 6, 3, 11]; // tokens A to R
export function fillNumbers(hexes, corner) {
  const out = hexes.map((h) => ({ ...h, n: null }));
  let i = 0;
  for (const h of spiral(corner)) if (out[h].r !== 'desert') out[h].n = LETTERS[i++] ?? null;
  return out;
}
const shuffle = (a, rnd) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export function randomBoard(rnd = Math.random) {
  const tiles = shuffle(Object.entries(TILE_COUNT).flatMap(([r, n]) => Array(n).fill(r)), rnd);
  const kinds = shuffle([...RES, 'any', 'any', 'any', 'any'], rnd);
  const ports = {};
  [0, 3, 6, 10, 13, 16, 20, 23, 26].forEach((c, i) => { ports[COAST[c]] = kinds[i]; });
  return { hexes: fillNumbers(tiles.map((r) => ({ r, n: null })), CORNERS[Math.floor(rnd() * 6)]), ports };
}
export function boardIssues({ hexes }) {
  const blank = hexes.filter((h) => !h.r).length;
  const noNum = hexes.filter((h) => h.r && h.r !== 'desert' && !h.n).length;
  return { blank, noNum, ready: !blank && !noNum };
}

/* ---------- small bags of resources ---------- */
export const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
export const canPay = (hand, cost) => RES.every((r) => hand[r] >= (cost[r] || 0));
export const missing = (hand, cost) => Object.fromEntries(RES.map((r) => [r, Math.max(0, (cost[r] || 0) - hand[r])]).filter((x) => x[1]));
const neg = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, -v]));

/* ---------- queries on state ---------- */
export const player = (st, p) => st.players.find((x) => x.id === p);
export const buildings = (st, p) => Object.entries(st.b).filter(([, b]) => b.p === p).map(([v, b]) => ({ v: +v, ...b }));
export const roadCount = (st, p) => Object.values(st.roads).filter((x) => x === p).length;
export const legalSettle = (st) => VERT.map((_, i) => i).filter((v) => !st.b[v] && neighbours(v).every((n) => !st.b[n]));

/* ---------- house rules: all off unless a game switches them on ---------- */
export const HOUSE = {
  grace: ['Calm start', (n) => `A 7 does nothing in the first ${2 * (n > 1 ? n : 4)} rolls, about two rounds.`],
  shield: ['Protect low scorers', () => 'The robber cannot move next to a player with 2 points or fewer.'],
  edge: ['2 and 12 pay double', () => 'Every place on a 2 or 12 collects twice as many cards.'],
};
export const graceRolls = (st) => (st.rules.grace ? 2 * (st.players.length > 1 ? st.players.length : 4) : 0);
/** True if the next roll would be a 7 without any effect. */
export const calm = (st) => st.rolls.length < graceRolls(st);
export const pay = (st, n) => (st.rules.edge && (n === 2 || n === 12) ? 2 : 1);

/** Whose turn it is to place a starting piece: once round, then back again. Null when all are placed. */
export function setupTurn(st) {
  const n = st.players.length, homes = Object.keys(st.b).length, roads = Object.keys(st.roads).length;
  const order = [...st.players, ...[...st.players].reverse()].map((p) => p.id);
  if (roads < homes) return { p: order[homes - 1], mode: 'road' };
  return homes < 2 * n ? { p: order[homes], mode: 'settle' } : null;
}
/** Free corners that touch one of the player's roads. */
export const linkedSettle = (st, p) => legalSettle(st).filter((v) => VERT[v].e.some((e) => st.roads[e] === p));

export function income(st, p, n, ignoreRobber = false) {
  const out = {};
  for (const { v, t } of buildings(st, p)) for (const h of VERT[v].h) {
    const x = st.hexes[h];
    if (x.n === n && x.r && x.r !== 'desert' && (ignoreRobber || h !== st.robber)) out[x.r] = (out[x.r] || 0) + (t === 'c' ? 2 : 1) * pay(st, n);
  }
  return out;
}
export function rate(st, p, res) {
  let best = 4;
  for (const [e, kind] of Object.entries(st.ports)) {
    if (![EDGE[e].a, EDGE[e].b].some((v) => st.b[v]?.p === p)) continue;
    if (kind === res) best = 2; else if (kind === 'any') best = Math.min(best, 3);
  }
  return best;
}
export function roadLength(st, p) {
  const mine = new Set(Object.keys(st.roads).filter((e) => st.roads[e] === p).map(Number));
  const used = new Set();
  const walk = (v, first) => {
    if (!first && st.b[v] && st.b[v].p !== p) return 0; // an opponent's building cuts the road
    let best = 0;
    for (const e of VERT[v].e) if (mine.has(e) && !used.has(e)) {
      used.add(e);
      best = Math.max(best, 1 + walk(EDGE[e].a === v ? EDGE[e].b : EDGE[e].a, false));
      used.delete(e);
    }
    return best;
  };
  let best = 0;
  for (const e of mine) best = Math.max(best, walk(EDGE[e].a, true), walk(EDGE[e].b, true));
  return best;
}
export function points(st, p) {
  const b = buildings(st, p), pl = player(st, p);
  const parts = {
    settle: b.filter((x) => x.t === 's').length,
    city: b.filter((x) => x.t === 'c').length * 2,
    vp: pl.dev.filter((d) => d.k === 'vp').length,
    road: st.award.road === p ? 2 : 0,
    army: st.award.army === p ? 2 : 0,
  };
  return { ...parts, total: sum(parts) };
}

/* ---------- replay ---------- */
function initial(setup) {
  return {
    players: setup.players.map((p) => ({ ...p, hand: Object.fromEntries(RES.map((r) => [r, 0])), dev: [], knights: 0, free: 0, last: null })),
    rules: { ...setup.rules }, used: {}, bought: 0, ...emptyBoard(), robber: null, b: {}, roads: {}, phase: 'setup', rolls: [],
    award: { road: null, army: null }, mode: { road: 'auto', army: 'auto' },
    gained: Object.fromEntries(setup.players.map((p) => [p.id, Object.fromEntries(RES.map((r) => [r, 0]))])),
    blocked: Object.fromEntries(setup.players.map((p) => [p.id, 0])),
  };
}
export const roller = (st, turn = st.rolls.length) => (turn ? st.players[(turn - 1) % st.players.length] : null);

function settleAward(st, key, value, min) {
  if (st.mode[key] !== 'auto') { st.award[key] = st.mode[key] === 'none' ? null : st.mode[key]; return; }
  const vals = st.players.map((p) => [p.id, value(p.id)]);
  const top = Math.max(...vals.map((v) => v[1]));
  if (top < min) { st.award[key] = null; return; }
  const holder = vals.find((v) => v[0] === st.award[key]);
  if (holder && holder[1] === top) return; // a tie keeps the card where it is
  const lead = vals.filter((v) => v[1] === top);
  st.award[key] = lead.length === 1 ? lead[0][0] : null;
}

/** Applies one event to `st` in place and returns its log line: { text, delta: [[player, {res: n}]] } */
function apply(st, ev) {
  const me = ev.p != null ? player(st, ev.p) : null;
  const delta = [];
  const give = (p, bag) => {
    const h = player(st, p).hand, real = {};
    for (const [r, n] of Object.entries(bag)) { const was = h[r]; h[r] = Math.max(0, was + n); if (h[r] !== was) real[r] = h[r] - was; }
    if (Object.keys(real).length) delta.push([p, real]);
  };
  const dropCard = (k) => {
    st.used[k] = (st.used[k] || 0) + 1;
    let i = me.dev.findIndex((d) => d.k === k);
    if (i < 0) i = me.dev.findIndex((d) => d.k === 'unknown');
    if (i >= 0) me.dev.splice(i, 1);
  };
  let text = '';
  switch (ev.t) {
    case 'board':
      st.hexes = ev.hexes; st.ports = ev.ports;
      if (st.phase === 'setup' || st.robber == null) { const d = ev.hexes.findIndex((h) => h.r === 'desert'); st.robber = d < 0 ? null : d; }
      text = st.phase === 'setup' ? 'Board set' : 'Board corrected';
      break;
    case 'settle':
      st.b[ev.v] = { p: ev.p, t: 's' }; me.last = ev.v;
      if (st.phase === 'play') give(ev.p, neg(COST.settle));
      text = 'built a settlement';
      break;
    case 'city':
      st.b[ev.v] = { p: ev.p, t: 'c' };
      if (st.phase === 'play') give(ev.p, neg(COST.city));
      text = 'upgraded to a city';
      break;
    case 'road':
      st.roads[ev.e] = ev.p;
      if (st.phase === 'play') { if (me.free > 0) { me.free--; text = 'built a free road'; } else give(ev.p, neg(COST.road)); }
      text ||= 'built a road';
      break;
    case 'start':
      st.phase = 'play';
      for (const p of st.players) if (p.last != null) {
        const bag = {};
        for (const h of VERT[p.last].h) { const r = st.hexes[h].r; if (r && r !== 'desert') bag[r] = (bag[r] || 0) + 1; }
        give(p.id, bag);
      }
      text = 'Game started, starting cards dealt';
      break;
    case 'roll': {
      st.rolls.push(ev.n);
      const who = roller(st);
      text = `${st.players.length > 1 ? who.name + ' rolled' : 'Rolled'} ${ev.n}`;
      if (ev.n === 7) { text += st.rolls.length <= graceRolls(st) ? ', calm start, nothing happens' : ', robber moves'; break; }
      const want = st.players.map((p) => [p.id, income(st, p.id, ev.n)]);
      for (const p of st.players) st.blocked[p.id] += sum(income(st, p.id, ev.n, true)) - sum(income(st, p.id, ev.n));
      const short = [];
      for (const r of RES) {
        const takers = want.filter((w) => w[1][r]);
        const need = takers.reduce((a, w) => a + w[1][r], 0);
        const bank = 19 - st.players.reduce((a, p) => a + p.hand[r], 0);
        if (need > bank) { // official rule: nobody is paid, unless only one player is owed
          short.push(RES_NAME[r].toLowerCase());
          for (const w of takers) { if (takers.length === 1 && bank > 0) w[1][r] = bank; else delete w[1][r]; }
        }
      }
      for (const [p, bag] of want) { give(p, bag); for (const r in bag) st.gained[p][r] += bag[r]; }
      if (short.length) text += `, bank ran out of ${short.join(' and ')}`;
      break;
    }
    case 'robber': st.robber = ev.h; text = `Robber moved to ${st.hexes[ev.h].r ? RES_NAME[st.hexes[ev.h].r].toLowerCase() : 'a tile'}${st.hexes[ev.h].n ? ' ' + st.hexes[ev.h].n : ''}`; break;
    case 'steal': {
      const a = ev.to != null ? player(st, ev.to) : null, b = ev.from != null ? player(st, ev.from) : null;
      if (b) give(b.id, { [ev.r]: -1 });
      if (a) give(a.id, { [ev.r]: 1 });
      text = `${a ? a.name : 'Someone'} stole a card from ${b ? b.name : 'someone'}`;
      break;
    }
    case 'discard': give(ev.p, neg(ev.lose)); text = `discarded ${sum(ev.lose)}`; break;
    case 'trade':
      give(ev.p, neg(ev.give)); give(ev.p, ev.get);
      if (ev.w !== 'bank' && ev.w !== 'other') { give(ev.w, neg(ev.get)); give(ev.w, ev.give); }
      text = `traded with ${ev.w === 'bank' ? 'the bank' : ev.w === 'other' ? 'another player' : player(st, ev.w).name}`;
      break;
    case 'dev': st.bought++; me.dev.push({ k: ev.k, turn: st.rolls.length }); give(ev.p, neg(COST.dev)); text = 'bought a development card'; break;
    case 'knight': dropCard('knight'); me.knights++; text = 'played a knight'; break;
    case 'roads': dropCard('roads'); me.free += 2; text = 'played road building'; break;
    case 'plenty': dropCard('plenty'); give(ev.p, ev.get); text = 'played year of plenty'; break;
    case 'mono': {
      dropCard('mono');
      let n = ev.extra || 0;
      for (const o of st.players) if (o !== me) { n += o.hand[ev.r]; give(o.id, { [ev.r]: -o.hand[ev.r] }); }
      give(ev.p, { [ev.r]: n });
      text = `played monopoly on ${RES_NAME[ev.r].toLowerCase()}`;
      break;
    }
    case 'rules': st.rules[ev.k] = ev.v; text = `House rule ${ev.v ? 'on' : 'off'}: ${HOUSE[ev.k][0].toLowerCase()}`; break;
    case 'adj': give(ev.p, ev.d); text = 'hand corrected'; break;
    case 'award': st.mode[ev.a] = ev.v; text = `${ev.a === 'road' ? 'Longest road' : 'Largest army'} set to ${ev.v === 'auto' ? 'automatic' : ev.v === 'none' ? 'nobody here' : player(st, ev.v).name}`; break;
  }
  settleAward(st, 'road', (p) => roadLength(st, p), 5);
  settleAward(st, 'army', (p) => player(st, p).knights, 3);
  if (me && ev.t !== 'award') text = `${me.name} ${ev.t === 'adj' ? 'corrected their hand' : text}`;
  return { text, delta };
}

export function replay(game) {
  const st = initial(game), log = [];
  for (const ev of game.events) {
    const before = { ...st.award };
    const line = apply(st, ev);
    const awards = ['road', 'army'].filter((k) => st.award[k] !== before[k] && st.award[k] != null)
      .map((k) => `${player(st, st.award[k]).name} takes ${k === 'road' ? 'longest road' : 'largest army'}`);
    log.push({ ...line, awards, ts: ev.ts, t: ev.t, p: ev.p, n: ev.n, turn: ev.turn ?? st.rolls.length });
  }
  return { st, log };
}
