// Tap-to-move board: 64 buttons plus an SVG overlay for the best-move arrow.
import { Chess } from './vendor/chess.js';

// ︎ stops phones from drawing pawns as emoji.
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const FILES = 'abcdefgh';
const SVG = 'http://www.w3.org/2000/svg';

export function createBoard(el, onTap) {
  el.classList.add('board');
  el.innerHTML = '';
  if (!onTap) el.setAttribute('aria-hidden', 'true'); // static review boards: the text beside them says it all
  const squares = {};
  for (let i = 0; i < 64; i++) {
    const b = document.createElement(onTap ? 'button' : 'div');
    if (onTap) { b.type = 'button'; b.addEventListener('click', () => onTap(b.dataset.sq)); }
    el.appendChild(b);
    squares[i] = b;
  }
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 8 8');
  svg.classList.add('arrows');
  svg.innerHTML = '<defs><marker id="ah" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="2.4" markerHeight="2.4" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill="currentColor"/></marker></defs>';
  el.appendChild(svg);

  // focus: a move to spotlight (hint or best move) — its from/to squares glow.
  function render({ fen, flipped = false, selected = null, targets = [], last = null, arrow = null, focus = null }) {
    const g = new Chess(fen);
    const rows = g.board(); // rows[0] = rank 8
    const checkSq = g.inCheck() ? rows.flat().find((p) => p && p.type === 'k' && p.color === g.turn()).square : null;
    for (let i = 0; i < 64; i++) {
      const r = flipped ? 7 - Math.floor(i / 8) : Math.floor(i / 8);
      const f = flipped ? 7 - (i % 8) : i % 8;
      const sq = FILES[f] + (8 - r);
      const p = rows[r][f];
      const b = squares[i];
      b.dataset.sq = sq;
      b.className = `sq ${(r + f) % 2 ? 'dark' : 'light'}`;
      if (p) b.classList.add(p.color === 'w' ? 'pw' : 'pb');
      if (sq === selected) b.classList.add('sel');
      if (targets.includes(sq)) b.classList.add(p ? 'cap' : 'tgt');
      if (last && (sq === last.slice(0, 2) || sq === last.slice(2, 4))) b.classList.add('last');
      if (sq === checkSq) b.classList.add('check');
      if (focus && sq === focus.slice(0, 2)) b.classList.add('focus-from');
      if (focus && sq === focus.slice(2, 4)) b.classList.add('focus-to');
      b.innerHTML = `<span class="coord">${sq}</span>${p ? `<span class="pc">${GLYPH[p.type]}︎</span>` : ''}`;
      b.setAttribute('aria-label', p ? `${sq} ${p.color === 'w' ? 'white' : 'black'} ${NAMES[p.type]}` : sq);
    }
    svg.querySelectorAll('line').forEach((l) => l.remove());
    if (arrow) {
      const xy = (s) => {
        const f = FILES.indexOf(s[0]); const rank = Number(s[1]);
        return flipped ? [7 - f + 0.5, rank - 0.5] : [f + 0.5, 8 - rank + 0.5];
      };
      const [x1, y1] = xy(arrow.slice(0, 2)); const [x2, y2] = xy(arrow.slice(2, 4));
      const shrink = 0.3 / Math.hypot(x2 - x1, y2 - y1);
      const line = document.createElementNS(SVG, 'line');
      Object.entries({ x1, y1, x2: x2 - (x2 - x1) * shrink, y2: y2 - (y2 - y1) * shrink, 'marker-end': 'url(#ah)' })
        .forEach(([k, v]) => line.setAttribute(k, v));
      svg.appendChild(line);
    }
  }
  return { render };
}
