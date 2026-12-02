/**
 * Assemble the ArmLab prototype into dist/ for static hosting (Render, or any
 * other static host).
 *
 * There is nothing to compile. The page imports three.js from ../vendor, so the
 * output keeps the same layout — dist/armwrestling next to dist/vendor — and
 * only those two directories are published, never the rest of the repository.
 * The root index.html forwards to /armwrestling/ for anyone who opens the bare
 * domain; the Mini App URL itself should point at /armwrestling/.
 *
 * Each build has a version — the commit (Render passes RENDER_GIT_COMMIT), else
 * git's, else the time — and its code and styles go under v/<version>/. The
 * page points there, so a page never loads modules of two builds, and a CDN
 * that still holds the old ones cannot serve them to the new page. The version
 * is also written into the page (<meta name="armlab-version">) and into
 * version.json, which the running app polls to say a new build is out
 * (src/version.js).
 */

import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const out = join(root, 'dist');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const skip = (path) => /(^|[/\\])\.|README\.md$/.test(path.slice(root.length));
const gitVersion = () => {
  try {
    return execSync('git rev-parse --short=7 HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};
const version = (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 7) || gitVersion() || Date.now().toString(36);

const app = join(out, 'armwrestling');
const versioned = (path) => /[/\\]armwrestling[/\\](src|styles)([/\\]|$)/.test(path.slice(root.length));
cpSync(join(root, 'armwrestling'), app, { recursive: true, filter: (p) => !skip(p) && !versioned(p) });
for (const dir of ['src', 'styles']) {
  cpSync(join(root, 'armwrestling', dir), join(app, 'v', version, dir), { recursive: true, filter: (p) => !skip(p) });
}
cpSync(join(root, 'vendor', 'three'), join(out, 'vendor', 'three'), { recursive: true, filter: (p) => !skip(p) });

// The page: its code and styles from this build's folder, and its version.
let html = readFileSync(join(root, 'armwrestling', 'index.html'), 'utf8');
const swap = (from, to) => {
  if (!html.includes(from)) throw new Error(`armwrestling/index.html has no ${from}`);
  html = html.replace(from, to);
};
swap('href="./styles/app.css"', `href="./v/${version}/styles/app.css"`);
swap('src="./src/main.js"', `src="./v/${version}/src/main.js"`);
swap('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    <meta name="armlab-version" content="${version}" />`);
writeFileSync(join(app, 'index.html'), html);
writeFileSync(join(app, 'version.json'), `${JSON.stringify({ version, built: new Date().toISOString() })}\n`);
for (const file of [`v/${version}/src/main.js`, `v/${version}/styles/app.css`, 'version.json']) {
  if (!existsSync(join(app, file))) throw new Error(`build is missing ${file}`);
}

writeFileSync(
  join(out, 'index.html'),
  `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="0; url=./armwrestling/" />
    <title>ArmLab</title>
    <script>location.replace('./armwrestling/' + location.search + location.hash);</script>
  </head>
  <body><a href="./armwrestling/">ArmLab</a></body>
</html>
`,
);

console.log(`ArmLab ${version} built into ${out}`);
