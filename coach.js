// Pure coaching logic: labels, explanations, hints, accuracy, lessons.
// Every "best move" comes from Stockfish; this file only puts it into words.
import { Chess } from './vendor/chess.js';

export const MATE = 10000;
const CLAMP = 1000; // so +900 -> +600 in a won game isn't called a mistake
const FINDABLE_MATE = 3; // missing mate-in-8 isn't a beginner's blunder; mate-in-1..3 is
export const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const BLUNDER_CHECK = 'Before every move: 1) What does their last move threaten? 2) Is any of my pieces undefended? 3) What checks, captures and threats do I have?';

// Score from the side to move -> centipawns. mate 0 = side to move is checkmated.
export function scoreToCp(s) {
  if (s.mate === undefined) return s.cp;
  return s.mate > 0 ? MATE - s.mate : -MATE - s.mate;
}
const clamp = (v) => Math.max(-CLAMP, Math.min(CLAMP, v));

export function winChance(cp) {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

// Lichess move-accuracy formula from the drop in win chance.
export function moveAccuracy(beforeCp, afterCp) {
  const drop = Math.max(0, winChance(beforeCp) - winChance(afterCp));
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
}

// before: score with the player to move. after: score with the opponent to move (after the player's move).
export function classify(before, after, playedUci, bestUci) {
  const b = scoreToCp(before);
  const a = -scoreToCp(after);
  const loss = Math.max(0, clamp(b) - clamp(a));
  const keptMate = after.mate !== undefined && after.mate <= 0;
  const missedMate = before.mate > 0 && before.mate <= FINDABLE_MATE && !keptMate;
  let label;
  if (missedMate || loss > 300) label = 'Blunder';
  else if (loss > 100) label = 'Mistake';
  else if (loss > 50) label = 'Inaccuracy';
  else label = playedUci === bestUci ? 'Best' : 'Good';
  return { label, loss, missedMate, beforeCp: b, afterCp: a, accuracy: moveAccuracy(b, a) };
}

export const uciToObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export function moveInfo(fen, uci) {
  if (!uci) return null;
  try { return new Chess(fen).move(uciToObj(uci)); } catch { return null; }
}

// ctx: { fenBefore, fenAfter, played, best, reply, before, after, ply }
// played/best/reply are UCI strings; reply = engine's best answer in fenAfter.
export function explain(ctx) {
  const c = classify(ctx.before, ctx.after, ctx.played, ctx.best);
  const playedMv = moveInfo(ctx.fenBefore, ctx.played);
  const bestMv = moveInfo(ctx.fenBefore, ctx.best);
  const replyMv = moveInfo(ctx.fenAfter, ctx.reply);
  const bestSan = bestMv ? bestMv.san : '?';
  const out = (tag, text) => ({ ...c, tag, text, bestSan, playedSan: playedMv ? playedMv.san : '?' });

  if (c.label === 'Best') return out(null, 'Best move! That is exactly what the engine wanted.');
  if (c.label === 'Good') return out(null, `Good move. The engine's top choice was ${bestSan}, but yours keeps the position.`);

  if (ctx.after.mate > 0 && replyMv) {
    return out('allowed-mate', `This allows a forced mate: ${replyMv.san} starts mate in ${ctx.after.mate}. Always check what your opponent's checks do before you move.`);
  }
  if (c.missedMate) {
    return out('missed-mate', `You had mate in ${ctx.before.mate}, starting with ${bestSan}. Look at every check first: checks are forcing moves.`);
  }
  if (replyMv && replyMv.captured && VALUE[replyMv.captured] >= 3 && c.loss >= 100) {
    const defended = new Chess(ctx.fenAfter).attackers(replyMv.to, replyMv.color === 'w' ? 'b' : 'w').length > 0;
    return out('hanging-piece', defended
      ? `Your ${NAMES[replyMv.captured]} on ${replyMv.to} can be taken by a cheaper piece: ${replyMv.san} wins material even though you can recapture. Count attackers and defenders before you move.`
      : `Your ${NAMES[replyMv.captured]} on ${replyMv.to} is left unprotected: ${replyMv.san} wins it. Before each move, ask: is any of my pieces undefended?`);
  }
  if (bestMv && bestMv.captured && c.loss >= 100) {
    return out('missed-capture', `${bestSan} would have won the ${NAMES[bestMv.captured]} on ${bestMv.to}. Check every capture you can make before choosing a move.`);
  }
  if (playedMv && ctx.ply < 20) {
    if (playedMv.piece === 'q') return out('opening', `Bringing the queen out early lets your opponent attack it and gain time. Develop knights and bishops first. ${bestSan} was better.`);
    if (playedMv.piece === 'k' && !playedMv.san.startsWith('O-O')) return out('king-safety', `Moving your king early (without castling) puts it in danger and blocks your rooks. Aim to castle. ${bestSan} was better.`);
  }
  if (bestMv && bestMv.san.includes('+')) {
    return out('missed-tactic', `${bestSan} with check was stronger. Checks force your opponent to respond and often win material.`);
  }
  return out('positional', `${bestSan} was better. Your move gave away about ${(c.loss / 100).toFixed(1)} pawns of value.`);
}

// A hint about the idea, never the move itself.
export function hint(fen, bestUci) {
  const best = moveInfo(fen, bestUci);
  if (best && (best.san.includes('#') || best.san.includes('+'))) return 'Look at your checks: one of them is very strong.';
  if (best && best.captured) return 'There is something worth capturing. Look at every capture you can make.';
  const g = new Chess(fen);
  const me = g.turn();
  const them = me === 'w' ? 'b' : 'w';
  for (const row of g.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== me || sq.type === 'k') continue;
      const attackers = g.attackers(sq.square, them);
      if (!attackers.length) continue;
      const defended = g.attackers(sq.square, me).length > 0;
      const cheaper = attackers.some((s) => VALUE[g.get(s).type] < VALUE[sq.type]);
      if (!defended || cheaper) return `Your ${NAMES[sq.type]} on ${sq.square} is in danger. Protect it or move it.`;
    }
  }
  return 'No immediate danger. Find your least active piece and improve it, or control the center.';
}

export const LESSONS = {
  'hanging-piece': { title: 'Stop leaving pieces hanging', body: 'Most of your lost material came from undefended pieces. Before every move, name each of your pieces and ask: "Who protects it?" If the answer is "nobody" and it can be attacked, fix that first.' },
  'missed-capture': { title: 'Take free material', body: 'You missed chances to win pieces. Every move, scan all captures: "Can I take something? Is it defended? Is the trade good for me?" Free pieces win games at every level.' },
  'allowed-mate': { title: 'Guard your king', body: 'You allowed checkmates. Before each move, look at every check your opponent could give next. Keep a pawn shield in front of your castled king and watch the back rank.' },
  'missed-mate': { title: 'Look for checkmate first', body: 'You had mates and missed them. Start every move by checking all your checks: "Check, capture, threat" in that order. Short mates (1 to 3 moves) are worth hunting for.' },
  opening: { title: 'Develop before you attack', body: 'Get knights and bishops out, control the center with pawns, then castle. Keep the queen home for the first 8 to 10 moves: early queen trips lose time.' },
  'king-safety': { title: 'Castle early', body: 'Castle in the first 10 moves. A king in the center gets attacked when files open. After castling, avoid pushing the pawns in front of your king.' },
  'missed-tactic': { title: 'Use forcing moves', body: 'Checks and threats force your opponent to react, which leaves no time for their plans. When you see a check, follow it a couple of moves ahead.' },
  positional: { title: 'Improve your worst piece', body: 'When there is no tactic, find your least active piece and move it to a better square. Rooks belong on open files, knights near the center.' },
};
const DEFAULT_LESSON = LESSONS.opening;

export function lessonFor(tags) {
  const counts = {};
  for (const t of tags) if (t) counts[t] = (counts[t] || 0) + 1;
  const severity = Object.keys(LESSONS); // ties go to the more serious mistake
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1] || severity.indexOf(a[0]) - severity.indexOf(b[0]))[0];
  return top ? { ...LESSONS[top[0]], tag: top[0], count: top[1] } : { ...DEFAULT_LESSON, tag: null, count: 0 };
}

// records: [{ label, accuracy, loss, tag, ... }] for the player's moves only.
export function summarize(records) {
  const counts = { Best: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0 };
  for (const r of records) counts[r.label]++;
  // shortcut: plain mean of move accuracies (Lichess also weights by volatility); fine for a personal trend.
  const accuracy = records.length ? records.reduce((s, r) => s + r.accuracy, 0) / records.length : 0;
  const worst = [...records].filter((r) => ['Mistake', 'Blunder', 'Inaccuracy'].includes(r.label))
    .sort((a, b) => b.loss - a.loss).slice(0, 3);
  return { counts, accuracy: Math.round(accuracy), worst, lesson: lessonFor(records.map((r) => r.tag)) };
}
