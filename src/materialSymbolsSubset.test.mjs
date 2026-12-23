import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_NAMES, TEXT_FONTS, googleFontsPlugin } from '../build/fonts.js';
import { woff2Ligatures } from './testSupport/woff2Ligatures.mjs';
import { WILDLIFE_BADGE_GLYPHS } from './layers/wildlifeSightings/sprites.js';

const SRC_ROOT = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = path.resolve(SRC_ROOT, '..');
const INDEX_HTML = path.join(REPO_ROOT, 'index.html');

/** The glyph written as element text: `<span class="material-symbols-outlined">radar</span>`. */
const SPAN_TEXT =
  /class="[^"]*material-symbols-outlined[^"]*"[^>]*>\s*([a-z0-9_]+)\s*</g;
/** A glyph chosen in a Vue template: `<span class="material-symbols-outlined">{{ a ? 'x' : 'y' }}</span>`. */
const SPAN_MUSTACHE =
  /class="[^"]*material-symbols-outlined[^"]*"[^>]*>\s*\{\{([^}]{0,400})\}\}\s*</g;
/** A whole `textContent =` statement, across lines, so a multi-line ternary is read once. */
const TEXT_ASSIGNMENT = /(?:textContent|innerText)\s*=\s*([^;]{0,400})/gs;
const STRING_LITERAL = /['"`]([a-z0-9_]{2,})['"`]/g;
/** A rail or menu item's glyph: `{ icon: 'layers' }`, rendered by `UiIcon`. */
const ICON_PROPERTY = /\bicon:\s*['"]([a-z0-9_]+)['"]/g;
/** A glyph named in a Vue template: `<UiIcon name="info">`, `<Card icon="play_circle">`. */
const UI_ICON_NAME = /<UiIcon\b[^>]*?\sname="([a-z0-9_]+)"/g;
const ICON_ATTRIBUTE = /\sicon="([a-z0-9_]+)"/g;
/** A lookup of glyphs: `const STATUS_ICONS = { failed: 'error' }`. */
const ICON_MAP =
  /\b[A-Z][A-Z_]*_ICONS?\s*=\s*(?:Object\.freeze\()?\{([^}]*)\}/g;
const MAP_VALUE = /:\s*['"]([a-z0-9_]+)['"]/g;

/**
 * Files that SHIP markup. Tests assert on markup, they do not render it.
 *
 * The panel markup lives in Vue views under `src`, so markup there is read as
 * well: a glyph named only in a view is still a glyph the font has to carry.
 */
function sourceFiles(directory = SRC_ROOT) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (absolute === path.join(SRC_ROOT, 'testSupport')) continue;
    if (entry.isDirectory()) files.push(...sourceFiles(absolute));
    else if (
      entry.isFile() &&
      /\.(js|mjs|html|vue)$/.test(entry.name) &&
      !entry.name.endsWith('.test.mjs')
    ) {
      files.push(absolute);
    }
  }
  return [...files.sort(), INDEX_HTML];
}

/**
 * Glyph names the sources ask the icon font for.
 *
 * Errs WIDE on purpose. A name that is no glyph costs nothing — Google ignores
 * an unknown `icon_names` entry, and NOT_GLYPHS lists it below — while a glyph
 * the subset is missing breaks the interface SILENTLY: the ligature never
 * forms, so the element renders the literal word `right_panel_open` instead of
 * falling back to a visible box.
 *
 * A literal to the LEFT of a `?` is the condition being tested, not the text
 * being shown, so it is dropped: `status === 'loading' ? …` must not enrol
 * `loading`. Optional chaining is neutralised first — `payload?.newsStatus`
 * is not a ternary, and splitting on its `?` would keep the condition.
 * @returns {Map<string, string>} glyph -> the first file that names it.
 */
function referencedGlyphs() {
  const found = new Map();
  for (const glyph of Object.values(WILDLIFE_BADGE_GLYPHS))
    found.set(glyph, 'src/layers/wildlifeSightings/sprites.js');
  for (const file of sourceFiles()) {
    const source = readFileSync(file, 'utf8');
    const relative = path.relative(REPO_ROOT, file).split(path.sep).join('/');
    const add = (glyph) => {
      if (!found.has(glyph)) found.set(glyph, relative);
    };
    for (const match of source.matchAll(SPAN_TEXT)) add(match[1]);
    for (const match of source.matchAll(ICON_PROPERTY)) add(match[1]);
    for (const match of source.matchAll(UI_ICON_NAME)) add(match[1]);
    for (const match of source.matchAll(ICON_ATTRIBUTE)) add(match[1]);
    for (const [, body] of source.matchAll(ICON_MAP))
      for (const value of body.matchAll(MAP_VALUE)) add(value[1]);
    // A template glyph bound to a computed (`{{ entryIcon }}`) is whatever
    // that computed returns.
    for (const [, expression] of source.matchAll(SPAN_MUSTACHE)) {
      const name = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(expression)?.[1];
      if (!name) continue;
      const body = new RegExp(
        `\\b${name}\\s*=\\s*computed\\(\\(\\)\\s*=>\\s*\\{([\\s\\S]{0,600}?)\\n\\}\\);`,
      ).exec(source)?.[1];
      for (const literal of body?.matchAll(
        /\breturn\s+['"`]([a-z0-9_]{2,})['"`]/g,
      ) ?? [])
        add(literal[1]);
    }
    const expressions = [
      ...source.matchAll(TEXT_ASSIGNMENT),
      ...source.matchAll(SPAN_MUSTACHE),
    ];
    for (const match of expressions) {
      const statement = match[1].replaceAll('?.', '.');
      const assigned = statement.includes('?')
        ? statement.slice(statement.indexOf('?') + 1)
        : statement;
      for (const literal of assigned.matchAll(STRING_LITERAL)) add(literal[1]);
    }
  }
  return found;
}

const FONTS = path.join(SRC_ROOT, 'ui', 'fonts');

/**
 * Words the wide scan above reads as glyphs that no icon has: a vision style
 * and a switch state set as text. Listing them costs nothing.
 */
const NOT_GLYPHS = new Set(['normal', 'on']);

test('every glyph the sources render is in the icon list', () => {
  const missing = [...referencedGlyphs()]
    .filter(([glyph]) => !ICON_NAMES.includes(glyph))
    .map(([glyph, file]) => `${glyph} (${file})`);

  assert.deepEqual(
    missing,
    [],
    'Glyphs named by the sources but absent from ICON_NAMES in build/fonts.js. ' +
      'Add them there and run `npm run fonts` — a glyph the font lacks renders ' +
      'as its own name on screen: ' +
      missing.join(', '),
  );
});

test('the bundled icon font draws every glyph in the icon list', () => {
  const drawn = woff2Ligatures(
    readFileSync(path.join(FONTS, 'material-symbols-outlined.woff2')),
  );
  assert.deepEqual(
    ICON_NAMES.filter((name) => !NOT_GLYPHS.has(name) && !drawn.has(name)),
    [],
    'listed in build/fonts.js but not in the font file: run `npm run fonts`',
  );
});

test('every font is bundled: the page asks no other site for one', () => {
  const html = readFileSync(INDEX_HTML, 'utf8');
  assert.match(
    html,
    /<link rel="stylesheet" href="\/src\/ui\/fonts\/fonts\.css" \/>/,
  );
  assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/);

  const css = readFileSync(path.join(FONTS, 'fonts.css'), 'utf8');
  const files = [...css.matchAll(/url\('\.\/([^']+)'\)/g)].map(
    ([, name]) => name,
  );
  assert.equal(css.match(/url\(/g).length, files.length);
  assert.deepEqual(
    [...files].sort(),
    readdirSync(FONTS)
      .filter((name) => name.endsWith('.woff2'))
      .sort(),
  );
  for (const { family, subsets } of TEXT_FONTS)
    assert.equal(
      css.split(`font-family: '${family}'`).length - 1,
      subsets.length,
      family,
    );
});

test('the panel build takes the same fonts from Google', () => {
  const html = googleFontsPlugin().transformIndexHtml.handler(
    readFileSync(INDEX_HTML, 'utf8'),
  );
  assert.doesNotMatch(html, /ui\/fonts\/fonts\.css/);
  assert.match(html, /family=JetBrains\+Mono[^"]*family=Noto\+Sans\+Hebrew/);
  assert.match(html, /Material\+Symbols\+Outlined[^"]*icon_names=add,adjust,/);
});
