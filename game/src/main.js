// Pinecone Grand Prix — an original top-down kart racer.
// Eight karts, three laps, item boxes (pinecone boost / acorn shot /
// bark shield), boost pads, drift sparks, a live position tower and a
// minimap. Keyboard: arrows or WASD to drive, Shift to drift, Space
// or Enter to use an item, M to mute, R to restart after the finish.
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = 1280, H = 720;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // start | play | finish, for screenshots

// ---------- track: a closed spline through control points ----------
const CTRL = [
  [240, 520], [180, 330], [300, 180], [540, 130], [760, 190],
  [900, 120], [1080, 200], [1100, 400], [950, 520], [720, 470],
  [560, 580], [380, 600],
];
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1].map(i => 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t +
    (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
    (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
}
const CENTER = [];
for (let i = 0; i < CTRL.length; i++) {
  const p0 = CTRL[(i - 1 + CTRL.length) % CTRL.length], p1 = CTRL[i];
  const p2 = CTRL[(i + 1) % CTRL.length], p3 = CTRL[(i + 2) % CTRL.length];
  for (let j = 0; j < 24; j++) CENTER.push(catmull(p0, p1, p2, p3, j / 24));
}
const N = CENTER.length, HALF = 62; // half track width
const SEG = CENTER.map((p, i) => {
  const q = CENTER[(i + 1) % N];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
});
const CUM = [0];
for (let i = 0; i < N; i++) CUM.push(CUM[i] + SEG[i]);
const TRACK_LEN = CUM[N];
function pointAt(s) { // s in px along centerline -> [x,y,angle]
  s = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  let lo = 0, hi = N;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (CUM[mid + 1] < s) lo = mid + 1; else hi = mid; }
  const p = CENTER[lo], q = CENTER[(lo + 1) % N], f = SEG[lo] ? (s - CUM[lo]) / SEG[lo] : 0;
  return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f,
          Math.atan2(q[1] - p[1], q[0] - p[0])];
}
function nearestS(x, y, hint) { // search near a hint index, returns [s, dist]
  let best = 1e18, bi = hint;
  for (let k = -40; k <= 40; k++) {
    const i = ((hint + k) % N + N) % N, p = CENTER[i];
    const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return [CUM[bi], Math.sqrt(best), bi];
}

// ---------- racers ----------
const NAMES = ['You', 'Bramble', 'Pesto', 'Wicket', 'Mabel', 'Sorrel', 'Tansy', 'Copper'];
const COLORS = ['#e23b3b', '#3b7de2', '#37b24d', '#f2b01e', '#9b59d0', '#17a2a2', '#ef7d1a', '#5b6b7a'];
const LAPS = 3;
let karts, items, pads, projectiles, particles, state, countT, raceT, muted = false;
const keys = {};
addEventListener('keydown', e => { keys[e.key.toLowerCase()] = true; if (e.key === ' ') e.preventDefault(); });
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

function reset(shotMode) {
  karts = NAMES.map((name, i) => {
    const row = Math.floor(i / 2), col = i % 2;
    const s = -30 - row * 46, lat = col ? 30 : -30;
    const [x, y, a] = pointAt(s);
    return {
      name, color: COLORS[i], player: i === 0,
      x: x - Math.sin(a) * lat, y: y + Math.cos(a) * lat, a,
      vx: 0, vy: 0, speed: 0, s, total: s, idx: 0, lap: 1,
      item: null, boost: 0, spin: 0, shield: 0, drift: 0,
      skill: 0.86 + (i * 37 % 10) * 0.016, lat, finished: 0, place: i + 1,
    };
  });
  for (const k of karts) { const r = nearestS(k.x, k.y, 0); k.idx = r[2]; }
  items = [];
  for (let i = 0; i < 10; i++) {
    const s = TRACK_LEN * (i + 0.5) / 10, lat = (i % 3 - 1) * 34;
    const [x, y, a] = pointAt(s);
    items.push({ x: x - Math.sin(a) * lat, y: y + Math.cos(a) * lat, s, taken: 0 });
  }
  pads = [0.18, 0.52, 0.86].map(f => {
    const [x, y, a] = pointAt(TRACK_LEN * f);
    return { x, y, a, s: TRACK_LEN * f };
  });
  projectiles = []; particles = [];
  state = shotMode === 'play' ? 'race' : shotMode === 'finish' ? 'done' : 'count';
  countT = 3.6; raceT = 0;
  if (shotMode === 'play') { // mid-race tableau: spread the field out
    karts.forEach((k, i) => {
      k.total = TRACK_LEN * 1.35 - i * 90; k.lap = 2;
      const [x, y, a] = pointAt(k.total);
      k.x = x - Math.sin(a) * k.lat; k.y = y + Math.cos(a) * k.lat; k.a = a; k.speed = 5.2;
    });
    karts[0].item = 'boost'; raceT = 74.2;
  }
  if (shotMode === 'finish') {
    karts.forEach((k, i) => { k.place = i + 1; k.finished = 118 + i * 3.7; k.lap = LAPS; });
    raceT = 118;
  }
}

// ---------- sound (tiny WebAudio blips, no assets) ----------
let AC = null;
function beep(freq, dur, type = 'square', gain = 0.05) {
  if (muted) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
    o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* audio is optional */ }
}

// ---------- simulation ----------
function useItem(k) {
  if (!k.item || state !== 'race') return;
  const it = k.item; k.item = null;
  if (it === 'boost') { k.boost = Math.max(k.boost, 1.4); if (k.player) beep(880, 0.18, 'sawtooth'); }
  if (it === 'shield') { k.shield = 6; if (k.player) beep(520, 0.2, 'sine'); }
  if (it === 'acorn') {
    projectiles.push({ x: k.x + Math.cos(k.a) * 26, y: k.y + Math.sin(k.a) * 26,
      vx: Math.cos(k.a) * 9, vy: Math.sin(k.a) * 9, owner: k, life: 2.2 });
    if (k.player) beep(300, 0.12);
  }
}
function stepKart(k, dt) {
  const [sNow, distC, idx] = nearestS(k.x, k.y, k.idx);
  k.idx = idx;
  let ds = sNow - k.s;
  if (ds > TRACK_LEN / 2) ds -= TRACK_LEN;
  if (ds < -TRACK_LEN / 2) ds += TRACK_LEN;
  k.total += ds; k.s = sNow;
  k.lap = Math.min(LAPS, Math.max(1, Math.floor(k.total / TRACK_LEN) + 1));
  if (!k.finished && k.total >= TRACK_LEN * LAPS) {
    k.finished = raceT;
    k.place = karts.filter(o => o.finished).length;
    if (k.player) { state = 'done'; beep(1046, 0.4, 'triangle', 0.08); }
  }
  const offTrack = distC > HALF;
  let steer = 0, throttle = 0;
  if (k.player && state === 'race') {
    if (keys['arrowleft'] || keys['a']) steer -= 1;
    if (keys['arrowright'] || keys['d']) steer += 1;
    if (keys['arrowup'] || keys['w']) throttle = 1;
    if (keys['arrowdown'] || keys['s']) throttle = -0.55;
    if (keys[' '] || keys['enter']) useItem(k);
    if (keys['m']) { muted = !muted; keys['m'] = false; }
  } else if (state === 'race' || k.finished) {
    // AI: aim at a point ahead on the racing line, wobble the lane,
    // rubber-band gently toward the player so races stay close.
    const ahead = pointAt(k.total + 130);
    const lane = Math.sin(raceT * 0.35 + k.skill * 40) * 30;
    const tx = ahead[0] - Math.sin(ahead[2]) * lane;
    const ty = ahead[1] + Math.cos(ahead[2]) * lane;
    let want = Math.atan2(ty - k.y, tx - k.x) - k.a;
    while (want > Math.PI) want -= 2 * Math.PI;
    while (want < -Math.PI) want += 2 * Math.PI;
    steer = Math.max(-1, Math.min(1, want * 2.2));
    const gap = karts[0].total - k.total;
    throttle = k.skill + Math.max(-0.05, Math.min(0.09, gap / 9000));
    if (k.item && Math.random() < dt * 0.5) useItem(k);
  }
  const drifting = k.player && (keys['shift']) && Math.abs(steer) > 0 && k.speed > 3;
  k.drift = drifting ? Math.min(1.6, k.drift + dt) : Math.max(0, k.drift - dt * 3);
  if (!drifting && k.drift > 0.55 && k.player) { k.boost = Math.max(k.boost, 0.7); k.drift = 0; }
  const turnRate = (drifting ? 3.4 : 2.5) * Math.min(1, Math.abs(k.speed) / 2.4);
  if (k.spin > 0) { k.spin -= dt; k.a += dt * 11; k.speed *= Math.pow(0.12, dt); }
  else k.a += steer * turnRate * dt * (k.speed < 0 ? -1 : 1);
  const skillTop = k.player ? 1 : 0.9 + k.skill * 0.14 +
    Math.max(-0.04, Math.min(0.07, (karts[0].total - k.total) / 12000));
  const top = (offTrack ? 2.6 : 5.9 * skillTop) * (k.boost > 0 ? 1.45 : 1);
  k.boost = Math.max(0, k.boost - dt);
  k.shield = Math.max(0, k.shield - dt);
  const accel = throttle > 0 ? 3.4 * throttle : 4.5 * throttle;
  k.speed += accel * dt;
  k.speed -= k.speed * (throttle === 0 ? 0.9 : 0.28) * dt;
  k.speed = Math.max(-2.2, Math.min(top, k.speed));
  k.x += Math.cos(k.a) * k.speed * dt * 26;
  k.y += Math.sin(k.a) * k.speed * dt * 26;
  k.x = Math.max(16, Math.min(W - 16, k.x));
  k.y = Math.max(16, Math.min(H - 16, k.y));
  if (k.boost > 0 || drifting) {
    particles.push({ x: k.x - Math.cos(k.a) * 18, y: k.y - Math.sin(k.a) * 18,
      vx: -Math.cos(k.a) * 40 + (Math.random() - 0.5) * 30,
      vy: -Math.sin(k.a) * 40 + (Math.random() - 0.5) * 30,
      life: 0.45, color: drifting ? '#ffd34d' : '#ff8c3b' });
  }
  // item boxes and boost pads
  for (const b of items) {
    if (b.taken > 0) continue;
    if (Math.hypot(b.x - k.x, b.y - k.y) < 26 && !k.item) {
      k.item = ['boost', 'acorn', 'shield'][Math.floor(Math.random() * 3)];
      b.taken = 6;
      if (k.player) beep(1320, 0.1, 'sine');
    }
  }
  for (const p of pads) {
    if (Math.hypot(p.x - k.x, p.y - k.y) < 34) k.boost = Math.max(k.boost, 0.9);
  }
  // gentle kart-to-kart bumps
  for (const o of karts) {
    if (o === k) continue;
    const d = Math.hypot(o.x - k.x, o.y - k.y);
    if (d > 0 && d < 30) {
      const push = (30 - d) / 2, ux = (k.x - o.x) / d, uy = (k.y - o.y) / d;
      k.x += ux * push; k.y += uy * push;
    }
  }
}
function step(dt) {
  if (state === 'count') {
    const before = Math.ceil(countT);
    countT -= dt;
    if (Math.ceil(countT) !== before && countT > 0) beep(440, 0.12);
    if (countT <= 0) { state = 'race'; beep(880, 0.3); }
    return;
  }
  if (state === 'done' && keys['r']) { reset(); return; }
  if (state === 'race') raceT += dt;
  for (const b of items) b.taken = Math.max(0, b.taken - dt);
  for (const k of karts) stepKart(k, dt);
  for (const p of projectiles) {
    p.x += p.vx * dt * 30; p.y += p.vy * dt * 30; p.life -= dt;
    for (const k of karts) {
      if (k === p.owner || p.life <= 0) continue;
      if (Math.hypot(k.x - p.x, k.y - p.y) < 24) {
        if (k.shield > 0) k.shield = 0; else k.spin = 1.1;
        p.life = 0;
        if (k.player) beep(180, 0.25, 'sawtooth');
      }
    }
  }
  projectiles = projectiles.filter(p => p.life > 0);
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  particles = particles.filter(p => p.life > 0);
  const order = [...karts].sort((a, b) =>
    (b.finished ? 1e12 - b.finished : b.total) - (a.finished ? 1e12 - a.finished : a.total));
  order.forEach((k, i) => { if (!k.finished) k.place = i + 1; });
}

// ---------- drawing ----------
function trackPath(offset) {
  ctx.beginPath();
  CENTER.forEach((p, i) => {
    const q = CENTER[(i + 1) % N], a = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const x = p[0] - Math.sin(a) * offset, y = p[1] + Math.cos(a) * offset;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.closePath();
}
const TREES = [];
for (let i = 0; i < 90; i++) {
  const x = (i * 173) % W, y = (i * 271) % H;
  let near = 1e9;
  for (const p of CENTER) near = Math.min(near, Math.hypot(p[0] - x, p[1] - y));
  if (near > HALF + 26) TREES.push([x, y, 9 + (i * 7) % 10]);
}
function drawKart(k) {
  ctx.save(); ctx.translate(k.x, k.y); ctx.rotate(k.a);
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  ctx.beginPath(); ctx.ellipse(2, 4, 20, 13, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#222';
  for (const [wx, wy] of [[-11, -12], [11, -12], [-11, 12], [11, 12]]) {
    ctx.beginPath(); ctx.roundRect(wx - 6, wy - 4, 12, 8, 3); ctx.fill();
  }
  ctx.fillStyle = k.color;
  ctx.beginPath(); ctx.roundRect(-17, -11, 34, 22, 8); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.beginPath(); ctx.roundRect(2, -8, 12, 16, 5); ctx.fill(); // nose stripe
  ctx.fillStyle = '#f4c99b';
  ctx.beginPath(); ctx.arc(-4, 0, 7.5, 0, 7); ctx.fill(); // driver head
  ctx.fillStyle = k.color;
  ctx.beginPath(); ctx.arc(-4, 0, 7.5, Math.PI * 0.9, Math.PI * 1.9); ctx.fill(); // helmet
  if (k.shield > 0) {
    ctx.strokeStyle = 'rgba(120,220,255,.9)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 27, 0, 7); ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(k.player ? 'YOU' : k.name, k.x, k.y - 24);
}
function draw() {
  ctx.fillStyle = '#2e6b3e'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#357a47';
  for (let i = 0; i < 8; i++) ctx.fillRect(0, i * 90, W, 45);
  // kerbs, asphalt, centre dashes
  ctx.lineJoin = 'round';
  trackPath(0); ctx.strokeStyle = '#d64545'; ctx.lineWidth = HALF * 2 + 16; ctx.stroke();
  trackPath(0); ctx.strokeStyle = '#f5f0e6'; ctx.lineWidth = HALF * 2 + 8; ctx.stroke();
  trackPath(0); ctx.strokeStyle = '#4a4a52'; ctx.lineWidth = HALF * 2; ctx.stroke();
  ctx.setLineDash([26, 30]);
  trackPath(0); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.setLineDash([]);
  // start/finish chequers
  const [sx, sy, sa] = pointAt(0);
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(sa);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) {
    ctx.fillStyle = (r + c) % 2 ? '#111' : '#fff';
    ctx.fillRect(r * 9 - 18, c * (HALF * 2 / 8) - HALF, 9, HALF * 2 / 8);
  }
  ctx.restore();
  // trees
  for (const [x, y, r] of TREES) {
    ctx.fillStyle = '#6b4a2b'; ctx.fillRect(x - 2, y, 4, 8);
    ctx.fillStyle = '#1e5230';
    ctx.beginPath(); ctx.moveTo(x, y - r * 2); ctx.lineTo(x - r, y + 4); ctx.lineTo(x + r, y + 4); ctx.fill();
    ctx.fillStyle = '#276b40';
    ctx.beginPath(); ctx.moveTo(x, y - r * 2.5); ctx.lineTo(x - r * 0.7, y - r * 0.4); ctx.lineTo(x + r * 0.7, y - r * 0.4); ctx.fill();
  }
  // boost pads
  for (const p of pads) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
    ctx.fillStyle = '#ffb020';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 16 - 8, -20); ctx.lineTo(i * 16 + 10, 0); ctx.lineTo(i * 16 - 8, 20);
      ctx.lineTo(i * 16 - 2, 0); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // item boxes
  const bob = Math.sin(raceT * 4) * 3;
  for (const b of items) {
    if (b.taken > 0) continue;
    ctx.save(); ctx.translate(b.x, b.y + bob); ctx.rotate(raceT * 1.5);
    ctx.fillStyle = '#ffd34d'; ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(-13, -13, 26, 26, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#7a4d00'; ctx.font = 'bold 18px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('?', 0, 7);
    ctx.restore();
  }
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life * 2);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const p of projectiles) {
    ctx.fillStyle = '#8a5a2b';
    ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, 7); ctx.fill();
    ctx.fillStyle = '#5d3c17';
    ctx.beginPath(); ctx.arc(p.x, p.y - 4, 6, Math.PI, 0); ctx.fill();
  }
  [...karts].sort((a, b) => a.y - b.y).forEach(drawKart);
  drawHud();
  if (state === 'count') drawCount();
  if (state === 'done') drawResults();
}
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(12,26,18,.78)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.fill();
}
function drawHud() {
  const me = karts[0];
  panel(18, 16, 252, 96);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
  ctx.font = 'bold 30px system-ui';
  ctx.fillText(`LAP ${me.lap}/${LAPS}`, 34, 54);
  ctx.font = 'bold 22px system-ui'; ctx.fillStyle = '#ffd34d';
  ctx.fillText(`POS ${me.place || '-'} / 8`, 34, 86);
  ctx.font = '16px system-ui'; ctx.fillStyle = '#cfe8d4';
  ctx.fillText(`${Math.floor(raceT / 60)}:${String(Math.floor(raceT % 60)).padStart(2, '0')}`, 170, 86);
  // position tower
  panel(W - 196, 16, 178, 8 * 24 + 18);
  ctx.font = 'bold 15px system-ui';
  [...karts].sort((a, b) => a.place - b.place).forEach((k, i) => {
    ctx.fillStyle = k.color;
    ctx.fillRect(W - 182, 30 + i * 24, 14, 14);
    ctx.fillStyle = k.player ? '#ffd34d' : '#fff';
    ctx.fillText(`${k.place}. ${k.name}`, W - 160, 43 + i * 24);
  });
  // item slot + speed
  panel(18, H - 92, 252, 76);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 17px system-ui';
  const label = { boost: 'PINECONE BOOST', acorn: 'ACORN SHOT', shield: 'BARK SHIELD' }[me.item];
  ctx.fillText(me.item ? `ITEM: ${label}` : 'ITEM: — drive through a ? box', 34, H - 58);
  ctx.font = '15px system-ui'; ctx.fillStyle = '#cfe8d4';
  ctx.fillText(`Speed ${Math.round(Math.abs(me.speed) * 18)} km/h   Space = use item`, 34, H - 32);
  // minimap
  panel(W - 196, H - 150, 178, 134);
  ctx.save(); ctx.translate(W - 196, H - 150); ctx.scale(178 / W, 134 / H);
  trackPath(0); ctx.strokeStyle = '#9fd8ae'; ctx.lineWidth = 26; ctx.stroke();
  for (const k of karts) {
    ctx.fillStyle = k.color;
    ctx.beginPath(); ctx.arc(k.x, k.y, k.player ? 26 : 18, 0, 7); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 20px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('PINECONE GRAND PRIX', W / 2, 34);
  ctx.font = '14px system-ui'; ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillText('Arrows / WASD drive · Shift drift · Space item · M mute', W / 2, 56);
}
function drawCount() {
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
  ctx.font = 'bold 54px system-ui';
  ctx.fillText('PINECONE GRAND PRIX', W / 2, 240);
  ctx.font = '22px system-ui'; ctx.fillStyle = '#ffd34d';
  ctx.fillText('8 karts · 3 laps · item boxes · boost pads · drift for boost', W / 2, 282);
  ctx.font = 'bold 130px system-ui'; ctx.fillStyle = '#fff';
  ctx.fillText(countT > 0.6 ? String(Math.ceil(countT - 0.6)) : 'GO!', W / 2, 450);
  ctx.font = '19px system-ui';
  ctx.fillText('You start 1st on the grid — hold it through turn one!', W / 2, 520);
}
function drawResults() {
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 270, 120, 540, 470);
  const me = karts[0];
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 44px system-ui';
  ctx.fillText(me.place === 1 ? 'YOU WIN!' : `FINISHED ${me.place}${['st','nd','rd'][me.place - 1] || 'th'}`, W / 2, 190);
  ctx.font = 'bold 20px system-ui'; ctx.textAlign = 'left';
  [...karts].sort((a, b) => a.place - b.place).forEach((k, i) => {
    ctx.fillStyle = k.color; ctx.fillRect(W / 2 - 220, 222 + i * 38, 18, 18);
    ctx.fillStyle = k.player ? '#ffd34d' : '#fff';
    const t = k.finished ? `${Math.floor(k.finished / 60)}:${(k.finished % 60).toFixed(1).padStart(4, '0')}` : 'racing…';
    ctx.fillText(`${k.place}.  ${k.name}`, W / 2 - 190, 238 + i * 38);
    ctx.textAlign = 'right'; ctx.fillText(t, W / 2 + 220, 238 + i * 38); ctx.textAlign = 'left';
  });
  ctx.textAlign = 'center'; ctx.fillStyle = '#cfe8d4'; ctx.font = '18px system-ui';
  ctx.fillText('Press R to race again', W / 2, 560);
}

reset(SHOT);
if (SHOT) { draw(); }
else {
  let last = performance.now();
  const frame = now => {
    const dt = Math.min(0.033, (now - last) / 1000); last = now;
    step(dt); draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
