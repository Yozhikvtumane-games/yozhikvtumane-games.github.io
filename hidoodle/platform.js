'use strict';
// Everything that depends on where the game runs: saves, invite links, sound. The game itself never asks "which site".
window.Platform = (() => {
  const onCG = /(^|\.)crazygames\.com$/.test(location.hostname) || (location.hostname === 'localhost' && /[?&]cg\b/.test(location.search));
  let sdk = null;
  const withLimit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });

  const init = async () => {
    if (!onCG) return;
    try {
      await withLimit(script('https://sdk.crazygames.com/crazygames-sdk-v3.js').then(() => window.CrazyGames.SDK.init()), 6000);   // one limit for both steps: the player is waiting
      sdk = window.CrazyGames.SDK; quiet(bringBack);
      mutedBySite = !!sdk.game.settings?.muteAudio;
      sdk.game.addSettingsChangeListener?.(s => { mutedBySite = !!s.muteAudio; applyVolume(); });
    } catch (e) { sdk = null; console.warn('CrazyGames SDK is not available, playing without it'); }
  };
  const quiet = fn => { try { return fn(); } catch { return undefined; } };

  // ---------- saves ----------
  const KEY = 'hd1.';
  const get = (k, d) => quiet(() => { const v = (sdk ? sdk.data : localStorage).getItem(KEY + k); return v == null ? d : JSON.parse(v); }) ?? d;
  const set = (k, v) => { quiet(() => (sdk ? sdk.data : localStorage).setItem(KEY + k, JSON.stringify(v))); };
  // A visit without the SDK (slow network) saves to localStorage. The next good visit brings that progress into the Data Module.
  // Damaged values count as nothing. Merging twice gives the same result, so the local copy goes only when a later start finds everything already there.
  const num = v => Number.isFinite(v) ? v : 0, more = (a, b) => Math.max(num(a), num(b)), either = (a, b) => a === true || b === true, first = (a, b) => a ?? b;
  const bests = (a, b) => { const o = { ...a }; for (const k in b) o[k] = more(o[k], b[k]); return o; };
  const dayNo = d => Date.parse(d?.day) / 864e5;
  const daily = (a, b) => {
    if (!(dayNo(b) > 0) || !Array.isArray(b.times) || dayNo(a) > dayNo(b)) return a;
    const len = d => Array.isArray(d.times) ? d.times.length : 0;
    if (dayNo(a) === dayNo(b)) return len(b) > len(a) ? { ...b, streak: more(a.streak, b.streak) } : a;                    // saved after each picture: the longer one wins
    const days = dayNo(b) - dayNo(a), n = num(b.streak), whole = a && len(a) > 2;      // an unfinished day counts only if the run of the other save covers that day too
    return (whole ? days <= n : days < n) ? { ...b, streak: num(a.streak) + days } : b;      // the run of days started before the visit without the SDK
  };
  // the critter book: for each picture the longer list of finds wins; a find without its critter (from an old save) takes the critter from the other list
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const book = (a, b) => {
    const o = isObj(a) ? { ...a } : {}; if (!isObj(b)) return o;
    for (const k in b) {
      const x = Array.isArray(o[k]) ? o[k] : [], y = Array.isArray(b[k]) ? b[k].slice(0, 3) : [], [long, other] = y.length > x.length ? [y, x] : [x, y];
      const v = long.map((e, i) => isObj(e) && e.k != null ? e : isObj(other[i]) && other[i].k != null ? other[i] : isObj(e) ? e : {});
      if (v.length) o[k] = v;
    }
    return a == null && !Object.keys(o).length ? null : o;      // an empty book from a visit without the SDK is not written over nothing
  };
  const MERGE = { level: more, stars: more, book, bookFrom: a => a,      // bookFrom: which store has built its book from the old progress; never taken from the local copy
    gold: (a, b) => isObj(b) ? bests(isObj(a) ? a : {}, b) : a, taught: either, hidden: either, hunt: bests, daily, kind: first, sound: first, music: first };
  const bringBack = () => {
    for (const k in MERGE) quiet(() => {
      const raw = localStorage.getItem(KEY + k); if (raw == null) return;
      const kept = get(k, null), v = MERGE[k](kept, JSON.parse(raw));
      if (v == null || JSON.stringify(v) === JSON.stringify(kept)) localStorage.removeItem(KEY + k); else set(k, v);
    });
  };

  // ---------- links ----------
  const claudePage = () => !!window.claude || /claude/.test(location.hostname);
  const canLink = () => !!sdk || (/^https?:$/.test(location.protocol) && !claudePage() && !onCG);      // claude.ai does not hand a long #code to the page (tried 2026-12-20)
  const link = code => sdk ? quiet(() => sdk.game.inviteLink({ h: code })) : location.href.split('#')[0] + '#' + code;
  const canShare = () => !!navigator.share && !claudePage();
  const canLeave = () => !onCG;                                          // links to messengers: not on the portal
  const hashCode = () => /^#(h$|hd)/i.test(location.hash) ? location.hash : null;      // also a code that was cut off: the game says so
  const invited = () => (sdk && quiet(() => sdk.game.getInviteParam('h'))) || hashCode();
  let inRoom = false;                                                    // on CrazyGames friends from the site can join a hide straight from their friends list
  const room = code => { if (!sdk || (!code && !inRoom)) return; inRoom = !!code; quiet(() => Promise.resolve(code ? sdk.game.updateRoom({ roomId: code.slice(-24), isJoinable: true, inviteParams: { h: code } }) : sdk.game.leftRoom()).catch(() => { })); };
  const onInvite = fn => {
    addEventListener('hashchange', () => { if (hashCode()) fn(location.hash); });
    if (sdk) quiet(() => sdk.game.addJoinRoomListener(p => p?.h && fn(p.h)));
  };

  // ---------- site events ----------
  let playing = false;
  const play = on => { if (on === playing) return; playing = on; if (sdk) quiet(() => on ? sdk.game.gameplayStart() : sdk.game.gameplayStop()); };
  const happy = () => { if (sdk) quiet(() => sdk.game.happytime()); };

  // ---------- sound ----------
  let ctx = null, out = null, musicOut = null, mutedBySite = false, musicTimer = 0, tunes = [], loading = null, playingTune = false;
  let touch; const touched = new Promise(r => { touch = r; });
  const buf = {}, lastPick = {}, want = { sound: true, music: true }, bytes = {};
  let fetched = 0;
  // The bytes of the sounds come as soon as the first picture is there, not at the first touch: the tune is 0.8 MB and came seconds late.
  // They are decoded only after the touch, by the real AudioContext: decoded, the tune takes about 18 MB, too much to keep for a player who never touches.
  const fetchBytes = name => bytes[name] ||= fetch(`sfx/${name}.mp3`).then(r => { if (!r.ok) throw new Error(name); return r.arrayBuffer(); }).then(d => { fetched++; return d; });
  const load = async name => {
    const data = await fetchBytes(name); await touched; delete bytes[name];
    return new Promise((ok, no) => { ctx.decodeAudioData(data, ok, no)?.catch?.(no); });      // old Safari has only the callbacks
  };
  const preload = () => loading ||= (async () => {
    const [first, ...others] = window.SOUNDS.music_hunt, effects = Object.values(window.SOUNDS).flat().filter(n => !n.startsWith('music'));
    const tune = load(first).then(b => { tunes.push(b); startMusic(); }, () => { });      // the tune is asked for first and decoded first
    for (const n of effects) load(n).then(b => { buf[n] = b; }, () => { });
    await tune; for (const n of others) await load(n).then(b => { tunes.push(b); startMusic(); }, () => { });      // the next tune only after the first: decoded it takes 20 MB
  })();
  const startMusic = () => { if (!ctx || playingTune || !tunes.length) return; playingTune = true; playTune(0, .4); };
  const applyVolume = () => {
    if (!ctx) return;
    out.gain.setTargetAtTime(want.sound && !mutedBySite ? 1 : 0, ctx.currentTime, .02);
    musicOut.gain.setTargetAtTime(want.music && !mutedBySite ? .8 : 0, ctx.currentTime, .2);
  };
  const unlock = () => {                       // browsers allow sound only after the first touch
    if (ctx) { if (ctx.state !== 'running' && !document.hidden) ctx.resume(); return; }
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    ctx = new A(); out = ctx.createGain(); musicOut = ctx.createGain(); musicOut.gain.value = 0;
    out.connect(ctx.destination); musicOut.connect(ctx.destination); applyVolume();
    touch(); startMusic();
  };
  const playTune = (i, rise = 1.6) => {                      // tunes take turns; the end of one fades into the start of the next
    const musicBuf = tunes[i % tunes.length];
    const FADE = 1.6, s = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime + .05, len = musicBuf.duration;
    s.buffer = musicBuf; s.connect(g); g.connect(musicOut);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + rise); g.gain.setValueAtTime(1, t + len - FADE); g.gain.linearRampToValueAtTime(0, t + len);
    s.start(t); s.stop(t + len); s.onended = () => { s.disconnect(); g.disconnect(); };
    const wait = () => { if (ctx.currentTime >= t + len - FADE - .1) playTune(i + 1); else musicTimer = setTimeout(wait, 250); };
    clearTimeout(musicTimer); wait();
  };
  const sfx = (name, vol = 1) => {
    if (!ctx || !want.sound || mutedBySite) return;
    const all = (window.SOUNDS[name] || []).filter(n => buf[n]); if (!all.length) return;
    const rest = all.length > 1 ? all.filter(n => n !== lastPick[name]) : all, n = rest[Math.random() * rest.length | 0]; lastPick[name] = n;
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf[n]; s.playbackRate.value = .95 + Math.random() * .1; g.gain.value = vol;
    s.connect(g); g.connect(out); s.start();
  };
  document.addEventListener('visibilitychange', () => { if (ctx) document.hidden ? ctx.suspend() : ctx.resume(); });
  const sound = (kind, on) => { want[kind] = on; set(kind, on); applyVolume(); };
  const loadSound = () => { want.sound = get('sound', true); want.music = get('music', true); applyVolume(); };      // a touch may have come before the saves

  const merge = (k, a, b) => MERGE[k](a, b);
  return { init, get, set, merge, canLink, link, canShare, canLeave, room, invited, onInvite, play, happy, sfx, unlock, preload, musicLevel: () => musicOut ? musicOut.gain.value : 0, sound, loadSound, want, get state() { return { onCG, sdk: !!sdk, audio: ctx?.state, fetched, loaded: Object.keys(buf).length, music: tunes.length, playing: playingTune && ctx.state === 'running' && ctx.currentTime > .05 }; } };
})();
