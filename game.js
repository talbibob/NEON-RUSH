import * as THREE from 'three';
import { TrackGen, LANE_X, ROW, ROWS, CHUNK_LEN } from './track.js';

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

const GRAVITY = 42;
const JUMP_V = 14.5;
const SLIDE_TIME = 0.6;
const VIEW_AHEAD = 225;
const KEEP_BEHIND = 70;
const FOG_COLOR = 0xe3b595;

const PAL = {
  runner: { hoodie: 0xc4553a, pants: 0x22364a, skin: 0xc58b62, beanie: 0x2f8f8f, shoes: 0xf1efe8, pack: 0xe9b21c },
  ghost: { hoodie: 0x4fb6d8, pants: 0x2c6f8a, skin: 0xcfeaf3, beanie: 0xffffff, shoes: 0xffffff, pack: 0x4fb6d8 },
  trains: [0x2f6f8f, 0xb9473a, 0xd6d9d6, 0x3f8f6a],
};

export const POSE = { RUN: 0, JUMP: 1, SLIDE: 2, DEAD: 3, IDLE: 4 };

export const speedAt = (t) => 15 + 13 * (1 - Math.exp(-t / 80));

/* ------------------------------------------------------------------ */
/* Textures procédurales                                               */
/* ------------------------------------------------------------------ */

function canvasOf(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return c;
}

function srgb(tex) { tex.colorSpace = THREE.SRGBColorSpace; return tex; }

function makeSky() {
  const c = canvasOf(512, 512, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#24506b');
    grad.addColorStop(0.3, '#5b8a9b');
    grad.addColorStop(0.46, '#e9bd9b');
    grad.addColorStop(0.6, '#e3b595');
    grad.addColorStop(1, '#e3b595');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    const sx = w / 2, sy = h * 0.455;
    const glow = g.createRadialGradient(sx, sy, 6, sx, sy, 190);
    glow.addColorStop(0, 'rgba(255,236,205,0.85)');
    glow.addColorStop(0.25, 'rgba(255,214,170,0.35)');
    glow.addColorStop(1, 'rgba(255,214,170,0)');
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,246,228,0.95)';
    g.beginPath(); g.arc(sx, sy, 30, 0, Math.PI * 2); g.fill();
  });
  return srgb(new THREE.CanvasTexture(c));
}

function makeHazardTexture() {
  const c = canvasOf(64, 64, (g) => {
    g.fillStyle = '#f2b807'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#1c2430';
    for (let i = -64; i < 128; i += 32) {
      g.beginPath();
      g.moveTo(i, 64); g.lineTo(i + 16, 64); g.lineTo(i + 80, 0); g.lineTo(i + 64, 0);
      g.closePath(); g.fill();
    }
  });
  const t = srgb(new THREE.CanvasTexture(c));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 1);
  return t;
}

function makeWindowTextures() {
  const N = 8, S = 64;
  const lit = [];
  for (let y = 0; y < N; y++) { lit.push([]); for (let x = 0; x < N; x++) lit[y].push(Math.random() > 0.55); }
  const color = canvasOf(N * S, N * S, (g, w, h) => {
    g.fillStyle = '#d3d6d6'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      g.fillStyle = lit[y][x] ? '#ffd89a' : '#2e4254';
      g.fillRect(x * S + 15, y * S + 13, 34, 32);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x * S + 15, y * S + 44, 34, 3);
    }
  });
  const emis = canvasOf(N * S, N * S, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!lit[y][x]) continue;
      g.fillStyle = '#ffb869';
      g.fillRect(x * S + 15, y * S + 13, 34, 32);
    }
  });
  const a = srgb(new THREE.CanvasTexture(color));
  const b = srgb(new THREE.CanvasTexture(emis));
  for (const t of [a, b]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return { color: a, emissive: b };
}

/* ------------------------------------------------------------------ */
/* Ressources partagées                                                */
/* ------------------------------------------------------------------ */

function makeShared() {
  const L = (c) => new THREE.MeshLambertMaterial({ color: c });
  const S = {};
  S.ballastGeo = new THREE.BoxGeometry(9, 0.6, CHUNK_LEN);
  S.ballastMat = L(0x6a6159);
  S.platGeo = new THREE.BoxGeometry(5, 0.9, CHUNK_LEN);
  S.platMat = L(0x8d9498);
  S.edgeGeo = new THREE.BoxGeometry(0.28, 0.02, CHUNK_LEN);
  S.edgeMat = L(0xf2b807);
  S.railGeo = new THREE.BoxGeometry(0.1, 0.14, CHUNK_LEN);
  S.railMat = L(0xa7a199);
  S.sleeperGeo = new THREE.BoxGeometry(7.6, 0.1, 0.45);
  S.sleeperMat = L(0x4a3d33);
  S.poleGeo = new THREE.BoxGeometry(0.22, 7, 0.22);
  S.poleMat = L(0x3b4650);
  S.beamGeo = new THREE.BoxGeometry(9.4, 0.22, 0.22);
  S.lampGeo = new THREE.BoxGeometry(0.55, 0.1, 0.55);
  S.lampMat = new THREE.MeshBasicMaterial({ color: 0xffdca6 });

  S.hazardTex = makeHazardTexture();
  S.hazardMat = new THREE.MeshLambertMaterial({ map: S.hazardTex });
  S.steelMat = L(0x4d6577);
  S.legGeo = new THREE.BoxGeometry(0.12, 0.95, 0.12);
  S.panelGeo = new THREE.BoxGeometry(2.0, 0.5, 0.14);
  S.postGeo = new THREE.BoxGeometry(0.18, 3.4, 0.18);
  S.bannerGeo = new THREE.BoxGeometry(2.2, 2.4, 0.3);
  S.bandGeo = new THREE.BoxGeometry(2.24, 0.34, 0.34);

  S.trainMats = PAL.trains.map(L);
  S.trainRoof = L(0x2b3640);
  S.trainSkirt = L(0x20262d);
  S.trainStripe = L(0xf2b807);
  S.trainWin = new THREE.MeshLambertMaterial({ color: 0x233b4a, emissive: 0xffc77a, emissiveIntensity: 0.55 });
  S.trainGlass = L(0x1c2b36);
  S.headMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
  S.signMat = new THREE.MeshBasicMaterial({ color: 0xffb24a });

  S.coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.09, 16);
  S.coinGeo.rotateX(Math.PI / 2);
  S.coinMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x4a3200 });
  S.gold = new THREE.Color(0xffc93c);
  S.bait = new THREE.Color(0xff4b32);

  S.geoCache = new Map();
  S.box = (w, h, d) => {
    const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`;
    let g = S.geoCache.get(key);
    if (!g) { g = new THREE.BoxGeometry(w, h, d); S.geoCache.set(key, g); }
    return g;
  };
  S.win = makeWindowTextures();
  S.buildingMats = new Map();
  S.buildingTints = [0x8fa0ab, 0xb59580, 0x8a9a88];
  return S;
}

function buildingMaterial(S, w, floors, variant) {
  const key = `${w}_${floors}_${variant}`;
  let m = S.buildingMats.get(key);
  if (m) return m;
  const map = S.win.color.clone();
  const em = S.win.emissive.clone();
  for (const t of [map, em]) {
    t.repeat.set(w / 24, (floors * 3) / 24);
    t.offset.set(Math.random(), Math.random());
    t.needsUpdate = true;
  }
  m = new THREE.MeshLambertMaterial({
    color: S.buildingTints[variant], map, emissive: 0xffffff, emissiveMap: em, emissiveIntensity: 0.85,
  });
  S.buildingMats.set(key, m);
  return m;
}

/* ------------------------------------------------------------------ */
/* Personnage                                                          */
/* ------------------------------------------------------------------ */

function createRunner(pal, ghost) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);
  const mat = (c) => {
    const m = new THREE.MeshLambertMaterial({ color: c });
    if (ghost) { m.transparent = true; m.opacity = 0.55; m.depthWrite = false; }
    return m;
  };
  const box = (w, h, d, m, x, y, z, parent = rig) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const hoodie = mat(pal.hoodie), pants = mat(pal.pants), skin = mat(pal.skin);
  box(0.56, 0.72, 0.34, hoodie, 0, 1.08, 0);
  box(0.42, 0.5, 0.2, mat(pal.pack), 0, 1.1, 0.27);
  box(0.32, 0.34, 0.32, skin, 0, 1.62, 0);
  box(0.37, 0.15, 0.37, mat(pal.beanie), 0, 1.8, 0);

  const limb = (x, y, w, h, d, m) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    box(w, h, d, m, 0, -h / 2, 0, pivot);
    rig.add(pivot);
    return pivot;
  };
  const legL = limb(-0.15, 0.74, 0.22, 0.74, 0.24, pants);
  const legR = limb(0.15, 0.74, 0.22, 0.74, 0.24, pants);
  const shoe = mat(pal.shoes);
  box(0.24, 0.12, 0.38, shoe, 0, -0.68, -0.06, legL);
  box(0.24, 0.12, 0.38, shoe, 0, -0.68, -0.06, legR);
  const armL = limb(-0.39, 1.38, 0.16, 0.64, 0.16, hoodie);
  const armR = limb(0.39, 1.38, 0.16, 0.64, 0.16, hoodie);

  root.userData = { rig, legL, legR, armL, armR };
  return root;
}

// Fait pivoter le tronc autour de la hanche et la place à la hauteur voulue.
function tiltAroundHip(rig, theta, hipY) {
  rig.rotation.x = theta;
  rig.position.set(0, hipY - 0.74 * Math.cos(theta), -0.74 * Math.sin(theta));
}

function applyPose(runner, kind, phase) {
  const u = runner.userData;
  u.rig.rotation.set(0, 0, 0);
  u.rig.position.set(0, 0, 0);
  switch (kind) {
    case POSE.RUN: {
      const s = Math.sin(phase);
      u.legL.rotation.x = s * 0.95; u.legR.rotation.x = -s * 0.95;
      u.armL.rotation.x = -s * 0.85; u.armR.rotation.x = s * 0.85;
      u.rig.position.y = Math.abs(Math.cos(phase)) * 0.07;
      u.rig.rotation.x = -0.1;
      break;
    }
    case POSE.JUMP:
      u.legL.rotation.x = 0.95; u.legR.rotation.x = -0.4;
      u.armL.rotation.x = 2.3; u.armR.rotation.x = 2.0;
      break;
    case POSE.SLIDE:
      tiltAroundHip(u.rig, 1.25, 0.42);
      u.legL.rotation.x = -0.1; u.legR.rotation.x = 0.1;
      u.armL.rotation.x = -0.9; u.armR.rotation.x = -0.9;
      break;
    case POSE.DEAD:
      tiltAroundHip(u.rig, -1.45, 0.3);
      u.legL.rotation.x = 0.3; u.legR.rotation.x = -0.2;
      u.armL.rotation.x = 1.0; u.armR.rotation.x = 1.4;
      break;
    default: {
      const b = Math.sin(phase * 0.4) * 0.03;
      u.legL.rotation.x = 0; u.legR.rotation.x = 0;
      u.armL.rotation.x = b; u.armR.rotation.x = -b;
      u.rig.position.y = b;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Jeu                                                                 */
/* ------------------------------------------------------------------ */

export class Game {
  constructor(canvas, hooks = {}) {
    this.hooks = hooks;
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = makeSky();
    this.scene.fog = new THREE.Fog(FOG_COLOR, 45, 215);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 300);

    this.scene.add(new THREE.HemisphereLight(0xffdcc0, 0x3d5262, 0.85));
    const sun = new THREE.DirectionalLight(0xffe2bd, 1.05);
    sun.position.set(-18, 32, 26);
    this.scene.add(sun);

    this.S = makeShared();
    this.dummy = new THREE.Object3D();
    this.chunks = [];
    this.runner = createRunner(PAL.runner, false);
    this.scene.add(this.runner);
    this.ghost = createRunner(PAL.ghost, true);
    this.ghost.visible = false;
    this.scene.add(this.ghost);
    this.ghostTarget = null;
    this.ghostPose = POSE.RUN;

    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.clock = 0;
    this.shake = 0;
    this.state = 'attract';
    this.mode = 'normal';
    this.stumbles = [];
    this.fov = 62;

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.reset({ seed: 20261207, mode: 'attract' });
    this.state = 'attract';
    this.snapCamera();

    this.last = performance.now();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  /* ----- cycle de vie ----- */

  reset({ seed, mode }) {
    for (const c of this.chunks) this.disposeChunk(c);
    this.chunks = [];
    this.mode = mode;
    this.gen = new TrackGen(seed);
    this.nextChunk = 0;
    this.p = {
      x: 0, y: 0, z: 0, vy: 0, lane: 1, prevLane: 1,
      grounded: true, slide: 0, changing: false, bump: 0, stumbleSlow: 0, phase: 0,
    };
    this.t = 0;
    this.coinCount = 0;
    this.stumbles = [];
    this.shake = 0;
    this.speed = 0;
    this.state = 'ready';
    this.ghost.visible = false;
    this.ghostTarget = null;
    this.ensureChunks();
    this.snapCamera();
  }

  attract() {
    this.reset({ seed: (Math.random() * 1e9) | 0, mode: 'attract' });
    this.state = 'attract';
    this.snapCamera();
  }

  begin() { if (this.state === 'ready') this.state = 'running'; }
  pause() { if (this.state === 'running') this.state = 'paused'; }
  resume() { if (this.state === 'paused') this.state = 'running'; }
  stop() { if (this.state === 'running' || this.state === 'paused') this.state = 'stopped'; }

  get score() {
    const m = Math.floor(-this.p.z * 0.5);
    return m + (this.mode === 'nocoin' ? 0 : this.coinCount * 10);
  }
  get meters() { return Math.floor(-this.p.z * 0.5); }

  /* ----- entrées ----- */

  moveLeft() { this.changeLane(-1); }
  moveRight() { this.changeLane(1); }

  changeLane(d) {
    if (this.state !== 'running') return;
    const p = this.p;
    const n = p.lane + d;
    if (n < 0 || n > 2) return;
    p.prevLane = p.lane;
    p.lane = n;
    this.hooks.onSfx && this.hooks.onSfx('tick');
  }

  jump() {
    if (this.state !== 'running') return;
    const p = this.p;
    if (!p.grounded) return;
    p.vy = JUMP_V; p.grounded = false; p.slide = 0;
    this.hooks.onSfx && this.hooks.onSfx('jump');
  }

  slide() {
    if (this.state !== 'running') return;
    const p = this.p;
    if (!p.grounded) { p.vy = Math.min(p.vy, -30); }
    p.slide = SLIDE_TIME;
    this.hooks.onSfx && this.hooks.onSfx('slide');
  }

  /* ----- adversaire (duel) ----- */

  setGhost(on) {
    this.ghost.visible = false;
    this.ghostActive = on;
    this.ghostTarget = null;
  }

  pushGhost(s) {
    if (!this.ghostActive) return;
    if (!this.ghostTarget) {
      this.ghost.position.set(s.x, s.y, s.z);
    }
    this.ghostTarget = s;
    this.ghostPose = s.pose;
  }

  /* ----- boucle ----- */

  loop(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.update(dt);
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.loop);
  }

  update(dt) {
    this.clock += dt;
    const p = this.p;

    if (this.state === 'running') this.play(dt);
    else if (this.state === 'attract') {
      p.z -= 8 * dt;
      p.phase += dt * 9;
      this.speed = 8;
    } else if (this.state === 'dead') {
      this.speed = Math.max(0, this.speed - 60 * dt);
      p.z -= this.speed * dt;
      p.vy -= GRAVITY * dt; p.y = Math.max(0, p.y + p.vy * dt);
    } else if (this.state === 'ready') {
      p.phase += dt * 3;
    } else if (this.state === 'paused' || this.state === 'stopped') {
      // gel
    }

    this.ensureChunks();
    this.updateRunner();
    this.updateGhost(dt);
    this.updateCoins();
    this.updateCamera(dt);
    this.hooks.onRumble && this.hooks.onRumble(this.state === 'running' ? this.speed / 28 : 0);
  }

  play(dt) {
    const p = this.p;
    this.t += dt;
    let speed = speedAt(this.t);
    if (p.stumbleSlow > 0) { p.stumbleSlow -= dt; speed *= 0.72; }
    if (p.bump > 0) p.bump -= dt;
    this.speed = speed;
    p.z -= speed * dt;
    p.phase += speed * dt * 0.75;

    const tx = LANE_X[p.lane];
    p.x += (tx - p.x) * (1 - Math.exp(-dt * 24));
    p.changing = Math.abs(tx - p.x) > 0.12;

    if (!p.grounded) {
      p.vy -= GRAVITY * dt;
      p.y += p.vy * dt;
      if (p.y <= 0) {
        p.y = 0; p.vy = 0; p.grounded = true;
        this.hooks.onSfx && this.hooks.onSfx('land');
      }
    }
    if (p.slide > 0) p.slide -= dt;

    // Collisions
    const h = p.slide > 0 ? 0.85 : 1.7;
    const bx0 = p.x - 0.3, bx1 = p.x + 0.3, by0 = p.y, by1 = p.y + h, bz0 = p.z - 0.35, bz1 = p.z + 0.35;
    const ci = Math.floor(-p.z / CHUNK_LEN);
    for (const c of this.chunks) {
      if (c.index < ci - 1 || c.index > ci + 1) continue;
      for (const b of c.boxes) {
        if (bx1 > b.x0 && bx0 < b.x1 && by1 > b.y0 && by0 < b.y1 && bz1 > b.z0 && bz0 < b.z1) {
          const pen = b.z1 - bz0;
          if (b.kind === 'train' && p.changing && pen > 0.9) {
            if (p.bump > 0) continue;
            this.sideHit();
            continue;
          }
          return this.die('obstacle');
        }
      }
      // Pièces
      for (const k of c.coins) {
        if (!k.alive) continue;
        if (Math.abs(k.x - p.x) < 0.7 && Math.abs(k.z - p.z) < 0.75 && k.y > by0 - 0.3 && k.y < by1 + 0.2) {
          k.alive = false;
          if (this.mode === 'nocoin') return this.die('coin');
          this.coinCount++;
          this.hooks.onSfx && this.hooks.onSfx('coin');
        }
      }
    }
    if (this.state === 'running' && this.hooks.onFrame) {
      this.hooks.onFrame({ score: this.score, meters: this.meters, coins: this.coinCount, speed });
    }
  }

  sideHit() {
    const p = this.p;
    p.lane = p.prevLane;
    p.bump = 0.3;
    p.stumbleSlow = 0.6;
    this.shake = 0.3;
    const now = this.t;
    this.stumbles = this.stumbles.filter((s) => now - s < 4);
    this.stumbles.push(now);
    this.hooks.onSfx && this.hooks.onSfx('stumble');
    this.hooks.onStumble && this.hooks.onStumble();
    if (this.stumbles.length >= 2) this.die('obstacle');
  }

  die(reason) {
    if (this.state !== 'running') return;
    this.state = 'dead';
    this.shake = 0.7;
    this.p.vy = 5;
    this.hooks.onSfx && this.hooks.onSfx(reason === 'coin' ? 'stumble' : 'crash');
    this.hooks.onDeath && this.hooks.onDeath({
      reason, score: this.score, meters: this.meters, coins: this.coinCount,
    });
  }

  /* ----- visuel ----- */

  currentPose() {
    const p = this.p;
    if (this.state === 'dead') return POSE.DEAD;
    if (this.state === 'ready') return POSE.IDLE;
    if (this.state === 'attract') return POSE.RUN;
    if (!p.grounded) return POSE.JUMP;
    if (p.slide > 0) return POSE.SLIDE;
    return POSE.RUN;
  }

  updateRunner() {
    const p = this.p;
    this.runner.position.set(p.x, p.y, p.z);
    this.runner.rotation.y = this.state === 'running' ? THREE.MathUtils.clamp((p.x - LANE_X[p.lane]) * 0.22, -0.4, 0.4) : 0;
    this.poseKind = this.currentPose();
    applyPose(this.runner, this.poseKind, p.phase);
  }

  updateGhost(dt) {
    const g = this.ghost;
    if (!this.ghostActive || !this.ghostTarget) { g.visible = false; return; }
    const t = this.ghostTarget;
    const k = 1 - Math.exp(-dt * 14);
    g.position.x += (t.x - g.position.x) * k;
    g.position.y += (t.y - g.position.y) * k;
    g.position.z += (t.z - g.position.z) * k;
    g.visible = Math.abs(g.position.z - this.p.z) < 180;
    this.ghostPhase = (this.ghostPhase || 0) + dt * 12;
    applyPose(g, this.ghostPose, this.ghostPhase);
  }

  updateCoins() {
    const d = this.dummy;
    for (const c of this.chunks) {
      if (!c.coinMesh) continue;
      for (let i = 0; i < c.coins.length; i++) {
        const k = c.coins[i];
        if (k.alive) {
          d.position.set(k.x, k.y + Math.sin(this.clock * 3 + k.z) * 0.05, k.z);
          d.rotation.set(0, this.clock * 3.2 + k.z, 0);
          d.scale.setScalar(1);
        } else {
          d.scale.setScalar(0.0001);
        }
        d.updateMatrix();
        c.coinMesh.setMatrixAt(i, d.matrix);
      }
      c.coinMesh.instanceMatrix.needsUpdate = true;
    }
  }

  snapCamera() {
    const t = this.cameraTargets(0.016);
    this.camPos.copy(t.pos);
    this.camLook.copy(t.look);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  cameraTargets() {
    const p = this.p;
    const portrait = this.camera.aspect < 1 ? 1 - this.camera.aspect : 0;
    if (this.state === 'attract') {
      const s = this.clock * 0.18;
      return {
        pos: new THREE.Vector3(p.x - 5.2 + Math.sin(s) * 1.1, 2.5 + Math.sin(s * 0.7) * 0.25, p.z + 8.5),
        look: new THREE.Vector3(p.x - 1.8, 1.3, p.z - 1),
      };
    }
    return {
      pos: new THREE.Vector3(p.x * 0.65, 4.1 + p.y * 0.35 + portrait * 1.2, p.z + 7.6 + portrait * 4.5),
      look: new THREE.Vector3(p.x * 0.45, 1.6 + p.y * 0.25, p.z - 11),
    };
  }

  updateCamera(dt) {
    const t = this.cameraTargets();
    const k = 1 - Math.exp(-dt * (this.state === 'attract' ? 3 : 9));
    this.camPos.lerp(t.pos, k);
    this.camLook.lerp(t.look, k);
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.6);
      const s = this.shake * 0.35;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(this.camLook);

    const portrait = this.camera.aspect < 1 ? 14 * (1 - this.camera.aspect) : 0;
    const target = 60 + portrait + (this.state === 'running' ? (this.speed - 15) * 0.5 : 0);
    this.fov += (target - this.fov) * (1 - Math.exp(-dt * 3));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* ----- tronçons ----- */

  ensureChunks() {
    const p = this.p;
    while (this.nextChunk * CHUNK_LEN < -p.z + VIEW_AHEAD) {
      this.chunks.push(this.buildChunk(this.gen.next()));
      this.nextChunk++;
    }
    while (this.chunks.length && -(this.chunks[0].index + 1) * CHUNK_LEN > p.z + KEEP_BEHIND) {
      this.disposeChunk(this.chunks.shift());
    }
  }

  disposeChunk(c) {
    this.scene.remove(c.group);
    c.group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
  }

  buildChunk(data) {
    const S = this.S;
    const idx = data.index;
    const z0 = -idx * CHUNK_LEN;
    const zc = z0 - CHUNK_LEN / 2;
    const g = new THREE.Group();
    const boxes = [];
    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      g.add(m);
      return m;
    };

    // Voie
    add(S.ballastGeo, S.ballastMat, 0, -0.3, zc);
    for (const s of [-1, 1]) {
      add(S.platGeo, S.platMat, s * 6.8, 0.35, zc);
      add(S.edgeGeo, S.edgeMat, s * 4.6, 0.81, zc);
    }
    for (const lx of LANE_X) for (const o of [-0.78, 0.78]) add(S.railGeo, S.railMat, lx + o, 0.07, zc);
    const nSleep = Math.floor(CHUNK_LEN / 1.25);
    const sleepers = new THREE.InstancedMesh(S.sleeperGeo, S.sleeperMat, nSleep);
    const d = this.dummy;
    d.rotation.set(0, 0, 0); d.scale.setScalar(1);
    for (let i = 0; i < nSleep; i++) {
      d.position.set(0, 0.03, z0 - 0.6 - i * 1.25);
      d.updateMatrix();
      sleepers.setMatrixAt(i, d.matrix);
    }
    sleepers.frustumCulled = false;
    g.add(sleepers);

    // Portiques et lampes
    for (let i = 0; i < 3; i++) {
      const gz = z0 - 6 - i * 20;
      for (const s of [-1, 1]) {
        add(S.poleGeo, S.poleMat, s * 4.7, 4.3, gz);
        add(S.lampGeo, S.lampMat, s * 4.7 - s * 0.2, 7.75, gz);
      }
      add(S.beamGeo, S.poleMat, 0, 7.6, gz);
    }

    // Immeubles
    for (const side of [-1, 1]) {
      let cursor = 0;
      while (CHUNK_LEN - cursor >= 12) {
        const sizes = [12, 15, 18].filter((w) => w <= CHUNK_LEN - cursor);
        const w = sizes[Math.floor(Math.random() * sizes.length)];
        const floors = 4 + Math.floor(Math.random() * 9);
        const hgt = floors * 3;
        const mat = buildingMaterial(S, w, floors, Math.floor(Math.random() * 3));
        const b = new THREE.Mesh(S.box(w, hgt, w), mat);
        b.position.set(side * (10.4 + w / 2), hgt / 2 - 0.5, z0 - cursor - w / 2);
        g.add(b);
        cursor += w + Math.random() * 2.5;
      }
    }

    // Obstacles
    const trainColor = Math.floor(Math.random() * S.trainMats.length);
    data.rows.forEach((row, r) => {
      const rowStart = z0 - r * ROW;
      const rowCenter = rowStart - ROW / 2;
      row.cells.forEach((cell, l) => {
        if (!cell) return;
        const x = LANE_X[l];
        if (cell.t === 'train') {
          if (!cell.head) return;
          this.addTrain(g, boxes, x, rowStart - 0.6, cell.n, (trainColor + l) % S.trainMats.length);
        } else if (cell.t === 'low') {
          this.addLow(g, boxes, x, rowCenter);
        } else if (cell.t === 'high') {
          this.addHigh(g, boxes, x, rowCenter);
        }
      });
    });

    // Pièces
    const coins = data.coins
      .filter((k) => this.mode === 'nocoin' ? k.bait : true)
      .map((k) => ({ ...k, alive: true }));
    let coinMesh = null;
    if (coins.length) {
      coinMesh = new THREE.InstancedMesh(S.coinGeo, S.coinMat, coins.length);
      coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      coinMesh.frustumCulled = false;
      coins.forEach((k, i) => coinMesh.setColorAt(i, this.mode === 'nocoin' ? S.bait : S.gold));
      coinMesh.instanceColor.needsUpdate = true;
      g.add(coinMesh);
    }

    this.scene.add(g);
    return { index: idx, group: g, boxes, coins, coinMesh };
  }

  addTrain(g, boxes, x, z1, n, colorIdx) {
    const S = this.S;
    const L = n * ROW - 1.2;
    const zMid = z1 - L / 2;
    const part = (w, h, d, mat, px, py, pz) => {
      const m = new THREE.Mesh(S.box(w, h, d), mat);
      m.position.set(x + px, py, pz);
      g.add(m);
    };
    part(1.9, 0.5, L - 0.2, S.trainSkirt, 0, 0.25, zMid);
    part(2.0, 2.8, L, S.trainMats[colorIdx], 0, 1.9, zMid);
    part(1.8, 0.2, L, S.trainRoof, 0, 3.4, zMid);
    part(2.02, 0.16, L, S.trainStripe, 0, 1.1, zMid);
    const nWin = Math.max(1, Math.floor((L - 1) / 3.4));
    const step = (L - 1) / nWin;
    for (let i = 0; i < nWin; i++) {
      part(2.03, 0.75, step - 0.7, S.trainWin, 0, 2.45, z1 - 0.5 - step * (i + 0.5));
    }
    // face avant
    part(1.7, 0.95, 0.06, S.trainGlass, 0, 2.4, z1 + 0.02);
    part(0.3, 0.2, 0.06, S.headMat, -0.6, 0.95, z1 + 0.02);
    part(0.3, 0.2, 0.06, S.headMat, 0.6, 0.95, z1 + 0.02);
    part(0.9, 0.26, 0.06, S.signMat, 0, 3.0, z1 + 0.02);
    boxes.push({ kind: 'train', x0: x - 1.0, x1: x + 1.0, y0: 0, y1: 3.5, z0: z1 - L, z1 });
  }

  addLow(g, boxes, x, z) {
    const S = this.S;
    const put = (geo, mat, px, py) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x + px, py, z);
      g.add(m);
    };
    put(S.legGeo, S.steelMat, -0.85, 0.475);
    put(S.legGeo, S.steelMat, 0.85, 0.475);
    put(S.panelGeo, S.hazardMat, 0, 0.72);
    boxes.push({ kind: 'low', x0: x - 1.0, x1: x + 1.0, y0: 0, y1: 1.0, z0: z - 0.3, z1: z + 0.3 });
  }

  addHigh(g, boxes, x, z) {
    const S = this.S;
    const put = (geo, mat, px, py) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x + px, py, z);
      g.add(m);
    };
    put(S.postGeo, S.steelMat, -1.12, 1.7);
    put(S.postGeo, S.steelMat, 1.12, 1.7);
    put(S.bannerGeo, S.steelMat, 0, 2.2);
    put(S.bandGeo, S.hazardMat, 0, 1.17);
    boxes.push({ kind: 'high', x0: x - 1.1, x1: x + 1.1, y0: 1.0, y1: 3.4, z0: z - 0.3, z1: z + 0.3 });
  }
}
