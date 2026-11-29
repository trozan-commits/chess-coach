# Chess Coach

A chess trainer for the commute. You play an AI at any strength from 400 to 2000, and Stockfish judges your moves.

- **Coach mode:** every move gets a label (Best, Good, Inaccuracy, Mistake or Blunder), the engine's best move as a green arrow, and a plain-English reason. After a mistake you can undo and retry. The Hint button lights up the best move in emerald (the piece and where it goes) and says why. Coach mode is untimed.
- **On the board:** every square shows its name (e4, f3…) in the corner. Tap a piece and gold dots show where it can go.
- **Solo mode:** no help during the game. Untimed, 10 min or 5+3. At the end you get your accuracy, a count of each label, a graph of the game, your 3 worst moves and one thing to work on.
- **Today's lesson** on the home screen comes from the mistake you made most in your last 5 games.
- Games save automatically after every move and can be resumed. It works offline once loaded (it's a PWA).

## Run it on this PC

```
npm start        # http://localhost:5173
npm test         # coaching logic + real Stockfish checks
```

## Put it on your phone

A phone can only install the app if it's served over **HTTPS**. Upload this folder to a static host, for example GitHub Pages, Netlify Drop or Cloudflare Pages. You need everything **except** `node_modules/` and `test/`. Then open the URL on your phone and choose "Add to Home Screen".

## Notes

- Stockfish's own strength limit only goes down to 1320 ELO. Below that, the AI plays at its weakest setting and sometimes makes a random move. Those low levels are approximate.
- Explanations come from fixed templates built on Stockfish's analysis, so they work offline and never make up chess facts.
- Licences: Stockfish.js is GPL-3.0 (`vendor/STOCKFISH-LICENSE-GPL3.txt`). If you host it publicly, keep the licence file and the source link. chess.js is BSD-2-Clause.
