import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Chess } from '../vendor/chess.js';
import { scoreToCp, classify, explain, hint, lessonFor, summarize, MATE } from '../coach.js';
import { Engine, parseInfo, randomMoveChance } from '../engine.js';

const require = createRequire(import.meta.url);

function nodeEngine() {
  let cb = () => {};
  const sf = require('stockfish')('lite-single', (l) => cb(l));
  const eng = new Engine({ post: (c) => sf.processCommand(c), onLine: (f) => { cb = f; } });
  eng.kill = () => sf.terminate();
  return eng;
}
const engine = nodeEngine();
after(() => engine.kill());

const fenAfter = (...moves) => { const g = new Chess(); for (const m of moves) g.move(m); return g.fen(); };

async function judge(fenBefore, played) {
  const g = new Chess(fenBefore);
  g.move({ from: played.slice(0, 2), to: played.slice(2, 4) });
  const before = await engine.analyse(fenBefore);
  const afterA = await engine.analyse(g.fen());
  return explain({ fenBefore, fenAfter: g.fen(), played, best: before.best, reply: afterA.best, before: before.score, after: afterA.score, ply: 5 });
}

test('scoreToCp: mate scores are huge and signed from side to move', () => {
  assert.equal(scoreToCp({ cp: 35 }), 35);
  assert.equal(scoreToCp({ mate: 2 }), MATE - 2);
  assert.equal(scoreToCp({ mate: -3 }), -MATE + 3);
  assert.equal(scoreToCp({ mate: 0 }), -MATE);
});

test('classify thresholds and clamping', () => {
  assert.equal(classify({ cp: 30 }, { cp: -30 }, 'e2e4', 'e2e4').label, 'Best');
  assert.equal(classify({ cp: 30 }, { cp: 0 }, 'd2d4', 'e2e4').label, 'Good');
  assert.equal(classify({ cp: 30 }, { cp: 50 }, 'a', 'b').label, 'Inaccuracy');
  assert.equal(classify({ cp: 30 }, { cp: 200 }, 'a', 'b').label, 'Mistake');
  assert.equal(classify({ cp: 30 }, { cp: 400 }, 'a', 'b').label, 'Blunder');
  // already crushing: +1500 -> +1200 is still winning, not a mistake
  assert.equal(classify({ cp: 1500 }, { cp: -1200 }, 'a', 'b').label, 'Good');
  // delivering mate is never a mistake
  assert.equal(classify({ mate: 1 }, { mate: 0 }, 'a', 'a').label, 'Best');
});

test('parseInfo reads cp, mate and pv', () => {
  assert.deepEqual(parseInfo('info depth 10 seldepth 2 multipv 1 score mate 1 nodes 434 pv h5f7').score, { mate: 1 });
  assert.equal(parseInfo('info depth 12 multipv 1 score cp -42 nodes 1 pv e7e5 g1f3').score.cp, -42);
  assert.equal(parseInfo('info string NNUE enabled'), null);
});

test('randomMoveChance only below the engine floor', () => {
  assert.equal(randomMoveChance(1500), 0);
  assert.ok(randomMoveChance(400) > randomMoveChance(1000));
});

test('black allowing Qxf7# is a Blunder tagged allowed-mate', async () => {
  const r = await judge(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4'), 'g8f6');
  assert.equal(r.label, 'Blunder');
  assert.equal(r.tag, 'allowed-mate');
  assert.match(r.text, /Qxf7#/);
});

test('white missing mate in 1 is a Blunder tagged missed-mate with best Qxf7#', async () => {
  const r = await judge(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'), 'h5h4');
  assert.equal(r.label, 'Blunder');
  assert.equal(r.tag, 'missed-mate');
  assert.equal(r.bestSan, 'Qxf7#');
});

test('white hanging the queen with Qg4?? is tagged hanging-piece', async () => {
  const r = await judge(fenAfter('e4', 'd5'), 'd1g4');
  assert.equal(r.label, 'Blunder');
  assert.equal(r.tag, 'hanging-piece');
  assert.match(r.text, /queen on g4/);
});

test('defended bishop lost to a pawn is not called "unprotected"', async () => {
  const r = await judge(fenAfter('e4', 'e5', 'Nf3', 'Nf6', 'Nc3', 'd6', 'd3', 'h6'), 'c1g5');
  assert.equal(r.tag, 'hanging-piece');
  assert.match(r.text, /cheaper piece: hxg5/);
  assert.doesNotMatch(r.text, /unprotected/);
});

test('hint gives the idea, not the move', () => {
  assert.match(hint(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'), 'h5f7'), /checks/);
  assert.doesNotMatch(hint(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'), 'h5f7'), /f7/);
});

test('lessonFor picks the most common tag; summarize counts labels', () => {
  assert.equal(lessonFor(['hanging-piece', null, 'hanging-piece', 'opening']).tag, 'hanging-piece');
  assert.equal(lessonFor([]).tag, null);
  assert.equal(lessonFor(['positional', 'allowed-mate']).tag, 'allowed-mate');
  const s = summarize([{ label: 'Best', accuracy: 100, loss: 0 }, { label: 'Blunder', accuracy: 20, loss: 900, tag: 'allowed-mate' }]);
  assert.equal(s.counts.Blunder, 1);
  assert.equal(s.accuracy, 60);
  assert.equal(s.worst.length, 1);
});
