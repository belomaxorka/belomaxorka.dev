// Minifies the site's own scripts and stylesheets, in place: for the copy of the site CI ships, never for the
// repository itself, whose files are served as they are when the site runs locally.
//
//   npm ci --ignore-scripts --prefix tools/build && node tools/build/minify.mjs <a copy of the site>
//
// Every file stays a file of its own under its own name: the templates name them, and site-api versions them by their
// contents. css/site.css is left alone: site-api finds its @import lines one to a line, joins the files they name and
// versions the fonts' url()s. No target: the browsers get the code that was written, only shorter.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { transform } from 'esbuild';

const dir = process.argv[2];
if (!dir) { console.error('usage: node minify.mjs <a copy of the site>'); process.exit(2); }
if (existsSync(join(dir, '.git'))) { console.error(`${dir} is a repository, not a copy of the site: its sources would be lost`); process.exit(2); }

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const entry = join(dir, 'assets', 'css', 'site.css');
const files = [...walk(join(dir, 'assets', 'js')), ...walk(join(dir, 'assets', 'css'))]
  .filter((f) => ['.js', '.css'].includes(extname(f)) && f !== entry);

const sum = { '.js': [0, 0, 0, 0], '.css': [0, 0, 0, 0] };
let failed = false;
for (const f of files) {
  const src = readFileSync(f, 'utf8'), ext = extname(f);
  try {
    const { code, warnings } = await transform(src, { loader: ext.slice(1), minify: true, legalComments: 'none', charset: 'utf8', sourcefile: relative(dir, f) });
    // A warning is a mistake in the source (a property misspelt, a brace too many): CI stops at it.
    for (const w of warnings) { failed = true; console.error(`${w.location?.file}:${w.location?.line}: ${w.text}`); }
    writeFileSync(f, code);
    const s = sum[ext];
    [src.length, code.length, gzipSync(src).length, gzipSync(code).length].forEach((n, i) => { s[i] += n; });
  } catch (e) {
    failed = true;
    console.error(e.message);
  }
}
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
for (const [ext, [a, b, c, d]] of Object.entries(sum)) console.log(`${ext}: ${kb(a)} -> ${kb(b)}, gzipped ${kb(c)} -> ${kb(d)}`);
process.exit(failed ? 1 : 0);
