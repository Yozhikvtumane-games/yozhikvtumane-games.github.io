'use strict';
// Share code: a whole hide and the duel score in about 150-250 letters and digits, no server needed.
// A 28x28 picture of the paint (body cells only) in up to 16 colours, packed by an adaptive binary range coder.
// Nothing here may depend on the decoded JPEG of the scene: browsers differ by a shade, and the reader would lose its place.
window.HideCode = (() => {
  const GRID = 28, LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const bitModel = () => ({ p: 32768, n: 0 });
  const learn = (m, bit) => { m.n = Math.min(m.n + 1, 24); m.p += Math.trunc(((bit ? 65536 : 0) - m.p) / (m.n + 1.6)); m.p = Math.min(65000, Math.max(536, m.p)); };
  const split = (lo, hi, p) => lo + Math.floor((hi - lo) * p / 65536);

  const writer = () => {
    let lo = 0, hi = 0xffffffff; const out = [];
    const bit = (b, m) => { const mid = split(lo, hi, m ? m.p : 32768); if (b) hi = mid; else lo = mid + 1; if (m) learn(m, b); while (lo >>> 24 === hi >>> 24) { out.push(hi >>> 24); lo = lo << 8 >>> 0; hi = (hi << 8 | 255) >>> 0; } };
    const bits = (v, n) => { for (let i = n - 1; i >= 0; i--) bit(v >> i & 1); };
    const end = () => { for (let n = 1; n <= 4; n++) { const u = 2 ** (32 - 8 * n), v = Math.ceil(lo / u) * u; if (v <= hi) { for (let i = 0; i < n; i++) out.push(Math.floor(v / 2 ** (24 - 8 * i)) & 255); break; } } return out; };
    return { bit, bits, end };
  };
  const reader = bytes => {
    let lo = 0, hi = 0xffffffff, x = 0, at = 0; const next = () => at < bytes.length ? bytes[at++] : (at++, 0);
    for (let i = 0; i < 4; i++) x = (x << 8 | next()) >>> 0;
    const bit = m => { const mid = split(lo, hi, m ? m.p : 32768), b = x <= mid ? 1 : 0; if (b) hi = mid; else lo = mid + 1; if (m) learn(m, b); while (lo >>> 24 === hi >>> 24) { lo = lo << 8 >>> 0; hi = (hi << 8 | 255) >>> 0; x = (x << 8 | next()) >>> 0; } return b; };
    const bits = n => { let v = 0; for (let i = 0; i < n; i++) v = v << 1 | bit(); return v; };
    return { bit, bits };
  };

  const far = (a, b) => (a[0] - b[0]) ** 2 * .8 + (a[1] - b[1]) ** 2 * 1.4 + (a[2] - b[2]) ** 2 * .6;
  const wide = c => c.map(v => v << 3 | v >> 2);                       // 5 bits to 8
  // The colours most like the neighbours come first, so the number to store is nearly always small
  const order = (pal, at, i) => {
    const l = i % GRID ? at[i - 1] : undefined, u = at[i - GRID], r = i % GRID < GRID - 1 ? at[i - GRID + 1] : undefined, near = [l, u, r].filter(v => v !== undefined);
    const ids = pal.map((_, k) => k); if (!near.length) return { ids, ctx: 2 };
    const d = ids.map(k => Math.min(...near.map((n, j) => Math.round(far(pal[k], pal[n])) + (n === k ? j : 3))));
    return { ids: ids.sort((a, b) => d[a] - d[b] || a - b), ctx: l === u ? 0 : 1 };
  };
  // HD4: a plain hide (its old duel part, seconds and round, is still read). HD5: a hide with the duel of 2026-12-22: [last, prev, me, them, rematch].
  const DUEL = { 4: [9, 11, 11, 5], 5: [9, 9, 6, 6, 1] };
  const models = () => [0, 1, 2].map(() => Array.from({ length: 16 }, bitModel));
  const sum = h => [h.scene, h.kind, h.x, h.y, h.rot, ...h.duel || [], h.pal.length, ...h.pal.flat(), ...h.cells].reduce((a, v) => (a * 31 + v + 7) % 4093, 1);

  // h: { scene, kind, x, y 0..255, rot 0..127, duel: null or [last, prev, me, them, rematch], pal: [[r,g,b] 0..31], cells: [palette index] }, list: grid cells of the body
  const pack = (h, list) => {
    const w = writer(); w.bits(h.scene, 6); w.bits(h.kind, 4); w.bits(h.x, 8); w.bits(h.y, 8); w.bits(h.rot, 7); w.bits(h.duel ? 1 : 0, 1);
    if (h.duel) DUEL[5].forEach((n, i) => w.bits(h.duel[i], n));
    w.bits(sum(h), 12); w.bits(h.pal.length - 1, 4); for (const c of h.pal) for (const v of c) w.bits(v, 5);
    const pal = h.pal.map(wide), at = [], m = models();
    list.forEach((i, k) => { const { ids, ctx } = order(pal, at, i), n = ids.indexOf(h.cells[k]); for (let j = 0; j < ids.length - 1; j++) { w.bit(j === n ? 1 : 0, m[ctx][j]); if (j === n) break; } at[i] = h.cells[k]; });
    let big = 1n; for (const b of w.end()) big = big << 8n | BigInt(b);
    let s = ''; while (big) { s = LETTERS[Number(big % 62n)] + s; big /= 62n; } return (h.duel ? 'HD5' : 'HD4') + s;
  };
  const find = text => { const m = /HD([45])([0-9A-Za-z]{10,700})/.exec(String(text)); return m && { version: +m[1], letters: m[2] }; };
  const unpack = (text, lists) => {
    const found = find(text); if (!found) throw new Error('no code'); const s = found.letters;
    let big = 0n; for (const c of s) big = big * 62n + BigInt(LETTERS.indexOf(c));
    const bytes = []; while (big > 1n) { bytes.unshift(Number(big & 255n)); big >>= 8n; }
    const r = reader(bytes), h = { version: found.version, scene: r.bits(6), kind: r.bits(4), x: r.bits(8), y: r.bits(8), rot: r.bits(7), duel: null };
    if (r.bits(1)) h.duel = DUEL[found.version].map(n => r.bits(n));
    const check = r.bits(12), n = r.bits(4) + 1; h.pal = Array.from({ length: n }, () => [r.bits(5), r.bits(5), r.bits(5)]); h.cells = [];
    const list = lists[h.kind]; if (!list) throw new Error('damaged');
    const pal = h.pal.map(wide), at = [], m = models();
    for (const i of list) { const { ids, ctx } = order(pal, at, i); let j = 0; while (j < ids.length - 1 && !r.bit(m[ctx][j])) j++; h.cells.push(at[i] = ids[j]); }
    if (sum(h) !== check) throw new Error('damaged'); return h;
  };

  // Up to 16 colours by k-means; colours that look the same are merged
  const palette = cells => {
    const sorted = [...cells].sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]); let pal = [];
    for (let i = 0; i < 16; i++) pal.push(sorted[(i + .5) / 16 * sorted.length | 0]);
    const nearest = (c, p) => p.reduce((b, q, i) => far(c, q) < far(c, p[b]) ? i : b, 0);
    for (let n = 0; n < 12; n++) { const g = pal.map(() => [0, 0, 0, 0]); for (const c of cells) { const q = g[nearest(c, pal)]; q[0] += c[0]; q[1] += c[1]; q[2] += c[2]; q[3]++; } pal = g.filter(q => q[3]).map(q => [q[0] / q[3], q[1] / q[3], q[2] / q[3]]); pal = pal.filter((c, i) => !pal.slice(0, i).some(p => far(c, p) < 60)); }
    const five = pal.map(c => c.map(v => Math.min(31, Math.max(0, Math.round(v / 255 * 31))))), p8 = five.map(wide);
    return { pal: five, cells: cells.map(c => nearest(c, p8)) };
  };
  return { GRID, pack, unpack, find, palette, wide };
})();
