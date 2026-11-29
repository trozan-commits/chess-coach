import { Chess } from './vendor/chess.js';
import { Engine, workerTransport, randomMoveChance } from './engine.js';
import { explain, hint, summarize, lessonFor, uciToObj, moveInfo, NAMES, BLUNDER_CHECK } from './coach.js';
import { createBoard } from './board.js';
import { renderSummary, resultText } from './review.js';

const SF = './vendor/stockfish-19-lite-single.js';
const opponent = new Engine(workerTransport(SF));
const analyst = new Engine(workerTransport(SF));
const KEY_CUR = 'chesscoach.current';
const KEY_HIST = 'chesscoach.history';
const HISTORY_MAX = 30;
const TC = { untimed: null, '5+3': { base: 300, inc: 3 }, '10+0': { base: 600, inc: 0 } };
const STOP_LABELS = ['Mistake', 'Blunder'];

const $ = (id) => document.getElementById(id);
let game = null; // { id, mode, elo, color, tc, pgn, records, clocks, result }
let g = new Chess();
let selected = null;
let busy = false;
let waitingContinue = false;
let arrow = null;
let focus = null; // move whose from/to squares glow (hint or best move)
let aiSaid = ''; // "AI played Nc6 (knight b8 → c6)"
let lastTick = 0;

// "knight g1 → f3" so the player knows exactly which piece and square
function describe(fen, uci) {
  const m = moveInfo(fen, uci);
  return m ? `${NAMES[m.piece]} ${m.from} → ${m.to}` : '';
}

const board = createBoard($('board'), onTap);

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const history = () => load(KEY_HIST, []);
function save() {
  if (!game || game.result) return; // finished games live in history, never resumed
  game.pgn = g.pgn();
  localStorage.setItem(KEY_CUR, JSON.stringify(game));
}

// ---------- analysis ----------
const evalCache = new Map();
function evaluate(fen) {
  if (!evalCache.has(fen)) {
    const pos = new Chess(fen);
    let p;
    if (pos.isCheckmate()) p = Promise.resolve({ best: null, score: { mate: 0 } });
    else if (pos.isDraw()) p = Promise.resolve({ best: null, score: { cp: 0 } });
    else p = analyst.analyse(fen);
    evalCache.set(fen, p);
  }
  return evalCache.get(fen);
}

async function judge(fenBefore, fenAfter, played, ply) {
  const [before, after] = await Promise.all([evaluate(fenBefore), evaluate(fenAfter)]);
  const r = explain({ fenBefore, fenAfter, played, best: before.best, reply: after.best, before: before.score, after: after.score, ply });
  return { ...r, ply, fenBefore, played, best: before.best };
}

// ---------- screens ----------
function show(id) {
  for (const s of ['home', 'play', 'summary']) $(s).hidden = s !== id;
  window.scrollTo(0, 0);
}

function renderHome() {
  const cur = load(KEY_CUR, null);
  $('resume').hidden = !cur;
  if (cur) $('resume').textContent = `Resume ${cur.mode === 'coach' ? 'coach' : 'solo'} game (AI ${cur.elo})`;
  const hist = history();
  const lesson = lessonFor(hist.slice(0, 5).flatMap((h) => h.tags));
  $('lesson').innerHTML = `<h3>Today's lesson</h3><strong>${lesson.title}</strong><p>${lesson.body}</p>
    <p class="muted">${lesson.count ? `Based on your last ${Math.min(5, hist.length)} games.` : 'Play a game to get lessons based on your own mistakes.'}</p>`;
  $('history').innerHTML = hist.length ? '' : '<p class="muted">No games yet.</p>';
  hist.forEach((h, i) => {
    const b = document.createElement('button');
    b.className = 'hist';
    b.innerHTML = `<span>${new Date(h.date).toLocaleDateString()} · ${h.mode} · AI ${h.elo}</span><span>${resultText(h)} · ${h.summary.accuracy}%</span>`;
    b.onclick = () => openSummary(history()[i]);
    $('history').appendChild(b);
  });
  $('tcRow').hidden = document.querySelector('input[name=mode]:checked').value !== 'solo';
  show('home');
}

function openSummary(entry) {
  renderSummary($('summaryBody'), entry);
  $('copyPgn').onclick = () => navigator.clipboard?.writeText(entry.pgn).then(() => { $('copyPgn').textContent = 'Copied!'; });
  $('copyPgn').textContent = 'Copy PGN';
  show('summary');
}

// ---------- game flow ----------
function startGame() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  let color = $('color').value;
  if (color === 'random') color = Math.random() < 0.5 ? 'w' : 'b';
  const tc = mode === 'solo' ? TC[$('tc').value] : null; // coach mode is untimed: learning, not racing
  game = { id: Date.now(), mode, elo: Number($('elo').value), color, tc, pgn: '', records: [], clocks: tc && { w: tc.base * 1000, b: tc.base * 1000 }, result: null };
  g = new Chess();
  enterGame();
}

function resumeGame() {
  game = load(KEY_CUR, null);
  if (!game) return renderHome();
  g = new Chess();
  if (game.pgn) g.loadPgn(game.pgn);
  enterGame(true);
}

function enterGame(resumed = false) {
  selected = null; arrow = null; focus = null; aiSaid = ''; busy = false; waitingContinue = false;
  $('feedback').innerHTML = game.mode === 'coach' ? '<p class="muted">Make a move. The coach will explain each one.</p>' : '<p class="muted">Solo game: no help until the end. Good luck!</p>';
  $('hintBtn').hidden = game.mode !== 'coach';
  $('decide').hidden = true;
  $('clocks').hidden = !game.clocks;
  show('play');
  save();
  const last = game.records[game.records.length - 1];
  if (resumed && game.mode === 'coach' && last && last.ply === g.history().length - 1 && g.turn() !== game.color) {
    showFeedback(last);
    if (STOP_LABELS.includes(last.label)) { waitingContinue = true; $('decide').hidden = false; redraw(); return; }
  }
  redraw();
  lastTick = performance.now();
  if (g.isGameOver()) finish();
  else if (g.turn() !== game.color) aiMove();
  else if (game.mode === 'coach') evaluate(g.fen());
}

function redraw() {
  const hist = g.history({ verbose: true });
  const lastMv = hist[hist.length - 1];
  const targets = selected ? g.moves({ square: selected, verbose: true }).map((m) => m.to) : [];
  board.render({ fen: g.fen(), flipped: game.color === 'b', selected, targets, last: lastMv ? lastMv.lan : null, arrow, focus });
  $('moves').textContent = g.pgn({ maxWidth: 0 }).replace(/\[.*?\]\s*/g, '') || '—';
  $('status').textContent = statusText();
  renderClocks();
}

function statusText() {
  if (game.result) return resultText(game);
  if (busy && g.turn() !== game.color) return 'AI is thinking…';
  if (busy) return 'Coach is checking your move…';
  if (waitingContinue) return 'Retry the move, or continue the game?';
  if (g.turn() !== game.color) return 'AI to move';
  return `${aiSaid ? `${aiSaid}. ` : ''}Your move${g.inCheck() ? ' (you are in check!)' : ''}`;
}

function onTap(sq) {
  if (!game || game.result || busy || waitingContinue || g.turn() !== game.color) return;
  const p = g.get(sq);
  if (selected && selected !== sq) {
    const options = g.moves({ square: selected, verbose: true }).filter((m) => m.to === sq);
    if (options.length) return void playerMove(selected, sq, options.some((m) => m.promotion));
  }
  selected = p && p.color === game.color && selected !== sq ? sq : null;
  redraw();
}

function askPromotion() {
  return new Promise((resolve) => {
    const d = $('promo');
    d.querySelectorAll('button').forEach((b) => { b.onclick = () => { d.close(); resolve(b.value); }; });
    d.showModal();
  });
}

async function playerMove(from, to, needsPromo) {
  const promotion = needsPromo ? await askPromotion() : undefined;
  const fenBefore = g.fen();
  const ply = g.history().length;
  g.move({ from, to, promotion });
  const id = game.id;
  addIncrement(game.color);
  selected = null; arrow = null; focus = null; aiSaid = '';
  save();
  if (game.mode === 'coach') {
    busy = true; redraw();
    const rec = await judge(fenBefore, g.fen(), from + to + (promotion || ''), ply);
    if (!game || game.id !== id) return;
    busy = false;
    game.records.push(rec);
    save();
    showFeedback(rec);
    if (STOP_LABELS.includes(rec.label) && !g.isGameOver()) { waitingContinue = true; $('decide').hidden = false; redraw(); return; }
  }
  redraw();
  if (g.isGameOver()) finish(); else aiMove();
}

function showFeedback(rec) {
  const stop = STOP_LABELS.includes(rec.label); // only then does the game pause long enough to show an arrow
  arrow = stop ? rec.best : null;
  focus = arrow;
  const warn = stop ? `<p class="check">${BLUNDER_CHECK}</p>` : '';
  const bestWhere = describe(rec.fenBefore, rec.best);
  $('feedback').innerHTML = `<span class="chip ${rec.label}">${rec.label}</span> <b>${rec.playedSan}</b> <span class="muted">(${describe(rec.fenBefore, rec.played)})</span>
    ${rec.label !== 'Best' ? `<p class="best">Best was <b>${rec.bestSan}</b>: ${bestWhere}${stop ? ' (glowing squares)' : ''}</p>` : ''}<p>${rec.text}</p>${warn}`;
}

function retry() {
  g.undo();
  const undone = game.records.pop();
  // retried mistakes still count toward "Today's lesson", not toward accuracy
  game.retriedTags = [...(game.retriedTags || []), undone.tag].filter(Boolean);
  waitingContinue = false; arrow = null; focus = null;
  $('decide').hidden = true;
  $('feedback').innerHTML = '<p class="muted">Try again. Use the blunder check before you move.</p>';
  save(); redraw();
}

function continueGame() {
  waitingContinue = false;
  $('decide').hidden = true;
  redraw();
  aiMove();
}

async function aiMove() {
  const id = game.id;
  busy = true; redraw();
  const fen = g.fen();
  const started = performance.now();
  let uci;
  if (Math.random() < randomMoveChance(game.elo)) {
    const legal = g.moves({ verbose: true });
    uci = legal[Math.floor(Math.random() * legal.length)].lan;
  } else {
    uci = await opponent.playMove(fen, game.elo);
  }
  const wait = 400 - (performance.now() - started); // don't reply instantly, it's jarring
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (!game || game.id !== id || game.result || g.fen() !== fen) return;
  const played = g.move(uciToObj(uci));
  aiSaid = `AI played ${played.san} (${NAMES[played.piece]} ${played.from} → ${played.to})`;
  addIncrement(game.color === 'w' ? 'b' : 'w');
  busy = false;
  arrow = null; focus = null; // last move's best-move arrow would look like advice for this position
  save(); redraw();
  if (g.isGameOver()) finish();
  else if (game.mode === 'coach') evaluate(g.fen());
}

// ---------- clocks ----------
function addIncrement(color) { if (game.clocks) game.clocks[color] += game.tc.inc * 1000; }
const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function renderClocks() {
  if (!game || !game.clocks) return;
  $('clockMe').textContent = `You ${fmt(game.clocks[game.color])}`;
  $('clockAi').textContent = `AI ${fmt(game.clocks[game.color === 'w' ? 'b' : 'w'])}`;
  $('clockMe').classList.toggle('on', g.turn() === game.color);
  $('clockAi').classList.toggle('on', g.turn() !== game.color);
}
setInterval(() => {
  const now = performance.now();
  const dt = now - lastTick;
  lastTick = now;
  if (!game || !game.clocks || game.result || $('play').hidden || document.hidden) return;
  const turn = g.turn();
  game.clocks[turn] -= dt;
  if (game.clocks[turn] <= 0) {
    game.clocks[turn] = 0;
    game.result = { winner: turn === 'w' ? 'b' : 'w', reason: 'time' };
    finish();
  }
  renderClocks();
}, 250);

// ---------- end of game ----------
function outcome() {
  if (game.result) return game.result;
  if (g.isCheckmate()) return { winner: g.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  if (g.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (g.isThreefoldRepetition()) return { winner: null, reason: 'repetition' };
  if (g.isInsufficientMaterial()) return { winner: null, reason: 'insufficient material' };
  return { winner: null, reason: '50-move rule' };
}

let finishing = false;
async function finish() {
  if (finishing) return;
  finishing = true;
  game.result = outcome();
  busy = false; waitingContinue = false;
  $('decide').hidden = true;
  redraw();
  localStorage.removeItem(KEY_CUR);
  const done = game;
  const moves = g.history({ verbose: true });
  const mine = moves.map((m, ply) => ({ m, ply })).filter(({ m }) => m.color === done.color);
  const byPly = new Map(done.records.map((r) => [r.ply, r]));
  const records = [];
  $('progress').hidden = false;
  for (let i = 0; i < mine.length; i++) {
    const { m, ply } = mine[i];
    $('progress').value = i / Math.max(1, mine.length);
    $('status').textContent = `Reviewing your game… ${i + 1}/${mine.length}`;
    records.push(byPly.get(ply) || await judge(m.before, m.after, m.lan, ply));
  }
  $('progress').hidden = true;
  const summary = summarize(records);
  const entry = {
    date: Date.now(), mode: done.mode, elo: done.elo, color: done.color, result: done.result, pgn: g.pgn(),
    summary, tags: [...records.map((r) => r.tag), ...(done.retriedTags || [])].filter(Boolean), graph: records.map((r) => r.afterCp),
  };
  localStorage.setItem(KEY_HIST, JSON.stringify([entry, ...history()].slice(0, HISTORY_MAX)));
  finishing = false;
  evalCache.clear();
  if (game === done) { game = null; openSummary(entry); }
}

function resign() {
  if (!game || game.result || !confirm('Resign this game?')) return;
  game.result = { winner: game.color === 'w' ? 'b' : 'w', reason: 'resignation' };
  finish();
}

async function showHint() {
  if (!game || g.turn() !== game.color || busy || waitingContinue) return;
  $('hintBtn').disabled = true;
  const fen = g.fen();
  const e = await evaluate(fen);
  $('hintBtn').disabled = false;
  if (g.fen() !== fen || !e.best) return;
  const m = moveInfo(fen, e.best);
  // Light up the best move and pre-select its piece, so the target dots show too.
  arrow = e.best; focus = e.best; selected = m.from;
  $('feedback').innerHTML = `<span class="chip hint">Hint</span>
    <p class="best">Move your <b>${NAMES[m.piece]} from ${m.from} to ${m.to}</b> (${m.san}). Tap the glowing square.</p>
    <p class="muted">Why: ${hint(fen, e.best)}</p>`;
  redraw();
}

// ---------- wiring ----------
$('elo').oninput = () => { $('eloOut').textContent = $('elo').value; };
document.querySelectorAll('input[name=mode]').forEach((r) => { r.onchange = () => { $('tcRow').hidden = r.value !== 'solo' || !r.checked; }; });
$('start').onclick = () => {
  if (load(KEY_CUR, null) && !confirm('Start a new game? Your unfinished game will be discarded.')) return;
  startGame();
};
$('resume').onclick = resumeGame;
$('retry').onclick = retry;
$('continue').onclick = continueGame;
$('hintBtn').onclick = showHint;
$('resign').onclick = resign;
$('back').onclick = () => { save(); game = null; renderHome(); };
$('summaryHome').onclick = renderHome;

renderHome();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
