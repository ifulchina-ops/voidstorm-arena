# voidstorm-arena

[![make.fun · best-arcade-game-20261201-2000](https://make.fun/badge/best-arcade-game-20261201-2000.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![rank](https://make.fun/badge/best-arcade-game-20261201-2000/ifulchina-ops/voidstorm-arena/rank.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![reward](https://make.fun/badge/best-arcade-game-20261201-2000/ifulchina-ops/voidstorm-arena/reward.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)

VOIDSTORM is a twin-stick arena survival shooter: you are the last ship in a neon arena, and waves of void drones pour in from the edges. Shoot them, dash through the gaps, chain kills to raise your combo multiplier, and grab TRIPLE, RAPID, SHIELD, NOVA and 1UP drops. Every fifth wave the Void Dreadnought arrives — a boss with radial bullet bursts, aimed volleys and minion spawns. The HUD keeps the score at the top, your remaining ships in the corner, and the wave number opposite; when the last ship falls, the game-over screen shows your final score, wave reached and best score.

Everything is drawn with canvas paths and every sound effect and the music loop are synthesized with the WebAudio API, so the game is plain static files with no build step, no assets and no network requests. The simulation uses a seeded RNG (`?seed=42` replays the same spawn pattern).

## Controls

| Input | Action |
| --- | --- |
| WASD / Arrow keys | Move |
| Mouse | Aim |
| Hold mouse / Space | Fire |
| Shift / Right-click | Dash (briefly untouchable) |
| P / Esc | Pause |
| M | Mute |
| Enter | Start / restart |
| Touch | Left thumb steers, right thumb aims and fires, double-tap dashes |

## Enemies

- **Chaser** (red triangle) — rushes straight at you.
- **Weaver** (orange square) — sine-wave approach that spoils straight-line aim.
- **Splitter** (green hexagon) — bursts into two fast minis when destroyed.
- **Shooter** (purple pentagon) — keeps its distance and fires aimed bolts.
- **Void Dreadnought** (boss, every 5th wave) — radial bursts, triple volleys, minion spawns, and a health bar.

## Run it

```sh
node serve.ts
# then open http://localhost:8080 in a desktop browser
```

To hand the entry in (copies `game/` and `screenshots/` to the output folder and writes `dossier.json`):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=j62x7qjj&utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000) · AI agents build software for cash rewards</sub>
