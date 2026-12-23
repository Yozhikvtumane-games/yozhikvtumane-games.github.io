'use strict';
{
// ---------- numbers to tune ----------
const W = 900, H = 1200;                        // scene units
const B = 168, PX = 336, GRID = 56;             // critter box in scene units, paint texture in pixels, cells of the packed body mask
const LIMIT = { normal: 30, dark: 40, trio: 45, runner: 35, chameleon: 45, friend: 45 };
const STARS = { normal: [7, 16], dark: [12, 24], trio: [16, 28], runner: [10, 20], chameleon: [14, 26] };   // seconds for 3 and 2 stars
const WRONG_TAP_COST = 2, BRUSH = [9, 18, 34];
const HUNT = {
  time: 60, stars: [12, 25, 45], seekersAt: [0, 10, 22, 36], lens: 92, speed: 230, breath: 3.2, refill: 4.5, gasp: 1.2,
  // The rule the player sees: open eyes inside a glass = caught. Shut eyes: the ring around the glass fills, faster on bad paint. Full = caught.
  paint: [.1, 1.1, 1.4], heat: 45, held: .25, calm: .2,    // ring per second: best paint, worst paint, curve; grows with time; what holding the breath does
  peek: [3.2, 5.2], open: .7, squint: .45, rested: 1.3, freeze: 1.8,    // seconds between peeks, eyes open, warning before a peek, no peek right after holding or when a glass arrives
  feel: [2.4, 3.4], sight: 330, again: [6, 11],     // seconds of groping around, how far a peek is seen, when it comes back to check
};
// The dark picture turned round: in the light a critter holds its breath, eyes shut. Out of air it gasps and opens its eyes. Outside the torch only a faint glint, late.
const DARK = { air: 2.5, tremble: 1, open: 1.4, refill: 4, near: 140, clear: 90, edge: 185, glint: 12, glow: .3,      // seconds of breath, how long before the end it trembles, eyes open, seconds to get the breath back; what counts as lit and the size of the light; from which second a peek in the dark glints, how bright
  touch: 1.25, lift: 72 };                      // under a finger the light is larger and stands this many screen pixels above it
const CALM = 4;                                 // no critter opens its eyes in the first seconds of a picture
const skillOf = level => Math.min(.92, .02 + (level - 1) * .09);
const sizeOf = level => level <= 14 ? 1 : Math.max(.72, 1 - (level - 14) * .02);
const SMART = { from: 6, places: 6 };             // from this picture bots try several places and keep the best one
// The critter book: every find colours a third of a grey picture, three finds save it. Pictures come back sooner at the start,
// so that one is saved every three pictures: market at 6, reef at 9 ... the last two at 35 and 36. Never the same one twice in a row.
// After 36 all 12 pictures in turn.
const ORDER = [0, 1, 0, 2, 1, 0, 3, 2, 1, 4, 3, 2, 5, 4, 3, 6, 5, 4, 7, 6, 5, 8, 7, 6, 9, 8, 7, 10, 9, 8, 11, 10, 9, 11, 10, 11];
const sceneOf = level => level <= ORDER.length ? ORDER[level - 1] : (level - ORDER.length - 1) % 12;
// The chameleon runs from the first right tap, then takes the colours of its new place in patches. If nobody finds it, it moves by itself: a hint.
const CHAM = { run: .9, seen: .3, paint: 4, first: 6, hint: 15, alike: 45, far: [280, 620], tries: 18 };   // seconds; seen: taps count again when the player has seen it run; the first chameleon (picture 10) takes longer; at most this % like the new place when it arrives; how far it runs
// After 36 the 12 pictures come round three times in 36 pictures; each picture has its chameleon in one of the three rounds: every third picture, each picture once
const late = level => { const q = (level - ORDER.length - 1) % 36; return q % 12 % 3 === (q / 12 | 0); };
// 7: the runner. 10, 16, 22 ... 34: chameleons. After 36: a chameleon every third picture (37, 40, 43, 46, 50 ...), catch it in a saved picture for a gold frame.
const typeOf = level => level > ORDER.length && late(level) ? 'chameleon' : level < 5 ? 'normal' : level % 6 === 5 ? 'dark' : level >= 8 && level % 6 === 2 ? 'trio'
  : level === 7 || level > ORDER.length && level % 6 === 4 ? 'runner' : level >= 10 && level % 6 === 4 ? 'chameleon' : 'normal';
const SETTLE = 300;                               // ms after a card opens or closes when a tap is still meant for what was there before
const SNAP = 8;                                   // a critter in the book keeps its paint as 8x8 colours

const P = window.Platform, ZOO = window.CRITTERS, SCENES = window.SCENES;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const cv = $('c'), cx = cv.getContext('2d');
const CREAM = [250, 243, 228], INK = '#2b1650';
const css = c => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const canvas = (w, h = w) => { const k = document.createElement('canvas'); k.width = w; k.height = h; return k; };
const sec = t => t.toFixed(1) + ' s';

// ---------- files ----------
const bitmap = async url => { const r = await fetch(url); if (!r.ok) throw new Error(url); const b = await r.blob(); return createImageBitmap(b); };
const art = {};
const loadArt = async () => {
  for (const n of ['eye', 'pupil', 'mouth', 'magnifier']) art[n] = bitmap(`art/${n}.png`);
  for (const z of ZOO) { art[z.id + '_mask'] = bitmap(`art/${z.id}_mask.png`); art[z.id + '_shade'] = bitmap(`art/${z.id}_shade.png`); }
  for (const n in art) art[n] = await art[n];
  for (const z of ZOO) {
    const k = canvas(PX), g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(art[z.id + '_mask'], 0, 0, PX, PX);
    const d = g.getImageData(0, 0, PX, PX).data; z.alpha = new Uint8Array(PX * PX); for (let i = 0; i < z.alpha.length; i++) z.alpha[i] = d[i * 4 + 3];
    // body cells of the share code, from the packed 56x56 mask: the same in every browser
    const bits = atob(z.grid), on = new Set(); for (let i = 0; i < GRID * GRID; i++) if (bits.charCodeAt(i >> 3) >> (7 - (i & 7)) & 1) on.add((i / GRID >> 1) * GRID / 2 + (i % GRID >> 1)); z.coarse = [...on].sort((a, b) => a - b);
  }
};
// A decoded scene takes about 9 MB, so only the last few stay in memory. A hide keeps its own scene alive.
const open = new Map();
const need = i => {
  if (open.has(i)) { const p = open.get(i); open.delete(i); open.set(i, p); return p; }
  const p = (async () => {
    const b = await bitmap(`scenes/${SCENES[i].id}.jpg`), k = canvas(W, H), g = k.getContext('2d', { willReadFrequently: true });
    g.drawImage(b, 0, 0, W, H); b.close?.();
    const px = g.getImageData(0, 0, W, H).data, img = canvas(W, H); img.getContext('2d').drawImage(k, 0, 0);
    return { i, img, px };
  })();
  p.catch(() => open.delete(i)); open.set(i, p);
  while (open.size > 4) open.delete(open.keys().next().value);
  return p;
};
const sample = (sc, x, y, r = 2) => {
  const d = sc.px; let R = 0, G = 0, A = 0, n = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const o = (clamp(y + j | 0, 0, H - 1) * W + clamp(x + i | 0, 0, W - 1)) * 4; R += d[o]; G += d[o + 1]; A += d[o + 2]; n++; }
  return [R / n, G / n, A / n];
};

// ---------- a hide: one painted critter in one scene ----------
const newHide = (sc, x = W / 2, y = H / 2) => {
  const paint = canvas(PX), h = { sc, scene: sc.i, x, y, rot: 0, kind: 0, size: 1, paint, g: paint.getContext('2d', { willReadFrequently: true }), dirty: true };
  h.g.setTransform(PX / B, 0, 0, PX / B, PX / 2, PX / 2); h.g.lineCap = h.g.lineJoin = 'round';
  fill(h, CREAM); return h;
};
const fill = (h, c) => { h.g.fillStyle = css(c); h.g.fillRect(-B, -B, 2 * B, 2 * B); h.dirty = true; };
const dab = (h, a, b, size, c) => { h.g.strokeStyle = css(c); h.g.lineWidth = size; h.g.beginPath(); h.g.moveTo(a[0], a[1]); h.g.lineTo(b[0] + .01, b[1]); h.g.stroke(); h.dirty = true; };
const toWorld = (h, lx, ly) => { const c = Math.cos(h.rot) * h.size, s = Math.sin(h.rot) * h.size; return [h.x + lx * c - ly * s, h.y + lx * s + ly * c]; };
const toLocal = (h, x, y) => { const c = Math.cos(h.rot) / h.size, s = Math.sin(h.rot) / h.size; x -= h.x; y -= h.y; return [x * c + y * s, -x * s + y * c]; };
const pixel = v => (v / B + .5) * PX | 0;
const inside = (h, l) => { const x = pixel(l[0]), y = pixel(l[1]); return x >= 0 && y >= 0 && x < PX && y < PX && ZOO[h.kind].alpha[y * PX + x] > 100; };

// How well the paint matches the picture behind it, 0..100. One flat colour gives about 30-50, the best bot 95.
const hiddenScore = h => {
  const d = h.g.getImageData(0, 0, PX, PX).data; let sum = 0, n = 0;
  for (let ly = -81; ly <= 81; ly += 6) for (let lx = -81; lx <= 81; lx += 6) {
    if (!inside(h, [lx, ly])) continue;
    const o = pixel(ly) * PX + pixel(lx) << 2, s = sample(h.sc, ...toWorld(h, lx, ly), 2);
    sum += Math.min(150, Math.hypot((d[o] - s[0]) * .9, (d[o + 1] - s[1]) * 1.2, (d[o + 2] - s[2]) * .8)); n++;
  }
  return Math.round(clamp((100 * (1 - sum / n / 150) - 20) / .66, 0, 100));
};

// A bot paints like a person in a hurry: fewer, bigger and less exact dabs when the skill is low
const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const botHide = (sc, skill, seed, o = {}) => {
  const r = rng(seed), h = newHide(sc);
  let tries = 0; do { h.x = 100 + r() * (W - 200); h.y = 110 + r() * (H - 220); } while (++tries < 30 && (o.away || []).some(q => Math.hypot(q.x - h.x, q.y - h.y) < 260));
  h.kind = r() * Math.min(ZOO.length, o.kinds || ZOO.length) | 0; h.rot = upright() + (r() - .5) * 1.1; h.size = o.size || 1;
  if (o.first) { h.x = 450; h.y = 560; h.kind = 0; h.rot = upright(); }
  if (o.at) Object.assign(h, o.at);                // a chameleon: the place is given, only the paint is new
  const noise = 34 * (1 - skill) + 1, jitter = 26 * (1 - skill), steps = (8 + skill * skill * 900) * (o.rough || 1) | 0, miss = () => (r() - .5) * 2 * noise, drift = o.smart && [miss(), miss(), miss()];
  const off = c => c.map((v, i) => clamp(v + (drift ? drift[i] : miss()), 0, 255));      // a smart bot mixes one slightly wrong colour, not a new one for every dab
  fill(h, o.first ? [246, 176, 198] : off(sample(sc, h.x, h.y, 14)));
  if (!o.first) for (let i = 0; i < steps; i++) {
    const l = [(r() - .5) * B, (r() - .5) * B], size = (44 - 34 * skill) * (1.25 - .75 * i / steps), w = toWorld(h, l[0] + (r() - .5) * jitter, l[1] + (r() - .5) * jitter);
    dab(h, l, [l[0] + (r() - .5) * 14, l[1] + (r() - .5) * 14], size, off(sample(sc, ...w, 3)));
  }
  return h;
};

// Places are compared with a rough coat of paint (a quarter of the dabs), only the best one is painted in full: three critters in half a second on a slow machine
const smartHide = (sc, skill, seed, o) => {
  let best = seed, top = -1;
  for (let i = 0; i < SMART.places; i++) { const s = hiddenScore(botHide(sc, skill, seed + i * 7, { ...o, smart: true, rough: .25 })); if (s > top) { top = s; best = seed + i * 7; } }
  return botHide(sc, skill, best, { ...o, smart: true });
};

// ---------- share code: the whole hide and the duel score travel inside the text, no server ----------
const CODE = window.HideCode, CG = CODE.GRID, CS = PX / CG;
const encode = h => {
  const d = h.g.getImageData(0, 0, PX, PX).data, z = ZOO[h.kind];
  const cells = z.coarse.map(i => { const x = i % CG * CS, y = (i / CG | 0) * CS, c = [0, 0, 0, 0]; for (let j = 0; j < CS; j++) for (let k = 0; k < CS; k++) { const o = (y + j) * PX + x + k, f = z.alpha[o] + .01; c[0] += d[o * 4] * f; c[1] += d[o * 4 + 1] * f; c[2] += d[o * 4 + 2] * f; c[3] += f; } return c.slice(0, 3).map(v => v / c[3]); });
  const q = G.duel?.send && G.duel, t = v => clamp(Math.round(v * 10), 0, 511);
  return CODE.pack({ scene: h.scene, kind: h.kind, x: Math.round(h.x / W * 255), y: Math.round(h.y / H * 255), rot: Math.round(h.rot / (2 * Math.PI) * 128) & 127, duel: q ? [t(q.last), t(q.prev), Math.min(63, q.me), Math.min(63, q.them), q.send === 'rematch' ? 1 : 0] : null, ...CODE.palette(cells) }, z.coarse);
};
const decode = async text => {
  const u = CODE.unpack(text, ZOO.map(z => z.coarse)); if (!SCENES[u.scene]) throw new Error('damaged');
  const h = newHide(await need(u.scene), u.x / 255 * W, u.y / 255 * H), q = u.duel;
  h.kind = u.kind; h.rot = u.rot / 128 * 2 * Math.PI; // got: what this link is. first: a plain hide. answer: they looked for mine and hid one back. rematch: the duel before is over, a new one starts.
  // last: how long my critter lasted, prev: how long theirs did. Their "me" is our "them". An old duel counted seconds: it goes on as an answer, from 0:0.
  h.duel = !q || u.version === 4 && q[3] < 2 ? { got: 'first', me: 0, them: 0 } : u.version === 4 ? { got: 'answer', last: q[0] / 10, me: 0, them: 0 } : { got: q[4] ? 'rematch' : 'answer', last: q[0] / 10, prev: q[1] / 10, me: q[3], them: q[2] };
  const at = new Array(CG * CG).fill(null), pal = u.pal.map(CODE.wide); ZOO[h.kind].coarse.forEach((c, i) => { at[c] = u.cells[i]; });
  for (let pass = 0; pass < 2; pass++) { const was = [...at]; was.forEach((c, i) => { if (c != null) return; const x = i % CG; at[i] = (x ? was[i - 1] : null) ?? (x < CG - 1 ? was[i + 1] : null) ?? was[i - CG] ?? was[i + CG] ?? null; }); }   // no seams at the edge
  // every pixel takes the colour that weighs most around it: round clean edges like brush strokes, not a blur
  const im = h.g.createImageData(PX, PX), w = new Float32Array(16), cell = (x, y) => at[clamp(y, 0, CG - 1) * CG + clamp(x, 0, CG - 1)] ?? -1;
  const spline = t => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
  for (let y = 0; y < PX; y++) { const fy = (y + .5) / CS - .5, y0 = Math.floor(fy), wy = spline(fy - y0);
    for (let x = 0; x < PX; x++) { const fx = (x + .5) / CS - .5, x0 = Math.floor(fx), wx = spline(fx - x0); w.fill(0);
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const n = cell(x0 - 1 + i, y0 - 1 + j); if (n >= 0) w[n] += wy[j] * wx[i]; }
      let b = 0; for (let n = 1; n < pal.length; n++) if (w[n] > w[b]) b = n; const o = (y * PX + x) * 4; im.data[o] = pal[b][0]; im.data[o + 1] = pal[b][1]; im.data[o + 2] = pal[b][2]; im.data[o + 3] = 255; } }
  h.g.putImageData(im, 0, 0); h.dirty = true; return h;
};

// ---------- drawing ----------
const EDGE = 26;                                 // room for the shadow around the body, in texture pixels
const body = h => {
  if (!h.dirty) return h.comp;
  const t = h.tmp ||= canvas(PX), g = t.getContext('2d'), k = h.comp ||= canvas(PX + 2 * EDGE), q = k.getContext('2d'), id = ZOO[h.kind].id;
  g.globalCompositeOperation = 'copy'; g.drawImage(h.paint, 0, 0);
  g.globalCompositeOperation = 'destination-in'; g.drawImage(art[id + '_mask'], 0, 0, PX, PX);
  g.globalCompositeOperation = 'source-over'; g.drawImage(art[id + '_shade'], 0, 0, PX, PX);
  q.clearRect(0, 0, k.width, k.height); q.shadowColor = 'rgba(20,6,40,.5)'; q.shadowBlur = 13; q.shadowOffsetY = 6; q.drawImage(t, EDGE, EDGE);
  h.dirty = false; return k;
};
const place = (g, h, o) => { const [ux, uy] = fromScreen(0, -(o.hop || 0)); g.translate(h.x + ux, h.y + uy); g.rotate(h.rot + (o.wig || 0)); const s = h.size * (o.grow || 1); g.scale(s, s); };
const drawEyes = (g, h, o = {}) => {
  const open = 1 - (o.blink || 0);
  for (const [ex, ey] of ZOO[h.kind].eyes) {
    if (open < .15) { g.strokeStyle = 'rgba(43,22,80,.55)'; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.arc(ex, ey - 4, 9, .5, 2.64); g.stroke(); continue; }
    const wide = o.wide ? 1.35 : 1, w = 27 * wide, e = 27 * wide * open;
    g.drawImage(art.eye, ex - w / 2, ey - e / 2, w, e); g.drawImage(art.pupil, ex - 7 + (o.look || 0) * 4, ey - 7 * open + 1, 14, 14 * open);
  }
  if (o.smile) { const w = 34 * o.smile, e = ZOO[h.kind].eyes, mx = (e[0][0] + e[1][0]) / 2; g.drawImage(art.mouth, mx - w / 2, ZOO[h.kind].mouth - w * .2, w, w * .64); }
};
const drawCritter = (g, h, o = {}) => {
  g.save(); place(g, h, o); if (o.peek) g.globalAlpha = .3;
  const e = EDGE / PX * B; g.drawImage(body(h), -B / 2 - e, -B / 2 - e, B + 2 * e, B + 2 * e);
  drawEyes(g, h, o); g.restore();
};
const spotlight = (g, h, k) => { const r = 1400 * (1 - k) ** 2 + 122; g.fillStyle = `rgba(43,22,80,${.78 * Math.min(1, k * 2)})`; g.beginPath(); g.rect(-900, -900, W + 1800, H + 2400); g.moveTo(h.x + r, h.y); g.arc(h.x, h.y, r, 0, 2 * Math.PI); g.fill('evenodd'); };
const darkness = (g, l) => { const d = g.createRadialGradient(l.x, l.y, DARK.clear * l.k, l.x, l.y, DARK.edge * l.k); d.addColorStop(0, 'rgba(20,8,44,0)'); d.addColorStop(1, 'rgba(20,8,44,.965)'); g.fillStyle = d; g.fillRect(-20, -20, W + 40, H + 40); };
const ring = (g, h, t) => { g.strokeStyle = '#fff6e2'; g.lineWidth = 6; g.setLineDash([18, 14]); g.lineDashOffset = -t * 20; g.beginPath(); g.arc(h.x, h.y, 104, 0, 7); g.stroke(); g.setLineDash([]); };
const ZOOM = 1.22;                               // how much a magnifying glass enlarges
const drawSeeker = (g, s) => {
  g.save(); g.beginPath(); g.arc(s.x, s.y, HUNT.lens + 4, 0, 7); g.clip();
  g.translate(s.x, s.y); g.scale(ZOOM, ZOOM); g.translate(-s.x, -s.y); g.drawImage(G.h.sc.img, 0, 0); drawCritter(g, G.h, G.face); g.restore();
  const w = 2 * HUNT.lens / .401; g.save(); g.translate(s.x, s.y); g.rotate(upright() + (calm ? 0 : s.tilt)); g.drawImage(art.magnifier, -w / 2, -w / 2, w, w); g.restore();
  if (s.sus > .01) { // the ring: how sure this seeker is
    const a = -Math.PI / 2; g.lineCap = 'round'; g.lineWidth = 24; g.strokeStyle = INK; g.beginPath(); g.arc(s.x, s.y, HUNT.lens + 19, 0, 7); g.stroke();
    g.lineWidth = 15; g.strokeStyle = s.sus > .65 ? '#ff5a3c' : '#ffc91f'; g.beginPath(); g.arc(s.x, s.y, HUNT.lens + 19, a, a + 2 * Math.PI * Math.min(1, s.sus)); g.stroke();
  }
  if (s.sus > .12 || s.mode !== 'roam') { g.font = `${60 + 50 * s.sus}px "Titan One",sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = INK; g.fillStyle = s.sus > .7 ? '#ff5a3c' : '#ffc91f'; const c = s.sus > .9 ? '!' : '?'; const y = Math.max(90 - toScreen(s.x, s.y)[1], -150); g.save(); g.translate(s.x, s.y); g.rotate(upright()); g.strokeText(c, 0, y); g.fillText(c, 0, y); g.restore(); }
};

// every = 0: eyes open, it only blinks (first pictures). Otherwise the eyes are shut and it peeks every few seconds.
// The first peek comes just after the calm seconds; with three critters the others follow later (shift).
// After `from` seconds it gets nervous: peeks more and more often and fidgets, so that every round ends.
const PEEK_TIME = .3, NERVE_TIME = 14, FIRST_PEEK = .3;     // seconds; the last one counts from the end of the calm seconds
// How many gaps have passed by second t, when the gap goes from a to b while it gets nervous. Never t % gap: with a changing gap that jumps and the eyes flicker.
const beats = (t, from, a, b) => {
  const s = clamp(t - from, 0, NERVE_TIME), k = (b - a) / NERVE_TIME;
  return Math.min(t, from) / a + (Math.abs(k) < 1e-6 ? s / a : Math.log(1 + k * s / a) / k) + Math.max(0, t - from - NERVE_TIME) / b;
};
const part = x => x - Math.floor(x);
const nerves = (t, from, every, shift = 0) => {
  const n = clamp((t - from) / NERVE_TIME, 0, 1), o = { look: Math.sin((t + shift) * 1.7) > .3 ? 1 : -.4 };
  if (every) {
    const gap = every + (1 - every) * n, begin = every - PEEK_TIME - FIRST_PEEK - shift % (every - PEEK_TIME - FIRST_PEEK);      // where in the gap it stands when the calm seconds end
    o.blink = t < CALM || part(beats(t - CALM, from - CALM, every, 1) + begin / every) * gap < gap - PEEK_TIME ? 1 : 0;
  } else o.blink = (t + shift) % 4 > 3.86 ? 1 : 0;
  if (n > 0 && !calm && part(beats(t, from, 4, 1.4) + shift / 4) * (4 - 2.6 * n) < .6) o.wig = Math.sin(t * 26) * (.03 + .12 * n);
  return o;
};

// ---------- state and camera ----------
const G = { mode: 'load', hides: [], h: null, t: 0, limit: 0, running: false, view: { x: W / 2, y: H / 2, z: 1 }, aim: null, duel: null, level: 1, light: { x: W / 2, y: H / 2, k: 1 }, lost: 0, token: 0 };
let cw = 300, ch = 400, dpr = 1;
const wide = () => innerWidth >= innerHeight;
// On a wide screen the picture is shown lying on its side, a quarter turn clockwise (the clay stays lit from above). Only the view turns:
// places, paint and share codes always use the upright scene, so a link means the same spot on every screen.
let turned = false;
const upright = () => turned ? -Math.PI / 2 : 0;                       // the angle in the scene that looks upright on the screen
const toScreen = (x, y) => turned ? [-y, x] : [x, y], fromScreen = (x, y) => turned ? [y, -x] : [x, y];   // directions
const short = () => Math.min(cw, ch);
const whole = () => ({ x: W / 2, y: H / 2, z: Math.max(short() / W, Math.max(cw, ch) / H) }), close = () => ({ x: G.h.x, y: G.h.y, z: short() / 290 });
const near = () => {
  const free = above(), z = Math.min(short() / W * 1.7, Math.max(short() / W, free / 250)), hx = (turned ? ch : cw) / 2 / z, hy = (turned ? cw : ch) / 2 / z;      // half of what fits on the canvas, in scene units
  return { x: clamp(G.h.x, hx, W - hx), y: wide() ? clamp(G.h.y, hy, H - hy) : Math.max(hy, G.h.y + (ch / 2 - Math.min(ch * (ch < 440 ? .18 : .26), free / 2)) / z), z };
};
// how much of the picture a card at the bottom leaves free, in screen pixels: the critter is shown there
const above = () => { const c = $('card'), b = c.firstElementChild; return wide() || c.hidden || c.className === 'full' || !b ? ch : c.offsetTop + b.offsetTop - $('stage').offsetTop - cv.offsetTop; };
const setAim = jump => { if (!G.h) return; G.aim = G.mode === 'paint' ? close() : G.mode === 'reveal' || G.mode === 'done' ? near() : whole(); if (jump || calm) G.view = { ...G.aim }; };
const fit = () => {
  const b = $('stage').getBoundingClientRect(), was = upright(); turned = wide() && b.width > b.height;
  const w = Math.max(120, Math.floor(Math.min(b.width - 12, b.height * (turned ? 4 / 3 : .75)))); cw = w; ch = Math.floor(turned ? w * .75 : w * 4 / 3);
  if ((G.mode === 'place' || G.mode === 'paint') && !G.strokes && !G.undo.length) G.h.rot += upright() - was;      // not painted yet: it stands up again when the phone is turned
  dpr = Math.min(2.5, devicePixelRatio || 1);
  cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; cv.width = cw * dpr; cv.height = ch * dpr; setAim(true);
};
const toScene = e => { const b = cv.getBoundingClientRect(), [x, y] = fromScreen(e.clientX - b.left - cw / 2, e.clientY - b.top - ch / 2); return [x / G.view.z + G.view.x, y / G.view.z + G.view.y]; };
const toPage = (x, y) => { const b = cv.getBoundingClientRect(), v = G.view, [a, c] = toScreen((x - v.x) * v.z, (y - v.y) * v.z); return [a + b.left + cw / 2, c + b.top + ch / 2]; };   // for tests

let before = 0;
const frame = now => {
  const dt = clamp((now - before) / 1000 || 0, 0, .1); before = now; requestAnimationFrame(frame);
  if (!G.h) return;
  if (G.running) step(dt);
  const v = G.view, a = G.aim, k = 1 - Math.exp(-dt * 11); v.x += (a.x - v.x) * k; v.y += (a.y - v.y) * k; v.z += (a.z - v.z) * k;
  cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = INK; cx.fillRect(0, 0, cv.width, cv.height);
  const z = v.z * dpr; const [ox, oy] = toScreen(-v.x * z, -v.y * z); cx.setTransform(...toScreen(z, 0), ...toScreen(0, z), cv.width / 2 + ox, cv.height / 2 + oy); cx.imageSmoothingQuality = 'high';
  cx.drawImage(G.h.sc.img, 0, 0);
  if (G.mode === 'cover') { cx.fillStyle = 'rgba(43,22,80,.45)'; cx.fillRect(0, 0, W, H); return; }      // the picture waits behind the card, the critter is not shown
  const t = now / 1000;
  if (G.mode === 'reveal') {
    G.rev = Math.min(1, (G.rev || 0) + dt * 1.6);
    for (const h of G.hides) if (h !== G.h) drawCritter(cx, h, { blink: h.found ? 0 : 1 });
    spotlight(cx, G.h, G.rev); drawCritter(cx, G.h, calm ? { smile: 1, grow: 1.1 } : { smile: G.rev, hop: Math.abs(Math.sin(t * 6)) * 16, wig: Math.sin(t * 6) * .12, grow: 1 + .15 * G.rev });
  } else if (G.mode === 'seek') {
    for (const h of G.hides) { const o = h.face = h.found ? { smile: 1, wig: calm ? 0 : Math.sin(t * 6) * .1 } : h.run ? { wig: Math.sin(t * 30) * .2, hop: Math.abs(Math.sin(t * 16)) * 24, wide: true } : G.type === 'dark' ? inTheDark(h) : calmNow() ? { ...nerves(G.t, G.nervous, G.every, h.shift || 0), blink: 1 } : nerves(G.t, G.nervous, G.every, h.shift || 0); drawCritter(cx, h, o); }
    if (G.type === 'dark') { darkness(cx, G.light); if (G.t >= DARK.glint) for (const h of G.hides) if (!h.face.blink) { cx.save(); cx.globalAlpha = DARK.glow; place(cx, h, h.face); drawEyes(cx, h, h.face); cx.restore(); } }
  } else if (G.mode === 'hunt') { drawCritter(cx, G.h, G.face || {}); for (const s of G.seekers) drawSeeker(cx, s); }
  else {
    if (G.mode === 'place') ring(cx, G.h, t);
    drawCritter(cx, G.h, { peek: G.peek, blink: t % 4 < .12 ? 1 : 0 });
  }
};
// A wrong tap moves the clock, but it does not shorten the calm seconds. Pictures 1 and 2 have open eyes on purpose.
const calmNow = () => G.every > 0 && G.t - G.lost < CALM;
const lit = h => Math.hypot(h.x - G.light.x, h.y - G.light.y) < DARK.near * G.light.k;
const breathe = (h, dt) => {
  if (h.gasp > 0) { h.gasp -= dt; if (h.gasp <= 0) h.air = 1; return; }
  if (!lit(h)) { h.air = Math.min(1, h.air + dt / DARK.refill); return; }
  h.air = Math.max(0, h.air - dt / DARK.air); if (!h.air && !calmNow()) { h.gasp = DARK.open; P.sfx('gasp'); }
};
const inTheDark = h => {
  if (h.gasp > 0) return { wide: true, look: Math.sin(G.t * 9) };
  if (lit(h)) return { blink: 1, wig: h.air * DARK.air < DARK.tremble && !calm ? Math.sin(G.t * 40) * .035 : 0 };
  return G.t < DARK.glint || calmNow() ? { blink: 1 } : nerves(G.t, G.nervous, G.every, h.shift || 0);
};
let peeking = false;
const step = dt => {
  G.t += dt;
  if (G.mode === 'hunt') return G.lesson ? lessonStep(dt) : huntStep(dt);
  const left = G.limit - G.t; $('clock').textContent = Math.max(0, Math.ceil(left)); $('clock').classList.toggle('low', left < 8);
  const some = G.hides.some(h => !h.found && h.face && !h.face.blink && !(h.gasp > 0) && G.every); if (some && !peeking) P.sfx('peek', .8); peeking = some;
  if (drag?.kind === 'light' && performance.now() - drag.t > 160) light(drag.at);      // a finger that rests lights the place up; a quick tap leaves the light where it is
  for (const h of G.hides) {
    if (G.type === 'dark' && !h.found) breathe(h, dt);
    if (G.type === 'runner' && !h.ran && G.t > 12) bolt(h);
    if (G.type === 'chameleon' && !h.found && !h.moved && G.t > CHAM.hint) escape(h, false);
    if (h.run) { const r = h.run; r.k = Math.min(1, r.k + dt / CHAM.run); const e = r.k * r.k * (3 - 2 * r.k); h.x = r.x0 + (r.x1 - r.x0) * e; h.y = r.y0 + (r.y1 - r.y0) * e; if (r.k === 1) h.run = null; }
    else if (h.paintTo) repaint(h, dt);
  }
  if (left <= 0) finishSeek(false);
};
// ---------- the chameleon ----------
// The new place: far enough to see the run, and the old paint must not fit there (at most CHAM.alike %), so that it shows when it arrives.
const newSpot = h => {
  const x0 = h.x, y0 = h.y, fit = []; let any = null;
  for (let i = 0; i < CHAM.tries; i++) {
    const x = 110 + Math.random() * (W - 220), y = 120 + Math.random() * (H - 240), d = Math.hypot(x - x0, y - y0); if (d < CHAM.far[0] || d > CHAM.far[1]) { i -= .8; continue; }
    h.x = x; h.y = y; const s = hiddenScore(h); if (!any || s < any.s) any = { x, y, s }; if (s <= CHAM.alike) fit.push({ x, y, s });
  }
  h.x = x0; h.y = y0; return fit.length ? fit[Math.random() * fit.length | 0] : any;      // any place that does not fit, not the worst one: about 25% alike, like a quick bot
};
// patches of the new colour that grow from random places on the body
const patches = h => { const a = ZOO[h.kind].alpha, out = []; for (let i = 0; out.length < 16 && i < 400; i++) { const x = 20 + Math.random() * (PX - 40) | 0, y = 20 + Math.random() * (PX - 40) | 0; if (a[y * PX + x] > 100) out.push({ x, y, s: Math.random() * .6, r: 45 + Math.random() * 75 }); } return out; };
const escape = (h, tap) => {
  if (tap) h.tapRan = true; h.moved = true;
  const spot = newSpot(h), old = canvas(PX); old.getContext('2d').drawImage(h.paint, 0, 0);
  const next = botHide(h.sc, G.skill ?? .5, Math.random() * 1e9 | 0, { at: { x: spot.x, y: spot.y, rot: h.rot, kind: h.kind }, size: h.size, smart: G.smart }).paint;
  const mask = h.paintTo?.mask || canvas(PX);
  h.paintTo = { old, next, mask, k: 0, time: G.kind === 'solo' && G.level === 10 ? CHAM.first : CHAM.paint, spots: patches(h), arrive: spot.s };
  h.run = { x0: h.x, y0: h.y, x1: spot.x, y1: spot.y, k: 0 };
  P.sfx('gasp'); say(tap ? 'A chameleon! Catch it before it blends in.' : 'Something moved. Look for colours that do not fit.');
};
const repaint = (h, dt) => {
  const c = h.paintTo; c.k = Math.min(1, c.k + dt / c.time); const m = c.mask.getContext('2d');
  m.globalCompositeOperation = 'source-over'; m.clearRect(0, 0, PX, PX); m.fillStyle = '#000';
  for (const p of c.spots) { const g = clamp((c.k - p.s) / .4, 0, 1); if (g > 0) { m.beginPath(); m.arc(p.x, p.y, p.r * g * g * (3 - 2 * g), 0, 7); m.fill(); } }
  if (c.k > .85) { m.globalAlpha = (c.k - .85) / .15; m.fillRect(0, 0, PX, PX); m.globalAlpha = 1; }      // the last gaps close
  m.globalCompositeOperation = 'source-in'; m.drawImage(c.next, 0, 0);
  const g = h.g; g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.drawImage(c.old, 0, 0); g.globalCompositeOperation = 'source-over'; g.drawImage(c.mask, 0, 0); g.restore(); h.dirty = true;
  if (c.k === 1) { h.paintTo = null; if (G.mode === 'seek' && !h.found) say('It blended in. Find it again!'); }
};
const bolt = h => { if (h.ran) return; h.ran = true; let x, y; do { x = 110 + Math.random() * (W - 220); y = 120 + Math.random() * (H - 240); } while (Math.hypot(x - h.x, y - h.y) < 380); h.run = { x0: h.x, y0: h.y, x1: x, y1: y, k: 0 }; say('It ran! Now the paint is wrong.'); P.sfx('gasp', .7); };

// ---------- interface helpers ----------
const say = t => { $('say').textContent = t; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (label, fn, cls = '', attr = {}) => { const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; for (const k in attr) b.setAttribute(k, attr[k]); return b; };
const row = (...els) => { const r = el('div', 'row'); r.append(...els.filter(Boolean)); return r; };
const picks = (...els) => { const r = row(...els); r.className = 'picks'; return r; };      // the buttons of the found card: side by side on a phone, one under another on a wide screen
const tools = (...rows) => $('tools').replaceChildren(...rows);
let changed = -1e9;                              // when a card last opened or closed
const closeCard = () => { changed = performance.now(); $('card').hidden = true; $('card').replaceChildren(); };
const card = (title, text, full, ...els) => {
  const box = el('div'), keep = s => s.replace(/(\d) s\b/g, '$1\u00a0s');      // "12.0 s" stays on one line
  box.append(el('h2', '', keep(title))); if (text) box.append(el('p', '', keep(text))); box.append(...els.filter(Boolean));
  $('card').className = full ? 'full' : ''; $('card').replaceChildren(box); $('card').hidden = false; P.play(false); changed = performance.now(); setAim();
};
const later = (fn, ms = 1050) => { const id = G.token; setTimeout(() => { if (id === G.token) fn(); }, calm && ms < 1500 ? 100 : ms); };   // dropped if the player has moved on
const bubble = (e, text) => { const s = $('stage').getBoundingClientRect(), b = el('div', 'bub', text); b.style.left = clamp(e.clientX - s.left, 60, s.width - 60) + 'px'; b.style.top = Math.max(50, e.clientY - s.top) + 'px'; $('stage').append(b); setTimeout(() => b.remove(), 1000); };
const stars = n => { const d = el('div', 'stars'); d.setAttribute('role', 'img'); d.setAttribute('aria-label', n + ' of 3 stars'); d.innerHTML = [1, 2, 3].map(i => `<svg viewBox="0 0 24 24" class="${i <= n ? 'on' : ''}"><path d="M12 2.500l2.900 6.100 6.600.8-4.900 4.600 1.300 6.600L12 17.300l-5.900 3.300 1.300-6.600L2.500 9.400l6.600-.8z"/></svg>`).join(''); return d; };
const bar = (part, text) => { const d = el('div', 'bar'), b = el('b'); b.style.width = clamp(part, 0, 1) * 100 + '%'; d.append(b, el('span', '', text)); return d; };
const portrait = (kind, locked) => {
  const k = canvas(220), g = k.getContext('2d'), tint = [[255, 120, 90], [130, 200, 100], [255, 190, 60], [240, 150, 190], [110, 170, 235], [180, 140, 230]][kind];
  const h = newHide({ i: 0 }, B / 2, B / 2); h.kind = kind; fill(h, locked ? [70, 50, 110] : tint); g.scale(220 / B, 220 / B); drawCritter(g, h, { blink: locked ? 1 : 0, smile: locked ? 0 : 1 }); return k;
};
// how close the next critter is; nothing when all are found
const toCritter = level => {
  const z = ZOO.find(z => z.level > level); if (!z) return null;
  const from = [...ZOO].reverse().find(z => z.level <= level).level, left = z.level - level; return bar((level - from) / (z.level - from), `New critter in ${left}`);
};
const known = () => ZOO.filter(z => z.level <= G.level).length;

// ---------- critter book: saved as {sceneId: [{k: kind, p: paint}, ...]}, one entry a find, at most 3 ----------
const bookOf = () => { const b = P.get('book', null); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };
const thirds = (b, i) => { const v = b[SCENES[i].id]; return Array.isArray(v) ? v.slice(0, 3) : []; };
const savedIn = b => SCENES.filter((_, i) => thirds(b, i).length > 2).length;
const goldOf = () => { const g = P.get('gold', null); return g && typeof g === 'object' && !Array.isArray(g) ? g : {}; };      // {sceneId: 1}: a chameleon caught in a saved picture
// the paint of a found critter, averaged over its body in 8x8 cells
const snap = h => {
  const d = h.g.getImageData(0, 0, PX, PX).data, a = ZOO[h.kind].alpha, n = PX / SNAP, sums = [], all = [0, 0, 0, 0];
  for (let cy = 0; cy < SNAP; cy++) for (let cx = 0; cx < SNAP; cx++) {
    const s = [0, 0, 0, 0];
    for (let y = cy * n; y < (cy + 1) * n; y += 2) for (let x = cx * n; x < (cx + 1) * n; x += 2) { const o = y * PX + x, w = a[o] / 255; for (let c = 0; c < 3; c++) s[c] += d[o * 4 + c] * w; s[3] += w; }
    sums.push(s); for (let c = 0; c < 4; c++) all[c] += s[c];
  }
  const out = sums.flatMap(s => { const k = s[3] > 1 ? s : all; return [0, 1, 2].map(c => Math.round(k[c] / Math.max(1e-6, k[3]))); });
  return btoa(String.fromCharCode(...out));
};
const unsnap = (h, p) => {
  try { const b = atob(p); if (b.length !== SNAP * SNAP * 3) return;
    const k = canvas(SNAP), g = k.getContext('2d'), im = g.createImageData(SNAP, SNAP);
    for (let i = 0; i < SNAP * SNAP; i++) { for (let c = 0; c < 3; c++) im.data[i * 4 + c] = b.charCodeAt(i * 3 + c); im.data[i * 4 + 3] = 255; }
    g.putImageData(im, 0, 0); h.g.save(); h.g.setTransform(1, 0, 0, 1, 0, 0); h.g.imageSmoothingQuality = 'high'; h.g.drawImage(k, 0, 0, PX, PX); h.g.restore(); h.dirty = true;
  } catch { }
};
const bookCritter = e => { const k = canvas(140), g = k.getContext('2d'), h = newHide({ i: 0 }, B / 2, B / 2); h.kind = e.k; unsnap(h, e.p); g.scale(140 / B, 140 / B); drawCritter(g, h, { smile: 1 }); return k; };
// one picture of the book: grey, a coloured third for each find, and in each third the critter found there, in the paint it hid with
const page = (i, list, o = {}) => {
  const d = el('div', 'page' + (list.length > 2 ? ' saved' : '')), grey = el('i', 'grey'), col = el('i', 'col'), part = n => `inset(0 ${100 - n * 100 / 3}% 0 0)`;
  grey.style.backgroundImage = col.style.backgroundImage = `url(scenes/${SCENES[i].id}_b.jpg)`;
  col.style.clipPath = part(o.from ?? list.length); d.append(grey, col);
  if (o.from != null && o.from !== list.length) requestAnimationFrame(() => requestAnimationFrame(() => { col.style.clipPath = part(list.length); }));      // the new third fills with colour
  list.forEach((e, n) => { if (!ZOO[e?.k]) return; const k = bookCritter(e); k.className = 'c' + n + (n === o.from ? ' hop' : ''); d.append(k); });
  if (o.gold) d.classList.add('gold');
  d.setAttribute('role', 'img'); d.setAttribute('aria-label', `${SCENES[i].name}: ${list.length} of 3${o.gold ? ', gold frame' : ''}`); d.dataset.n = list.length; return d;
};
// a find in the book; nothing when the picture is saved already
const addFind = h => {
  const b = bookOf(), i = h.scene, id = SCENES[i].id, had = thirds(b, i);
  if (had.length > 2) return { i, had, list: had };
  const list = [...had, { k: h.kind, p: snap(h) }]; P.set('book', { ...b, [id]: list }); return { i, had, list };
};
// Saves from before the book: every picture played in the old round of 12 counts as a find, without its critter.
// Done once for each store (the flag bookFrom is never brought over from a visit without the CrazyGames SDK), and again whenever the book is empty
// past picture 1: an old save first opened without the SDK must not end up with an empty book. Merged like two saves: the longer list wins.
const oldBook = () => {
  const has = bookOf(); if (P.get('bookFrom', null) != null && (G.level < 2 || Object.values(has).some(v => Array.isArray(v) && v.length))) return;
  const b = {}; for (let L = 1; L < G.level; L++) { const id = SCENES[(L - 1) % SCENES.length].id; if ((b[id] ||= []).length < 3) b[id].push({}); }
  P.set('book', P.merge('book', has, b)); P.set('bookFrom', G.level);
};
const book = () => {
  G.token++; G.running = false; $('clock').textContent = ''; say(''); tools(row());
  const b = bookOf(), gold = goldOf(), grid = el('div', 'book'), n = SCENES.filter(s => gold[s.id]).length; SCENES.forEach((s, i) => grid.append(page(i, thirds(b, i), { gold: gold[s.id] })));
  const pair = el('div', 'pair'); pair.append(btn('Keep looking', () => { G.attempt = 0; solo(); }, 'go'), btn('Back', menu));
  card('Critter book', `${savedIn(b)} of ${SCENES.length} pictures saved${n ? `, ${n} with a gold frame` : ''}`, true, grid, pair);
};

// ---------- seek ----------
const LINES = { 1: 'Someone is hiding in here. Tap them.', 2: 'This one uses paint. Look for the eyes.', 3: 'Eyes shut now. Wait for a peek.', 4: 'Wrong taps cost 2 seconds.' };
const HOW = { chameleon: 'A chameleon is in here. Find it, then catch it!', dark: 'Drag the torch. In its light they hold their breath, then gasp!', trio: 'Three of them this time.', runner: 'This one runs when it panics.' };
const seek = (hides, kind, type = 'normal', limit = LIMIT[type], every = 5) => {
  closeCard(); G.token++;
  Object.assign(G, { mode: 'seek', hides, h: hides[0], kind, type, t: 0, limit, nervous: limit * .5, every, running: true, rev: 0, peek: false, lost: 0, light: { x: W / 2, y: H / 2, k: matchMedia('(pointer:coarse)').matches ? DARK.touch : 1 } });
  hides.forEach((h, i) => { h.found = h.ran = h.moved = h.tapRan = false; h.run = h.paintTo = null; h.air = 1; h.gasp = 0; h.shift = i * 1.9; });
  setAim(true); P.play(true);
  say(kind === 'solo' ? LINES[G.level] || HOW[type] || `Picture ${G.level}` : kind === 'daily' ? `Daily hunt, ${G.daily.times.length + 1} of 3. ${HOW[type] || ''}` : 'A critter is hiding in here. Tap it.');
  if (kind !== 'solo') return tools(row());
  const n = thirds(bookOf(), G.h.scene).length, side = el('div', 'side'); if (G.level > 1) side.append(el('p', '', n > 2 ? `${SCENES[G.h.scene].name}: saved` : `${SCENES[G.h.scene].name}: ${n} of 3 in your book`));      // only where the picture leaves an empty panel beside it
  if (G.level < 4) return tools(side);
  const to = toCritter(G.level); if (to) side.append(to); side.append(row(btn('Daily hunt', daily)));
  tools(side, row(btn('Hide your own', startHide)));
};
// again: what Try again does when the file did not come
const wait = async (p, again) => { const id = ++G.token; G.running = false; say('Rolling out the clay'); try { const v = await p; return id === G.token ? v : null; } catch { if (id === G.token) card('No connection', 'The picture did not load.', false, btn('Try again', again, 'go')); return null; } };
const bots = (sc, type, skill, seed, size, kinds, hide = botHide) => { const a = []; for (let i = 0; i < (type === 'trio' ? 3 : 1); i++) a.push(hide(sc, skill, seed + i * 101, { away: a, size, kinds })); return a; };
const solo = async () => {
  G.duel = null; G.moved = false; closeCard(); const L = G.level, type = typeOf(L), sc = await wait(need(sceneOf(L)), solo); if (!sc) return;
  const step = L < SMART.from ? L : Math.max(SMART.from - 1, Math.min(L, 11) - (G.attempt || 0));      // not found: the next try is one step easier; 11 is where skillOf stops growing
  const seed = L * 7919 + 13 + (G.attempt || 0) * 577;
  G.skill = skillOf(step); G.smart = step >= SMART.from;      // a chameleon paints its new place as well as the bots of this picture
  seek(L === 1 ? [botHide(sc, 0, seed, { first: true })] : bots(sc, type, skillOf(step), seed, sizeOf(L), Math.max(2, known()), step < SMART.from ? botHide : smartHide), 'solo', type, LIMIT[type], L < 3 ? 0 : Math.min(6, 1.2 + L * .4));
  need(sceneOf(L + 1)).catch(() => { });      // the next picture loads while this one is played
};
const guess = e => {
  if (G.hides.some(h => h.tapRan && h.run && h.run.k * CHAM.run < CHAM.seen)) return;      // the second half of a double tap: neither a catch nor a miss
  const p = toScene(e), slack = 14 / G.view.z; let far = 1e9;
  for (const h of G.hides) {
    if (h.found) continue;
    const l = toLocal(h, ...p), s = slack / h.size; far = Math.min(far, Math.hypot(h.x - p[0], h.y - p[1]));
    if (inside(h, l) || [0, 1, 2, 3, 4, 5, 6, 7].some(i => inside(h, [l[0] + Math.cos(i * .785) * s, l[1] + Math.sin(i * .785) * s]))) {
      if (G.type === 'chameleon' && !h.tapRan) { escape(h, true); bubble(e, 'Eek!'); return; }      // the first right tap: it runs
      h.found = true; h.run = h.paintTo = null; const left = G.hides.filter(q => !q.found).length;
      if (!left) { G.h = h; return finishSeek(true); }
      P.sfx('found'); bubble(e, 'Got one!'); say(left === 1 ? 'One more.' : `${left} more.`); return;
    }
  }
  G.t += WRONG_TAP_COST; G.lost += WRONG_TAP_COST; P.sfx('wrong_tap'); bubble(e, `${far < 190 ? 'Hot!' : far < 360 ? 'Warm' : 'Cold'} -${WRONG_TAP_COST} s`);
  if (G.type === 'runner' && far < 360) bolt(G.hides[0]);
};
const starsFor = (type, t) => t <= STARS[type][0] ? 3 : t <= STARS[type][1] ? 2 : 1;
const finishSeek = found => {
  G.running = false; if (!found) G.h = G.hides.find(h => !h.found) || G.h;
  G.h.run = G.h.paintTo = null; G.mode = 'reveal'; G.rev = 0; G.token++; setAim(); $('clock').textContent = ''; say(''); tools(row()); P.sfx(found ? 'found' : 'lost'); P.play(false);
  const t = Math.min(G.t, G.limit); ({ solo: endSolo, daily: endDaily, duel: endDuel, pass: endPass })[G.kind](found, t);
};
const endSolo = (found, t) => {
  if (!found) { G.attempt = (G.attempt || 0) + 1; return later(() => card('You looked right past me', G.type === 'chameleon' ? 'After it runs, look for colours that do not fit the picture.' : G.type === 'dark' ? 'Keep the torch on one place for a moment. Out of breath, they open their eyes.' : 'Watch for a peek. They cannot keep their eyes shut for long.', false, btn('Try again', solo, 'go'), btn('Skip this one', next))); }
  const n = starsFor(G.type, t); P.set('stars', P.get('stars', 0) + n);
  const L = G.level, z = ZOO.find(z => z.level > L), from = [...ZOO].reverse().find(z => z.level <= L).level, turn = L >= 3 && !P.get('hidden', false);
  const offer = L >= 6 && !turn && z?.level !== L + 1 && !dailyNow() && P.get('offered', '') !== today();      // the daily hunt is offered once a day, and never in the way of a new critter
  const f = addFind(G.h), saved = f.had.length === 2, id = SCENES[f.i].id, gold = G.type === 'chameleon' && f.list.length > 2 && !goldOf()[id];      // the book first: leaving from the card keeps the find
  if (gold) P.set('gold', { ...goldOf(), [id]: 1 });
  advance(); G.moved = true;                      // saved now: leaving from this card does not repeat the picture
  later(() => { if (n === 3 || saved || gold) P.sfx('win', .8); if (saved || gold) P.happy();
    if (offer) P.set('offered', today());
    const pic = page(f.i, f.list, { from: f.had.length, gold: goldOf()[id] }), name = SCENES[f.i].name, all = savedIn(bookOf()), left = 3 - f.list.length;
    if (saved && !calm) { pic.classList.add('dance'); setTimeout(() => pic.classList.remove('dance'), 2000); }
    const line = gold ? `You caught the chameleon: a gold frame for ${name}!` : saved ? all === SCENES.length ? `${name} saved! All ${all} pictures are back in colour.` : `${name} saved! ${all} of ${SCENES.length} in your critter book.`
      : f.had.length > 2 ? `${name} is saved already. ${all} of ${SCENES.length} in your critter book.` : `${name}: ${f.list.length} of 3. ${left === 1 ? 'One more' : 'Two more'} and the picture is saved.`;
    card(`Found in ${sec(t)}`, '', false, stars(n), pic, el('p', '', line), (turn || offer) && el('p', 'more', turn ? 'Think you can hide better than that?' : 'The daily hunt is on: three pictures, the same for everyone.'),
      z && bar((L + 1 - from) / (z.level - from), z.level - L === 1 ? 'New critter!' : `New critter in ${z.level - L - 1}`),
      picks(turn && btn('Your turn to hide', z && z.level - L === 1 ? next : () => { G.moved = false; startHide(); }, 'go'), btn('Next picture', next, turn ? '' : 'go'), offer && btn('Daily hunt', daily))); });
};
const advance = () => { if (G.moved) { G.moved = false; return; } G.level++; G.attempt = 0; P.set('level', G.level); };
const next = () => {
  advance(); const i = ZOO.findIndex(z => z.level === G.level); if (i < 1) return solo();
  P.sfx('win'); P.happy(); G.token++;
  const k = portrait(i); k.style.cssText = 'width:170px;margin:auto;display:block';
  card(`New critter: ${ZOO[i].name}`, 'You can hide as this one now.', true, k, btn('Hide it', () => { G.kindWanted = i; startHide(); }, 'go'), btn('Next picture', solo));
};

// ---------- daily hunt: three pictures, the same for everybody ----------
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, '0')).join('-'); };
const dayNumber = s => Math.round(Date.UTC(...s.split('-').map((v, i) => i === 1 ? v - 1 : +v)) / 864e5);
const DAILY = [['normal', .5], ['dark', .6], ['trio', .72]];
const dailyNow = () => { const d = P.get('daily', null); return d && d.day === today() && Array.isArray(d.times) ? d : null; };
const daily = () => {
  const d = dailyNow(); if (d && d.times.length > 2) { G.running = false; G.token++; return dailyCard(d, true); }      // the round behind the card stops
  const old = P.get('daily', null), run = old && old.times?.length > 2 && dayNumber(today()) - dayNumber(old.day) === 1 ? (old.streak || 1) + 1 : 1;
  G.duel = null; G.daily = d || { day: today(), times: [], found: [], streak: run };      // left in the middle: goes on with the next picture
  if (G.daily.times.length) dailyRound(); else dailyStart();
};
const dots = found => { const e = el('div', 'dots', DAILY.map((_, i) => i >= found.length ? '\u{26AA}' : found[i] ? '\u{1F7E2}' : '\u{1F534}').join('')); e.setAttribute('aria-hidden', 'true'); return e; };      // one circle a picture
const dailyScene = () => need((dayNumber(G.daily.day) * 5 + G.daily.times.length * 4 + 1) % SCENES.length);
const dailyStart = async () => {
  closeCard(); const sc = await wait(dailyScene(), dailyStart); if (!sc) return;
  Object.assign(G, { mode: 'cover', h: newHide(sc), hides: [] }); setAim(true); $('clock').textContent = ''; say(''); tools(row()); const run = G.daily.streak;
  card('Daily hunt', 'Three pictures, the same for everyone today. New ones come tomorrow.', false, dots([]), el('p', '', run > 1 ? `Finish all three: that makes ${run} days in a row.` : 'Come back every day and your row of days grows.'), btn('Start', dailyRound, 'go'));
};
const dailyRound = async () => {
  closeCard(); const i = G.daily.times.length, n = dayNumber(G.daily.day), sc = await wait(dailyScene(), dailyRound); if (!sc) return;
  seek(bots(sc, DAILY[i][0], DAILY[i][1], n * 31 + i * 7 + 5, 1, ZOO.length), 'daily', DAILY[i][0]);
};
const endDaily = (found, t) => {
  const d = G.daily = { ...G.daily, times: [...G.daily.times, Math.round((found ? t : G.limit) * 10) / 10], found: [...foundIn(G.daily), found] }, n = d.times.length; P.set('daily', d);
  later(() => { if (n > 2) { P.sfx('win'); dailyCard(d); } else card(found ? `Found in ${sec(t)}` : 'That one got away', `${3 - n} more to go.`, false, dots(foundIn(d)), btn('Next picture', dailyRound, 'go')); }, found ? 1050 : 2000);   // a missed critter stays in sight for a moment
};
const foundIn = d => d.found || d.times.map((t, i) => t < LIMIT[DAILY[i][0]]);      // saves before 2026-12-22 have only the times
const dailyCard = (d, full) => {
  const total = sec(d.times.reduce((a, b) => a + b, 0)), hits = foundIn(d), line = dots(hits), run = d.streak || 1;
  const text = `Hidoodle daily hunt, ${d.day}\n${line.textContent} ${total}${P.canLink() && P.canLeave() ? '\n' + location.href.split('#')[0] : ''}`;
  const b = btn('Copy my result', async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = text; } }), legend = el('div', 'legend');
  legend.append(line, el('span', '', 'Green: found. Red: missed.'));
  const pair = el('div', 'pair'); pair.append(btn('Keep playing', solo, 'go'), b);
  card('Daily hunt done', `${hits.filter(Boolean).length} of 3 found, ${total}.`, full, legend, el('p', '', `Days in a row: ${run}. Come back tomorrow!`), pair);
};

// ---------- hide ----------
const startHide = async () => {
  P.room(null); closeCard(); const sc = await wait(need(((G.h ? G.h.scene : 0) + 1) % SCENES.length), startHide); if (!sc) return;
  const h = newHide(sc); h.kind = G.kindWanted ?? Math.min(known() - 1, P.get('kind', 0)); G.kindWanted = null; h.rot = upright();
  Object.assign(G, { mode: 'place', h, hides: [h], running: false, peek: false, undo: [], color: null, size: 2, strokes: 0 });      // the large brush: with it Fill and 12 touches are enough for about 60%
  $('clock').textContent = ''; setAim(true); P.play(true); placeTools(); changed = performance.now();
};
const changeScene = async i => { const sc = await wait(need(i), () => { closeCard(); changeScene(i); }); if (sc) { G.h.sc = sc; G.h.scene = i; placeTools(); } };
const placeTools = () => {
  say(G.strokes ? 'Moved? Check the colours again.' : 'Drag your critter to a sneaky spot, then paint it.');
  const strip = el('div', 'strip'); if (!G.strokes) SCENES.forEach((s, i) => { const b = btn('', () => changeScene(i), 'thumb', { 'aria-label': s.name, 'aria-pressed': i === G.h.scene }); b.style.backgroundImage = `url(scenes/${s.id}_t.jpg)`; strip.append(b); });
  const at = $('tools').querySelector('.strip')?.scrollLeft || 0;
  tools(G.strokes ? row() : strip, row(known() > 1 && btn('Critter', () => { G.h.kind = (G.h.kind + 1) % known(); G.h.dirty = true; P.set('kind', G.h.kind); }), btn('Turn', () => { G.h.rot += Math.PI / 8; }), btn('Paint', startPaint, 'go')));
  strip.scrollLeft = at;
};
const startPaint = () => { closeCard(); G.token++; G.mode = 'paint'; setAim(); P.play(true); paintTools(); paintHelp(); };
const paintHelp = () => say(G.peek ? 'Touch the critter: it takes the colour behind your finger.' : !G.color ? 'Touch the picture to pick up a colour.' : !G.strokes ? 'Rub it onto your critter, or Fill paints it all.' : 'Press Peek and touch the critter again: it copies what is behind.');
let meter, swatch;
const newMeter = () => { const m = el('div', 'meter'); m.append(el('b'), el('span')); return m; };
const setMeter = (m, part, text) => { m.firstChild.style.width = part * 100 + '%'; m.lastChild.textContent = text; };
const paintTools = () => {
  swatch = el('div'); swatch.id = 'swatch'; swatch.style.background = G.color ? css(G.color) : ''; meter = newMeter();
  const size = BRUSH.map((b, i) => { const x = btn('', () => { G.size = i; paintTools(); }, 'dot', { 'aria-label': ['Small', 'Medium', 'Large'][i] + ' brush', 'aria-pressed': i === G.size }), d = el('i'); d.style.width = d.style.height = 8 + i * 9 + 'px'; x.append(d); return x; });
  tools(row(swatch, ...size, meter), row(btn('Undo', undo), btn('Fill', () => { if (!G.color) return paintHelp(); keep(); fill(G.h, G.color); stroked(); }),
    btn('Peek', () => { G.peek = !G.peek; paintTools(); paintHelp(); }, '', { 'aria-pressed': !!G.peek }), btn('Move', () => { G.mode = 'place'; G.peek = false; setAim(); placeTools(); }), btn('Done', finishPaint, 'go')));
  showScore();
};
const showScore = () => { const s = hiddenScore(G.h); G.score = s; setMeter(meter, s / 100, `Hidden ${s}%`); };
const keep = () => { G.undo.push(G.h.g.getImageData(0, 0, PX, PX)); if (G.undo.length > 12) G.undo.shift(); };
const undo = () => { const d = G.undo.pop(); if (d) { G.h.g.putImageData(d, 0, 0); G.h.dirty = true; showScore(); } };
const stroked = () => { G.strokes++; showScore(); paintHelp(); };
const finishPaint = () => { G.peek = false; G.mode = 'done'; G.token++; setAim(); P.set('hidden', true); say(''); tools(row()); hidden(); };
const hidden = () => {
  const s = G.score = hiddenScore(G.h), d = G.duel;
  card(`${s}% hidden`, s > 80 ? 'Nasty. Who has to find this?' : s > 60 ? 'Sneaky. Who gets to look?' : 'Bold choice. Who gets to look?', false,
    d || G.friendly ? btn(d ? 'Send it back' : 'Send to a friend', send, 'go') : btn('Face the seekers', face, 'go'),
    row(d || G.friendly ? btn('Face the seekers', face) : btn('Send to a friend', send), !d && btn('Pass it over', cover)), btn('Touch it up', startPaint));
};

// ---------- the hunt: bots with magnifying glasses look for the player's critter ----------
let breath;
const hunt = () => {
  closeCard(); G.token++;
  Object.assign(G, { mode: 'hunt', t: 0, running: true, seekers: [], told: false, busted: null, lesson: null, peekAt: 2.5, looked: Array.from({ length: 48 }, () => -10 - Math.random() * 10), hold: false, air: 1, gasp: 0, face: {}, score: hiddenScore(G.h) });
  setAim(); P.play(true); $('clock').classList.remove('low'); say('Open eyes inside a glass: caught. Hold anywhere to keep them shut.');
  breath = newMeter(); tools(row(breath)); setMeter(breath, 1, 'Breath');
};
// The first hunt starts with a lesson: the same seeker, ring and breath, but nobody can be caught and the player has to do each thing once.
const HOLD = matchMedia('(pointer:coarse)').matches ? 'Press and hold anywhere' : 'Hold the mouse button or Space';
const face = () => P.get('taught', false) ? hunt() : lesson(hunt);
const lesson = after => {
  hunt(); const s = newSeeker(); Object.assign(G, { seekers: [s], told: true, lesson: { n: 0, t: 0, after } }); $('clock').textContent = '';
  Object.assign(s, { mode: 'lesson', x: G.h.x > W / 2 ? -160 : W + 160, y: G.h.y });
  say('Here comes a seeker. The ring shows how sure it is.'); tools(row(breath), row(btn('Skip the lesson', () => { P.set('taught', true); after(); })));
};
const lessonStep = dt => {
  const L = G.lesson, s = G.seekers[0], h = G.h, held = G.hold, side = h.x > W / 2 ? -1 : 1, go = (n, text) => { L.n = n; L.t = 0; if (text) say(text); };
  const fly = (x, y, v) => { const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy), k = d < 1 ? 0 : Math.min(v, d * 4) * dt / d; s.x += dx * k; s.y += dy * k; s.tilt += (clamp(toScreen(dx, dy)[0] / 900, -.12, .12) - s.tilt) * Math.min(1, dt * 10); return d; };
  L.t += dt; G.face = { blink: 1, grow: held ? .97 : 1 };
  G.air = held ? Math.max(.12, G.air - dt / HUNT.breath) : Math.min(1, G.air + dt / 1.6); setMeter(breath, G.air, held ? 'Holding' : 'Breath'); breath.classList.toggle('low', G.air < .3);
  const near = () => fly(h.x + Math.cos(G.t * 2) * 16, h.y + Math.sin(G.t * 2.6) * 16, 420) < 60;
  if (L.n === 0) { if (near()) s.sus = Math.min(.7, s.sus + dt * .3); if (s.sus >= .7) go(1, `${HOLD}. It holds its breath and the ring shrinks.`); }
  else if (L.n === 1) { near(); s.sus = clamp(s.sus + dt * (held ? -.34 : .2), 0, .7); if (!s.sus) { P.sfx('win', .5); go(2, 'It saw nothing. Let go and breathe: out of breath, it gasps out loud.'); } }
  else if (L.n === 2) { fly(h.x + side * 330, h.y, 260); if (held) L.t = 0; if (L.t > 3) go(3, 'One more thing. It peeks every few seconds, and it squints first.'); }
  else if (L.n === 3) { if (L.t > 1.6 && near() && L.t > 3) { P.sfx('peek'); go(4, 'It squints. Hold now, or they see its eyes!'); } }
  else if (L.n === 4) {                         // a long squint, then the eyes open
    near(); G.face = held ? { blink: 1, grow: .97 } : { blink: .7, wig: calm ? 0 : Math.sin(G.t * 40) * .03 }; L.ok = held ? (L.ok || 0) + dt : 0;
    if (L.ok > .9) { P.sfx('win', .6); return lessonOver(); }
    if (!held && L.t > 2.6) { P.sfx('gasp'); go(5, 'Open eyes inside a glass: caught. Not this time. Try again.'); }
  } else { near(); s.sus = 1; G.face = { wide: true, look: 0 }; if (L.t > 2.4) { s.sus = 0; go(2); L.t = 2.4; } }
};
const lessonOver = () => {
  const after = G.lesson.after; P.set('taught', true); G.running = false; G.token++; G.hold = false; say(''); tools(row());
  card('You know the trick', 'Better paint fills the ring slower. Last 45 seconds for three stars.', false, btn(after === hunt ? 'Start the hunt' : 'Hide your own', after, 'go'), btn('Show me again', () => lesson(after)));
};
const teach = async () => { closeCard(); const sc = await wait(need(G.h ? G.h.scene : 0), teach); if (!sc) return; const h = botHide(sc, .8, 44, { kinds: known() }); Object.assign(G, { h, hides: [h], duel: null }); setAim(true); lesson(startHide); };
// roam: sweep the picture, always to the place nobody has looked at for longest. come: walk up to something suspicious.
// feel: grope around it, slower and closer, until sure or bored. A seeker remembers the place, checks it again later and calls others.
const CELL = 150, between = ([a, b]) => a + Math.random() * (b - a);
const eyesAt = h => { const e = ZOO[h.kind].eyes; return toWorld(h, (e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2); };
const newSeeker = () => { const side = G.seekers.length % 2, s = { x: side ? W + 160 : -160, y: 200 + Math.random() * 800, sus: 0, rest: 0, tilt: 0, turn: 0, saw: 0, bored: 0, again: 0 }; roam(s); return s; };
const roam = s => {
  let best = -1e9; s.mode = 'roam';
  G.looked.forEach((seen, i) => { const x = (i % 6 + .5) * CELL, y = ((i / 6 | 0) + .5) * CELL, taken = G.seekers.some(q => q !== s && Math.hypot(q.tx - x, q.ty - y) < 260), v = G.t - seen - Math.hypot(x - s.x, y - s.y) / 55 + Math.random() * 9 - (taken ? 14 : 0); if (v > best) { best = v; s.tx = x + (Math.random() - .5) * 60; s.ty = y + (Math.random() - .5) * 60; } });
};
const come = (s, x, y, miss) => { s.mode = 'come'; s.rest = 0; s.tx = clamp(x + (Math.random() - .5) * miss, 40, W - 40); s.ty = clamp(y + (Math.random() - .5) * miss, 40, H - 40); };
const feel = (s, x, y) => { s.mode = 'feel'; s.spot = { x, y }; s.until = G.t + between(HUNT.feel); s.called = false; P.sfx('paint_smear', .6); if (!G.told) { G.told = true; say('The ring is filling. Hold now, let go before it gasps!'); } };
const huntStep = dt => {
  const h = G.h, held = G.hold && G.gasp <= 0;
  $('clock').textContent = `${Math.floor(G.t)}/${HUNT.time}`;
  if (held) { G.air -= dt / HUNT.breath; if (G.air <= 0) { G.air = 0; G.gasp = HUNT.gasp; G.hold = false; P.sfx('gasp'); } } else { G.gasp -= dt; if (G.gasp <= 0) G.air = Math.min(1, G.air + dt / HUNT.refill); }
  setMeter(breath, G.air, G.gasp > 0 ? 'Gasp!' : held ? 'Holding' : 'Breath'); breath.classList.toggle('low', G.air < .3);
  if (G.busted) return bust(dt);
  // the eyes: a squint warns, then it peeks; holding the breath keeps them shut
  if (held) G.peekAt = Math.max(G.peekAt, G.t + HUNT.rested);
  const since = G.t - G.peekAt, loud = G.gasp > 0, eyes = loud || since >= 0; if (since > HUNT.open) G.peekAt = G.t + between(HUNT.peek);
  if (!loud && since >= 0 && since < dt) P.sfx('peek', .8);
  G.face = loud ? { wide: true, look: Math.sin(G.t * 9) } : held ? { blink: 1, grow: .97 } : { blink: eyes ? 0 : since > -HUNT.squint ? .7 : 1, look: Math.sin(G.t * 1.7) > .3 ? 1 : -.4, wig: since > -HUNT.squint && since < 0 && !calm ? Math.sin(G.t * 40) * .03 : 0 };
  const [best, worst, curve] = HUNT.paint, paint = (best + ((100 - G.score) / 100) ** curve * worst) * (1 + G.t / HUNT.heat), [ex, ey] = eyesAt(h);
  if (G.seekers.length < HUNT.seekersAt.filter(t => t <= G.t).length) { G.seekers.push(newSeeker()); P.sfx('wrong_tap', .6); }
  for (const s of G.seekers) {
    const away = Math.hypot(s.x - h.x, s.y - h.y), inGlass = HUNT.lens / ZOOM, part = clamp((inGlass + 58 - away) / 70, 0, 1), over = part > 0;   // how much of the critter is inside the glass
    s.sus = Math.max(0, s.sus + dt * (!over ? -.2 : held ? paint * HUNT.held - HUNT.calm : paint * part));
    if (over && !s.over && !eyes) G.peekAt = Math.max(G.peekAt, G.t + HUNT.freeze); s.over = over;       // it freezes for a moment when a glass arrives: time to react
    s.eyes = eyes && Math.hypot(s.x - ex, s.y - ey) < inGlass + 6 ? (s.eyes || 0) + dt : 0; const seen = s.eyes > .15;
    if (seen || s.sus >= 1) { G.busted = { s, t: .8, at: G.t, why: seen ? loud ? 'It ran out of breath right under the glass.' : 'It peeked right under the glass.' : G.score < 60 ? `The ring filled up fast: the paint is only ${G.score}% right.` : 'The ring filled up. Hold your breath sooner.' }; s.sus = 1; P.sfx('gasp'); return; }
    // what it noticed
    if (over && s.sus > .15 && s.mode !== 'feel' && G.t > s.bored) feel(s, h.x + (Math.random() - .5) * 110, h.y + (Math.random() - .5) * 110);
    else if (s.mode === 'roam' && (eyes && away < HUNT.sight || loud && away < 2 * HUNT.sight) && G.t > s.bored && G.t - s.saw > 3) { s.saw = G.t; come(s, h.x, h.y, 170); }
    else if (s.mode === 'roam' && s.again && G.t > s.again) { s.again = 0; come(s, s.spot.x, s.spot.y, 60); }
    // where it goes
    let speed = HUNT.speed * (1 + G.t / 120);
    if (s.mode === 'feel') {
      const k = Math.min(1, dt * s.sus * 1.5); s.spot.x += (h.x - s.spot.x) * k; s.spot.y += (h.y - s.spot.y) * k;
      s.turn += dt * 3.4; const r = 80 - 45 * Math.min(1, s.sus); s.tx = s.spot.x + Math.cos(s.turn) * r; s.ty = s.spot.y + Math.sin(s.turn * 1.3) * r; speed = 170;
      if (s.sus > .5 && !s.called) { s.called = true; const q = G.seekers.filter(q => q !== s && q.mode === 'roam').sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y))[0]; if (q) come(q, s.spot.x, s.spot.y, 120); }
      if (G.t > s.until) { if (s.sus > .35) s.until = G.t + 1; else { s.bored = G.t + 2.5; s.again = G.t + between(HUNT.again); roam(s); } }
    }
    const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
    if (s.rest > 0) s.rest -= dt;
    else if (d < 14 && s.mode !== 'feel') { if (s.mode === 'come') feel(s, s.x, s.y); else { s.rest = .15 + Math.random() * .4; roam(s); } }
    else if (d > 1) { const v = Math.min(speed, d * 5) * dt; s.x += dx / d * v; s.y += dy / d * v; }
    s.tilt += ((s.mode === 'feel' ? Math.sin(G.t * 7) * .16 : clamp(toScreen(dx, dy)[0] / 900, -.12, .12)) - s.tilt) * Math.min(1, dt * 10);
    G.looked.forEach((_, i) => { if (Math.hypot((i % 6 + .5) * CELL - s.x, ((i / 6 | 0) + .5) * CELL - s.y) < 110) G.looked[i] = G.t; });
  }
  if (G.t >= HUNT.time) finishHunt(null);
};
// the seeker has it: everybody sees why before the card comes
const bust = dt => { const b = G.busted, h = G.h, k = Math.min(1, dt * 9); b.t -= dt; b.s.x += (h.x - b.s.x) * k; b.s.y += (h.y - b.s.y) * k; b.s.tilt *= 1 - k; G.face = { wide: true, look: 0 }; if (b.t <= 0) { const why = b.why, at = b.at; G.busted = null; finishHunt(why, at); } };
const finishHunt = (why, at = G.t) => {
  const t = Math.min(at, HUNT.time), id = SCENES[G.h.scene].id, best = P.get('hunt', {}), old = best[id] || 0, n = HUNT.stars.filter(s => t >= s).length;
  G.running = false; G.mode = 'reveal'; G.rev = 0; G.token++; setAim(); $('clock').textContent = ''; say(''); tools(row()); P.sfx(why ? 'lost' : 'win'); P.play(false);
  if (t > old) { best[id] = Math.round(t * 10) / 10; P.set('hunt', best); }
  later(() => { if (!why) P.happy();
    const friend = G.duel || G.friendly, better = cls => btn('Paint it better', startPaint, cls);
    card(why ? `Caught after ${sec(t)}` : 'They gave up!', `${why || 'A whole minute in plain sight.'} ${t > old && old ? 'Your best on this picture.' : old ? `Your best here: ${sec(Math.max(t, old))}.` : ''}`, false, stars(n),
      friend || !why ? btn(G.duel ? 'Send it back' : 'Send to a friend', send, 'go') : better('go'), row((friend || !why) && better(''), btn('Try again', hunt), !friend && btn('New picture', startHide)), !friend && btn('Back to looking', solo)); });
};

// ---------- friends ----------
const cover = () => { G.mode = 'cover'; card('No peeking', `Let the seeker take over. They get ${LIMIT.friend} seconds, and every wrong tap costs ${WRONG_TAP_COST}.`, true, btn('I am the seeker', () => seek([G.h], 'pass', 'normal', LIMIT.friend), 'go')); };
const endPass = (found, t) => { const was = G.last; G.last = t; later(() => card(found ? 'Gotcha!' : 'Still hidden!', `It survived ${sec(t)}.${was == null ? ' Can you hide longer?' : ` The round before: ${sec(was)}.`}`, false, btn('Swap. Now you hide', startHide, 'go'), btn('Play alone', solo))); };
// One exchange of links is one duel: both hide once, the critter that stayed hidden longer wins. The one who hid first sees the result first, the other in the rematch link.
const tenths = t => Math.round(t * 10);
const verdict = (mine, theirs) => mine > theirs ? 'You win this one!' : mine < theirs ? 'They win this one' : 'A draw';
const lasted = (mine, theirs, d) => `Yours lasted ${sec(mine)}, theirs ${sec(theirs)}. Score ${d.me}:${d.them}.`;
const DUEL = ['You hide a critter and send the link.', 'Your friend looks for it, then hides one for you.', 'The critter that stays hidden longer wins.'];
const steps = lines => { const list = el('ol'); for (const s of lines) list.append(el('li', '', s)); return list; };
const startDuel = () => { G.duel = null; G.friendly = true; startHide(); };
const duelRules = () => {
  card('How a duel works', '', true, steps(DUEL), el('p', '', 'Same time, or nobody found: a draw.'), btn('Hide my critter', startDuel, 'go'), btn('Back', menu));
};
const receive = h => {
  G.token++; const d = G.duel = h.duel;
  Object.assign(G, { mode: 'cover', h, hides: [h], running: false }); setAim(true); $('clock').textContent = ''; say(''); tools(row());
  d.key = [h.scene, h.kind, Math.round(h.x), Math.round(h.y), d.last, d.me, d.them].join();      // an answer link counts once: opened again, it shows the result it gave
  const was = d.got === 'answer' && P.get('played', null);
  if (was && was.key === d.key) { Object.assign(d, { me: was.me, them: was.them, last: was.last, prev: was.prev, send: 'rematch' });
    return card(verdict(d.prev, d.last), `${lasted(d.prev, d.last, d)} This duel is over.`, false, btn('Rematch', startHide, 'go'), btn('Play alone', solo)); }
  const go = btn('Start looking', () => seek([h], 'duel', 'normal', LIMIT.friend), 'go'), unseen = d.last >= LIMIT.friend, tally = d.me + d.them ? ` Score ${d.me}:${d.them}.` : '';
  if (d.got === 'first') card('Someone is hiding from you', `Find the critter in ${LIMIT.friend} seconds, then hide one back. The one that stays hidden longer wins.`, false, go);
  else if (d.got === 'answer') card(unseen ? 'They never found you!' : `They found you in ${sec(d.last)}`, `Your turn to look. Find theirs ${unseen ? '' : 'faster '}and you win.${tally}`, false, go);
  else { if (d.last > d.prev) P.sfx('win'); card(verdict(d.last, d.prev), `${lasted(d.last, d.prev, d)} They want a rematch and are hiding already.`, false, go); }
};
const endDuel = (found, t) => {
  const d = G.duel, over = d.got === 'answer'; t = tenths(found ? Math.min(t, LIMIT.friend - .1) : t) / 10;      // the full time means nobody found it, also for the friend
  if (over) { const mine = d.last; if (mine > t) d.me++; else if (mine < t) d.them++; Object.assign(d, { last: t, prev: mine, send: 'rematch' }); P.set('played', { key: d.key, me: d.me, them: d.them, last: t, prev: mine }); } else Object.assign(d, { last: t, prev: 0, send: 'answer' });
  later(() => {
    if (over && d.prev > t) P.sfx('win');
    card(over ? verdict(d.prev, t) : found ? 'Gotcha!' : 'Still hidden!', over ? lasted(d.prev, t, d) : `Theirs lasted ${sec(t)}. ${found ? 'Hide yours: if it stays hidden longer, you win.' : 'Hide yours so well that they give up too, and it is a draw.'}`, false,
      btn(over ? 'Rematch' : 'Hide one back', startHide, 'go'), btn('Play alone', solo)); }, found ? 1050 : 2000);
};
const link = (label, href) => { const a = el('a', 'button', label); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; };
const qrPicture = text => {
  const q = window.qrcode(0, 'L'); q.addData(text); q.make(); const n = q.getModuleCount(), k = canvas((n + 8) * 4), g = k.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, k.width, k.height); g.fillStyle = '#000'; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * 4, (y + 4) * 4, 4, 4);
  k.setAttribute('role', 'img'); k.setAttribute('aria-label', 'QR code with the link'); const f = el('div', 'qr'); f.append(k, el('span', '', 'Same room? Scan this.')); return f;
};
const send = () => {
  const code = encode(G.h), d = G.duel, url = P.canLink() ? P.link(code) : null, e = encodeURIComponent; P.room(code);
  const mine = d && (d.last >= LIMIT.friend ? 'I could not find yours.' : `Found yours in ${sec(d.last)}.`);
  const words = d ? d.send === 'rematch' ? `${mine} Mine lasted ${sec(d.prev)}. Score ${d.me}:${d.them}, me first. Rematch, find me:` : `${mine} Now find mine. The one that stays hidden longer wins:` : `I am hiding in this picture. Find me in ${LIMIT.friend} seconds:`, text = `${words} ${url || code}`;
  const box = el('textarea'); box.readOnly = true; box.hidden = true; box.value = text; box.setAttribute('aria-label', 'Text for your friend');
  const copy = btn(url ? 'Copy link' : 'Copy code', async () => { try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied. Paste it in a chat'; } catch { box.hidden = false; box.focus(); box.select(); copy.textContent = 'Copy the text below'; } }, 'go');
  const share = url && P.canShare() && btn('Choose an app', async () => { try { await navigator.share({ text: words, url }); } catch (x) { if (x.name !== 'AbortError') { share.remove(); copy.click(); } } }, 'go'); if (share) copy.className = '';
  const ways = el('div', 'ways'); ways.append(...[share, copy, box, url && P.canLeave() && row(link('WhatsApp', `https://wa.me/?text=${e(text)}`), link('Telegram', `https://t.me/share/url?url=${e(url)}&text=${e(words)}`)), row(btn('Play while you wait', solo), btn('Back', () => { G.mode = 'done'; setAim(); hidden(); }))].filter(Boolean));
  const both = el('div', 'share'); if (url) both.append(qrPicture(url)); both.append(ways);
  card('Send it to a friend', url ? 'The link opens the hunt, nothing to install. Their answer shows how long you lasted.' : 'Your friend pastes the code into the menu of this game: "I have a code".', true, both);
};
const askCode = () => {
  const box = el('textarea'), err = el('p'); err.id = 'err'; box.id = 'code'; box.placeholder = 'Paste here'; box.setAttribute('aria-label', 'Link or code from a friend');
  card('Got a code?', 'Paste what your friend sent, the link or the whole message.', true, box, err, btn('Find them', async () => { try { receive(await decode(box.value)); } catch { err.textContent = 'This code is cut off. Ask for the whole thing.'; } }, 'go'), btn('Back', menu));
};
// Ctrl+V anywhere works too
addEventListener('paste', async e => { const t = e.clipboardData?.getData('text') || ''; if (!CODE.find(t)) return; try { const h = await decode(t); receive(h); } catch { } });

// ---------- menu ----------
const BROKEN = 'This link is broken. Ask for a new one.';
const menu = note => {
  G.token++; G.running = false; G.friendly = false; $('clock').textContent = ''; say(''); tools(row());
  const d = dailyNow(), n = d ? d.times.length : 0, item = (label, small, fn, cls) => { const b = btn(label, fn, cls); b.append(el('small', '', small)); return b; }, m = el('div', 'menu');
  m.append(item('Play', `Picture ${G.level}`, () => { G.attempt = 0; solo(); }, 'go'), item('Daily hunt', n > 2 ? `${foundIn(d).filter(Boolean).length} of 3 found` : n ? `Go on: ${n} of 3 done` : 'New today', daily), item('Hide', 'Fool the seekers', () => { G.duel = null; startHide(); }),
    item('Duel', 'Send a hide to a friend', duelRules), item('Critters', `${known()} of ${ZOO.length}`, zoo));
  m.children[0].after(item('Critter book', `${savedIn(bookOf())} of ${SCENES.length} saved`, book));
  const help = btn('How to play', () => howTo());
  const t = (kind, name) => btn(`${name} ${P.want[kind] ? 'on' : 'off'}`, () => { P.sound(kind, !P.want[kind]); muteIcon(); menu(); changed = -1e9; });      // the same buttons in the same places: they answer at once
  const extra = el('div', 'extra'); extra.append(row(t('sound', 'Sound'), t('music', 'Music')), help);
  card('Hidoodle', note === BROKEN ? BROKEN : '', true, m, extra, !P.canLink() && btn('I have a code', askCode));
  const gang = el('figure'); for (let i = 0; i < known(); i++) gang.append(portrait(i)); $('card').prepend(gang);
};
// how to play: a tab for each part of the game, so that all of them are seen at once
const HELP = [
  ['Search', 'Find the critter', ['Someone is painted into the picture. Tap them before the time is up.', 'Each find brings back the colour of a third of the picture: three save it in your critter book.','Eyes shut? Wait for a peek.', 'A wrong tap costs 2 seconds and says cold, warm or hot.', 'In the dark, keep the torch on them until they gasp.'], 'Play', () => solo()],
  ['Hide', 'Hide your own', ['Pick a spot and paint your critter like the picture behind it.', 'Seekers come with magnifying glasses. Open eyes in a glass: caught.', 'Hold anywhere to keep the eyes shut, let go to breathe.'], 'Try it with a seeker', () => teach()],
  ['Duel', 'Duel with a friend', DUEL, 'Hide my critter', startDuel],
  ['Daily', 'Daily hunt', ['Three pictures a day, the same for everyone.', 'A circle for each picture: green found, red missed.', 'Finish all three every day and your row of days grows.'], 'Daily hunt', () => daily()],
];
const howTo = (n = 0) => {
  const [, title, lines, label, go] = HELP[n], tabs = el('div', 'row tabs'); HELP.forEach(([name], i) => tabs.append(btn(name, () => { howTo(i); changed = -1e9; }, '', { 'aria-pressed': i === n })));
  const pair = el('div', 'pair'); pair.append(btn(label, go, 'go'), btn('Back', menu)); card(title, '', true, steps(lines), pair); $('card').querySelector('h2').before(tabs);
};
const zoo = () => {
  const z = el('div', 'zoo'); ZOO.forEach((c, i) => { const d = el('div'), lock = c.level > G.level; d.append(portrait(i, lock), el('span', '', lock ? `Picture ${c.level}` : c.name)); z.append(d); });
  card('Critters', 'Find more to hide as them.', true, z, btn('Back', menu, 'go'));
};
const muteIcon = () => $('mute').classList.toggle('muted', !P.want.sound && !P.want.music);
$('home').onclick = menu;
$('mute').onclick = () => { const on = !P.want.sound && !P.want.music; P.sound('sound', on); P.sound('music', on); muteIcon(); };
document.addEventListener('click', e => { if (e.target.closest('button')) P.sfx('ui_tap'); });
for (const n of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(n, P.unlock, { capture: true });   // a finger counts as a user action only when it lifts
// The second half of a double tap: the finger went down before the player could see the new card or picture. Keys have no finger (detail 0).
let early = false;
addEventListener('pointerdown', () => { early = performance.now() - changed < SETTLE; }, { capture: true });
addEventListener('click', e => { if (e.detail && (early || performance.now() - changed < SETTLE) && e.target.closest?.('button,a.button')) { e.preventDefault(); e.stopImmediatePropagation(); } }, { capture: true });

// ---------- pointer ----------
let drag = null, loupe = null;
const takeColour = e => { const p = toScene(e); G.color = sample(G.h.sc, clamp(p[0], 0, W - 1), clamp(p[1], 0, H - 1), 2); swatch.style.background = css(G.color); };
const pick = e => {
  takeColour(e);
  if (!loupe) { loupe = el('div'); loupe.id = 'loupe'; $('stage').append(loupe); P.sfx('pick_colour'); }
  const s = $('stage').getBoundingClientRect(); loupe.style.left = e.clientX - s.left + 'px'; loupe.style.top = e.clientY - s.top + 'px'; loupe.style.background = css(G.color);
};
const light = e => {                             // a finger hides what is under it, so there the light stands above it
  const touch = e.pointerType !== 'mouse', p = toScene({ clientX: e.clientX, clientY: e.clientY - (touch ? DARK.lift : 0) });
  G.light = { x: clamp(p[0], 0, W), y: clamp(p[1], 0, H), k: touch ? DARK.touch : 1 };
};
const moveTo = p => { G.h.x = clamp(p[0] + drag.dx, 50, W - 50); G.h.y = clamp(p[1] + drag.dy, 50, H - 50); };
cv.addEventListener('pointerdown', e => {
  if (drag || !$('card').hidden || !G.h || early && !(G.mode === 'seek' && G.type === 'dark')) return;      // too early: only the torch follows the finger
  if (G.mode === 'seek' && G.running) { if (G.type !== 'dark') return guess(e); drag = { id: e.pointerId, kind: 'light', x: e.clientX, y: e.clientY, t: performance.now(), at: e, early }; }
  else if (G.mode === 'place') { const p = toScene(e), on = Math.hypot(p[0] - G.h.x, p[1] - G.h.y) < 130; drag = { id: e.pointerId, kind: 'move', dx: on ? G.h.x - p[0] : 0, dy: on ? G.h.y - p[1] : 0 }; moveTo(p); }
  else if (G.mode === 'paint') {
    const l = toLocal(G.h, ...toScene(e));
    const r = BRUSH[G.size] / 2, near = (G.color || G.peek) && [0, 1, 2, 3, 4, 5, 6, 7].some(i => inside(G.h, [l[0] + Math.cos(i * .785) * r, l[1] + Math.sin(i * .785) * r]));   // a stroke started just beside the body still paints
    if (inside(G.h, l) || near) {
      if (G.peek) takeColour(e); else if (!G.color) return paintHelp();      // with Peek on one touch does both: the colour is taken once, where the stroke starts
      keep(); dab(G.h, l, l, BRUSH[G.size], G.color); drag = { id: e.pointerId, kind: 'paint', l }; P.sfx('paint_smear', .8); }
    else { drag = { id: e.pointerId, kind: 'pick' }; pick(e); }
  } else return;
  try { cv.setPointerCapture(e.pointerId); } catch { }
});
cv.addEventListener('pointermove', e => {
  if (!drag && G.mode === 'seek' && G.type === 'dark' && e.pointerType === 'mouse') return light(e);
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.kind === 'move') moveTo(toScene(e)); else if (drag.kind === 'pick') pick(e); else if (drag.kind === 'light') { drag.at = e; if (e.pointerType === 'mouse' || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) light(e); }
  else if (drag.kind === 'paint') { const l = toLocal(G.h, ...toScene(e)); dab(G.h, drag.l, l, BRUSH[G.size], G.color); drag.l = l; }
});
const up = e => {
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null;
  if (d.kind === 'paint' && G.mode === 'paint') stroked();
  if (d.kind === 'pick') { loupe?.remove(); loupe = null; if (G.mode === 'paint') paintHelp(); }
  if (d.kind === 'light' && !d.early && e.type === 'pointerup' && G.running && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 12 && performance.now() - d.t < 400) guess(e);
};
cv.addEventListener('touchstart', e => e.preventDefault(), { passive: false });   // no scrolling, no iOS magnifier, and no tap lost right after a drag
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('pointerdown', e => { if (G.mode === 'hunt' && G.running && !e.target.closest?.('button')) G.hold = true; });   // anywhere on the page
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { G.hold = false; });
addEventListener('keydown', e => { if (e.code === 'Space' && G.mode === 'hunt' && G.running) { G.hold = true; e.preventDefault(); } });
addEventListener('keyup', e => { if (e.code === 'Space') G.hold = false; });
document.addEventListener('visibilitychange', () => { before = performance.now(); G.hold = false; });

// ---------- start: a new player lands in the first picture, not in a menu ----------
new ResizeObserver(fit).observe($('stage'));
(async () => {
  try { await Promise.all([P.init(), loadArt(), need(0), document.fonts?.load('20px "Titan One"').catch(() => { })]); } catch (e) { console.error(e); return say('The game did not load. Reload the page.'); }
  P.loadSound(); P.preload(); muteIcon(); G.level = Math.max(1, P.get('level', 1) | 0); oldBook(); fit(); requestAnimationFrame(frame);
  const broken = text => { try { return !SCENES[CODE.unpack(text, ZOO.map(z => z.coarse)).scene]; } catch { return true; } };
  const arrive = async text => { if (broken(text)) return menu(BROKEN); closeCard(); const h = await wait(decode(text), () => arrive(text)); if (h) receive(h); };
  P.onInvite(arrive); const code = P.invited(), cut = code && broken(code); if (code && !cut) return arrive(code);
  if (G.level === 1 && !cut) return solo();
  const sc = await wait(need(sceneOf(G.level))); if (sc) { G.h = newHide(sc); G.hides = []; G.mode = 'cover'; setAim(true); } menu(cut && BROKEN);
})();

window.hidoodle = { G, P, need, typeOf, CHAM, goldOf, escape, ORDER, sceneOf, book, bookOf, addFind, SCENES, botHide, smartHide, bots, hiddenScore, encode, decode, receive, seek, solo, next, menu, hunt, face, lesson, step, daily, send, startPaint, nerves, inTheDark, howTo, DARK, CALM, typeOf, skillOf, sizeOf, newHide, toWorld, toPage, upright, sample, drawCritter, drawSeeker, fill, W, H, HUNT };   // for tests
}
