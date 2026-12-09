// Classement : serveur si disponible, sinon scores locaux.
const KEY = 'voie9.scores';

function readLocal() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function writeLocal(o) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* stockage indisponible */ }
}

export function localBest(mode) {
  const rows = readLocal()[mode] || [];
  return rows.length ? rows[0].score : 0;
}

function pushLocal(mode, name, score) {
  const all = readLocal();
  const rows = all[mode] || [];
  rows.push({ name, score });
  rows.sort((a, b) => b.score - a.score);
  all[mode] = rows.slice(0, 20);
  writeLocal(all);
  return all[mode].findIndex((r) => r.name === name && r.score === score) + 1;
}

export async function fetchBoard(mode) {
  try {
    const r = await fetch(`/api/leaderboard?mode=${mode}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('http');
    const j = await r.json();
    return { rows: j.rows, online: true };
  } catch {
    return { rows: readLocal()[mode] || [], online: false };
  }
}

export async function submitScore(mode, name, score) {
  const localRank = pushLocal(mode, name, score);
  try {
    const r = await fetch('/api/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, name, score }),
    });
    if (!r.ok) throw new Error('http');
    const j = await r.json();
    return { rank: j.rank, best: j.best, isBest: j.isBest, online: true };
  } catch {
    return { rank: localRank, best: localBest(mode), isBest: localRank === 1, online: false };
  }
}
