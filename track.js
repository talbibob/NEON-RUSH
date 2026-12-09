// Génération déterministe de la piste.
// Deux joueurs avec la même graine voient exactement la même piste (duel).

export const LANE_X = [-2.4, 0, 2.4];
export const ROW = 10;          // longueur d'une rangée (unités)
export const ROWS = 6;          // rangées par tronçon
export const CHUNK_LEN = ROW * ROWS;

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Chaque tronçon contient ROWS rangées de 3 voies.
 * Une "voie sûre" (path) traverse toujours le tronçon : pas de train, pas de
 * pièce piège. Les obstacles qui demandent une action (saut / glissade) ne
 * sont jamais collés l'un à l'autre sur cette voie, donc la piste est
 * toujours faisable.
 */
export class TrackGen {
  constructor(seed) {
    this.rng = mulberry32(seed >>> 0);
    this.index = 0;
    this.pathLane = 1;
    this.lastAction = false;
    this.lastRowTrain = [false, false, false];
    this.lastRowBait = [false, false, false];
  }

  next() {
    const idx = this.index++;
    const rng = this.rng;
    const d = Math.min(1, idx / 40);

    const rows = [];
    for (let r = 0; r < ROWS; r++) {
      rows.push({ path: this.pathLane, cells: [null, null, null], bait: [false, false, false] });
    }

    // Les deux premiers tronçons sont vides : on laisse le temps de s'installer.
    if (idx < 2) return { index: idx, rows, coins: [] };

    // 1. Traînées de pièces (appâts), puis recherche d'un chemin qui les évite.
    const streaks = [];
    const nStreak = rng() < 0.75 ? (rng() < 0.45 ? 2 : 1) : 0;
    for (let k = 0; k < nStreak; k++) {
      const n = 2 + Math.floor(rng() * 3);
      streaks.push({ lane: Math.floor(rng() * 3), n, r0: Math.floor(rng() * (ROWS - n + 1)) });
    }

    let path = null;
    let bait;
    for (;;) {
      bait = Array.from({ length: ROWS }, () => [false, false, false]);
      for (const s of streaks) for (let k = 0; k < s.n; k++) bait[s.r0 + k][s.lane] = true;
      path = this.solve(bait, d);
      if (path || !streaks.length) break;
      streaks.pop();
    }
    if (!path) path = Array(ROWS).fill(this.pathLane);

    for (let r = 0; r < ROWS; r++) { rows[r].path = path[r]; rows[r].bait = bait[r]; }

    // 2. Cases interdites aux trains autour des changements de voie.
    const trainForbid = rows.map(() => [false, false, false]);
    for (let r = 0; r < ROWS; r++) {
      const a = r === 0 ? this.pathLane : path[r - 1];
      const b = path[r];
      if (a !== b) {
        trainForbid[r][a] = true;
        if (r > 0) trainForbid[r - 1][b] = true;
      }
    }

    // 3. Obstacles hors de la voie sûre.
    const cells = rows.map((row) => row.cells);
    const free = (r, l) => path[r] !== l && !bait[r][l] && !cells[r][l];
    for (let r = 0; r < ROWS; r++) {
      for (let l = 0; l < 3; l++) {
        if (!free(r, l)) continue;
        if (rng() >= 0.3 + 0.35 * d) continue;
        const kind = rng();
        if (kind < 0.55 && !trainForbid[r][l]) {
          const maxN = 1 + Math.floor(rng() * 3);
          let n = 1;
          while (n < maxN && r + n < ROWS && free(r + n, l) && !trainForbid[r + n][l]) n++;
          for (let k = 0; k < n; k++) cells[r + k][l] = { t: 'train', head: k === 0, n: k === 0 ? n : 0 };
        } else if (kind < 0.78) {
          cells[r][l] = { t: 'low' };
        } else {
          cells[r][l] = { t: 'high' };
        }
      }
    }

    // 4. Obstacles d'action sur la voie sûre (jamais deux de suite).
    let prevAction = this.lastAction;
    for (let r = 0; r < ROWS; r++) {
      const l = path[r];
      if (!cells[r][l] && !prevAction && rng() < 0.16 + 0.2 * d) {
        cells[r][l] = { t: rng() < 0.5 ? 'low' : 'high', path: true };
        prevAction = true;
      } else {
        prevAction = false;
      }
    }
    this.lastAction = prevAction;

    // 5. Pièces.
    const coins = [];
    const rowZ = (r) => -(idx * CHUNK_LEN + r * ROW + ROW / 2);
    const run = (r, l, bt) => {
      for (let k = -2; k <= 2; k++) coins.push({ x: LANE_X[l], y: 0.9, z: rowZ(r) + k * 1.4, bait: bt });
    };
    for (let r = 0; r < ROWS; r++) {
      for (let l = 0; l < 3; l++) if (bait[r][l]) run(r, l, true);
      const pl = path[r];
      if (!cells[r][pl] && rng() < 0.5) run(r, pl, false);
    }

    this.pathLane = path[ROWS - 1];
    this.lastRowTrain = cells[ROWS - 1].map((c) => !!c && c.t === 'train');
    this.lastRowBait = bait[ROWS - 1].slice();
    return { index: idx, rows, coins };
  }

  solve(bait, d) {
    const rng = this.rng;
    // Un changement de voie a -> b entre deux rangées est permis seulement si
    // les cases qu'on traverse (destination avant, départ après) sont libres
    // de pièces piégées : on peut ainsi changer de voie sans rien toucher.
    const okMove = (r, a, b) => a === b || (!bait[r][b] && !bait[r + 1][a]);

    const reach = Array.from({ length: ROWS }, () => [false, false, false]);
    for (let l = 0; l < 3; l++) reach[ROWS - 1][l] = !bait[ROWS - 1][l];
    for (let r = ROWS - 2; r >= 0; r--) {
      for (let l = 0; l < 3; l++) {
        if (bait[r][l]) continue;
        for (let m = Math.max(0, l - 1); m <= Math.min(2, l + 1); m++) {
          if (reach[r + 1][m] && okMove(r, l, m)) { reach[r][l] = true; break; }
        }
      }
    }

    const L0 = this.pathLane;
    const opts0 = [];
    for (let l = Math.max(0, L0 - 1); l <= Math.min(2, L0 + 1); l++) {
      if (!reach[0][l]) continue;
      if (l !== L0 && (this.lastRowTrain[l] || this.lastRowBait[l] || bait[0][L0])) continue;
      opts0.push(l);
    }
    if (!opts0.length) return null;

    const pick = (opts, cur) => {
      const w = opts.map((l) => (l === cur ? 3 - d * 1.5 : 1 + d * 0.5));
      let s = w.reduce((a, b) => a + b, 0) * rng();
      for (let i = 0; i < opts.length; i++) { s -= w[i]; if (s <= 0) return opts[i]; }
      return opts[opts.length - 1];
    };

    const path = [];
    let cur = pick(opts0, L0);
    path.push(cur);
    for (let r = 1; r < ROWS; r++) {
      const opts = [];
      for (let l = Math.max(0, cur - 1); l <= Math.min(2, cur + 1); l++) {
        if (reach[r][l] && okMove(r - 1, cur, l)) opts.push(l);
      }
      cur = pick(opts, cur);
      path.push(cur);
    }
    return path;
  }
}
