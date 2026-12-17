// Builds dist-preview/: a self-contained preview that runs in the browser with no server.
// The phone page becomes phone.html and the preview harness becomes index.html.
// Libraries and fonts load from cdn.jsdelivr.net at the exact versions in node_modules,
// so the bundle holds only this project's own files.
import { cp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const out = new URL('dist-preview/', root);
const at = (path) => new URL(path, root);
const version = async (pkg) => JSON.parse(await readFile(at(`node_modules/${pkg}/package.json`), 'utf8')).version;

const cdn = 'https://cdn.jsdelivr.net/npm';
const three = `${cdn}/three@${await version('three')}/build/three.module.min.js`;
const confetti = `${cdn}/canvas-confetti@${await version('canvas-confetti')}/dist/confetti.module.mjs`;
const qrcode = `${cdn}/qrcode-generator@${await version('qrcode-generator')}/qrcode.js`;
const fonts = {
  'be-vietnam-pro': `${cdn}/@fontsource/be-vietnam-pro@${await version('@fontsource/be-vietnam-pro')}/files/`,
  'playfair-display': `${cdn}/@fontsource/playfair-display@${await version('@fontsource/playfair-display')}/files/`,
};

function toCdn(html) {
  return html
    .replace('"./vendor/three.module.min.js"', JSON.stringify(three))
    .replace('"./vendor/confetti.module.mjs"', JSON.stringify(confetti))
    .replace('src="vendor/qrcode.js"', `src="${qrcode}"`);
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(at('public/assets/'), new URL('assets/', out), { recursive: true });

let css = await readFile(at('public/assets/style.css'), 'utf8');
css = css.replace(/url\('\.\.\/vendor\/fonts\/(be-vietnam-pro|playfair-display)-/g, (_, family) => `url('${fonts[family]}${family}-`);
await writeFile(new URL('assets/style.css', out), css);

await copyFile(at('public/favicon.svg'), new URL('favicon.svg', out));
await writeFile(new URL('screen.html', out), toCdn(await readFile(at('public/screen.html'), 'utf8')));
await writeFile(new URL('phone.html', out), toCdn(await readFile(at('public/index.html'), 'utf8')));
const admin = await readFile(at('public/admin.html'), 'utf8');
await writeFile(new URL('admin.html', out), admin.replace('href="index.html"', 'href="phone.html"'));
await copyFile(at('preview/index.html'), new URL('index.html', out));
await copyFile(at('preview/preview.js'), new URL('preview.js', out));
await copyFile(at('preview/memory-backend.js'), new URL('memory-backend.js', out));
await copyFile(at('dev/sample-data.json'), new URL('sample-data.json', out));
await writeFile(
  new URL('config.js', out),
  `window.YEP_CONFIG = ${JSON.stringify({ preview: true, supabaseUrl: '', supabaseKey: '', playUrl: '' })};\n`,
);
console.log('Built dist-preview/');
