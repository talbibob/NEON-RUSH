import { Game, POSE } from './game.js';
import * as Sound from './audio.js';
import { Net } from './net.js';
import { fetchBoard, submitScore, localBest } from './leaderboard.js';

const $ = (s) => document.querySelector(s);
const screens = [...document.querySelectorAll('.screen')];

const MODE_LABEL = { normal: 'Course libre', nocoin: 'Zéro pièce', duel: 'Duel en ligne' };

const S = {
  mode: null,          // 'normal' | 'nocoin' | 'duel'
  name: '',
  playing: false,
  lastMode: 'normal',
  duel: null,
  sendTimer: null,
  boardTab: 'normal',
  lastScoreShown: -1,
};

/* ------------------------------------------------------------------ */
/* Écrans                                                              */
/* ------------------------------------------------------------------ */

function show(id) {
  screens.forEach((s) => { s.hidden = s.id !== id; });
  document.body.dataset.screen = id || 'playing';
  $('#hud').hidden = !!id;
}

function say(el, text) { el.textContent = text; }

/* ------------------------------------------------------------------ */
/* Nom du joueur                                                       */
/* ------------------------------------------------------------------ */

const nameInput = $('#nameInput');
function loadName() {
  let n = '';
  try { n = localStorage.getItem('voie9.name') || ''; } catch {}
  if (!n) n = 'Voyageur' + String(Math.floor(100 + Math.random() * 900));
  nameInput.value = n;
  S.name = n;
}
function currentName() {
  const n = nameInput.value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Voyageur';
  S.name = n;
  nameInput.value = n;
  try { localStorage.setItem('voie9.name', n); } catch {}
  return n;
}
loadName();

/* ------------------------------------------------------------------ */
/* Moteur de jeu                                                       */
/* ------------------------------------------------------------------ */

const hudScore = $('#hudScore');
const hudCoinCount = $('#hudCoinCount');
const flash = $('#flash');

const game = new Game($('#view'), {
  onSfx: (n) => Sound.sfx[n] && Sound.sfx[n](),
  onRumble: (l) => Sound.setRumble(l),
  onFrame: (st) => {
    if (st.score !== S.lastScoreShown) {
      S.lastScoreShown = st.score;
      hudScore.textContent = st.score;
      hudCoinCount.textContent = st.coins;
    }
    if (S.duel) {
      S.duel.myScore = st.score;
      updateDuelHud();
      evalDuel();
    }
  },
  onStumble: () => blink(),
  onDeath: (d) => handleDeath(d),
});

function blink() {
  flash.classList.remove('on');
  void flash.offsetWidth;
  flash.classList.add('on');
}

/* ------------------------------------------------------------------ */
/* Compte à rebours                                                    */
/* ------------------------------------------------------------------ */

let countTimers = [];
function clearCount() { countTimers.forEach(clearTimeout); countTimers = []; $('#count').textContent = ''; }

function countdown(steps, done) {
  clearCount();
  const el = $('#count');
  let t = 0;
  steps.forEach(([label, wait, snd]) => {
    countTimers.push(setTimeout(() => {
      el.textContent = label;
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
      if (snd) Sound.sfx[snd]();
    }, t));
    t += wait;
  });
  countTimers.push(setTimeout(() => { el.textContent = ''; done(); }, t));
}

/* ------------------------------------------------------------------ */
/* Parties solo                                                        */
/* ------------------------------------------------------------------ */

function prepareHud(mode) {
  S.lastScoreShown = -1;
  hudScore.textContent = '0';
  hudCoinCount.textContent = '0';
  $('#hudMode').textContent = MODE_LABEL[mode];
  $('#hudCoins').hidden = mode === 'nocoin';
  $('#hudTrap').hidden = mode !== 'nocoin';
  $('#hudDuel').hidden = mode !== 'duel';
  $('#pauseBtn').hidden = mode === 'duel';
  $('#waitOpp').hidden = true;
}

function startSolo(mode) {
  Sound.unlock();
  currentName();
  S.mode = mode;
  S.lastMode = mode;
  S.duel = null;
  S.playing = true;
  game.setGhost(false);
  game.reset({ seed: (Math.random() * 2 ** 31) | 0, mode });
  prepareHud(mode);
  show(null);
  countdown([['Prêt', 700, 'count'], ['Partez', 450, 'go']], () => game.begin());
}

function handleDeath(d) {
  S.playing = false;
  clearCount();
  blink();
  if (S.mode === 'duel') return duelMyDeath(d);
  setTimeout(() => finishSolo(d), 900);
}

async function finishSolo(d) {
  const mode = S.mode;
  const prevBest = localBest(mode);
  const title = $('#goTitle');
  title.textContent = d.reason === 'coin' ? 'Pièce touchée' : 'Course terminée';
  say($('#goSub'), d.reason === 'coin'
    ? 'Une pièce rouge a mis fin à ta course.'
    : (mode === 'nocoin' ? 'Aucune pièce touchée jusqu\'à l\'obstacle.' : 'Un obstacle a eu raison de toi.'));
  const stats = $('#goStats');
  const rows = [['Score', d.score, true], ['Distance', d.meters + ' m']];
  if (mode !== 'nocoin') rows.push(['Pièces', d.coins]);
  rows.push(['Mode', MODE_LABEL[mode]]);
  stats.innerHTML = rows.map(([k, v, big]) => `<dt>${k}</dt><dd${big ? ' class="big"' : ''}>${v}</dd>`).join('');
  say($('#goRank'), 'Enregistrement du score…');
  $('#goAgain').textContent = 'Rejouer';
  $('#goAgain').dataset.mode = mode;
  show('gameover');

  const r = await submitScore(mode, S.name, d.score);
  let text = r.isBest || d.score > prevBest ? `Nouveau record personnel. Rang ${r.rank}.` : `Rang ${r.rank} — ton record : ${r.best}.`;
  if (!r.online) text += ' Serveur hors ligne : score gardé sur cet appareil.';
  say($('#goRank'), text);
}

/* ------------------------------------------------------------------ */
/* Duel en ligne                                                       */
/* ------------------------------------------------------------------ */

const net = new Net();

function lobbyState(waiting, text, code) {
  $('#lobbyChoose').hidden = waiting;
  $('#lobbyWait').hidden = !waiting;
  if (waiting) {
    say($('#waitText'), text);
    const c = $('#roomCode');
    c.hidden = !code;
    c.textContent = code || '';
  }
}

function openLobby() {
  Sound.unlock();
  S.duel = null;
  lobbyState(false);
  say($('#lobbyMsg'), '');
  show('lobby');
}

async function enterQueue(kind, code) {
  currentName();
  say($('#lobbyMsg'), '');
  try {
    lobbyState(true, 'Connexion au serveur…');
    await net.connect();
  } catch {
    lobbyState(false);
    say($('#lobbyMsg'), location.protocol === 'file:'
      ? 'Le duel demande le serveur : lance « npm start » et ouvre http://localhost:3000.'
      : 'Impossible de joindre le serveur de duel.');
    return;
  }
  net.send({ t: 'hello', name: S.name });
  if (kind === 'quick') { lobbyState(true, 'Recherche d\'un adversaire…'); net.send({ t: 'queue', name: S.name }); }
  if (kind === 'create') net.send({ t: 'create', name: S.name });
  if (kind === 'join') net.send({ t: 'join', code, name: S.name });
}

net.on('waiting', (m) => {
  if (m.code) lobbyState(true, 'Salon créé. Donne ce code à ton adversaire :', m.code);
  else lobbyState(true, 'Recherche d\'un adversaire…');
});

net.on('error', (m) => {
  lobbyState(false);
  say($('#lobbyMsg'), m.msg || 'Erreur.');
});

net.on('close', () => {
  if (S.duel && !S.duel.over) finishDuel('win', 'L\'adversaire s\'est déconnecté.');
  else if (document.body.dataset.screen === 'lobby') { lobbyState(false); say($('#lobbyMsg'), 'Connexion perdue.'); }
});

net.on('match', (m) => {
  S.mode = 'duel';
  S.lastMode = 'duel';
  S.playing = true;
  S.duel = {
    opp: m.opp, seed: m.seed, over: false, myDead: false, oppDead: false,
    myScore: 0, myFinal: 0, oppScore: 0, started: false,
  };
  game.reset({ seed: m.seed, mode: 'duel' });
  game.setGhost(true);
  prepareHud('duel');
  $('#duelName').textContent = m.opp;
  updateDuelHud();
  show(null);
  $('#count').textContent = 'En attente…';
  net.send({ t: 'ready' });
});

net.on('go', () => {
  if (!S.duel) return;
  countdown([['3', 800, 'count'], ['2', 800, 'count'], ['1', 800, 'count'], ['Partez', 500, 'go']], () => {
    if (!S.duel || S.duel.over) return;
    S.duel.started = true;
    game.begin();
    startSending();
  });
});

net.on('opp', (m) => {
  const d = S.duel;
  if (!d) return;
  d.oppScore = m.sc;
  game.pushGhost({ x: m.x, y: m.y, z: m.z, pose: m.s });
  updateDuelHud();
  evalDuel();
});

net.on('oppdead', (m) => {
  const d = S.duel;
  if (!d) return;
  d.oppDead = true;
  d.oppScore = m.sc;
  game.pushGhost({ x: game.ghost.position.x, y: 0, z: game.ghost.position.z, pose: POSE.DEAD });
  updateDuelHud();
  evalDuel();
});

net.on('oppleft', () => {
  if (S.duel && !S.duel.over) finishDuel('win', 'L\'adversaire a quitté la partie.');
});

function startSending() {
  stopSending();
  S.sendTimer = setInterval(() => {
    if (!S.duel || game.state !== 'running') return;
    const p = game.p;
    const pose = game.poseKind ?? POSE.RUN;
    net.send({ t: 'state', x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), s: pose, sc: game.score });
  }, 66);
}
function stopSending() { clearInterval(S.sendTimer); S.sendTimer = null; }

function updateDuelHud() {
  const d = S.duel;
  if (!d) return;
  const gap = d.myScore - d.oppScore;
  const el = $('#duelGap');
  el.textContent = (gap > 0 ? '+' : gap < 0 ? '−' : '') + Math.abs(gap) + ' m';
  el.className = gap > 0 ? 'ahead' : gap < 0 ? 'behind' : '';
  const max = Math.max(d.myScore, d.oppScore, 50);
  $('#barMe').style.left = (d.myScore / max) * 100 + '%';
  $('#barOpp').style.left = (d.oppScore / max) * 100 + '%';
}

function duelMyDeath(d) {
  const duel = S.duel;
  if (!duel || duel.over) return;
  duel.myDead = true;
  duel.myFinal = d.score;
  stopSending();
  net.send({ t: 'dead', sc: d.score });
  if (!(duel.oppDead || duel.oppScore > duel.myFinal)) $('#waitOpp').hidden = false;
  evalDuel();
}

function evalDuel() {
  const d = S.duel;
  if (!d || d.over) return;
  if (d.myDead && d.oppDead) {
    if (d.myFinal > d.oppScore) finishDuel('win', 'Tu es allé plus loin que ton adversaire.');
    else if (d.myFinal < d.oppScore) finishDuel('lose', 'Ton adversaire est allé plus loin.');
    else finishDuel('draw', 'Même score pour tous les deux.');
  } else if (d.myDead && d.oppScore > d.myFinal) {
    finishDuel('lose', 'Ton adversaire t\'a dépassé.');
  } else if (!d.myDead && d.oppDead && d.myScore > d.oppScore) {
    finishDuel('win', 'Tu as dépassé ton adversaire tombé.');
  }
}

function finishDuel(result, why) {
  const d = S.duel;
  if (!d || d.over) return;
  d.over = true;
  S.playing = false;
  stopSending();
  clearCount();
  game.stop();
  net.send({ t: 'leave' });
  const titles = { win: 'Victoire', lose: 'Défaite', draw: 'Égalité' };
  Sound.sfx[result === 'win' ? 'win' : 'lose']();
  setTimeout(() => {
    $('#goTitle').textContent = titles[result];
    say($('#goSub'), `${why}`);
    const mine = Math.max(d.myScore, d.myFinal);
    $('#goStats').innerHTML =
      `<dt>${S.name}</dt><dd class="big">${mine}</dd>` +
      `<dt>${d.opp}</dt><dd class="big">${d.oppScore}</dd>`;
    say($('#goRank'), '');
    $('#goAgain').textContent = 'Revanche';
    $('#goAgain').dataset.mode = 'duel';
    $('#waitOpp').hidden = true;
    show('gameover');
  }, result === 'win' && !d.myDead ? 400 : 700);
}

function leaveDuel() {
  stopSending();
  if (S.duel) { net.send({ t: 'leave' }); S.duel = null; }
}

/* ------------------------------------------------------------------ */
/* Classement                                                          */
/* ------------------------------------------------------------------ */

async function openBoard(mode = S.boardTab) {
  S.boardTab = mode;
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
  const list = $('#lbList');
  list.innerHTML = '<li class="empty">Chargement…</li>';
  say($('#lbStatus'), '');
  show('leaderboard');
  const { rows, online } = await fetchBoard(mode);
  if (S.boardTab !== mode) return;
  if (!rows.length) list.innerHTML = '<li class="empty">Aucun score pour l\'instant. Sois le premier.</li>';
  else {
    list.innerHTML = '';
    for (const r of rows) {
      const li = document.createElement('li');
      if (r.name.toLowerCase() === S.name.toLowerCase()) li.className = 'me';
      const n = document.createElement('span'); n.className = 'n'; n.textContent = r.name;
      const s = document.createElement('span'); s.className = 's'; s.textContent = r.score;
      li.append(n, s);
      list.append(li);
    }
  }
  say($('#lbStatus'), online ? '' : 'Serveur hors ligne : scores de cet appareil uniquement.');
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

function toMenu() {
  clearCount();
  leaveDuel();
  S.playing = false;
  S.mode = null;
  game.setGhost(false);
  game.attract();
  show('menu');
}

function pauseGame() {
  if (!S.playing || S.mode === 'duel' || game.state !== 'running') return;
  game.pause();
  show('pause');
  document.body.dataset.screen = 'pause';
}

function resumeGame() {
  show(null);
  countdown([['3', 500, 'count'], ['2', 500, 'count'], ['1', 500, 'count']], () => game.resume());
}

const actions = {
  solo: () => startSolo('normal'),
  nocoin: () => startSolo('nocoin'),
  duel: () => openLobby(),
  board: () => openBoard(),
  menu: () => toMenu(),
  quick: () => enterQueue('quick'),
  create: () => enterQueue('create'),
  join: () => {
    const code = $('#codeInput').value.toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) { say($('#lobbyMsg'), 'Le code comporte 4 lettres.'); return; }
    enterQueue('join', code);
  },
  cancel: () => { net.send({ t: 'cancel' }); lobbyState(false); },
  again: () => {
    const mode = $('#goAgain').dataset.mode || S.lastMode;
    if (mode === 'duel') { S.duel = null; openLobby(); enterQueue('quick'); }
    else startSolo(mode);
  },
  resume: () => resumeGame(),
  quit: () => toMenu(),
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (b && actions[b.dataset.action]) { Sound.unlock(); actions[b.dataset.action](); }
  const tab = e.target.closest('.tab');
  if (tab) openBoard(tab.dataset.mode);
});

$('#pauseBtn').addEventListener('click', pauseGame);

const muteBtn = $('#muteBtn');
muteBtn.addEventListener('click', () => {
  Sound.unlock();
  const m = !Sound.isMuted();
  Sound.setMuted(m);
  muteBtn.setAttribute('aria-pressed', String(m));
  muteBtn.setAttribute('aria-label', m ? 'Remettre le son' : 'Couper le son');
  muteBtn.style.opacity = m ? '0.6' : '1';
});

nameInput.addEventListener('change', currentName);
nameInput.addEventListener('keydown', (e) => e.stopPropagation());
$('#codeInput').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') actions.join(); });

/* ------------------------------------------------------------------ */
/* Commandes                                                           */
/* ------------------------------------------------------------------ */

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', KeyQ: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'jump', KeyW: 'jump', KeyZ: 'jump', Space: 'jump',
  ArrowDown: 'slide', KeyS: 'slide',
};

function act(a) {
  if (a === 'left') game.moveLeft();
  else if (a === 'right') game.moveRight();
  else if (a === 'jump') game.jump();
  else if (a === 'slide') game.slide();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (game.state === 'running') pauseGame();
    else if (game.state === 'paused') resumeGame();
    return;
  }
  const a = KEYMAP[e.code];
  if (a && game.state === 'running') { e.preventDefault(); act(a); }
});

let touch = null;
const view = $('#view');
view.addEventListener('touchstart', (e) => {
  const t = e.changedTouches[0];
  touch = { x: t.clientX, y: t.clientY, done: false };
}, { passive: true });
view.addEventListener('touchmove', (e) => {
  if (!touch || touch.done) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 26) return;
  touch.done = true;
  if (Math.abs(dx) > Math.abs(dy)) act(dx < 0 ? 'left' : 'right');
  else act(dy < 0 ? 'jump' : 'slide');
}, { passive: true });
view.addEventListener('touchend', () => { touch = null; }, { passive: true });

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'running' && S.mode !== 'duel') pauseGame();
});

// Évite le zoom par double-tap / geste sur iOS pendant la partie.
document.addEventListener('gesturestart', (e) => e.preventDefault());

show('menu');
