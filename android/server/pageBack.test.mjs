import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { pageBack } from './pageBack.mjs';

let present, now, pressed, listeners;
const names = ['window', 'document', 'performance', 'KeyboardEvent'];
const saved = names.map((name) =>
  Object.getOwnPropertyDescriptor(globalThis, name),
);
/** An element that is on screen while its selector is in `present`. */
const element = (extra = {}) => ({
  checkVisibility: () => true,
  getClientRects: () => [1],
  contains: () => false,
  dispatchEvent: (event) => pressed.push(event.key),
  querySelector: () => ({ click: () => pressed.push('click') }),
  ...extra,
});

beforeEach(() => {
  present = new Map();
  now = 0;
  pressed = [];
  listeners = {};
  const fakes = {
    window: { addEventListener: (type, fn) => (listeners[type] = fn) },
    document: {
      querySelectorAll: (selector) =>
        present.has(selector) ? [present.get(selector)] : [],
      body: element({
        classList: { contains: (name) => present.has(name) },
        hasAttribute: (name) => present.has(name),
        getAttribute: () => 'layers',
      }),
    },
    performance: { now: () => now },
    KeyboardEvent: class {
      constructor(type, init) {
        Object.assign(this, init);
      }
    },
  };
  for (const name of names)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: fakes[name],
    });
  pageBack();
});
afterEach(() =>
  names.forEach((name, index) => {
    if (saved[index]) Object.defineProperty(globalThis, name, saved[index]);
    else delete globalThis[name];
  }),
);
const back = () => {
  now += 1000;
  return window.__gevAndroid.back();
};

test('nothing open lets Back leave', () => {
  assert.equal(back(), false);
  assert.deepEqual(pressed, []);
});

test('the top surface closes first, one a press', () => {
  const card = '#entity-card';
  present.set(card, element());
  present.set('data-mobile-sheet', true);
  assert.equal(back(), true);
  present.delete('data-mobile-sheet');
  assert.equal(back(), true);
  present.delete(card);
  assert.equal(back(), false);
  assert.equal(pressed.length, 2);
});

test('surfaces that never close cannot trap Back', () => {
  present.set('#entity-card', element());
  present.set('data-mobile-sheet', true);
  present.set('#key-setup.visible', element());
  let presses = 1;
  while (back()) assert.ok(++presses < 30);
  assert.equal(presses, 7);
});

test('a surface that changes on every press cannot trap Back either', () => {
  const view = { dataset: {} };
  present.set('#gev-voice-panel:not([data-minimized])', element(view));
  let presses = 1;
  do view.dataset.view = String(presses);
  while (back() && ++presses < 30);
  assert.ok(presses < 12);
});

test('a second press while a surface is closing does nothing more', () => {
  present.set('data-mobile-sheet', true);
  assert.equal(back(), true);
  now += 100;
  assert.equal(window.__gevAndroid.back(), true);
  assert.equal(pressed.length, 1);
});
