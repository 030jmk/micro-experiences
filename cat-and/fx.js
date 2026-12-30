// Everything that moves for fun: rolling dice, dealt cards, the winner screen. No game logic.
const system = matchMedia('(prefers-reduced-motion: reduce)');
let choice = null; // true or false once the player has picked, null follows the phone's Reduce Motion setting
export const reduced = () => system.matches;
export const calm = () => (choice == null ? system.matches : !choice);
/** Sets the player's choice. The class switches the style sheet's own animations off as well. */
export function motion(on) { choice = on ?? null; document.documentElement.classList.toggle('calm', calm()); }
system.addEventListener('change', () => motion(choice));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ico = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;

/* ---------- dice ----------
   Each face is placed on its own, with one complete transform per frame. Nested 3D (transform-style: preserve-3d)
   would be shorter, but Safari can flatten it, and then the dice look like thin cards or disappear. */
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const TURN = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] }; // rotation that brings a face to the front
const FACE = { 1: ['', [0, 0, 1]], 2: ['rotateX(90deg)', [0, -1, 0]], 3: ['rotateY(90deg)', [1, 0, 0]], 4: ['rotateY(-90deg)', [-1, 0, 0]], 5: ['rotateX(-90deg)', [0, 1, 0]], 6: ['rotateY(180deg)', [0, 0, -1]] };
const HALF = 41, EYE = 700, TILT = [-16, -18]; // half a die, viewing distance, resting angle
const rad = (d) => (d * Math.PI) / 180;
const rx = ([x, y, z], d) => [x, y * Math.cos(rad(d)) - z * Math.sin(rad(d)), y * Math.sin(rad(d)) + z * Math.cos(rad(d))];
const ry = ([x, y, z], d) => [x * Math.cos(rad(d)) + z * Math.sin(rad(d)), y, z * Math.cos(rad(d)) - x * Math.sin(rad(d))];
const die = (cls) => `<div class="die ${cls}">${[1, 2, 3, 4, 5, 6].map((n) => `<div class="side" data-n="${n}">${PIPS[n].map((p) => `<i style="grid-area:${Math.ceil(p / 3)}/${((p - 1) % 3) + 1}"></i>`).join('')}</div>`).join('')}</div>`;
/** Draws a die turned by a and b degrees, moved to x, y and scaled. Faces pointing away are hidden. */
function pose(el, a, b, x, y, scale) {
  for (const s of el.children) {
    const [turn, normal] = FACE[s.dataset.n];
    const facing = rx(ry(rx(ry(normal, b), a), TILT[1]), TILT[0])[2];
    const seen = facing > HALF / EYE;
    s.style.visibility = seen ? 'visible' : 'hidden';
    if (!seen) continue;
    s.style.transform = `translate(${x}px,${y}px) scale(${scale}) perspective(${EYE}px) rotateX(${TILT[0]}deg) rotateY(${TILT[1]}deg) rotateX(${a}deg) rotateY(${b}deg) ${turn} translateZ(${HALF}px)`;
    s.style.filter = `brightness(${(0.72 + 0.3 * facing).toFixed(3)})`; // faces turned away are darker
  }
}
const out = (t) => 1 - (1 - t) ** 3;
const mix = (a, b, t) => a + (b - a) * t;

/** Rolls two dice onto the given faces. Resolves when they have landed; a tap skips the wait. */
export function dice(a, b) {
  const el = document.createElement('div');
  el.className = 'dice-fx';
  el.innerHTML = `<div class="dice-row">${die('cream')}${die('red')}</div><b class="dice-sum" role="status"></b>`;
  document.body.append(el);
  const both = [...el.querySelectorAll('.die')], total = el.querySelector('.dice-sum');
  const rest = [a, b].map((n, i) => [TURN[n][0] + 360 * (2 + i), TURN[n][1] + 360 * (2 - i)]);
  const at = (ms) => both.forEach((d, i) => {
    const t = Math.min(1, ms / (760 + i * 90)), turn = out(t), up = t < 0.55, k = out(up ? t / 0.55 : (t - 0.55) / 0.45);
    pose(d, rest[i][0] * turn, rest[i][1] * turn, up ? mix(i ? 130 : -130, 0, k) : 0, up ? mix(240, -34, k) : mix(-34, 0, k), up ? mix(0.6, 1.12, k) : mix(1.12, 1, k));
  });
  return new Promise((done) => {
    let over = false;
    const land = () => { at(1e4); total.textContent = a + b; total.classList.add('in'); };
    const end = () => { if (over) return; over = true; el.remove(); done(); };
    el.addEventListener('click', end);
    if (calm()) { land(); el.animate([{ opacity: 0 }, { opacity: 1 }], 180); setTimeout(end, 1000); return; } // a soft fade, long enough to read
    at(0);
    let start;
    const frame = (now) => { if (over) return; start ??= now; at(now - start); if (now - start < 860) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    setTimeout(land, 880);
    setTimeout(end, 1350);
  });
}

/* ---------- cards ---------- */
/** Deals small cards from a point to each target. moves: [{ res, to: element, onLand }] */
export function deal(from, moves) {
  if (calm() || !moves.length) { moves.forEach((m) => m.onLand?.()); return; }
  const gap = Math.min(90, 500 / moves.length); // however many cards, all are out within half a second
  moves.forEach(async (m, i) => {
    await wait(i * gap);
    const t = m.to.isConnected ? m.to.getBoundingClientRect() : null;
    if (!t?.width) return m.onLand?.();
    const c = document.createElement('div');
    c.className = `fly ${m.res}`;
    c.innerHTML = ico(m.res);
    document.body.append(c);
    const x = t.left + t.width / 2 - from.x, y = t.top + t.height / 2 - from.y, lean = (i % 2 ? 1 : -1) * 14;
    c.style.left = `${from.x}px`; c.style.top = `${from.y}px`;
    await c.animate([
      { transform: 'translate(-50%,-50%) scale(.4)', opacity: 0 },
      { transform: `translate(calc(-50% + ${x * 0.4}px), calc(-50% + ${y * 0.4 - 46}px)) scale(1.15) rotate(${lean}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(.75)`, opacity: 1 },
    ], { duration: 460, easing: 'ease-in-out' }).finished.catch(() => {});
    c.remove();
    m.onLand?.();
  });
}

/* ---------- winner ---------- */
const cat = (color) => `<svg class="win-cat" viewBox="120 70 272 300" aria-hidden="true"><g stroke="#0c2534" stroke-width="11" stroke-linejoin="round">
  <path d="M178 226H334V338H178z" fill="#fff"/><g fill="${color}"><path d="M172 226 178 142 236 190zM340 226 334 142 276 190z"/><path d="M256 170 360 240H152z"/></g>
  <path d="M216 168 208 104 236 128 256 92 276 128 304 104 296 168z" fill="#ffcf4d"/></g>
  <g fill="none" stroke="#0c2534" stroke-width="9" stroke-linecap="round"><path d="M204 280q14-18 28 0M280 280q14-18 28 0M242 316q7 9 14 0 7 9 14 0"/><path d="M190 300 150 292M190 312 152 318M322 300 362 292M322 312 360 318" stroke="#fff" stroke-width="6"/></g>
  <path d="M245 298h22l-11 12z" fill="#b9441f" stroke="#b9441f" stroke-width="5" stroke-linejoin="round"/></svg>`;

/** Full-screen celebration. `html` is ready-escaped content; buttons carry data-w and are passed to `on`. */
export function winner(color, html, on) {
  const el = document.getElementById('win');
  el.innerHTML = `<div class="win-in">${cat(color)}${html}</div>`;
  el.hidden = false; el.scrollTop = 0;
  el.onclick = (e) => { const b = e.target.closest('[data-w]'); if (b) { el.hidden = true; el.innerHTML = ''; on(b.dataset.w); } };
  el.querySelector('[data-w]')?.focus({ preventScroll: true });
  if (calm()) return;
  el.querySelector('.win-cat').animate([{ transform: 'translateY(60%) scale(.3)', opacity: 0 }, { transform: 'translateY(-6%) scale(1.08)', opacity: 1, offset: 0.6 }, { transform: 'none' }], { duration: 650, easing: 'ease-out' });
  const kinds = ['wood', 'brick', 'sheep', 'wheat', 'ore'], h = innerHeight;
  for (let i = 0; i < 44; i++) {
    const p = document.createElement('i');
    p.className = `bit ${kinds[i % 5]}`;
    p.style.left = `${Math.random() * 100}%`;
    p.style.width = `${12 + Math.random() * 14}px`;
    el.append(p);
    p.animate([{ transform: 'translateY(-40px) rotate(0deg)' }, { transform: `translate(${(Math.random() - 0.5) * 120}px, ${h + 60}px) rotate(${(Math.random() - 0.5) * 900}deg)` }],
      { duration: 2200 + Math.random() * 2000, delay: Math.random() * 1200, easing: 'cubic-bezier(.3,.2,.6,1)', fill: 'backwards' }).finished.then(() => p.remove(), () => {});
  }
}
