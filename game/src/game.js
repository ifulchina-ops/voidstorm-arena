// VOIDSTORM — a twin-stick arena survival shooter.
//
// You are the last ship in a neon arena. Void drones pour in from the edges in
// waves; shoot them, dash through the gaps, grab power-ups and chain kills to
// raise your combo multiplier. Every fifth wave a dreadnought arrives.
//
// Controls: WASD / arrow keys move, mouse aims, hold mouse or Space to fire,
// Shift or right-click to dash, P or Esc pauses, M mutes, Enter starts.
// Touch: left thumb steers, right thumb aims and fires, double-tap dashes.
//
// Everything is drawn with canvas paths (no images) and every sound is
// synthesized in audio.js, so the game runs offline from plain static files.
// The simulation uses a seeded RNG: ?seed=42 replays the same spawn pattern,
// and ?shot=title|play|boss|over stages fixed scenes for screenshots.

import { initAudio, sfx, startMusic, stopMusic, toggleMute, isMuted } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

// ---------- seeded RNG (mulberry32) ----------
let rngState = (Number(params.get('seed')) || (Math.random() * 2 ** 31)) >>> 0;
function rand() {
  rngState = (rngState + 0x6d2b79f5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const randRange = (a, b) => a + rand() * (b - a);
const randPick = (arr) => arr[Math.floor(rand() * arr.length)];

// ---------- viewport ----------
let W = 1280, H = 720;
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------- input ----------
const keys = new Set();
const mouse = { x: W / 2, y: H / 3, down: false };
let touchMove = null;   // { id, ox, oy, dx, dy }
let touchAim = null;    // { id, x, y }
let lastTapAt = 0;

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  initAudio();
  if (e.code === 'Enter') confirmStart();
  if (e.code === 'KeyM') { const m = toggleMute(); announce(m ? 'Sound off' : 'Sound on'); }
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && state === 'playing') tryDash();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('mousedown', (e) => {
  initAudio();
  if (e.button === 0) { mouse.down = true; confirmStart(); }
  if (e.button === 2 && state === 'playing') tryDash();
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) mouse.down = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('touchstart', (e) => {
  initAudio();
  confirmStart();
  for (const t of e.changedTouches) {
    if (t.clientX < W / 2 && !touchMove) touchMove = { id: t.identifier, ox: t.clientX, oy: t.clientY, dx: 0, dy: 0 };
    else if (!touchAim) {
      touchAim = { id: t.identifier, x: t.clientX, y: t.clientY };
      const now = performance.now();
      if (now - lastTapAt < 300 && state === 'playing') tryDash();
      lastTapAt = now;
    }
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('touchmove', (e) => {
  for (const t of e.changedTouches) {
    if (touchMove && t.identifier === touchMove.id) { touchMove.dx = t.clientX - touchMove.ox; touchMove.dy = t.clientY - touchMove.oy; }
    if (touchAim && t.identifier === touchAim.id) { touchAim.x = t.clientX; touchAim.y = t.clientY; }
  }
  e.preventDefault();
}, { passive: false });
const endTouch = (e) => {
  for (const t of e.changedTouches) {
    if (touchMove && t.identifier === touchMove.id) touchMove = null;
    if (touchAim && t.identifier === touchAim.id) touchAim = null;
  }
};
canvas.addEventListener('touchend', endTouch);
canvas.addEventListener('touchcancel', endTouch);

function announce(msg) { if (statusEl) statusEl.textContent = msg; }

// ---------- game state ----------
let state = 'title'; // title | playing | paused | over
let score = 0, lives = 3, wave = 0, kills = 0;
let combo = 0, comboTimer = 0;
let best = Number(localStorage.getItem('voidstorm-best') || 0);
let shake = 0, flash = 0, banner = null, bannerTimer = 0;
let spawnQueue = [], spawnTimer = 0, waveActive = false;
let boss = null;
let time = 0;

const player = {
  x: W / 2, y: H / 2, vx: 0, vy: 0, angle: -Math.PI / 2, r: 13,
  fireCd: 0, dashCd: 0, dashTime: 0, invuln: 0,
  spreadUntil: 0, rapidUntil: 0, shield: false, alive: true, respawnAt: 0,
};
let bullets = [], enemyBullets = [], enemies = [], particles = [], texts = [], powerups = [], warnings = [];
let stars = [];
for (let i = 0; i < 140; i++) stars.push({ x: rand(), y: rand(), z: randRange(0.2, 1), tw: randRange(0, 6.28) });

const ENEMY_TYPES = {
  chaser:   { r: 13, hp: 1, speed: 130, score: 50,  color: '#ff4d6d', sides: 3 },
  weaver:   { r: 11, hp: 1, speed: 165, score: 80,  color: '#ffb84d', sides: 4 },
  shooter:  { r: 14, hp: 3, speed: 95,  score: 150, color: '#c44dff', sides: 5 },
  splitter: { r: 17, hp: 2, speed: 100, score: 100, color: '#4dff88', sides: 6 },
  mini:     { r: 8,  hp: 1, speed: 210, score: 30,  color: '#4dff88', sides: 3 },
};
const POWER_KINDS = [
  { kind: 'spread', label: 'TRIPLE', color: '#4dd8ff' },
  { kind: 'rapid', label: 'RAPID', color: '#ffe14d' },
  { kind: 'shield', label: 'SHIELD', color: '#8affff' },
  { kind: 'bomb', label: 'NOVA', color: '#ff9a3d' },
  { kind: 'life', label: '1UP', color: '#ff7ad9' },
];

// ---------- flow ----------
function confirmStart() {
  if (state === 'title' || state === 'over') startGame();
  else if (state === 'paused') togglePause();
}
function togglePause() {
  if (state === 'playing') { state = 'paused'; stopMusic(); announce('Paused'); }
  else if (state === 'paused') { state = 'playing'; startMusic(); announce('Resumed'); }
}
function startGame() {
  score = 0; lives = 3; wave = 0; kills = 0; combo = 0; comboTimer = 0;
  bullets = []; enemyBullets = []; enemies = []; particles = []; texts = []; powerups = []; warnings = [];
  boss = null; time = 0;
  Object.assign(player, { x: W / 2, y: H / 2, vx: 0, vy: 0, fireCd: 0, dashCd: 0, dashTime: 0, invuln: 1.5, spreadUntil: 0, rapidUntil: 0, shield: false, alive: true });
  state = 'playing';
  startMusic();
  nextWave();
  announce('Game started. Wave 1.');
}
function gameOver() {
  state = 'over';
  banner = null; bannerTimer = 0;
  stopMusic();
  sfx.gameOver();
  if (score > best) { best = score; localStorage.setItem('voidstorm-best', String(best)); }
  announce(`Game over. Final score ${score}.`);
}
function nextWave() {
  wave++;
  waveActive = true;
  const isBoss = wave % 5 === 0;
  spawnQueue = [];
  if (isBoss) {
    spawnBoss();
    banner = 'DREADNOUGHT INCOMING'; bannerTimer = 2.4;
    sfx.boss();
  } else {
    const budget = 4 + wave * 2;
    for (let i = 0; i < budget; i++) {
      const roll = rand();
      let type = 'chaser';
      if (wave >= 2 && roll < 0.3) type = 'weaver';
      if (wave >= 3 && roll >= 0.3 && roll < 0.48) type = 'splitter';
      if (wave >= 4 && roll >= 0.48 && roll < 0.62) type = 'shooter';
      spawnQueue.push(type);
    }
    banner = `WAVE ${wave}`; bannerTimer = 1.8;
    sfx.wave();
  }
  spawnTimer = 0.4;
  announce(`Wave ${wave}`);
}
function spawnBoss() {
  const hp = 90 + wave * 22;
  boss = { x: W / 2, y: -70, vx: 0, vy: 55, r: 46, hp, maxHp: hp, angle: 0, fireCd: 1.6, burstCd: 3.2, minionCd: 4, phase: 'enter' };
}
function queueSpawn(type) {
  const edge = Math.floor(rand() * 4);
  let x, y;
  if (edge === 0) { x = randRange(30, W - 30); y = 24; }
  else if (edge === 1) { x = randRange(30, W - 30); y = H - 24; }
  else if (edge === 2) { x = 24; y = randRange(30, H - 30); }
  else { x = W - 24; y = randRange(30, H - 30); }
  warnings.push({ x, y, type, t: 0.7 });
}
function spawnEnemy(type, x, y) {
  const base = ENEMY_TYPES[type];
  const hpBonus = Math.floor(wave / 4);
  enemies.push({
    type, x, y, vx: 0, vy: 0, r: base.r, hp: base.hp + (type === 'mini' ? 0 : hpBonus),
    speed: base.speed * randRange(0.85, 1.15) * (1 + wave * 0.02),
    score: base.score, color: base.color, sides: base.sides,
    angle: randRange(0, 6.28), spin: randRange(-2, 2), t: randRange(0, 10),
    fireCd: randRange(1.2, 2.4), flash: 0,
  });
}

// ---------- combat ----------
function tryDash() {
  if (!player.alive || player.dashCd > 0) return;
  player.dashTime = 0.16;
  player.dashCd = 1.1;
  player.invuln = Math.max(player.invuln, 0.22);
  sfx.dash();
  burst(player.x, player.y, '#4dd8ff', 10, 160);
}
function fire() {
  const rapid = time < player.rapidUntil;
  player.fireCd = rapid ? 0.09 : 0.16;
  const angles = time < player.spreadUntil ? [-0.16, 0, 0.16] : [0];
  for (const off of angles) {
    const a = player.angle + off;
    bullets.push({ x: player.x + Math.cos(a) * 16, y: player.y + Math.sin(a) * 16, vx: Math.cos(a) * 620, vy: Math.sin(a) * 620, life: 0.9 });
  }
  sfx.shoot();
  burst(player.x + Math.cos(player.angle) * 18, player.y + Math.sin(player.angle) * 18, '#ffe14d', 2, 90);
}
function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = randRange(0, Math.PI * 2), s = randRange(speed * 0.3, speed);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: randRange(0.25, 0.7), maxLife: 0.7, color, size: randRange(1.5, 3.5) });
  }
}
function addText(x, y, str, color, size = 15) {
  texts.push({ x, y, str, color, size, life: 0.9 });
}
function multiplier() { return Math.min(8, 1 + Math.floor(combo / 6)); }
function killEnemy(e) {
  kills++;
  combo++; comboTimer = 3;
  const pts = e.score * multiplier();
  score += pts;
  addText(e.x, e.y - 10, `+${pts}`, '#ffffff', multiplier() >= 4 ? 19 : 15);
  burst(e.x, e.y, e.color, 16, 260);
  shake = Math.min(10, shake + 2);
  sfx.explode();
  if (e.type === 'splitter') {
    for (let i = 0; i < 2; i++) spawnEnemy('mini', e.x + randRange(-8, 8), e.y + randRange(-8, 8));
  }
  const dropChance = e.type === 'shooter' ? 0.22 : 0.07;
  if (rand() < dropChance) {
    const roll = rand();
    const kind = roll < 0.08 ? POWER_KINDS[4] : roll < 0.2 ? POWER_KINDS[3] : randPick(POWER_KINDS.slice(0, 3));
    powerups.push({ x: e.x, y: e.y, ...kind, t: 0, life: 9 });
  }
}
function hitPlayer() {
  if (player.invuln > 0 || !player.alive) return;
  if (player.shield) {
    player.shield = false;
    player.invuln = 1.2;
    burst(player.x, player.y, '#8affff', 22, 300);
    addText(player.x, player.y - 24, 'SHIELD DOWN', '#8affff', 16);
    sfx.hit();
    return;
  }
  lives--;
  combo = 0; comboTimer = 0;
  burst(player.x, player.y, '#4dd8ff', 34, 340);
  shake = 14; flash = 0.5;
  sfx.playerHit();
  if (lives < 0) { player.alive = false; gameOver(); return; }
  player.alive = false;
  player.respawnAt = time + 1.4;
  announce(`Ship lost. ${lives + 1} ships left.`);
}
function applyPower(p) {
  sfx.powerup();
  if (p.kind === 'spread') { player.spreadUntil = time + 12; addText(player.x, player.y - 26, 'TRIPLE SHOT', p.color, 18); }
  if (p.kind === 'rapid') { player.rapidUntil = time + 8; addText(player.x, player.y - 26, 'RAPID FIRE', p.color, 18); }
  if (p.kind === 'shield') { player.shield = true; addText(player.x, player.y - 26, 'SHIELD UP', p.color, 18); }
  if (p.kind === 'life') { lives = Math.min(6, lives + 1); addText(player.x, player.y - 26, 'EXTRA SHIP', p.color, 18); sfx.extraLife(); }
  if (p.kind === 'bomb') {
    // NOVA: a shockwave that wipes every drone on screen and staggers the boss.
    addText(player.x, player.y - 26, 'NOVA BLAST', p.color, 20);
    for (const e of enemies) { score += e.score; burst(e.x, e.y, e.color, 10, 240); }
    kills += enemies.length;
    enemies = [];
    enemyBullets = [];
    if (boss) { boss.hp -= 12; burst(boss.x, boss.y, '#ff9a3d', 30, 300); }
    shake = 16; flash = 0.7;
    sfx.bigExplode();
  }
  score += 25;
}

// ---------- update ----------
function update(dt) {
  time += dt;
  if (bannerTimer > 0) bannerTimer -= dt;
  if (shake > 0) shake = Math.max(0, shake - dt * 30);
  if (flash > 0) flash = Math.max(0, flash - dt * 1.6);
  if (comboTimer > 0) { comboTimer -= dt; if (comboTimer <= 0) combo = 0; }

  // spawner
  if (waveActive && spawnQueue.length > 0) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) { queueSpawn(spawnQueue.pop()); spawnTimer = Math.max(0.25, 0.9 - wave * 0.05); }
  }
  for (let i = warnings.length - 1; i >= 0; i--) {
    warnings[i].t -= dt;
    if (warnings[i].t <= 0) { spawnEnemy(warnings[i].type, warnings[i].x, warnings[i].y); warnings.splice(i, 1); }
  }
  if (waveActive && spawnQueue.length === 0 && warnings.length === 0 && enemies.length === 0 && !boss) {
    waveActive = false;
    const bonus = 100 + wave * 25;
    score += bonus;
    banner = `WAVE ${wave} CLEAR  +${bonus}`; bannerTimer = 1.6;
    setTimeout(() => { if (state === 'playing' && !waveActive) nextWave(); }, 1600);
  }

  updatePlayer(dt);
  updateEnemies(dt);
  updateBoss(dt);
  updateProjectiles(dt);

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.92; p.vy *= 0.92;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = texts.length - 1; i >= 0; i--) {
    texts[i].y -= 34 * dt; texts[i].life -= dt;
    if (texts[i].life <= 0) texts.splice(i, 1);
  }
  for (let i = powerups.length - 1; i >= 0; i--) {
    const p = powerups[i];
    p.t += dt; p.life -= dt;
    if (p.life <= 0) { powerups.splice(i, 1); continue; }
    if (player.alive && Math.hypot(p.x - player.x, p.y - player.y) < player.r + 14) {
      applyPower(p);
      powerups.splice(i, 1);
    }
  }
}

function updatePlayer(dt) {
  if (!player.alive) {
    if (state === 'playing' && time >= player.respawnAt && lives >= 0) {
      Object.assign(player, { x: W / 2, y: H / 2, vx: 0, vy: 0, alive: true, invuln: 2.5, shield: false, spreadUntil: 0, rapidUntil: 0 });
      burst(player.x, player.y, '#4dd8ff', 18, 220);
    }
    return;
  }
  let mx = 0, my = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) my -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) my += 1;
  if (touchMove) {
    const d = Math.hypot(touchMove.dx, touchMove.dy);
    if (d > 8) { mx = touchMove.dx / d; my = touchMove.dy / d; }
  }
  const mag = Math.hypot(mx, my);
  if (mag > 0) { mx /= mag; my /= mag; }
  const accel = player.dashTime > 0 ? 5200 : 2400;
  player.vx += mx * accel * dt;
  player.vy += my * accel * dt;
  const damp = player.dashTime > 0 ? 0.94 : 0.86;
  player.vx *= Math.pow(damp, dt * 60);
  player.vy *= Math.pow(damp, dt * 60);
  const maxSpeed = player.dashTime > 0 ? 980 : 330;
  const sp = Math.hypot(player.vx, player.vy);
  if (sp > maxSpeed) { player.vx = player.vx / sp * maxSpeed; player.vy = player.vy / sp * maxSpeed; }
  player.x += player.vx * dt;
  player.y += player.vy * dt;
  player.x = Math.max(player.r, Math.min(W - player.r, player.x));
  player.y = Math.max(player.r, Math.min(H - player.r, player.y));

  if (touchAim) player.angle = Math.atan2(touchAim.y - player.y, touchAim.x - player.x);
  else player.angle = Math.atan2(mouse.y - player.y, mouse.x - player.x);

  player.fireCd -= dt;
  player.dashCd -= dt;
  if (player.dashTime > 0) { player.dashTime -= dt; burst(player.x, player.y, '#4dd8ff', 1, 40); }
  if (player.invuln > 0) player.invuln -= dt;
  const firing = mouse.down || keys.has('Space') || touchAim;
  if (firing && player.fireCd <= 0) fire();
  if (sp > 60 && rand() < 0.5) {
    particles.push({ x: player.x - Math.cos(player.angle) * 12, y: player.y - Math.sin(player.angle) * 12, vx: -player.vx * 0.15, vy: -player.vy * 0.15, life: 0.3, maxLife: 0.3, color: '#2b7fff', size: 2.4 });
  }
}

function updateEnemies(dt) {
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    e.t += dt;
    e.angle += e.spin * dt;
    if (e.flash > 0) e.flash -= dt;
    const dx = player.x - e.x, dy = player.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    if (e.type === 'weaver') {
      const px = -uy, py = ux, sway = Math.sin(e.t * 5) * 0.85;
      e.vx = (ux + px * sway) * e.speed;
      e.vy = (uy + py * sway) * e.speed;
    } else if (e.type === 'shooter') {
      const want = 260;
      const radial = dist > want + 30 ? 1 : dist < want - 30 ? -0.7 : 0;
      e.vx = (ux * radial + -uy * 0.35) * e.speed;
      e.vy = (uy * radial + ux * 0.35) * e.speed;
      e.fireCd -= dt;
      if (e.fireCd <= 0 && player.alive && dist < 520) {
        e.fireCd = randRange(1.6, 2.6);
        enemyBullets.push({ x: e.x, y: e.y, vx: ux * 240, vy: uy * 240, life: 3.2, r: 5 });
        sfx.enemyShoot();
      }
    } else {
      e.vx = ux * e.speed;
      e.vy = uy * e.speed;
    }
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.x = Math.max(e.r, Math.min(W - e.r, e.x));
    e.y = Math.max(e.r, Math.min(H - e.r, e.y));
    if (player.alive && dist < e.r + player.r - 2) {
      hitPlayer();
      burst(e.x, e.y, e.color, 14, 240);
      enemies.splice(i, 1);
    }
  }
}

function updateBoss(dt) {
  if (!boss) return;
  const b = boss;
  b.angle += dt * 0.6;
  if (b.phase === 'enter') {
    b.y += b.vy * dt;
    if (b.y >= 120) { b.phase = 'fight'; b.vy = 0; }
    return;
  }
  const dx = player.x - b.x;
  b.x += Math.max(-60, Math.min(60, dx * 0.4)) * dt;
  b.y += Math.sin(time * 0.8) * 22 * dt;
  b.x = Math.max(b.r + 10, Math.min(W - b.r - 10, b.x));
  b.y = Math.max(80, Math.min(H * 0.45, b.y));
  b.fireCd -= dt;
  if (b.fireCd <= 0 && player.alive) {
    b.fireCd = 1.1;
    const a = Math.atan2(player.y - b.y, player.x - b.x);
    for (const off of [-0.22, 0, 0.22]) {
      enemyBullets.push({ x: b.x, y: b.y + 20, vx: Math.cos(a + off) * 250, vy: Math.sin(a + off) * 250, life: 4, r: 5 });
    }
    sfx.enemyShoot();
  }
  b.burstCd -= dt;
  if (b.burstCd <= 0) {
    b.burstCd = 4.2;
    const n = 18;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + b.angle;
      enemyBullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 165, vy: Math.sin(a) * 165, life: 4.5, r: 5 });
    }
    burst(b.x, b.y, '#ff4d6d', 12, 200);
  }
  b.minionCd -= dt;
  if (b.minionCd <= 0) {
    b.minionCd = 5;
    spawnEnemy('chaser', b.x - 60, b.y + 30);
    spawnEnemy('chaser', b.x + 60, b.y + 30);
  }
  if (player.alive && Math.hypot(player.x - b.x, player.y - b.y) < b.r + player.r - 4) hitPlayer();
}

function updateProjectiles(dt) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) { bullets.splice(i, 1); continue; }
    let consumed = false;
    for (let j = enemies.length - 1; j >= 0; j--) {
      const e = enemies[j];
      if (Math.hypot(b.x - e.x, b.y - e.y) < e.r + 4) {
        consumed = true;
        e.hp--; e.flash = 0.08;
        burst(b.x, b.y, e.color, 4, 160);
        if (e.hp <= 0) { killEnemy(e); enemies.splice(j, 1); }
        else sfx.hit();
        break;
      }
    }
    if (!consumed && boss && Math.hypot(b.x - boss.x, b.y - boss.y) < boss.r + 4) {
      consumed = true;
      boss.hp--; boss.flash = 0.06;
      burst(b.x, b.y, '#ff4d6d', 5, 180);
      if (boss.hp <= 0) {
        const pts = 1000 * multiplier();
        score += pts; kills++;
        addText(boss.x, boss.y, `DREADNOUGHT DOWN +${pts}`, '#ffe14d', 24);
        burst(boss.x, boss.y, '#ff4d6d', 60, 420);
        burst(boss.x, boss.y, '#ffe14d', 40, 320);
        shake = 18; flash = 0.6;
        sfx.bigExplode();
        powerups.push({ x: boss.x - 30, y: boss.y, ...POWER_KINDS[0], t: 0, life: 10 });
        powerups.push({ x: boss.x + 30, y: boss.y, ...POWER_KINDS[4], t: 0, life: 10 });
        boss = null;
        waveActive = false;
        banner = `WAVE ${wave} CLEAR`; bannerTimer = 1.8;
        setTimeout(() => { if (state === 'playing' && !waveActive) nextWave(); }, 1800);
      } else sfx.hit();
    }
    if (consumed) bullets.splice(i, 1);
  }
  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const b = enemyBullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) { enemyBullets.splice(i, 1); continue; }
    if (player.alive && Math.hypot(b.x - player.x, b.y - player.y) < b.r + player.r - 3) {
      hitPlayer();
      enemyBullets.splice(i, 1);
    }
  }
}

// ---------- drawing ----------
function poly(x, y, r, sides, angle) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = angle + (i / sides) * Math.PI * 2;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}
function neon(color, blur = 12) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
function noGlow() { ctx.shadowBlur = 0; }

function drawBackground() {
  const grad = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, Math.max(W, H) * 0.75);
  grad.addColorStop(0, '#0a0e24');
  grad.addColorStop(1, '#04050d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(70,110,255,0.09)';
  ctx.lineWidth = 1;
  const step = 56;
  ctx.beginPath();
  for (let x = 0; x <= W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = 0; y <= H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();
  for (const s of stars) {
    const tw = 0.5 + 0.5 * Math.sin(time * 2 + s.tw);
    ctx.fillStyle = `rgba(190,215,255,${0.25 + 0.55 * tw * s.z})`;
    ctx.fillRect(s.x * W, s.y * H, s.z * 2, s.z * 2);
  }
  ctx.strokeStyle = 'rgba(77,216,255,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, W - 8, H - 8);
}

function drawPlayer() {
  if (!player.alive) return;
  if (player.invuln > 0 && Math.floor(time * 14) % 2 === 0 && state === 'playing') ctx.globalAlpha = 0.35;
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(player.angle);
  neon('#4dd8ff', 16);
  ctx.fillStyle = '#bff1ff';
  ctx.strokeStyle = '#4dd8ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(17, 0); ctx.lineTo(-11, 10); ctx.lineTo(-6, 0); ctx.lineTo(-11, -10);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffe14d';
  ctx.beginPath(); ctx.arc(3, 0, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  noGlow();
  ctx.globalAlpha = 1;
  if (player.shield) {
    ctx.strokeStyle = `rgba(138,255,255,${0.55 + 0.3 * Math.sin(time * 6)})`;
    ctx.lineWidth = 2;
    neon('#8affff', 10);
    ctx.beginPath(); ctx.arc(player.x, player.y, player.r + 9, 0, Math.PI * 2); ctx.stroke();
    noGlow();
  }
  if (player.dashCd <= 0 && state === 'playing') {
    ctx.fillStyle = 'rgba(77,216,255,0.8)';
    ctx.beginPath(); ctx.arc(player.x, player.y + player.r + 10, 2.6, 0, Math.PI * 2); ctx.fill();
  }
}

function drawEnemies() {
  for (const e of enemies) {
    neon(e.color, 12);
    ctx.fillStyle = e.flash > 0 ? '#ffffff' : e.color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    poly(e.x, e.y, e.r, e.sides, e.angle);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(5,6,15,0.85)';
    poly(e.x, e.y, e.r * 0.45, e.sides, -e.angle);
    ctx.fill();
  }
  noGlow();
  if (boss) {
    const b = boss;
    neon('#ff4d6d', 24);
    ctx.fillStyle = b.flash > 0 ? '#ffffff' : '#ff4d6d';
    if (b.flash > 0) b.flash -= 0.016;
    poly(b.x, b.y, b.r, 6, b.angle);
    ctx.fill();
    ctx.fillStyle = '#7a1030';
    poly(b.x, b.y, b.r * 0.62, 6, -b.angle);
    ctx.fill();
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath(); ctx.arc(b.x, b.y, 11 + 3 * Math.sin(time * 5), 0, Math.PI * 2); ctx.fill();
    noGlow();
    const bw = Math.min(520, W - 80);
    ctx.fillStyle = 'rgba(255,77,109,0.25)';
    ctx.fillRect(W / 2 - bw / 2, H - 34, bw, 10);
    ctx.fillStyle = '#ff4d6d';
    ctx.fillRect(W / 2 - bw / 2, H - 34, bw * Math.max(0, b.hp / b.maxHp), 10);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('VOID DREADNOUGHT', W / 2, H - 42);
  }
}

function drawProjectiles() {
  neon('#ffe14d', 10);
  ctx.fillStyle = '#fff6bf';
  for (const b of bullets) {
    ctx.beginPath(); ctx.arc(b.x, b.y, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,225,77,0.5)';
    ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - b.vx * 0.02, b.y - b.vy * 0.02); ctx.stroke();
  }
  neon('#ff5d8f', 10);
  ctx.fillStyle = '#ffb3c9';
  for (const b of enemyBullets) { ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); }
  noGlow();
}

function drawFx() {
  for (const w of warnings) {
    const pulse = 0.4 + 0.6 * Math.abs(Math.sin(time * 10));
    ctx.strokeStyle = `rgba(255,77,109,${pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(w.x, w.y, 16 - w.t * 8, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = `rgba(255,77,109,${pulse})`;
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', w.x, w.y + 5);
  }
  for (const p of powerups) {
    const bob = Math.sin(p.t * 4) * 3;
    neon(p.color, 14);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2;
    poly(p.x, p.y + bob, 12, 4, p.t * 1.5);
    ctx.stroke();
    ctx.fillStyle = p.color;
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.label, p.x, p.y + bob + 26);
  }
  noGlow();
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const t of texts) {
    ctx.globalAlpha = Math.min(1, t.life * 2);
    ctx.fillStyle = t.color;
    ctx.font = `bold ${t.size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(t.str, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function drawShipIcon(x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#bff1ff';
  ctx.strokeStyle = '#4dd8ff';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(11, 0); ctx.lineTo(-7, 6.5); ctx.lineTo(-3.5, 0); ctx.lineTo(-7, -6.5);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function drawHud() {
  ctx.textAlign = 'center';
  neon('#4dd8ff', 8);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText(String(score).padStart(6, '0'), W / 2, 40);
  noGlow();
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,225,255,0.75)';
  ctx.fillText('SCORE', W / 2, 58);
  if (combo >= 2) {
    ctx.fillStyle = multiplier() >= 4 ? '#ffe14d' : '#4dd8ff';
    ctx.font = 'bold 19px system-ui, sans-serif';
    ctx.fillText(`COMBO x${multiplier()}  (${combo})`, W / 2, 84);
    ctx.fillStyle = 'rgba(255,225,77,0.5)';
    ctx.fillRect(W / 2 - 50, 92, 100 * Math.max(0, comboTimer / 3), 3);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(200,225,255,0.85)';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText('SHIPS', 16, 24);
  for (let i = 0; i <= lives; i++) drawShipIcon(28 + i * 26, 42);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(200,225,255,0.85)';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText('WAVE', W - 16, 24);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText(String(wave), W - 16, 52);
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,225,255,0.6)';
  ctx.fillText(`BEST ${best}`, W - 16, 70);
  const active = [];
  if (time < player.spreadUntil) active.push(`TRIPLE ${Math.ceil(player.spreadUntil - time)}s`);
  if (time < player.rapidUntil) active.push(`RAPID ${Math.ceil(player.rapidUntil - time)}s`);
  if (player.shield) active.push('SHIELD');
  if (active.length) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe14d';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillText(active.join('   '), 16, 72);
  }
  if (bannerTimer > 0 && banner) {
    ctx.globalAlpha = Math.min(1, bannerTimer);
    ctx.textAlign = 'center';
    neon('#ff4d6d', 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillText(banner, W / 2, H * 0.32);
    noGlow();
    ctx.globalAlpha = 1;
  }
}

function drawTitle() {
  drawBackground();
  ctx.textAlign = 'center';
  neon('#4dd8ff', 26);
  ctx.fillStyle = '#eaf9ff';
  ctx.font = '900 84px system-ui, sans-serif';
  ctx.fillText('VOIDSTORM', W / 2, H * 0.3);
  neon('#ff4d6d', 18);
  ctx.fillStyle = '#ffd7e0';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('ARENA SURVIVAL SHOOTER', W / 2, H * 0.3 + 38);
  noGlow();
  ctx.fillStyle = 'rgba(215,235,255,0.92)';
  ctx.font = '17px system-ui, sans-serif';
  const lines = [
    'WASD / Arrows — move        Mouse — aim        Hold mouse / Space — fire',
    'Shift / Right-click — dash (briefly untouchable)        P — pause        M — mute',
    'Chain kills to raise your combo. Grab TRIPLE, RAPID, SHIELD, NOVA and 1UP drops.',
    'Every 5th wave the Void Dreadnought arrives. How long can you hold the arena?',
  ];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, H * 0.46 + i * 27));
  ctx.globalAlpha = 0.65 + 0.35 * Math.sin(time * 4);
  ctx.fillStyle = '#ffe14d';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText('CLICK OR PRESS ENTER TO LAUNCH', W / 2, H * 0.46 + lines.length * 27 + 44);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(200,225,255,0.65)';
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText(`BEST SCORE  ${best}`, W / 2, H - 34);
  drawPlayer();
  drawEnemies();
  drawFx();
}

function drawOver() {
  drawBackground();
  drawEnemies();
  drawProjectiles();
  drawFx();
  drawHud();
  ctx.fillStyle = 'rgba(4,5,13,0.72)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  neon('#ff4d6d', 24);
  ctx.fillStyle = '#ffe3ea';
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.fillText('GAME OVER', W / 2, H * 0.34);
  noGlow();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText(`FINAL SCORE  ${score}`, W / 2, H * 0.34 + 58);
  ctx.fillStyle = 'rgba(215,235,255,0.9)';
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillText(`Wave reached: ${wave}      Drones destroyed: ${kills}      Best: ${best}`, W / 2, H * 0.34 + 94);
  if (score >= best && score > 0) {
    ctx.fillStyle = '#ffe14d';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('NEW BEST SCORE!', W / 2, H * 0.34 + 126);
  }
  ctx.globalAlpha = 0.65 + 0.35 * Math.sin(time * 4);
  ctx.fillStyle = '#4dd8ff';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText('CLICK OR PRESS ENTER TO FLY AGAIN', W / 2, H * 0.34 + 172);
  ctx.globalAlpha = 1;
}

function drawPaused() {
  drawBackground();
  drawEnemies();
  drawProjectiles();
  drawFx();
  drawPlayer();
  drawHud();
  ctx.fillStyle = 'rgba(4,5,13,0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2);
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(215,235,255,0.9)';
  ctx.fillText('Press P, Esc or Enter to resume', W / 2, H / 2 + 36);
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate(randRange(-shake, shake) * 0.5, randRange(-shake, shake) * 0.5);
  if (state === 'title') drawTitle();
  else if (state === 'over') drawOver();
  else if (state === 'paused') drawPaused();
  else {
    drawBackground();
    drawFx();
    drawProjectiles();
    drawEnemies();
    drawPlayer();
    drawHud();
  }
  ctx.restore();
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,60,90,${flash * 0.35})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state === 'playing' && lives === 0 && player.alive) {
    // Last ship: a pulsing red vignette warns that one more hit ends the run.
    const pulse = 0.10 + 0.07 * Math.sin(time * 5);
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, 'rgba(255,40,70,0)');
    vg.addColorStop(1, `rgba(255,40,70,${pulse})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  if (touchMove) {
    ctx.strokeStyle = 'rgba(77,216,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(touchMove.ox, touchMove.oy, 34, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(77,216,255,0.6)';
    ctx.beginPath(); ctx.arc(touchMove.ox + touchMove.dx * 0.5, touchMove.oy + touchMove.dy * 0.5, 14, 0, Math.PI * 2); ctx.fill();
  }
}

// ---------- screenshot staging ----------
function stageShot() {
  if (!SHOT) return;
  if (SHOT === 'title') {
    state = 'title';
    spawnEnemy('chaser', W * 0.18, H * 0.62);
    spawnEnemy('weaver', W * 0.82, H * 0.58);
    spawnEnemy('splitter', W * 0.7, H * 0.78);
    spawnEnemy('shooter', W * 0.3, H * 0.8);
    player.x = W / 2; player.y = H * 0.76; player.angle = -Math.PI / 2;
    return;
  }
  startGame();
  if (SHOT === 'play') {
    wave = 3; score = 4820; lives = 2; combo = 14; comboTimer = 2.2; kills = 37;
    player.x = W * 0.42; player.y = H * 0.58; player.angle = -0.5;
    player.spreadUntil = time + 9; player.shield = true; player.invuln = 0;
    spawnQueue = []; warnings = [];
    const spots = [[0.15, 0.2, 'chaser'], [0.3, 0.14, 'weaver'], [0.55, 0.18, 'splitter'], [0.74, 0.24, 'shooter'], [0.86, 0.45, 'chaser'], [0.2, 0.78, 'weaver'], [0.66, 0.8, 'chaser'], [0.88, 0.72, 'splitter']];
    for (const [fx, fy, t] of spots) spawnEnemy(t, W * fx, H * fy);
    for (let i = 0; i < 6; i++) bullets.push({ x: player.x + 40 + i * 46, y: player.y - 22 - i * 20, vx: 540, vy: -260, life: 0.8 });
    for (let i = 0; i < 3; i++) enemyBullets.push({ x: W * 0.7 - i * 30, y: H * 0.32 + i * 24, vx: -180, vy: 150, life: 2, r: 5 });
    powerups.push({ x: W * 0.58, y: H * 0.66, ...POWER_KINDS[1], t: 1, life: 9 });
    burst(W * 0.55, H * 0.2, '#4dff88', 18, 260);
    addText(W * 0.55, H * 0.16, '+400', '#ffffff', 19);
    banner = null; bannerTimer = 0;
  } else if (SHOT === 'boss') {
    wave = 5; score = 12450; lives = 1; combo = 8; comboTimer = 2.5; kills = 83;
    player.x = W * 0.5; player.y = H * 0.78; player.angle = -Math.PI / 2;
    player.spreadUntil = time + 7; player.rapidUntil = time + 5; player.invuln = 0;
    spawnQueue = []; warnings = []; enemies = [];
    spawnBoss();
    boss.y = 130; boss.phase = 'fight'; boss.hp = Math.floor(boss.maxHp * 0.62);
    spawnEnemy('chaser', W * 0.2, H * 0.3);
    spawnEnemy('weaver', W * 0.8, H * 0.3);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.4;
      enemyBullets.push({ x: boss.x + Math.cos(a) * 90, y: boss.y + Math.sin(a) * 90, vx: Math.cos(a) * 165, vy: Math.sin(a) * 165, life: 3, r: 5 });
    }
    for (let i = 0; i < 5; i++) bullets.push({ x: player.x - 20 + i * 10, y: player.y - 60 - i * 52, vx: 0, vy: -620, life: 0.8 });
    banner = null; bannerTimer = 0;
  } else if (SHOT === 'over') {
    wave = 7; score = 18930; lives = -1; kills = 121; combo = 0;
    spawnQueue = []; warnings = [];
    spawnEnemy('chaser', W * 0.2, H * 0.3);
    spawnEnemy('shooter', W * 0.8, H * 0.35);
    spawnEnemy('weaver', W * 0.65, H * 0.7);
    burst(W / 2, H / 2, '#4dd8ff', 30, 320);
    player.alive = false;
    banner = null; bannerTimer = 0;
    state = 'over';
    if (score > best) best = score;
  }
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  if (state === 'playing') update(dt);
  else { time += dt; if (bannerTimer > 0) bannerTimer -= dt; }
  draw();
  requestAnimationFrame(frame);
}
stageShot();
announce('VOIDSTORM loaded. Press Enter to start.');
requestAnimationFrame(frame);
