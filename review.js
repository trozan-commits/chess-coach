// End-of-game summary: accuracy, label counts, eval graph, worst 3 moves, one thing to work on.
import { createBoard } from './board.js';
import { winChance } from './coach.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function graph(points) {
  if (points.length < 2) return '';
  const w = 300; const h = 80;
  const pts = points.map((cp, i) => `${(i / (points.length - 1)) * w},${h - (winChance(cp) / 100) * h}`).join(' ');
  return `<svg class="graph" viewBox="0 0 ${w} ${h}" role="img" aria-label="Your winning chances over the game">
    <line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" class="mid"/><polyline points="${pts}"/></svg>`;
}

export function resultText(entry) {
  if (!entry.result) return 'Unfinished';
  const { winner, reason } = entry.result;
  if (!winner) return `Draw (${reason})`;
  return `${winner === entry.color ? 'You won' : 'You lost'} (${reason})`;
}

// entry: a history entry { mode, elo, color, result, summary, graph }
export function renderSummary(el, entry) {
  const s = entry.summary;
  el.innerHTML = `
    <h2>${esc(resultText(entry))}</h2>
    <p class="muted">${entry.mode === 'coach' ? 'Coach' : 'Solo'} game vs AI ${entry.elo} · you played ${entry.color === 'w' ? 'White' : 'Black'}</p>
    <div class="acc"><span>${s.accuracy}%</span> accuracy</div>
    <div class="chips">${Object.entries(s.counts).map(([k, v]) => `<span class="chip ${k}">${k} ${v}</span>`).join('')}</div>
    ${graph(entry.graph)}
    <h3>Your ${s.worst.length ? 'biggest mistakes' : 'game'}</h3>
    ${s.worst.length ? '' : '<p>No mistakes found. Great game!</p>'}
    <div class="worst"></div>
    <div class="lesson card"><h3>One thing to work on next game</h3><strong>${esc(s.lesson.title)}</strong><p>${esc(s.lesson.body)}</p></div>`;
  const list = el.querySelector('.worst');
  for (const r of s.worst) {
    const item = document.createElement('div');
    item.className = 'mistake card';
    item.innerHTML = `<div class="mini"></div><div><span class="chip ${r.label}">${r.label}</span>
      <p><b>Move ${Math.floor(r.ply / 2) + 1}:</b> you played ${esc(r.playedSan)}, best was ${esc(r.bestSan)}.</p><p>${esc(r.text)}</p></div>`;
    list.appendChild(item);
    createBoard(item.querySelector('.mini'), null).render({ fen: r.fenBefore, flipped: entry.color === 'b', arrow: r.best, last: r.played });
  }
}
