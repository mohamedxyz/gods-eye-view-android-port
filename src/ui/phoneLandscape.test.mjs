// src/ui/phoneLandscape.test.mjs — a phone on its side takes the phone layout,
// a tablet or a desktop window does not, and the stylesheets agree with the
// query the scripts ask.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MOBILE_SHELL_MEDIA_QUERY,
  PHONE_LANDSCAPE_MEDIA_QUERY,
} from './mobileSheets.js';
import { readStylesheet } from '../testSupport/readStylesheet.mjs';

/** Answers a query of `(max-*: Npx)` and `(pointer: coarse)` parts. */
function matches(query, { width, height, coarse }) {
  return query.split(',').some((list) =>
    [...list.matchAll(/\(([a-z-]+):\s*([a-z0-9.]+)\)/g)].every(
      ([, feature, value]) => {
        const px = Number.parseFloat(value);
        if (feature === 'max-width') return width <= px;
        if (feature === 'min-width') return width >= px;
        if (feature === 'max-height') return height <= px;
        if (feature === 'pointer') return coarse && value === 'coarse';
        throw new Error(`unmodelled feature ${feature}`);
      },
    ),
  );
}

const css = readStylesheet(new URL('../../style.css', import.meta.url)).replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

test('phones take the phone layout either way up; tablets and desktops never', () => {
  const phone = (width, height, coarse) =>
    matches(MOBILE_SHELL_MEDIA_QUERY, { width, height, coarse });
  assert.equal(phone(412, 915, true), true);
  assert.equal(phone(915, 412, true), true);
  assert.equal(phone(667, 375, true), true);
  assert.equal(phone(1280, 800, true), false);
  assert.equal(phone(800, 1280, true), false);
  // Tablets whose window an app's keyboard has shrunk.
  assert.equal(phone(1280, 420, true), false);
  assert.equal(phone(800, 760, true), false);
  // A short desktop window.
  assert.equal(phone(915, 412, false), false);
  assert.equal(phone(1440, 900, false), false);
});

test('the shared narrow rules reach a phone on its side under the same query', () => {
  const queries = [...css.matchAll(/@media ([^{]*pointer: coarse[^{]*)\{/g)]
    .map(([, query]) => query.trim().replace(/\s+/g, ' '))
    .filter((query) => query.startsWith('(max-width'));
  assert.ok(queries.length >= 10);
  assert.deepEqual(
    [...new Set(queries.map((query) => query.slice(query.indexOf(',') + 2)))],
    [PHONE_LANDSCAPE_MEDIA_QUERY],
  );
});

test('the side layout leaves out an upright phone whose keyboard is open', () => {
  const sheet = readFileSync(
    new URL('./styles/phone-landscape.css', import.meta.url),
    'utf8',
  );
  const [, query] = /@media ([^{]+)\{/.exec(sheet);
  const side = (width, height) =>
    matches(query, { width, height, coarse: true });
  assert.equal(side(915, 412), true);
  assert.equal(side(640, 360), true);
  assert.equal(side(412, 480), false);
  assert.equal(side(1280, 420), false);
  // The bar stands at the side and the sheet takes the height beside it.
  assert.match(sheet, /#mobile-tab-bar \{[^}]*grid-auto-flow: row;/);
  assert.match(
    sheet,
    /\[data-mobile-sheet='more'\] #left-panel-stack \{[^}]*top: 0;[^}]*bottom: 0;/,
  );
});
