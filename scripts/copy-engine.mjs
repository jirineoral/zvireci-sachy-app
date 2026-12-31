// Copies the single-threaded lite Stockfish build from node_modules into public/engine/
// so Vite serves it verbatim (dev) and copies it into dist/ (build). The glue script
// finds its .wasm next to itself by name, so both files must stay side by side.
// Runs from the npm `postinstall` script. public/engine/ is git-ignored.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = join(root, 'node_modules', 'stockfish', 'bin');
const targetDir = join(root, 'public', 'engine');
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
// The engine is GPL-3.0: its licence text is published next to the binaries.
const licence = { source: join(root, 'node_modules', 'stockfish', 'Copying.txt'), target: 'LICENSE-GPL-3.0.txt' };

mkdirSync(targetDir, { recursive: true });

// sha256 of the two engine files as shipped by stockfish@19.0.2. A mismatch means a
// different package version or a tampered node_modules: stop instead of publishing it.
// UPDATE THESE (and ENGINE_WASM_BYTES in src/main.ts) when the engine version changes.
const EXPECTED_SHA256 = {
  'stockfish-19-lite-single.js': '2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c',
  'stockfish-19-lite-single.wasm': 'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de',
};
for (const file of files) {
  const source = join(sourceDir, file);
  if (!existsSync(source)) {
    console.error(`copy-engine: missing ${source} — is the "stockfish" package installed?`);
    process.exit(1);
  }
  const digest = createHash('sha256').update(readFileSync(source)).digest('hex');
  if (digest !== EXPECTED_SHA256[file]) {
    console.error(`copy-engine: ${file} has sha256 ${digest}, expected ${EXPECTED_SHA256[file]} — engine version changed or file tampered; refusing to copy`);
    process.exit(1);
  }
  copyFileSync(source, join(targetDir, file));
  console.log(`copy-engine: ${file} -> public/engine/`);
}
if (!existsSync(licence.source)) {
  console.error(`copy-engine: missing ${licence.source} — the GPL text must ship with the engine`);
  process.exit(1);
}
copyFileSync(licence.source, join(targetDir, licence.target));
// Engine files of an earlier version would be published (and cached by the service worker) too.
for (const name of readdirSync(targetDir)) {
  if (/^stockfish-.*\.(js|wasm)$/.test(name) && !files.includes(name)) {
    rmSync(join(targetDir, name));
    console.log(`copy-engine: removed old ${name}`);
  }
}
console.log(`copy-engine: ${licence.target} -> public/engine/`);
