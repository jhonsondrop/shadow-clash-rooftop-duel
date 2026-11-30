// Shadow Clash: Rooftop Duel — Championship Edition (improved version)
// Two-player rooftop fighting game. Complete rounds, health bars, parries,
// dash i-frames, shurikens, fire-dragon ultimates, CPU mode, and
// deterministic screenshot scenes (?shot=start|play|end&seed=1).
'use strict';

// ---------- Canvas ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
function setStatus(text) { if (statusEl) statusEl.textContent = text; }
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    this.moveTo(x + rr, y);
    this.arcTo(x + w, y, x + w, y + h, rr);
    this.arcTo(x + w, y + h, x, y + h, rr);
    this.arcTo(x, y + h, x, y, rr);
    this.arcTo(x, y, x + w, y, rr);
    this.closePath();
    return this;
  };
}

// ---------- World ----------
const W = 1280, H = 720;
const FLOOR_Y = 592;
const ARENA_LEFT = 115, ARENA_RIGHT = 1165;
const GRAVITY = 2350;
const STEP = 1 / 60;
const MAX_PARTICLES = 420;
const MAX_TEXTS = 24;

const urlParams = new URLSearchParams(window.location.search);
const SHOT_MODE = urlParams.get('shot');
const SEED_VAL = Number(urlParams.get('seed')) || 1;

// ---------- Deterministic RNG (mulberry32) ----------
function createRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = createRng(SEED_VAL);
const randRange = (min, max) => min + rng() * (max - min);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// ---------- Sound (procedural, silent in screenshot mode) ----------
class SoundEngine {
  constructor() { this.ctx = null; this.muted = false; this.beatTimer = 0; this.beatStep = 0; }
  unlock() {
    if (SHOT_MODE) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  toggleMute() { this.muted = !this.muted; return this.muted; }
  tone(freq, endFreq, dur, type = 'sine', vol = 0.15, delay = 0) {
    if (this.muted || !this.ctx || SHOT_MODE) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain); gain.connect(this.ctx.destination);
    osc.start(now); osc.stop(now + dur + 0.02);
  }
  noise(dur, filterFreq, type = 'bandpass', vol = 0.18) {
    if (this.muted || !this.ctx || SHOT_MODE) return;
    const now = this.ctx.currentTime;
    const size = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < size; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(); src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = filterFreq;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter); filter.connect(gain); gain.connect(this.ctx.destination);
    src.start(now); src.stop(now + dur);
  }
  slash(heavy) { this.noise(heavy ? 0.22 : 0.13, heavy ? 700 : 1200, 'bandpass', heavy ? 0.24 : 0.16); this.tone(heavy ? 320 : 480, 90, heavy ? 0.2 : 0.12, 'triangle', 0.12); }
  hit(heavy) { this.tone(heavy ? 140 : 190, 38, heavy ? 0.26 : 0.15, 'sawtooth', heavy ? 0.28 : 0.2); this.noise(heavy ? 0.18 : 0.1, 450, 'lowpass', 0.25); }
  clash() { this.tone(1450, 920, 0.28, 'sine', 0.24); this.tone(2180, 1340, 0.22, 'triangle', 0.18, 0.01); this.noise(0.12, 3000, 'highpass', 0.2); }
  parry() { this.tone(980, 1560, 0.22, 'sine', 0.22); this.tone(1480, 2200, 0.25, 'triangle', 0.16, 0.03); }
  block() { this.tone(240, 110, 0.11, 'square', 0.12); }
  shuriken() { this.tone(1800, 750, 0.09, 'sine', 0.11); this.noise(0.07, 2600, 'bandpass', 0.08); }
  dash() { this.noise(0.16, 950, 'bandpass', 0.17); this.tone(280, 520, 0.14, 'sine', 0.09); }
  jump(dbl) { this.tone(dbl ? 340 : 210, dbl ? 640 : 410, 0.12, 'sine', 0.1); }
  dragon() { this.noise(0.75, 320, 'lowpass', 0.32); this.tone(130, 52, 0.75, 'sawtooth', 0.26); this.tone(260, 110, 0.55, 'triangle', 0.2, 0.08); }
  thunder() { this.noise(0.95, 180, 'lowpass', 0.18); this.tone(75, 32, 0.9, 'sine', 0.16); }
  ko() { this.tone(196, 48, 0.9, 'sawtooth', 0.28); this.tone(130.8, 36, 1.1, 'sine', 0.3, 0.05); this.noise(0.45, 350, 'lowpass', 0.26); }
  music(dt, active) {
    if (!active || this.muted || !this.ctx || SHOT_MODE) return;
    this.beatTimer += dt;
    if (this.beatTimer < 0.28) return;
    this.beatTimer -= 0.28;
    const pattern = [110, 0, 110, 130.81, 146.83, 0, 164.81, 130.81];
    const note = pattern[this.beatStep % pattern.length];
    if (this.beatStep % 4 === 0) this.tone(82, 42, 0.18, 'sine', 0.09);
    else if (this.beatStep % 2 === 1) this.noise(0.04, 2400, 'highpass', 0.025);
    if (note > 0) this.tone(note, note * 0.99, 0.22, 'triangle', 0.045);
    this.beatStep++;
  }
}
const sfx = new SoundEngine();

// ---------- Input with buffering ----------
const keysDown = new Set();
const pressBuffer = new Map(); // code -> game time when pressed
let gameTime = 0;
const PREVENT_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab']);
window.addEventListener('keydown', (e) => {
  if (PREVENT_KEYS.has(e.code)) e.preventDefault();
  sfx.unlock();
  if (!keysDown.has(e.code)) pressBuffer.set(e.code, gameTime);
  keysDown.add(e.code);
});
window.addEventListener('keyup', (e) => keysDown.delete(e.code));
window.addEventListener('pointerdown', (e) => { sfx.unlock(); handlePointer(e); });
const held = (codes) => codes.some((c) => keysDown.has(c));
function pressed(codes) {
  for (const c of codes) {
    const t = pressBuffer.get(c);
    if (t !== undefined && gameTime - t <= 0.14) { pressBuffer.delete(c); return true; }
  }
  return false;
}
function pruneBuffer() {
  for (const [c, t] of pressBuffer) if (gameTime - t > 0.2) pressBuffer.delete(c);
}

// ---------- Effects ----------
const particles = [], projectiles = [], floatingTexts = [], afterimages = [];
function spawnParticles(x, y, color, count = 12, speed = 280, life = 0.45, size = 4) {
  for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
    const angle = randRange(0, Math.PI * 2), spd = randRange(speed * 0.25, speed);
    particles.push({ x, y, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd - 40, color, life: randRange(life * 0.6, life), maxLife: life, size: randRange(size * 0.5, size * 1.4), gravity: 420 });
  }
}
function spawnText(x, y, text, color = '#fff', scale = 1) {
  if (floatingTexts.length >= MAX_TEXTS) floatingTexts.shift();
  floatingTexts.push({ x, y, vy: -68, text, color, scale, life: 0.95, maxLife: 0.95 });
}

// ---------- Fighter ----------
const SLASH_DAMAGE = [0, 8, 10, 15];
const PARRY_WINDOW = 0.19;
class Fighter {
  constructor(id, name, title, x, facing, palette, controls) {
    this.id = id; this.name = name; this.title = title;
    this.palette = palette; this.controls = controls;
    this.isCPU = false; this.roundsWon = 0;
    this.stats = { maxCombo: 0, parries: 0, dragons: 0 };
    this.reset(x, facing);
  }
  reset(x, facing) {
    this.x = x; this.y = FLOOR_Y; this.vx = 0; this.vy = 0; this.facing = facing;
    this.hp = 100; this.displayHp = 100; this.chakra = 35;
    this.onGround = true; this.jumpsLeft = 2;
    this.state = 'IDLE'; this.stateTimer = 0; this.attackDuration = 0.24;
    this.comboStep = 0; this.comboResetTimer = 0; this.attackHasHit = false;
    this.blockTime = 0; this.dashCooldown = 0; this.shurikenCooldown = 0;
    this.invulnTimer = 0; this.hitFlash = 0;
    this.comboCounter = 0; this.comboDisplayTimer = 0;
    this.scarf = []; this.tails = [];
    for (let i = 0; i < 8; i++) {
      this.scarf.push({ x: x - facing * i * 11, y: FLOOR_Y - 104 });
      this.tails.push({ x: x - facing * (14 + i * 10), y: FLOOR_Y - 128 });
    }
    this.aiTimer = 0; this.aiAction = 'APPROACH';
  }
  get hurtbox() {
    const h = this.state === 'BLOCK' ? 90 : 128;
    return { x: this.x - 28, y: this.y - h, w: 56, h };
  }
  get attackHitbox() {
    if (this.state !== 'ATTACK') return null;
    const p = 1 - this.stateTimer / this.attackDuration;
    if (p < 0.22 || p > 0.75) return null;
    const reach = this.comboStep === 3 ? 150 : 124;
    return { x: this.facing === 1 ? this.x + 14 : this.x - 14 - reach, y: this.y - 120, w: reach, h: 98 };
  }
  readInput() {
    const c = this.controls;
    return {
      left: held(c.left), right: held(c.right), jump: pressed(c.jump), block: held(c.block),
      attack: pressed(c.attack), shuriken: pressed(c.shuriken), dash: pressed(c.dash), ultimate: pressed(c.ultimate),
    };
  }
  thinkAI(dt, opp) {
    this.aiTimer -= dt;
    const dx = opp.x - this.x, dist = Math.abs(dx);
    const incoming = projectiles.some((p) => p.owner !== this && !p.dead && Math.abs(p.x - this.x) < 240 && Math.sign(p.vx) === Math.sign(this.x - p.x));
    if (this.aiTimer <= 0) {
      this.aiTimer = randRange(0.16, 0.3);
      const roll = rng();
      if (this.chakra >= 100 && dist < 580 && opp.state !== 'DASH') this.aiAction = 'ULTIMATE';
      else if (incoming || (opp.state === 'ATTACK' && dist < 155)) this.aiAction = roll < 0.55 ? 'BLOCK' : roll < 0.82 ? 'DASH_THROUGH' : 'JUMP';
      else if (dist < 130) this.aiAction = roll < 0.68 ? 'ATTACK' : roll < 0.85 ? 'DASH_AWAY' : 'BLOCK';
      else if (dist > 360 && this.chakra >= 25 && roll < 0.35) this.aiAction = 'SHURIKEN';
      else if (dist > 280 && this.dashCooldown <= 0 && roll < 0.22) this.aiAction = 'DASH_IN';
      else if (opp.y < this.y - 100 && this.onGround && roll < 0.3) this.aiAction = 'JUMP';
      else this.aiAction = 'APPROACH';
    }
    const cmd = { left: false, right: false, jump: false, block: false, attack: false, shuriken: false, dash: false, ultimate: false };
    const toward = () => { cmd.left = dx < 0; cmd.right = dx >= 0; };
    switch (this.aiAction) {
      case 'ULTIMATE': this.facing = dx >= 0 ? 1 : -1; cmd.ultimate = true; this.aiAction = 'APPROACH'; break;
      case 'BLOCK': cmd.block = true; break;
      case 'DASH_THROUGH': toward(); cmd.dash = true; this.aiAction = 'ATTACK'; break;
      case 'DASH_AWAY': cmd.left = dx >= 0; cmd.right = dx < 0; cmd.dash = true; this.aiAction = 'SHURIKEN'; break;
      case 'DASH_IN': toward(); cmd.dash = true; this.aiAction = 'ATTACK'; break;
      case 'ATTACK': this.facing = dx >= 0 ? 1 : -1; cmd.attack = true; break;
      case 'SHURIKEN': this.facing = dx >= 0 ? 1 : -1; cmd.shuriken = true; this.aiAction = 'APPROACH'; break;
      case 'JUMP': cmd.jump = true; toward(); this.aiAction = 'APPROACH'; break;
      default: if (dist > 105) toward();
    }
    return cmd;
  }
  slash() {
    this.comboStep = (this.comboStep % 3) + 1;
    this.comboResetTimer = 0.85;
    this.state = 'ATTACK';
    this.attackDuration = this.comboStep === 3 ? 0.34 : 0.24;
    this.stateTimer = this.attackDuration;
    this.attackHasHit = false;
    this.vx = this.facing * (this.comboStep === 3 ? 260 : 145);
    sfx.slash(this.comboStep === 3);
  }
  throwShuriken() {
    this.chakra -= 15; this.shurikenCooldown = 0.34; sfx.shuriken();
    projectiles.push({ type: 'SHURIKEN', owner: this, x: this.x + this.facing * 48, y: this.y - 84, vx: this.facing * 900, vy: 0, radius: 15, damage: 8, rot: 0, color: this.palette.glow, life: 1.8, dead: false });
    spawnParticles(this.x + this.facing * 44, this.y - 84, this.palette.glow, 5, 130, 0.2, 2.5);
  }
  dash(dir) {
    this.facing = dir; this.state = 'DASH'; this.stateTimer = 0.16;
    this.dashCooldown = 0.85; this.invulnTimer = 0.2;
    this.vx = dir * 1080; this.vy = 0; sfx.dash();
    spawnParticles(this.x, this.y - 62, this.palette.glow, 14, 240, 0.35, 4);
  }
  dragonUltimate() {
    this.chakra = 0; this.state = 'ATTACK'; this.attackDuration = 0.48; this.stateTimer = 0.48;
    this.attackHasHit = true; this.vx = -this.facing * 120; this.stats.dragons++;
    sfx.dragon(); game.shake(14, 0.35); game.hitstop = Math.max(game.hitstop, 0.07);
    projectiles.push({ type: 'DRAGON', owner: this, x: this.x + this.facing * 80, y: this.y - 76, vx: this.facing * 770, vy: 0, radius: 50, damage: 32, rot: 0, color: this.palette.dragon, coreColor: '#fef08a', life: 2.2, wavePhase: 0, dead: false });
    spawnParticles(this.x + this.facing * 55, this.y - 76, this.palette.dragon, 28, 360, 0.6, 6);
    spawnText(this.x, this.y - 155, 'FIRE DRAGON!', this.palette.dragon, 1.25);
  }
  clampArena() {
    this.x = clamp(this.x, ARENA_LEFT, ARENA_RIGHT);
    if ((this.x === ARENA_LEFT && this.vx < 0) || (this.x === ARENA_RIGHT && this.vx > 0)) this.vx = 0;
  }
  updateCloth(dt) {
    const crouchY = this.state === 'BLOCK' ? 24 : this.state === 'KO' ? 92 : 0;
    this.scarf[0].x = this.x - this.facing * 8; this.scarf[0].y = this.y - 104 + crouchY;
    this.tails[0].x = this.x - this.facing * 15; this.tails[0].y = this.y - 128 + crouchY;
    const windX = -this.facing * 20 - this.vx * 0.042 + Math.sin(gameTime * 8 + this.id) * 7;
    const windY = Math.cos(gameTime * 11 + this.id) * 5 + 3.5;
    const follow = (arr, wx, wy, rate) => {
      for (let i = 1; i < arr.length; i++) {
        const prev = arr[i - 1], cur = arr[i], k = Math.min(1, dt * rate);
        cur.x += (prev.x + wx - cur.x) * k;
        cur.y += (prev.y + wy - cur.y) * k;
      }
    };
    follow(this.scarf, windX * 0.62, windY * 0.55, 22);
    follow(this.tails, windX * 0.58, (windY - 2) * 0.45, 25);
  }
  update(dt, opp, canAct) {
    this.displayHp += (this.hp - this.displayHp) * Math.min(1, dt * 10);
    if (this.hp > 0) this.chakra = Math.min(100, this.chakra + dt * 4.5);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.shurikenCooldown = Math.max(0, this.shurikenCooldown - dt);
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.comboResetTimer > 0) { this.comboResetTimer -= dt; if (this.comboResetTimer <= 0) this.comboStep = 0; }
    if (this.comboDisplayTimer > 0) { this.comboDisplayTimer -= dt; if (this.comboDisplayTimer <= 0) this.comboCounter = 0; }
    if (this.state === 'BLOCK') this.blockTime += dt; else this.blockTime = 0;

    if (this.hp <= 0) {
      this.state = 'KO';
      this.vy += GRAVITY * dt; this.x += this.vx * dt; this.y += this.vy * dt;
      if (this.y >= FLOOR_Y) { this.y = FLOOR_Y; this.vy = 0; this.vx *= 0.82; }
      this.clampArena(); this.updateCloth(dt); return;
    }

    if (this.state === 'HURT' || this.state === 'DASH' || this.state === 'ATTACK') {
      this.stateTimer -= dt;
      if (this.state === 'DASH') afterimages.push({ x: this.x, y: this.y, facing: this.facing, color: this.palette.glow, life: 0.22, maxLife: 0.22 });
      if (this.state === 'ATTACK') this.vx *= 0.85;
      if (this.stateTimer <= 0) { this.state = this.onGround ? 'IDLE' : 'JUMP'; if (this.state !== 'ATTACK') this.vx *= 0.35; }
    } else if (canAct) {
      const cmd = this.isCPU ? this.thinkAI(dt, opp) : this.readInput();
      if (cmd.ultimate && this.chakra >= 100) this.dragonUltimate();
      else if (cmd.dash && this.dashCooldown <= 0) this.dash(cmd.left ? -1 : cmd.right ? 1 : this.facing);
      else if (cmd.attack) this.slash();
      else if (cmd.shuriken && this.shurikenCooldown <= 0 && this.chakra >= 15) this.throwShuriken();
      else if (cmd.block && this.onGround) {
        this.state = 'BLOCK'; this.vx *= 0.7; this.facing = opp.x >= this.x ? 1 : -1;
      } else {
        const speed = 405;
        if (cmd.left && !cmd.right) { this.vx = -speed; this.facing = -1; if (this.onGround) this.state = 'RUN'; }
        else if (cmd.right && !cmd.left) { this.vx = speed; this.facing = 1; if (this.onGround) this.state = 'RUN'; }
        else {
          this.vx *= 0.72;
          if (this.onGround) { this.state = 'IDLE'; if (Math.abs(opp.x - this.x) > 25) this.facing = opp.x > this.x ? 1 : -1; }
        }
        if (cmd.jump && this.jumpsLeft > 0) {
          const dbl = !this.onGround;
          this.vy = dbl ? -760 : -840; this.onGround = false; this.jumpsLeft--;
          this.state = 'JUMP'; sfx.jump(dbl);
          spawnParticles(this.x, this.y, dbl ? this.palette.glow : '#cbd5e1', dbl ? 12 : 7, 180, 0.32, 3.5);
        }
      }
    } else {
      this.vx *= 0.8;
      if (this.onGround && this.state !== 'BLOCK') this.state = 'IDLE';
    }

    if (this.state !== 'DASH') this.vy += GRAVITY * dt;
    this.x += this.vx * dt; this.y += this.vy * dt;
    if (this.y >= FLOOR_Y) {
      if (!this.onGround && this.vy > 200) spawnParticles(this.x, FLOOR_Y, '#94a3b8', 6, 120, 0.25, 3);
      this.y = FLOOR_Y; this.vy = 0; this.onGround = true; this.jumpsLeft = 2;
      if (this.state === 'JUMP') this.state = 'IDLE';
    } else this.onGround = false;
    this.clampArena(); this.updateCloth(dt);
  }
}

// ---------- Game ----------
const P1_PALETTE = { suit: '#1c1824', suitHighlight: '#362f45', suitShadow: '#0d0b12', armor: '#282233', skin: '#e0b193', trim: '#dc2626', trimBright: '#f87171', glow: '#ff4d6d', dragon: '#ff5722', blade: '#f8fafc' };
const P2_PALETTE = { suit: '#121d30', suitHighlight: '#253a5e', suitShadow: '#080e1a', armor: '#1b2b47', skin: '#deb092', trim: '#0891b2', trimBright: '#22d3ee', glow: '#38bdf8', dragon: '#00e5ff', blade: '#f0f9ff' };
const P1_CONTROLS = { left: ['KeyA'], right: ['KeyD'], jump: ['KeyW'], block: ['KeyS'], attack: ['KeyF'], shuriken: ['KeyG'], dash: ['KeyH'], ultimate: ['KeyR'] };
const P2_CONTROLS = { left: ['ArrowLeft'], right: ['ArrowRight'], jump: ['ArrowUp'], block: ['ArrowDown'], attack: ['KeyJ', 'Numpad1', 'Comma'], shuriken: ['KeyK', 'Numpad2', 'Period'], dash: ['KeyL', 'Numpad3', 'Slash'], ultimate: ['KeyI', 'Numpad4', 'Semicolon'] };

const game = {
  mode: '2P', state: 'TITLE', paused: false, showHitboxes: false,
  round: 1, roundTimer: 60, stateTimer: 0, hitstop: 0, slowMo: 0,
  shakeTime: 0, shakeMag: 0, lightningAlpha: 0, lightningTimer: 3.5, lightningBolt: [],
  bannerText: '', matchWinner: null, rain: [], petals: [], clouds: [],
  lanterns: [{ x: 145, y: 398, phase: 0.4 }, { x: 1135, y: 398, phase: 2.1 }],
  p1: new Fighter(1, 'KAGE', 'CRIMSON SHADOW', 370, 1, P1_PALETTE, P1_CONTROLS),
  p2: new Fighter(2, 'HAYATE', 'AZURE STORM', 910, -1, P2_PALETTE, P2_CONTROLS),

  init() {
    for (let i = 0; i < 110; i++) this.rain.push({ x: randRange(0, W), y: randRange(0, H), len: randRange(14, 28), speed: randRange(780, 1150) });
    for (let i = 0; i < 34; i++) this.petals.push({ x: randRange(0, W), y: randRange(0, FLOOR_Y), vx: randRange(-95, -45), vy: randRange(28, 65), size: randRange(4.5, 8.5), rot: randRange(0, Math.PI * 2), rotSpeed: randRange(-3, 3), sway: randRange(0, Math.PI * 2) });
    for (let i = 0; i < 6; i++) this.clouds.push({ x: randRange(-100, W + 100), y: randRange(55, 220), w: randRange(220, 420), speed: randRange(10, 24) });
    if (SHOT_MODE === 'start') { this.state = 'TITLE'; this.lightningAlpha = 0.24; this.makeBolt(W * 0.24); setStatus('Shadow Clash Title Screen'); }
    else if (SHOT_MODE === 'play') this.setupPlayShot();
    else if (SHOT_MODE === 'end') this.setupEndShot();
    if (SHOT_MODE) gameTime = 12.34; // frozen clock: identical frame every load
  },
  makeBolt(startX = randRange(220, W - 220)) {
    const pts = [{ x: startX, y: 0 }]; let cx = startX, cy = 0;
    while (cy < 380) { cy += randRange(28, 48); cx += randRange(-36, 36); pts.push({ x: cx, y: cy }); }
    this.lightningBolt = pts;
  },
  setupPlayShot() {
    this.state = 'FIGHT'; this.round = 2; this.roundTimer = 42;
    this.p1.roundsWon = 1; this.p2.roundsWon = 0;
    this.p1.reset(440, 1); this.p1.hp = 72; this.p1.displayHp = 72; this.p1.chakra = 15;
    this.p1.state = 'ATTACK'; this.p1.comboStep = 3; this.p1.attackDuration = 0.34; this.p1.stateTimer = 0.16;
    this.p1.comboCounter = 3; this.p1.comboDisplayTimer = 1.5;
    this.p2.reset(840, -1); this.p2.y = FLOOR_Y - 95; this.p2.onGround = false;
    this.p2.hp = 48; this.p2.displayHp = 58; this.p2.chakra = 80; this.p2.state = 'JUMP';
    projectiles.push({ type: 'DRAGON', owner: this.p1, x: 645, y: FLOOR_Y - 82, vx: 770, vy: 0, radius: 50, damage: 32, rot: 0, color: P1_PALETTE.dragon, coreColor: '#fef08a', life: 1.8, wavePhase: 1.2, dead: false });
    projectiles.push({ type: 'SHURIKEN', owner: this.p2, x: 755, y: FLOOR_Y - 148, vx: -900, vy: 0, radius: 15, damage: 8, rot: 0.7, color: P2_PALETTE.glow, life: 1.4, dead: false });
    spawnParticles(665, FLOOR_Y - 82, '#ff5722', 26, 280, 0.6, 5);
    spawnParticles(745, FLOOR_Y - 142, '#38bdf8', 18, 220, 0.5, 4);
    spawnText(440, FLOOR_Y - 165, 'FIRE DRAGON!', '#ff5722', 1.25);
    spawnText(840, FLOOR_Y - 235, '3 HIT COMBO!', '#fde047', 1.15);
    this.lightningAlpha = 0.28; this.makeBolt(785);
    setStatus('Shadow Clash Gameplay Round 2');
  },
  setupEndShot() {
    this.state = 'VICTORY'; this.round = 3; this.roundTimer = 19;
    this.p1.roundsWon = 2; this.p2.roundsWon = 1;
    this.p1.reset(520, 1); this.p1.hp = 38; this.p1.displayHp = 38; this.p1.chakra = 100;
    this.p1.stats = { maxCombo: 5, parries: 2, dragons: 2 };
    this.p2.reset(780, -1); this.p2.hp = 0; this.p2.displayHp = 0; this.p2.state = 'KO';
    this.p2.stats = { maxCombo: 4, parries: 1, dragons: 1 };
    this.matchWinner = this.p1;
    this.lightningAlpha = 0.22; this.makeBolt(640);
    spawnParticles(640, 260, '#ff4d6d', 24, 180, 0.8, 4.5);
    spawnParticles(640, 260, '#fde047', 18, 160, 0.8, 4);
    setStatus('Shadow Clash Victory: Kage Wins');
  },
  shake(mag, time) { this.shakeMag = Math.max(this.shakeMag, mag); this.shakeTime = Math.max(this.shakeTime, time); },
  startMatch() {
    this.round = 1; this.p1.roundsWon = 0; this.p2.roundsWon = 0;
    this.p1.stats = { maxCombo: 0, parries: 0, dragons: 0 };
    this.p2.stats = { maxCombo: 0, parries: 0, dragons: 0 };
    this.p2.isCPU = this.mode === 'CPU'; this.matchWinner = null; this.paused = false;
    this.startRound();
  },
  startRound() {
    projectiles.length = 0; particles.length = 0; floatingTexts.length = 0; afterimages.length = 0;
    this.roundTimer = 60; this.hitstop = 0; this.slowMo = 0;
    this.p1.reset(370, 1); this.p2.reset(910, -1);
    this.state = 'INTRO'; this.stateTimer = 1.35;
    sfx.tone(330, 440, 0.25, 'triangle', 0.16);
    setStatus('Round ' + this.round + ' Ready');
  },
  applyHit(attacker, defender, damage, kx, ky, heavy = false, hx = defender.x, hy = defender.y - 72) {
    if (defender.hp <= 0 || defender.invulnTimer > 0) return;
    if (defender.state === 'BLOCK') {
      if (defender.blockTime <= PARRY_WINDOW) {
        defender.chakra = Math.min(100, defender.chakra + 22); defender.stats.parries++;
        defender.invulnTimer = 0.25; this.hitstop = Math.max(this.hitstop, 0.055); this.shake(7, 0.16);
        sfx.parry(); spawnParticles(hx, hy, '#fde047', 22, 320, 0.45, 4.5);
        spawnText(defender.x, defender.y - 145, 'PARRY!', '#fde047', 1.2);
      } else {
        const chip = Math.max(1, Math.round(damage * 0.2));
        defender.hp = Math.max(0, defender.hp - chip); defender.vx = kx * 0.35;
        defender.chakra = Math.min(100, defender.chakra + 8); sfx.block();
        spawnParticles(hx, hy, '#93c5fd', 10, 180, 0.3, 3.5);
        spawnText(defender.x, defender.y - 135, 'BLOCK -' + chip, '#93c5fd', 0.9);
        if (defender.hp <= 0) this.roundKO(attacker, defender);
      }
      return;
    }
    defender.hp = Math.max(0, defender.hp - damage);
    defender.state = 'HURT'; defender.stateTimer = heavy ? 0.34 : 0.2;
    defender.vx = kx; defender.vy = ky; if (ky < 0) defender.onGround = false;
    defender.hitFlash = 0.14; if (heavy) defender.invulnTimer = 0.38;
    attacker.chakra = Math.min(100, attacker.chakra + damage * 0.95);
    defender.chakra = Math.min(100, defender.chakra + damage * 0.65);
    attacker.comboCounter++; attacker.comboDisplayTimer = 1.6;
    attacker.stats.maxCombo = Math.max(attacker.stats.maxCombo, attacker.comboCounter);
    this.hitstop = Math.max(this.hitstop, heavy ? 0.065 : 0.032);
    this.shake(heavy ? 12 : 6, heavy ? 0.24 : 0.13); sfx.hit(heavy);
    spawnParticles(hx, hy, attacker.palette.glow, heavy ? 24 : 14, heavy ? 340 : 230, 0.45, heavy ? 5 : 3.8);
    spawnParticles(hx, hy, '#ffffff', 6, 180, 0.25, 2.5);
    spawnText(defender.x, defender.y - 135, '-' + damage, heavy ? '#fde047' : '#ffffff', heavy ? 1.25 : 1);
    if (attacker.comboCounter >= 2) spawnText(attacker.x, attacker.y - 160, attacker.comboCounter + ' HIT COMBO!', attacker.palette.glow, 1.05);
    if (defender.hp <= 0) this.roundKO(attacker, defender);
  },
  roundKO(winner, loser) {
    loser.hp = 0; loser.state = 'KO';
    loser.vy = -340; loser.vx = Math.sign(loser.x - winner.x || 1) * 320;
    winner.roundsWon++; this.slowMo = 0.95; this.shake(18, 0.45); sfx.ko();
    spawnParticles(loser.x, loser.y - 68, winner.palette.glow, 40, 420, 0.75, 5.5);
    spawnText(W / 2, H / 2 - 40, 'K.O.!', '#fde047', 2);
    if (winner.roundsWon >= 2) { this.matchWinner = winner; this.state = 'VICTORY'; setStatus(winner.name + ' Wins the Match!'); }
    else { this.bannerText = winner.name + ' WINS ROUND ' + this.round; this.state = 'ROUND_END'; this.stateTimer = 2.3; setStatus(this.bannerText); }
  },
  timeOver() {
    spawnText(W / 2, H / 2 - 40, 'TIME OVER!', '#fde047', 1.8);
    if (this.p1.hp === this.p2.hp) {
      this.bannerText = 'DRAW — ROUND REPLAY'; this.state = 'ROUND_END'; this.stateTimer = 2.3;
      this.state = 'DRAW'; setStatus('Draw — round replay');
      return;
    }
    const winner = this.p1.hp > this.p2.hp ? this.p1 : this.p2;
    this.roundKO(winner, winner === this.p1 ? this.p2 : this.p1);
  },
  resolveMelee() {
    const dx = this.p2.x - this.p1.x, dy = Math.abs(this.p2.y - this.p1.y);
    if (Math.abs(dx) < 54 && dy < 80 && this.p1.state !== 'DASH' && this.p2.state !== 'DASH') {
      const push = (54 - Math.abs(dx)) * 0.5, dir = dx >= 0 ? 1 : -1;
      this.p1.x -= dir * push; this.p2.x += dir * push;
      this.p1.clampArena(); this.p2.clampArena();
    }
    const hb1 = this.p1.attackHitbox, hb2 = this.p2.attackHitbox;
    if (hb1 && hb2 && !this.p1.attackHasHit && !this.p2.attackHasHit && overlap(hb1, hb2)) {
      this.p1.attackHasHit = true; this.p2.attackHasHit = true;
      this.p1.vx = -this.p1.facing * 360; this.p2.vx = -this.p2.facing * 360;
      this.p1.chakra = Math.min(100, this.p1.chakra + 14); this.p2.chakra = Math.min(100, this.p2.chakra + 14);
      this.hitstop = Math.max(this.hitstop, 0.06); this.shake(11, 0.22); sfx.clash();
      const mx = (this.p1.x + this.p2.x) / 2, my = (this.p1.y + this.p2.y) / 2 - 75;
      spawnParticles(mx, my, '#fde047', 28, 380, 0.5, 5);
      spawnText(mx, my - 45, 'CLASH!', '#fde047', 1.35);
      return;
    }
    const strike = (att, def, hb) => {
      if (!hb || att.attackHasHit || !overlap(hb, def.hurtbox)) return;
      att.attackHasHit = true;
      const heavy = att.comboStep === 3;
      this.applyHit(att, def, SLASH_DAMAGE[att.comboStep] || 8, att.facing * (heavy ? 480 : 210), heavy ? -260 : 0, heavy, (att.x + def.x) / 2, def.y - 72);
    };
    strike(this.p1, this.p2, hb1);
    strike(this.p2, this.p1, hb2);
  },
  updateProjectiles(dt) {
    for (const p of projectiles) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += 18 * dt; p.life -= dt;
      if (p.type === 'DRAGON') {
        p.wavePhase += dt * 14;
        if (rng() < 0.75) spawnParticles(p.x - Math.sign(p.vx) * 28, p.y + randRange(-28, 28), p.color, 2, 110, 0.35, 5);
      }
      if (p.life <= 0 || p.x < -80 || p.x > W + 80) p.dead = true;
    }
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i]; if (p.dead) continue;
      for (let j = i + 1; j < projectiles.length; j++) {
        const q = projectiles[j]; if (q.dead || q.owner === p.owner) continue;
        if (Math.hypot(p.x - q.x, p.y - q.y) >= p.radius + q.radius) continue;
        if (p.type === 'SHURIKEN' && q.type === 'SHURIKEN') {
          p.dead = q.dead = true; sfx.clash();
          spawnParticles((p.x + q.x) / 2, (p.y + q.y) / 2, '#fde047', 12, 220, 0.35, 3.5);
        } else if (p.type === 'DRAGON' && q.type === 'SHURIKEN') { q.dead = true; spawnParticles(q.x, q.y, q.color, 8, 180, 0.25, 3); }
        else if (q.type === 'DRAGON' && p.type === 'SHURIKEN') { p.dead = true; spawnParticles(p.x, p.y, p.color, 8, 180, 0.25, 3); }
      }
    }
    for (const p of projectiles) {
      if (p.dead) continue;
      const target = p.owner === this.p1 ? this.p2 : this.p1;
      const rect = { x: p.x - p.radius, y: p.y - p.radius, w: p.radius * 2, h: p.radius * 2 };
      if (overlap(rect, target.hurtbox)) {
        const isDragon = p.type === 'DRAGON';
        this.applyHit(p.owner, target, p.damage, (Math.sign(p.vx) || 1) * (isDragon ? 620 : 180), isDragon ? -310 : 0, isDragon, p.x, p.y);
        p.dead = true;
      }
    }
    for (let i = projectiles.length - 1; i >= 0; i--) if (projectiles[i].dead) projectiles.splice(i, 1);
  },
  updateEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) { const p = particles[i]; p.vy += p.gravity * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; if (p.life <= 0) particles.splice(i, 1); }
    for (let i = floatingTexts.length - 1; i >= 0; i--) { const t = floatingTexts[i]; t.y += t.vy * dt; t.vy *= 0.94; t.life -= dt; if (t.life <= 0) floatingTexts.splice(i, 1); }
    for (let i = afterimages.length - 1; i >= 0; i--) { afterimages[i].life -= dt; if (afterimages[i].life <= 0) afterimages.splice(i, 1); }
  },
  updateAmbient(dt) {
    this.lightningTimer -= dt;
    if (this.lightningTimer <= 0) { this.lightningTimer = randRange(5.5, 11.5); this.lightningAlpha = 0.48; this.makeBolt(); sfx.thunder(); }
    this.lightningAlpha = Math.max(0, this.lightningAlpha - dt * 1.4);
    for (const r of this.rain) { r.x -= 130 * dt; r.y += r.speed * dt; if (r.y > H) { r.y = -20; r.x = randRange(0, W + 120); } }
    for (const p of this.petals) {
      p.sway += dt * 3.2; p.x += (p.vx + Math.sin(p.sway) * 28) * dt; p.y += p.vy * dt; p.rot += p.rotSpeed * dt;
      if (p.y > FLOOR_Y) { p.y = -12; p.x = randRange(120, W + 120); }
      if (p.x < -20) p.x = W + 20;
    }
    for (const c of this.clouds) { c.x += c.speed * dt; if (c.x - c.w > W + 80) c.x = -c.w; }
    this.shakeTime = Math.max(0, this.shakeTime - dt);
  },
  update(dt) {
    gameTime += dt;
    pruneBuffer();
    this.updateAmbient(dt);
    if (pressed(['KeyP', 'Escape']) && (this.state === 'FIGHT' || this.state === 'INTRO')) this.paused = !this.paused;
    if (pressed(['KeyB'])) this.showHitboxes = !this.showHitboxes;
    if (pressed(['KeyM'])) { const m = sfx.toggleMute(); setStatus(m ? 'Sound off' : 'Sound on'); }
    if (this.paused) return;
    if (this.hitstop > 0) { this.hitstop = Math.max(0, this.hitstop - dt); this.updateEffects(dt * 0.2); return; }
    if (this.slowMo > 0) { this.slowMo = Math.max(0, this.slowMo - dt); dt *= 0.32; }

    if (this.state === 'TITLE') {
      if (pressed(['Tab', 'Digit1', 'Digit2'])) { this.mode = this.mode === '2P' ? 'CPU' : '2P'; sfx.tone(520, 680, 0.1, 'sine', 0.12); }
      if (pressed(['Enter', 'Space'])) this.startMatch();
      this.p1.updateCloth(dt); this.p2.updateCloth(dt);
    } else if (this.state === 'INTRO') {
      this.stateTimer -= dt;
      this.p1.updateCloth(dt); this.p2.updateCloth(dt);
      if (this.stateTimer <= 0) { this.state = 'FIGHT'; sfx.tone(660, 880, 0.25, 'triangle', 0.18); spawnText(W / 2, H / 2 - 40, 'FIGHT!', '#fde047', 1.8); setStatus('Fight!'); }
    } else if (this.state === 'FIGHT') {
      sfx.music(dt, true);
      this.roundTimer = Math.max(0, this.roundTimer - dt);
      if (this.roundTimer <= 0) this.timeOver();
      else {
        this.p1.update(dt, this.p2, true); this.p2.update(dt, this.p1, true);
        this.resolveMelee(); this.updateProjectiles(dt);
      }
    } else if (this.state === 'ROUND_END' || this.state === 'DRAW') {
      this.stateTimer -= dt;
      this.p1.update(dt, this.p2, false); this.p2.update(dt, this.p1, false);
      this.updateProjectiles(dt);
      if (this.stateTimer <= 0) { if (this.state === 'ROUND_END') this.round++; this.startRound(); }
    } else if (this.state === 'VICTORY') {
      this.p1.update(dt, this.p2, false); this.p2.update(dt, this.p1, false);
      this.updateProjectiles(dt);
      if (pressed(['Enter', 'Space'])) this.startMatch();
      if (pressed(['KeyT'])) { this.state = 'TITLE'; this.p1.reset(370, 1); this.p2.reset(910, -1); }
    }
    this.updateEffects(dt);
  },
};

function handlePointer(e) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  const vx = (e.clientX - rect.left - (rect.width - W * scale) / 2) / scale;
  const vy = (e.clientY - rect.top - (rect.height - H * scale) / 2) / scale;
  const inBox = (x, y, w, h) => vx >= x && vx <= x + w && vy >= y && vy <= y + h;
  if (game.state === 'TITLE') {
    if (inBox(W / 2 - 210, 395, 420, 56)) { game.mode = game.mode === '2P' ? 'CPU' : '2P'; sfx.tone(520, 680, 0.1, 'sine', 0.12); }
    else if (inBox(W / 2 - 210, 470, 420, 68)) game.startMatch();
  } else if (game.state === 'VICTORY' && inBox(W / 2 - 190, 530, 380, 62)) game.startMatch();
  else if (game.paused) game.paused = false;
}

// ---------- Rendering ----------
function render() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.floor(window.innerWidth * dpr), ch = Math.floor(window.innerHeight * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  ctx.save();
  ctx.fillStyle = '#070913'; ctx.fillRect(0, 0, cw, ch);
  const scale = Math.min(cw / W, ch / H);
  ctx.translate((cw - W * scale) / 2, (ch - H * scale) / 2);
  ctx.scale(scale, scale);
  if (game.shakeTime > 0) ctx.translate((rng() * 2 - 1) * game.shakeMag, (rng() * 2 - 1) * game.shakeMag);
  drawBackdrop(); drawPetals(); drawRooftop(); drawAfterimages();
  drawFighter(game.p1); drawFighter(game.p2);
  drawProjectiles(); drawParticles(); drawRain(); drawTexts(); drawHUD();
  if (game.showHitboxes) drawHitboxes();
  if (game.state === 'TITLE') drawTitle();
  else if (game.state === 'INTRO') drawBanner('ROUND ' + game.round, 'PREPARE FOR BATTLE');
  else if (game.state === 'ROUND_END') drawBanner(game.bannerText, 'NEXT ROUND STARTING...');
  else if (game.state === 'DRAW') drawBanner('DRAW', 'ROUND REPLAY');
  else if (game.state === 'VICTORY') drawVictory();
  if (game.paused) drawBanner('PAUSED', 'PRESS P TO RESUME');
  ctx.restore();
}
function drawBackdrop() {
  const g = ctx.createLinearGradient(0, 0, 0, FLOOR_Y);
  g.addColorStop(0, '#070b19'); g.addColorStop(0.55, '#111936'); g.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (game.lightningAlpha > 0) {
    ctx.fillStyle = 'rgba(219,234,254,' + game.lightningAlpha * 0.7 + ')'; ctx.fillRect(0, 0, W, H);
    if (game.lightningBolt.length > 1 && game.lightningAlpha > 0.08) {
      ctx.save();
      ctx.strokeStyle = 'rgba(224,242,254,' + Math.min(1, game.lightningAlpha * 2.6) + ')';
      ctx.shadowColor = '#38bdf8'; ctx.shadowBlur = 22; ctx.lineWidth = 4;
      ctx.beginPath();
      game.lightningBolt.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.stroke();
      if (game.lightningBolt.length > 4) {
        const b = game.lightningBolt[3]; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - 42, b.y + 45); ctx.lineTo(b.x - 24, b.y + 92); ctx.stroke();
      }
      ctx.restore();
    }
  }
  const mx = W / 2, my = 192;
  const glow = ctx.createRadialGradient(mx, my, 35, mx, my, 205);
  glow.addColorStop(0, 'rgba(254,249,195,0.45)'); glow.addColorStop(0.5, 'rgba(186,230,253,0.14)'); glow.addColorStop(1, 'rgba(186,230,253,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(mx, my, 205, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fef9c3'; ctx.beginPath(); ctx.arc(mx, my, 66, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(202,138,4,0.14)';
  ctx.beginPath(); ctx.arc(mx - 18, my - 12, 14, 0, Math.PI * 2); ctx.arc(mx + 20, my + 14, 18, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(15,23,42,0.55)';
  for (const c of game.clouds) { ctx.beginPath(); ctx.roundRect(c.x, c.y, c.w, 26, 13); ctx.fill(); }
  ctx.fillStyle = '#0d1326';
  ctx.beginPath();
  ctx.moveTo(0, FLOOR_Y); ctx.lineTo(0, 395); ctx.lineTo(220, 290); ctx.lineTo(440, 380); ctx.lineTo(660, 270);
  ctx.lineTo(910, 370); ctx.lineTo(1120, 280); ctx.lineTo(W, 355); ctx.lineTo(W, FLOOR_Y); ctx.closePath(); ctx.fill();
  drawPagoda(210, 445, 0.65); drawPagoda(1070, 440, 0.72);
}
function drawPagoda(cx, baseY, s) {
  ctx.save(); ctx.translate(cx, baseY); ctx.scale(s, s); ctx.fillStyle = '#090d1c';
  for (let t = 0; t < 3; t++) {
    const y = -t * 55, w = 110 - t * 22;
    ctx.fillRect(-w * 0.35, y - 40, w * 0.7, 40);
    ctx.beginPath();
    ctx.moveTo(-w * 0.7, y - 36); ctx.quadraticCurveTo(0, y - 54, w * 0.7, y - 36);
    ctx.lineTo(w * 0.52, y - 24); ctx.lineTo(-w * 0.52, y - 24); ctx.closePath(); ctx.fill();
  }
  ctx.fillRect(-3, -195, 6, 40); ctx.restore();
}
function drawPetals() {
  for (const p of game.petals) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    ctx.fillStyle = 'rgba(251,207,232,0.55)';
    ctx.beginPath(); ctx.ellipse(0, 0, p.size, p.size * 0.52, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}
function drawRooftop() {
  const g = ctx.createLinearGradient(0, FLOOR_Y, 0, H);
  g.addColorStop(0, '#1e293b'); g.addColorStop(0.28, '#0f172a'); g.addColorStop(1, '#050811');
  ctx.fillStyle = g; ctx.fillRect(65, FLOOR_Y, W - 130, H - FLOOR_Y);
  ctx.fillStyle = '#1e293b';
  ctx.beginPath(); ctx.moveTo(42, FLOOR_Y - 18); ctx.quadraticCurveTo(85, FLOOR_Y + 4, 125, FLOOR_Y); ctx.lineTo(125, FLOOR_Y + 28); ctx.lineTo(52, FLOOR_Y + 20); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(W - 42, FLOOR_Y - 18); ctx.quadraticCurveTo(W - 85, FLOOR_Y + 4, W - 125, FLOOR_Y); ctx.lineTo(W - 125, FLOOR_Y + 28); ctx.lineTo(W - 52, FLOOR_Y + 20); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#d97706';
  ctx.beginPath(); ctx.arc(44, FLOOR_Y - 17, 5, 0, Math.PI * 2); ctx.arc(W - 44, FLOOR_Y - 17, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#334155'; ctx.fillRect(95, FLOOR_Y, W - 190, 9);
  ctx.fillStyle = '#64748b';
  for (let x = 105; x < W - 105; x += 28) { ctx.beginPath(); ctx.arc(x, FLOOR_Y + 3, 5, Math.PI, 0); ctx.fill(); }
  ctx.strokeStyle = 'rgba(71,85,105,0.45)'; ctx.lineWidth = 1.5;
  for (let row = 1; row <= 3; row++) {
    const ry = FLOOR_Y + 12 + row * 16;
    ctx.beginPath(); ctx.moveTo(85, ry); ctx.lineTo(W - 85, ry); ctx.stroke();
    for (let tx = 100 + row * 12; tx < W - 100; tx += 36) { ctx.beginPath(); ctx.moveTo(tx, ry - 16); ctx.lineTo(tx - 6, ry); ctx.stroke(); }
  }
  for (const l of game.lanterns) {
    const sway = Math.sin(gameTime * 2.5 + l.phase) * 7;
    ctx.fillStyle = '#1e1b18';
    ctx.fillRect(l.x - 5, l.y - 25, 10, FLOOR_Y - (l.y - 25)); ctx.fillRect(l.x - 5, l.y - 25, 34, 8);
    const lx = l.x + 26 + sway, ly = l.y + 12;
    ctx.strokeStyle = '#78716c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(l.x + 26, l.y - 18); ctx.lineTo(lx, ly - 16); ctx.stroke();
    const glow = ctx.createRadialGradient(lx, ly, 4, lx, ly, 68);
    glow.addColorStop(0, 'rgba(251,146,60,0.58)'); glow.addColorStop(1, 'rgba(251,146,60,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, 68, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f97316'; ctx.beginPath(); ctx.ellipse(lx, ly, 12, 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.ellipse(lx, ly, 6, 10, 0, 0, Math.PI * 2); ctx.fill();
  }
}
function drawAfterimages() {
  for (const img of afterimages) {
    ctx.save(); ctx.translate(img.x, img.y); ctx.scale(img.facing * 1.35, 1.35);
    ctx.globalAlpha = (img.life / img.maxLife) * 0.42; ctx.fillStyle = img.color;
    ctx.beginPath(); ctx.arc(4, -88, 12, 0, Math.PI * 2); ctx.roundRect(-14, -76, 28, 38, 10);
    ctx.moveTo(-10, -40); ctx.lineTo(-22, -4); ctx.lineTo(-10, -4); ctx.lineTo(4, -34); ctx.lineTo(18, -4); ctx.lineTo(28, -4); ctx.lineTo(12, -40); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
function limb(x1, y1, x2, y2, r1, r2, fill, rim) {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 0.001) return;
  const nx = -dy / len, ny = dx / len, aS = Math.atan2(ny, nx), aE = Math.atan2(-ny, -nx);
  ctx.fillStyle = fill; ctx.beginPath();
  ctx.moveTo(x1 + nx * r1, y1 + ny * r1); ctx.lineTo(x2 + nx * r2, y2 + ny * r2);
  ctx.arc(x2, y2, r2, aS, aE, true); ctx.lineTo(x1 - nx * r1, y1 - ny * r1); ctx.arc(x1, y1, r1, aE, aS, true);
  ctx.closePath(); ctx.fill();
  if (rim) { ctx.strokeStyle = rim; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x1 + nx * (r1 - 0.6), y1 + ny * (r1 - 0.6)); ctx.lineTo(x2 + nx * (r2 - 0.6), y2 + ny * (r2 - 0.6)); ctx.stroke(); }
}
function boot(x, y, angle, main, wrap) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
  ctx.fillStyle = '#090d16'; ctx.fillRect(-6, 4, 21, 4);
  ctx.fillStyle = main; ctx.beginPath();
  ctx.moveTo(-6, -5); ctx.lineTo(5, -5); ctx.lineTo(15, 1); ctx.lineTo(15, 5); ctx.lineTo(-6, 5); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = wrap; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(6, 1); ctx.stroke();
  ctx.restore();
}
function katana(x, y, angle, palette, swinging) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
  ctx.fillStyle = '#0f172a'; ctx.fillRect(-18, -3.2, 18, 6.4);
  ctx.strokeStyle = palette.trimBright; ctx.lineWidth = 1.4;
  for (let wx = -15; wx <= -4; wx += 4) { ctx.beginPath(); ctx.moveTo(wx, -2.5); ctx.lineTo(wx + 2.5, 2.5); ctx.stroke(); }
  ctx.fillStyle = '#f59e0b'; ctx.fillRect(-20, -3.6, 3, 7.2);
  ctx.fillStyle = '#d97706'; ctx.beginPath(); ctx.ellipse(1, 0, 3.2, 8.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 1; ctx.stroke();
  const len = 78, grad = ctx.createLinearGradient(0, -4, len, 4);
  grad.addColorStop(0, '#cbd5e1'); grad.addColorStop(0.5, palette.blade); grad.addColorStop(1, '#ffffff');
  if (swinging) { ctx.shadowColor = palette.glow; ctx.shadowBlur = 12; }
  ctx.fillStyle = grad; ctx.beginPath();
  ctx.moveTo(3, -3.2); ctx.quadraticCurveTo(len * 0.55, -5.5, len, -6.5); ctx.lineTo(len + 6, -2.2);
  ctx.quadraticCurveTo(len * 0.55, -0.5, 3, 2.2); ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0; ctx.restore();
}
function drawFighter(n) {
  const flash = n.hitFlash > 0;
  const cSuit = flash ? '#ffffff' : n.palette.suit, cHigh = flash ? '#ffffff' : n.palette.suitHighlight;
  const cDark = flash ? '#e2e8f0' : n.palette.suitShadow, cArmor = flash ? '#ffffff' : n.palette.armor;
  const cTrim = flash ? '#ffffff' : n.palette.trim, cTrimB = flash ? '#ffffff' : n.palette.trimBright;
  const rim = flash ? '#ffffff' : 'rgba(186,230,253,0.35)';
  ctx.save();
  const ss = Math.max(0.28, 1 - (FLOOR_Y - n.y) / 360);
  const sg = ctx.createRadialGradient(n.x, FLOOR_Y + 3, 2, n.x, FLOOR_Y + 3, 44 * ss);
  sg.addColorStop(0, 'rgba(0,0,0,' + 0.65 * ss + ')'); sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.ellipse(n.x, FLOOR_Y + 3, 44 * ss, 10 * ss, 0, 0, Math.PI * 2); ctx.fill();
  ctx.lineCap = 'round';
  for (let t = 0; t < 2; t++) {
    ctx.strokeStyle = t === 0 ? cTrim : cTrimB; ctx.lineWidth = t === 0 ? 5.5 : 3.8;
    ctx.beginPath();
    n.tails.forEach((p, i) => {
      const fl = Math.sin(gameTime * 15 + i * 0.9 + t * 2.1) * i * 0.95;
      if (i === 0) ctx.moveTo(p.x, p.y + t * 2.5); else ctx.lineTo(p.x, p.y + fl + t * 3.5);
    });
    ctx.stroke();
  }
  for (let i = 0; i < n.scarf.length - 1; i++) {
    ctx.strokeStyle = i % 2 === 0 ? cTrim : cTrimB; ctx.lineWidth = Math.max(3.5, 13 - i * 1.4);
    ctx.beginPath(); ctx.moveTo(n.scarf[i].x, n.scarf[i].y); ctx.lineTo(n.scarf[i + 1].x, n.scarf[i + 1].y); ctx.stroke();
  }
  ctx.translate(n.x, n.y);
  if (n.state === 'KO') { ctx.rotate(-n.facing * Math.PI * 0.46); ctx.translate(0, -18); }
  ctx.scale(n.facing * 1.35, 1.35);
  const breath = n.state === 'IDLE' ? Math.sin(gameTime * 4.5 + n.id) * 2.2 : 0;
  const runPhase = gameTime * 17 + n.id;
  let crouchY = 0, lean = 0.08;
  let hip = { x: -2, y: -44 }, bKnee = { x: -12, y: -23 }, bAnkle = { x: -18, y: -6 }, bFoot = -0.1;
  let fKnee = { x: 13, y: -23 }, fAnkle = { x: 18, y: -6 }, fFoot = 0.08;
  if (n.state === 'RUN') {
    lean = 0.28; const s = Math.sin(runPhase), c = Math.cos(runPhase);
    hip = { x: 2, y: -43 + Math.abs(c) * 3 };
    bKnee = { x: -6 - s * 16, y: -24 + Math.max(0, c) * 5 }; bAnkle = { x: -16 - s * 22, y: -8 - Math.max(0, -c) * 12 }; bFoot = -s * 0.35;
    fKnee = { x: 8 + s * 18, y: -24 + Math.max(0, -c) * 5 }; fAnkle = { x: 14 + s * 22, y: -8 - Math.max(0, c) * 12 }; fFoot = s * 0.35;
  } else if (n.state === 'JUMP') {
    lean = n.vy < 0 ? 0.14 : 0.22; hip = { x: -2, y: -48 };
    bKnee = { x: -12, y: -32 }; bAnkle = { x: -22, y: -16 }; bFoot = 0.35;
    fKnee = { x: 18, y: -35 }; fAnkle = { x: 12, y: -15 }; fFoot = 0.4;
  } else if (n.state === 'BLOCK') {
    crouchY = 16; lean = -0.06; hip = { x: -4, y: -32 };
    bKnee = { x: -18, y: -18 }; bAnkle = { x: -22, y: -6 }; fKnee = { x: 18, y: -18 }; fAnkle = { x: 22, y: -6 };
  } else if (n.state === 'ATTACK') {
    const p = 1 - n.stateTimer / n.attackDuration, lunge = Math.sin(p * Math.PI);
    lean = 0.12 + lunge * 0.24; hip = { x: lunge * 6, y: -41 };
    bKnee = { x: -14 - lunge * 6, y: -22 }; bAnkle = { x: -24 - lunge * 8, y: -6 };
    fKnee = { x: 18 + lunge * 10, y: -22 }; fAnkle = { x: 24 + lunge * 12, y: -6 };
  } else if (n.state === 'DASH') {
    lean = 0.44; hip = { x: 6, y: -40 };
    bKnee = { x: -18, y: -25 }; bAnkle = { x: -34, y: -14 }; bFoot = 0.45;
    fKnee = { x: 22, y: -24 }; fAnkle = { x: 16, y: -8 }; fFoot = 0.3;
  } else if (n.state === 'HURT') {
    lean = -0.26; hip = { x: -5, y: -42 };
    bKnee = { x: -16, y: -22 }; bAnkle = { x: -20, y: -6 }; fKnee = { x: 10, y: -24 }; fAnkle = { x: 14, y: -6 };
  } else {
    hip = { x: -2, y: -44 + breath * 0.4 };
    bKnee = { x: -13, y: -23 + breath * 0.2 }; fKnee = { x: 14, y: -23 + breath * 0.2 };
  }
  const shoulder = { x: hip.x + Math.sin(lean) * 34, y: hip.y - Math.cos(lean) * 34 + breath * 0.6 };
  const neck = { x: shoulder.x + Math.sin(lean) * 6, y: shoulder.y - Math.cos(lean) * 6 };
  const head = { x: neck.x + 2, y: neck.y - 12 };
  [-0.62, -1.08].forEach((ang, idx) => {
    ctx.save(); ctx.translate(shoulder.x - 4 + idx * 3, shoulder.y + 7); ctx.rotate(ang);
    ctx.fillStyle = idx === 0 ? '#090d16' : '#111827';
    ctx.beginPath(); ctx.roundRect(-48, -3, 68, 6, 3); ctx.fill();
    ctx.fillStyle = '#d97706'; ctx.fillRect(-49, -3.2, 5, 6.4);
    ctx.fillStyle = cTrim; ctx.fillRect(-10, -3.4, 12, 6.8);
    if (!(idx === 0 && n.state === 'ATTACK')) { ctx.fillStyle = '#0f172a'; ctx.fillRect(20, -2.8, 16, 5.6); ctx.fillStyle = '#f59e0b'; ctx.fillRect(19, -5.5, 3, 11); }
    ctx.restore();
  });
  limb(hip.x - 3, hip.y, bKnee.x, bKnee.y, 7.5, 6, cDark);
  limb(bKnee.x, bKnee.y, bAnkle.x, bAnkle.y, 5.8, 4.4, cDark);
  limb(bKnee.x + (bAnkle.x - bKnee.x) * 0.2, bKnee.y + (bAnkle.y - bKnee.y) * 0.2, bKnee.x + (bAnkle.x - bKnee.x) * 0.85, bKnee.y + (bAnkle.y - bKnee.y) * 0.85, 6.2, 4.8, cArmor);
  boot(bAnkle.x, bAnkle.y, bFoot, cDark, cTrim);
  let bElbow = { x: shoulder.x - 10, y: shoulder.y + 15 }, bHand = { x: shoulder.x - 4, y: shoulder.y + 27 };
  if (n.state === 'ATTACK') {
    const swing = -1.1 + (1 - n.stateTimer / n.attackDuration) * 2.6;
    bElbow = { x: shoulder.x + Math.cos(swing) * 14, y: shoulder.y + Math.sin(swing) * 14 };
    bHand = { x: shoulder.x + Math.cos(swing) * 26, y: shoulder.y + Math.sin(swing) * 26 };
  } else if (n.state === 'BLOCK') { bElbow = { x: shoulder.x + 12, y: shoulder.y + 8 }; bHand = { x: shoulder.x + 18, y: shoulder.y - 6 }; }
  else if (n.state === 'RUN') { const s = Math.sin(runPhase); bElbow = { x: shoulder.x + s * 14, y: shoulder.y + 13 }; bHand = { x: shoulder.x + s * 22 + 6, y: shoulder.y + 21 }; }
  limb(shoulder.x - 2, shoulder.y + 2, bElbow.x, bElbow.y, 5.5, 4.6, cDark);
  limb(bElbow.x, bElbow.y, bHand.x, bHand.y, 4.6, 3.8, cArmor);
  ctx.fillStyle = n.palette.skin; ctx.beginPath(); ctx.arc(bHand.x, bHand.y, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.translate(hip.x, hip.y); ctx.rotate(lean);
  const tg = ctx.createLinearGradient(-15, -36, 15, 0);
  tg.addColorStop(0, cDark); tg.addColorStop(0.55, cSuit); tg.addColorStop(1, cHigh);
  ctx.fillStyle = tg; ctx.beginPath();
  ctx.moveTo(-11, 2); ctx.lineTo(-15, -34); ctx.quadraticCurveTo(0, -40, 15, -34); ctx.lineTo(11, 2); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = cTrim; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(-6, -36); ctx.lineTo(7, -18); ctx.moveTo(8, -36); ctx.lineTo(-2, -24); ctx.stroke();
  ctx.fillStyle = cArmor; ctx.beginPath(); ctx.roundRect(-12, -30, 24, 18, 4); ctx.fill();
  ctx.strokeStyle = rim; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.strokeStyle = cTrim; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(-10, -24); ctx.lineTo(10, -24); ctx.moveTo(-10, -18); ctx.lineTo(10, -18); ctx.stroke();
  ctx.fillStyle = cTrim; ctx.fillRect(-12, -8, 24, 7);
  ctx.fillStyle = cTrimB; ctx.fillRect(-3, -9, 7, 9);
  ctx.fillStyle = cArmor; ctx.beginPath();
  ctx.moveTo(-9, -1); ctx.lineTo(10, -1); ctx.lineTo(12, 13); ctx.lineTo(-7, 11); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = cTrim; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.restore();
  limb(hip.x + 2, hip.y, fKnee.x, fKnee.y, 8, 6.2, cSuit, rim);
  limb(fKnee.x, fKnee.y, fAnkle.x, fAnkle.y, 6, 4.5, cSuit, rim);
  limb(fKnee.x + (fAnkle.x - fKnee.x) * 0.18, fKnee.y + (fAnkle.y - fKnee.y) * 0.18, fKnee.x + (fAnkle.x - fKnee.x) * 0.85, fKnee.y + (fAnkle.y - fKnee.y) * 0.85, 6.6, 5, cArmor, cTrimB);
  boot(fAnkle.x, fAnkle.y, fFoot, cSuit, cTrimB);
  ctx.fillStyle = cSuit; ctx.fillRect(neck.x - 5, neck.y - 4, 10, 10);
  ctx.fillStyle = cTrim; ctx.beginPath(); ctx.roundRect(neck.x - 11, neck.y - 2, 22, 8, 4); ctx.fill();
  const hg = ctx.createRadialGradient(head.x + 4, head.y - 4, 3, head.x, head.y, 16);
  hg.addColorStop(0, cHigh); hg.addColorStop(0.65, cSuit); hg.addColorStop(1, cDark);
  ctx.fillStyle = hg; ctx.beginPath();
  ctx.arc(head.x, head.y - 2, 13.5, Math.PI * 0.9, Math.PI * 2.15);
  ctx.lineTo(head.x + 12, head.y + 7); ctx.quadraticCurveTo(head.x + 4, head.y + 13, head.x - 8, head.y + 9); ctx.closePath(); ctx.fill();
  ctx.fillStyle = flash ? '#ffffff' : n.palette.skin;
  ctx.beginPath(); ctx.roundRect(head.x - 1, head.y - 5, 13, 6.5, 2.5); ctx.fill();
  ctx.fillStyle = cArmor; ctx.beginPath();
  ctx.moveTo(head.x - 9, head.y + 1); ctx.lineTo(head.x + 12.5, head.y + 1); ctx.lineTo(head.x + 11, head.y + 8);
  ctx.quadraticCurveTo(head.x + 2, head.y + 12.5, head.x - 8, head.y + 8.5); ctx.closePath(); ctx.fill();
  ctx.fillStyle = cTrim; ctx.beginPath(); ctx.roundRect(head.x - 13.5, head.y - 9.5, 27, 5.2, 2); ctx.fill();
  ctx.fillStyle = '#94a3b8'; ctx.fillRect(head.x + 1, head.y - 9.2, 11, 4.6);
  ctx.fillStyle = '#f8fafc'; ctx.fillRect(head.x + 2, head.y - 8.5, 8, 1.5);
  ctx.fillStyle = n.palette.glow; ctx.shadowColor = n.palette.glow; ctx.shadowBlur = 9;
  ctx.beginPath();
  ctx.moveTo(head.x + 2, head.y - 2.2); ctx.lineTo(head.x + 10.5, head.y - 3.8); ctx.lineTo(head.x + 9.2, head.y - 0.5); ctx.lineTo(head.x + 3.2, head.y - 0.3); ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  let fElbow = { x: shoulder.x - 4, y: shoulder.y + 14 }, fHand = { x: shoulder.x + 12, y: shoulder.y + 18 };
  let swordAngle = 0.25, swinging = false;
  if (n.state === 'ATTACK') {
    swordAngle = -1.25 + (1 - n.stateTimer / n.attackDuration) * 2.85; swinging = true;
    fElbow = { x: shoulder.x + Math.cos(swordAngle) * 13, y: shoulder.y + Math.sin(swordAngle) * 13 };
    fHand = { x: shoulder.x + Math.cos(swordAngle) * 25, y: shoulder.y + Math.sin(swordAngle) * 25 };
  } else if (n.state === 'BLOCK') { fElbow = { x: shoulder.x + 8, y: shoulder.y + 10 }; fHand = { x: shoulder.x + 16, y: shoulder.y - 2 }; swordAngle = -1.35; }
  else if (n.state === 'RUN') { const s = Math.sin(runPhase); fElbow = { x: shoulder.x - s * 12 - 2, y: shoulder.y + 13 }; fHand = { x: shoulder.x - s * 16 + 8, y: shoulder.y + 20 }; swordAngle = -0.35 - s * 0.15; }
  else if (n.state === 'JUMP') { fElbow = { x: shoulder.x - 6, y: shoulder.y + 11 }; fHand = { x: shoulder.x + 10, y: shoulder.y + 14 }; swordAngle = -0.45; }
  else swordAngle = 0.22 + Math.sin(gameTime * 4.5 + n.id) * 0.04;
  ctx.fillStyle = cArmor; ctx.beginPath(); ctx.roundRect(shoulder.x - 8, shoulder.y - 4, 15, 11, 4); ctx.fill();
  ctx.strokeStyle = cTrimB; ctx.lineWidth = 1.5; ctx.stroke();
  limb(shoulder.x, shoulder.y + 2, fElbow.x, fElbow.y, 5.8, 4.8, cSuit, rim);
  limb(fElbow.x, fElbow.y, fHand.x, fHand.y, 5, 4, cArmor, cTrimB);
  ctx.fillStyle = flash ? '#ffffff' : n.palette.skin;
  ctx.beginPath(); ctx.arc(fHand.x, fHand.y, 4, 0, Math.PI * 2); ctx.fill();
  if (n.state !== 'KO') {
    katana(fHand.x, fHand.y, swordAngle, n.palette, swinging);
    if (n.state === 'ATTACK' && n.comboStep === 3) katana(bHand.x, bHand.y, swordAngle - 0.28, n.palette, true);
  }
  if (n.state === 'ATTACK') {
    const p = 1 - n.stateTimer / n.attackDuration;
    if (p > 0.18 && p < 0.82) {
      const radius = n.comboStep === 3 ? 92 : 76;
      ctx.save();
      ctx.strokeStyle = n.palette.glow; ctx.lineWidth = n.comboStep === 3 ? 12 : 7;
      ctx.shadowColor = n.palette.glow; ctx.shadowBlur = 16;
      ctx.beginPath(); ctx.arc(shoulder.x + 6, shoulder.y + 4, radius, -0.95, 0.98); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = n.comboStep === 3 ? 4 : 2.5;
      ctx.beginPath(); ctx.arc(shoulder.x + 6, shoulder.y + 4, radius - 3, -0.8, 0.85); ctx.stroke();
      ctx.restore();
    }
  }
  if (n.state === 'BLOCK') {
    ctx.strokeStyle = n.palette.glow; ctx.fillStyle = 'rgba(147,197,253,0.18)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(18, -46, 36, -Math.PI * 0.45, Math.PI * 0.45); ctx.fill(); ctx.stroke();
  }
  if (n.chakra >= 100 && n.hp > 0) {
    ctx.strokeStyle = n.palette.dragon; ctx.lineWidth = 2.5; ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.ellipse(0, -50 + crouchY * 0.5, 30, 54 - crouchY * 0.4, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}
function drawProjectiles() {
  for (const p of projectiles) {
    ctx.save(); ctx.translate(p.x, p.y);
    if (p.type === 'SHURIKEN') {
      ctx.rotate(p.rot); ctx.fillStyle = '#e2e8f0'; ctx.shadowColor = p.color; ctx.shadowBlur = 10;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; ctx.lineTo(Math.cos(a) * 16, Math.sin(a) * 16); ctx.lineTo(Math.cos(a + 0.45) * 5.5, Math.sin(a + 0.45) * 5.5); }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(0, 0, 3.8, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.scale(Math.sign(p.vx) || 1, 1); ctx.shadowColor = p.color; ctx.shadowBlur = 24;
      for (let seg = 5; seg >= 0; seg--) {
        ctx.fillStyle = seg % 2 === 0 ? p.color : p.coreColor;
        ctx.beginPath(); ctx.arc(-seg * 28, Math.sin(p.wavePhase - seg * 0.7) * 15, 36 - seg * 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = p.color; ctx.beginPath();
      ctx.moveTo(48, 0); ctx.lineTo(8, -30); ctx.lineTo(-14, -19); ctx.lineTo(-14, 19); ctx.lineTo(8, 30); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fef08a'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(4, -21); ctx.lineTo(-26, -44); ctx.moveTo(4, 21); ctx.lineTo(-26, 44); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(19, -7, 5.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawRain() {
  ctx.strokeStyle = 'rgba(186,230,253,0.24)'; ctx.lineWidth = 1.4; ctx.beginPath();
  for (const r of game.rain) { ctx.moveTo(r.x, r.y); ctx.lineTo(r.x - 4, r.y + r.len); }
  ctx.stroke();
}
function drawTexts() {
  for (const t of floatingTexts) {
    ctx.save(); ctx.globalAlpha = Math.min(1, t.life / t.maxLife * 1.4);
    ctx.font = '900 ' + Math.round(22 * t.scale) + 'px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeStyle = '#070913'; ctx.strokeText(t.text, t.x, t.y);
    ctx.fillStyle = t.color; ctx.fillText(t.text, t.x, t.y); ctx.restore();
  }
}
function drawHitboxes() {
  for (const f of [game.p1, game.p2]) {
    const hb = f.hurtbox;
    ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 2; ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
    const ab = f.attackHitbox;
    if (ab) { ctx.strokeStyle = '#ef4444'; ctx.strokeRect(ab.x, ab.y, ab.w, ab.h); }
  }
}
function portrait(x, y, size, f, facingRight) {
  ctx.save();
  ctx.fillStyle = '#0f172a'; ctx.strokeStyle = f.palette.glow; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 12); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(x + 2, y + 2, size - 4, size - 4, 10); ctx.clip();
  const g = ctx.createRadialGradient(x + size / 2, y + size / 2, 4, x + size / 2, y + size / 2, size * 0.7);
  g.addColorStop(0, f.palette.trim); g.addColorStop(1, '#070913');
  ctx.fillStyle = g; ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(x + 10, y + 10); ctx.lineTo(x + size - 10, y + size - 8); ctx.moveTo(x + size - 10, y + 10); ctx.lineTo(x + 10, y + size - 8); ctx.stroke();
  ctx.translate(x + size / 2, y + size * 0.56); ctx.scale(facingRight ? 1.55 : -1.55, 1.55);
  ctx.fillStyle = f.palette.suit; ctx.beginPath(); ctx.ellipse(0, 18, 22, 13, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = f.palette.trim; ctx.beginPath(); ctx.roundRect(-14, 7, 28, 8, 4); ctx.fill();
  ctx.fillStyle = f.palette.suit; ctx.beginPath(); ctx.arc(0, -4, 13.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = f.palette.skin; ctx.fillRect(-4, -7, 15, 6);
  ctx.fillStyle = f.palette.armor; ctx.beginPath(); ctx.arc(0, -2, 13, 0.08 * Math.PI, 0.92 * Math.PI); ctx.fill();
  ctx.fillStyle = f.palette.trim; ctx.fillRect(-13.5, -11, 27, 5);
  ctx.fillStyle = '#94a3b8'; ctx.fillRect(0, -10.6, 11, 4.2);
  ctx.fillStyle = f.palette.glow; ctx.shadowColor = f.palette.glow; ctx.shadowBlur = 8;
  ctx.beginPath(); ctx.moveTo(2, -4.5); ctx.lineTo(10.5, -6); ctx.lineTo(9, -3); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function fighterBar(x, y, w, h, f, reverse) {
  ctx.font = '900 18px system-ui, sans-serif'; ctx.fillStyle = '#f8fafc';
  ctx.textAlign = reverse ? 'right' : 'left';
  ctx.fillText(f.isCPU ? f.name + ' (CPU)' : f.name, reverse ? x + w : x, y - 8);
  for (let i = 0; i < 2; i++) {
    const ox = reverse ? x + i * 22 + 10 : x + w - i * 22 - 10;
    ctx.fillStyle = i < f.roundsWon ? '#fde047' : 'rgba(148,163,184,0.25)';
    ctx.beginPath(); ctx.arc(ox, y - 14, 7, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = 'rgba(15,23,42,0.9)'; ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.fill(); ctx.stroke();
  const innerW = w - 6;
  const tw = innerW * Math.max(0, f.displayHp / 100), hw = innerW * Math.max(0, f.hp / 100);
  ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.roundRect(reverse ? x + 3 + innerW - tw : x + 3, y + 3, tw, h - 6, 5); ctx.fill();
  ctx.fillStyle = f.hp <= 25 && Math.sin(gameTime * 10) > 0 ? '#ef4444' : f.palette.trim;
  ctx.beginPath(); ctx.roundRect(reverse ? x + 3 + innerW - hw : x + 3, y + 3, hw, h - 6, 5); ctx.fill();
  const cw = w * 0.68, cx = reverse ? x + w - cw : x, cy = y + h + 7;
  ctx.fillStyle = 'rgba(15,23,42,0.88)'; ctx.beginPath(); ctx.roundRect(cx, cy, cw, 11, 5); ctx.fill();
  const fillW = (cw - 4) * Math.min(1, f.chakra / 100);
  ctx.fillStyle = f.chakra >= 100 ? '#fde047' : f.palette.glow;
  ctx.beginPath(); ctx.roundRect(reverse ? cx + 2 + (cw - 4 - fillW) : cx + 2, cy + 2, fillW, 7, 4); ctx.fill();
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.fillStyle = f.chakra >= 100 ? '#fde047' : '#94a3b8';
  ctx.textAlign = reverse ? 'right' : 'left';
  ctx.fillText(f.chakra >= 100 ? 'CHAKRA FULL — FIRE DRAGON READY!' : 'CHAKRA ' + Math.floor(f.chakra) + '%', reverse ? cx + cw : cx, cy + 24);
}
function drawHUD() {
  portrait(28, 22, 66, game.p1, true); fighterBar(104, 36, 395, 26, game.p1, false);
  portrait(W - 94, 22, 66, game.p2, false); fighterBar(W - 104 - 395, 36, 395, 26, game.p2, true);
  ctx.fillStyle = 'rgba(15,23,42,0.92)'; ctx.strokeStyle = '#475569'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(W / 2 - 64, 20, 128, 76, 14); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#94a3b8'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('ROUND ' + game.round, W / 2, 39);
  const secs = Math.ceil(game.roundTimer);
  ctx.fillStyle = secs <= 10 ? '#ef4444' : '#fde047'; ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText(String(secs), W / 2, 78);
  if (game.state === 'FIGHT' || game.state === 'INTRO') {
    ctx.fillStyle = 'rgba(7,9,19,0.76)'; ctx.fillRect(0, H - 30, W, 30);
    ctx.fillStyle = '#cbd5e1'; ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'center';
    const p2 = game.p2.isCPU ? 'P2 (CPU AI): AUTOMATIC' : 'P2: ARROWS Move/Jump/Block | [J] Slash [K] Shuriken [L] Dash [I] Dragon';
    ctx.fillText('P1: [WASD] Move/Jump/Block | [F] Slash [G] Shuriken [H] Dash [R] Dragon   •   ' + p2 + '   •   [P] Pause [M] Mute', W / 2, H - 10);
  }
}
function drawTitle() {
  ctx.fillStyle = 'rgba(7,9,19,0.52)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#38bdf8'; ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText('TWO-PLAYER ARCADE FIGHTER', W / 2, 165);
  ctx.font = '900 74px system-ui, sans-serif'; ctx.lineWidth = 10; ctx.strokeStyle = '#070913';
  ctx.strokeText('SHADOW CLASH', W / 2, 240);
  const g = ctx.createLinearGradient(W / 2 - 260, 0, W / 2 + 260, 0);
  g.addColorStop(0, '#ff4d6d'); g.addColorStop(0.5, '#f8fafc'); g.addColorStop(1, '#38bdf8');
  ctx.fillStyle = g; ctx.fillText('SHADOW CLASH', W / 2, 240);
  ctx.font = '800 26px system-ui, sans-serif'; ctx.fillStyle = '#fde047';
  ctx.fillText('ROOFTOP DUEL', W / 2, 282);
  ctx.fillStyle = 'rgba(15,23,42,0.92)'; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.roundRect(W / 2 - 210, 395, 420, 56, 14); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#f8fafc'; ctx.font = '800 20px system-ui, sans-serif';
  ctx.fillText(game.mode === '2P' ? 'MODE: 2 PLAYERS (LOCAL DUEL)' : 'MODE: 1 PLAYER vs NINJA AI', W / 2, 427);
  ctx.fillStyle = '#94a3b8'; ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText('Press [TAB] or Click to Switch Mode', W / 2, 444);
  const sg = ctx.createLinearGradient(W / 2 - 210, 470, W / 2 + 210, 538);
  sg.addColorStop(0, '#ef4444'); sg.addColorStop(1, '#f97316');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.roundRect(W / 2 - 210, 470, 420, 68, 16); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.font = '900 26px system-ui, sans-serif';
  ctx.fillText('PRESS ENTER TO FIGHT', W / 2, 513);
  ctx.fillStyle = 'rgba(15,23,42,0.85)';
  ctx.beginPath(); ctx.roundRect(140, 568, W - 280, 108, 14); ctx.fill();
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillStyle = '#ff4d6d'; ctx.fillText('PLAYER 1 — KAGE (CRIMSON SHADOW)', W * 0.31, 596);
  ctx.fillStyle = '#38bdf8'; ctx.fillText('PLAYER 2 — HAYATE (AZURE STORM)', W * 0.69, 596);
  ctx.font = '600 14px system-ui, sans-serif'; ctx.fillStyle = '#e2e8f0';
  ctx.fillText('Move/Jump: [W A D]  |  Block/Parry: [S]', W * 0.31, 624);
  ctx.fillText('Slash: [F]  Shuriken: [G]  Dash: [H]  Dragon: [R]', W * 0.31, 650);
  ctx.fillText('Move/Jump: [Arrows]  |  Block/Parry: [Down]', W * 0.69, 624);
  ctx.fillText('Slash: [J]  Shuriken: [K]  Dash: [L]  Dragon: [I]', W * 0.69, 650);
}
function drawBanner(main, sub) {
  ctx.fillStyle = 'rgba(7,9,19,0.55)'; ctx.fillRect(0, H / 2 - 80, W, 160);
  ctx.textAlign = 'center';
  ctx.font = '900 54px system-ui, sans-serif'; ctx.fillStyle = '#fde047';
  ctx.fillText(main, W / 2, H / 2 + 6);
  ctx.font = '700 20px system-ui, sans-serif'; ctx.fillStyle = '#e2e8f0';
  ctx.fillText(sub, W / 2, H / 2 + 44);
}
function drawVictory() {
  ctx.fillStyle = 'rgba(7,9,19,0.68)'; ctx.fillRect(0, 0, W, H);
  const w = game.matchWinner || game.p1;
  ctx.textAlign = 'center';
  ctx.font = '800 20px system-ui, sans-serif'; ctx.fillStyle = '#fde047';
  ctx.fillText('FINAL SCORE  ' + game.p1.roundsWon + ' — ' + game.p2.roundsWon, W / 2, 185);
  ctx.font = '900 66px system-ui, sans-serif'; ctx.fillStyle = w.palette.glow;
  ctx.fillText(w.name + ' WINS!', W / 2, 255);
  ctx.fillStyle = 'rgba(15,23,42,0.92)'; ctx.strokeStyle = w.palette.glow; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.roundRect(W / 2 - 290, 290, 580, 205, 16); ctx.fill(); ctx.stroke();
  ctx.font = '800 18px system-ui, sans-serif';
  ctx.fillStyle = '#ff4d6d'; ctx.fillText('KAGE (P1)', W / 2 - 150, 330);
  ctx.fillStyle = '#94a3b8'; ctx.fillText('BATTLE STATS', W / 2, 330);
  ctx.fillStyle = '#38bdf8'; ctx.fillText('HAYATE (P2)', W / 2 + 150, 330);
  [['MAX COMBO', game.p1.stats.maxCombo + ' HITS', game.p2.stats.maxCombo + ' HITS'],
   ['PERFECT PARRIES', String(game.p1.stats.parries), String(game.p2.stats.parries)],
   ['FIRE DRAGONS', String(game.p1.stats.dragons), String(game.p2.stats.dragons)]].forEach((r, i) => {
    const ry = 374 + i * 38;
    ctx.font = '700 15px system-ui, sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.fillText(r[0], W / 2, ry);
    ctx.font = '900 18px system-ui, sans-serif'; ctx.fillStyle = '#f8fafc';
    ctx.fillText(r[1], W / 2 - 150, ry); ctx.fillText(r[2], W / 2 + 150, ry);
  });
  ctx.fillStyle = w.palette.trim;
  ctx.beginPath(); ctx.roundRect(W / 2 - 190, 530, 380, 62, 14); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.font = '900 22px system-ui, sans-serif';
  ctx.fillText('PRESS ENTER FOR REMATCH', W / 2, 569);
  ctx.font = '600 13px system-ui, sans-serif'; ctx.fillStyle = '#94a3b8';
  ctx.fillText('Press [T] for Title Screen', W / 2, 620);
}

// ---------- Main loop (fixed timestep) ----------
game.init();
let lastTime = performance.now(), accumulator = 0;
function loop(now) {
  const frameDt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  if (!SHOT_MODE) {
    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) { game.update(STEP); accumulator -= STEP; steps++; }
    if (steps === 5) accumulator = 0;
  }
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
