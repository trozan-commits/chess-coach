// Stockfish UCI wrapper. One instance per purpose (opponent vs analysis) so options never clash.

export const ENGINE_ELO_FLOOR = 1320; // Stockfish's minimum UCI_Elo (probed from `uci` output)

export function parseInfo(line) {
  if (!line.startsWith('info') || !line.includes(' score ') || !line.includes(' pv ')) return null;
  const num = (key) => { const m = line.match(new RegExp(` ${key} (-?\\d+)`)); return m ? Number(m[1]) : undefined; };
  const score = line.includes(' score mate ') ? { mate: num('score mate') } : { cp: num('score cp') };
  return { depth: num('depth'), multipv: num('multipv') ?? 1, score, pv: line.split(' pv ')[1].trim().split(' ') };
}

export function workerTransport(url) {
  const w = new Worker(url);
  return { post: (c) => w.postMessage(c), onLine: (cb) => { w.onmessage = (e) => cb(String(e.data)); } };
}

export class Engine {
  constructor(transport) {
    this.t = transport;
    this.listener = null;
    transport.onLine((l) => this.listener && this.listener(l));
    this.queue = this._until('uciok', () => this.t.post('uci'));
  }

  _until(prefix, send, onOther) {
    return new Promise((resolve) => {
      this.listener = (l) => {
        if (l.startsWith(prefix)) { this.listener = null; resolve(l); } else if (onOther) onOther(l);
      };
      send();
    });
  }

  // Serialized: exactly one search in flight per engine.
  search(setup, go) {
    const job = this.queue.then(async () => {
      for (const c of setup) this.t.post(c);
      await this._until('readyok', () => this.t.post('isready'));
      const lines = {};
      const bestLine = await this._until('bestmove', () => this.t.post(go), (l) => {
        const info = parseInfo(l);
        if (info) lines[info.multipv] = info;
      });
      const best = bestLine.split(' ')[1];
      return { best: best === '(none)' ? null : best, lines: Object.keys(lines).sort().map((k) => lines[k]) };
    });
    this.queue = job.catch(() => {});
    return job;
  }

  // Full-strength evaluation. Score is from the side to move.
  async analyse(fen, depth = 12, movetime = 1000) {
    const r = await this.search(['setoption name MultiPV value 1', `position fen ${fen}`], `go depth ${depth} movetime ${movetime}`);
    const top = r.lines[0];
    return { best: r.best, score: top ? top.score : { cp: 0 }, pv: top ? top.pv : [] };
  }

  // Strength-limited move for the AI opponent.
  async playMove(fen, elo) {
    const setup = elo >= ENGINE_ELO_FLOOR
      ? ['setoption name Skill Level value 20', 'setoption name UCI_LimitStrength value true', `setoption name UCI_Elo value ${elo}`]
      : ['setoption name UCI_LimitStrength value false', 'setoption name Skill Level value 0'];
    const r = await this.search([...setup, `position fen ${fen}`], elo >= ENGINE_ELO_FLOOR ? 'go movetime 600' : 'go depth 5');
    return r.best;
  }
}

// shortcut: below Stockfish's 1320 floor we fake weaker play with random moves; roughly calibrated, tune from real games.
export function randomMoveChance(elo) {
  return elo >= ENGINE_ELO_FLOOR ? 0 : Math.min(0.6, ((ENGINE_ELO_FLOOR - elo) / (ENGINE_ELO_FLOOR - 400)) * 0.5);
}
