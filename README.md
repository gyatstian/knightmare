# Knightmare

A Tampermonkey userscript that adds quality-of-life features and cheats to chess.com, powered by a local Stockfish engine (one click download for the stockfish).

## Quick download

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Copy the repo and run:

   ```sh
   node build.mjs --install
   ```

3. Click **Install** or **Update** on the Tampermonkey page that opens.

If you're not on Helium browser, you'll most likely need to use `node build.mjs --serve` and open the printed URL in your browser.

## Features

- **Sidebar** — flat chess.com-styled panel, toggled with `Alt+H`.
- **Evaluation bar** — local Stockfish WASM with 7-piece tablebase lookup, eval bar beside the board.
- **Engine and depth** — bundled Stockfish models; depth 1–245 (Stockfish max `MAX_PLY` is 246).
- **Move presets** — Presets for how suggested and auto-played moves are chosen.
- **Move suggestion** — native chess.com arrow with verdict, full PV and move reason from the engine or tablebase, plus an optional second arrow at its own depth.
- **Best-move hotkey** — configurable in the sidebar, default `Space`; plays the proposed move, or with move suggestion off reveals it first and plays it on the next press.
- **Threats** — overlay circling hanging own pieces and arrow-ing loose enemy pieces.
- **Auto-play** — plays the suggested move automatically, with Slow/Balanced/Fast humanizer presets, capture-aware timing, near-equal move variety, optional Elo-targeted "Nerf yourself" and optional synthetic human input.
- **Local only** — engine and settings stay on your machine; only optional model downloads and tablebase lookups use the network.
