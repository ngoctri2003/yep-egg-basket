// Copies third-party browser files from node_modules into public/vendor so the app
// does not depend on a CDN during the event.
import { copyFile, mkdir } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const out = new URL('public/vendor/', root);

const files = [
  ['node_modules/three/build/three.module.min.js', 'three.module.min.js'],
  ['node_modules/canvas-confetti/dist/confetti.module.mjs', 'confetti.module.mjs'],
  ['node_modules/qrcode-generator/qrcode.js', 'qrcode.js'],
];
for (const weight of ['500', '700', '800']) {
  for (const subset of ['latin', 'vietnamese']) {
    const name = `be-vietnam-pro-${subset}-${weight}-normal.woff2`;
    files.push([`node_modules/@fontsource/be-vietnam-pro/files/${name}`, `fonts/${name}`]);
  }
}

for (const style of ['600-normal', '700-normal', '400-italic']) {
  for (const subset of ['latin', 'vietnamese']) {
    const name = `playfair-display-${subset}-${style}.woff2`;
    files.push([`node_modules/@fontsource/playfair-display/files/${name}`, `fonts/${name}`]);
  }
}

await mkdir(new URL('fonts/', out), { recursive: true });
for (const [from, to] of files) {
  await copyFile(new URL(from, root), new URL(to, out));
}
console.log(`Copied ${files.length} vendor files to public/vendor`);
