// NEON VOID — entry hand-in program for make.fun's "Make the best arcade game".
//
// The game itself is the static site in game/ (plain HTML + ES modules, no build
// step, no network). This program is only the courier: it copies game/ and
// screenshots/ into the output folder and asks the vendored make.fun library to
// write dossier.json, the summary the judge reads. Run it with Node 22+:
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts
//
// In the grader's container the output folder is /output; MAKEFUN_OUTPUT_DIR
// stands in for it locally. To play the game, run `node serve.ts` instead and
// open http://localhost:8080 in a desktop browser.

import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(root, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(root, 'screenshots'))) {
  cpSync(join(root, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The caps mirror the scorer's gate: at most 4 screenshots of 256 KiB each,
// at most 993 entries and 48 MiB under game/, paths up to 1000 bytes, and a
// dossier text budget of 160 KiB. Only text_max_bytes shapes the bytes; the
// rest make buildDossier refuse exactly what the scorer would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const shots = existsSync(join(out, 'screenshots'))
    ? readdirSync(join(out, 'screenshots')).filter((n) => !n.startsWith('.')).length
    : 0;
  console.log(`dossier.json written to ${out} (${Buffer.byteLength(dossier)} bytes, ${shots} screenshots)`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
