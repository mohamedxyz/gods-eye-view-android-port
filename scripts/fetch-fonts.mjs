#!/usr/bin/env node
/**
 * Download the fonts build/fonts.js lists from Google Fonts into
 * src/ui/fonts/, with the stylesheet that declares them:
 *
 *   npm run fonts
 *
 * Run it after changing that list. It needs network access; the build and the
 * tests do not.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import {
  GOOGLE_ICON_CSS,
  GOOGLE_TEXT_CSS,
  TEXT_FONTS,
} from '../build/fonts.js';

const OUT = fileURLToPath(new URL('../src/ui/fonts/', import.meta.url));
/** Google serves WOFF2, split by script, only to browsers that take it. */
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

async function get(url) {
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response;
}

const property = (rule, name) =>
  new RegExp(`${name}:\\s*([^;]+);`).exec(rule)?.[1].replace(/\s+/g, ' ');
const fontUrl = (rule) =>
  /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/.exec(rule)?.[1];

async function download(url, name) {
  const bytes = Buffer.from(await (await get(url)).arrayBuffer());
  if (bytes.toString('latin1', 0, 4) !== 'wOF2')
    throw new Error(`${name} is not a WOFF2 font`);
  await writeFile(path.join(OUT, name), bytes);
  console.log(`${String(bytes.length).padStart(7)}  ${name}`);
}

await mkdir(OUT, { recursive: true });
for (const name of await readdir(OUT))
  if (name.endsWith('.woff2')) await rm(path.join(OUT, name));

const blocks = [];
const text = await (await get(GOOGLE_TEXT_CSS)).text();
const faces = [
  ...text.matchAll(/\/\* ([a-z-]+) \*\/\s*@font-face \{([^}]*)\}/g),
];
for (const { family, subsets } of TEXT_FONTS)
  for (const subset of subsets) {
    const rule = faces.find(
      ([, name, body]) =>
        name === subset && property(body, 'font-family') === `'${family}'`,
    )?.[2];
    if (!rule) throw new Error(`Google has no ${subset} file for ${family}`);
    const file = `${family.toLowerCase().replaceAll(' ', '-')}-${subset}.woff2`;
    await download(fontUrl(rule), file);
    blocks.push(`@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: ${property(rule, 'font-weight')};
  font-display: swap;
  src: url('./${file}') format('woff2');
  unicode-range: ${property(rule, 'unicode-range')};
}`);
  }

const icons = await (await get(GOOGLE_ICON_CSS)).text();
await download(fontUrl(icons), 'material-symbols-outlined.woff2');
blocks.push(`/* Blocked rather than swapped: until it loads an icon would show as its name. */
@font-face {
  font-family: 'Material Symbols Outlined';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url('./material-symbols-outlined.woff2') format('woff2');
}

.material-symbols-outlined {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  font-size: 24px;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  -webkit-font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
}`);

await writeFile(
  path.join(OUT, 'fonts.css'),
  await format(
    `/* Written by scripts/fetch-fonts.mjs (\`npm run fonts\`) from build/fonts.js. */
${blocks.join('\n\n')}
`,
    { parser: 'css', singleQuote: true },
  ),
);
