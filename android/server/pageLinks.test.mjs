import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedPath } from './pageLinks.mjs';

const CODE = 'ARCQ0jsYwuYCILgXKDxR';

test('a share link is found in a message, from the hosted app or an install', () => {
  for (const text of [
    `https://app.godseyeview.ai/share/${CODE}`,
    `See this: https://app.godseyeview.ai/share/${CODE}.`,
    `(http://localhost:4173/share/${CODE}/)`,
    `http://192.168.1.20:4173/base/share/${CODE}?lang=fr`,
    `https://example.com http://127.0.0.1:28417/share/${CODE}`,
  ])
    assert.equal(sharedPath(text), `/share/${CODE}`, text);
});

test('a long link keeps its state', () => {
  assert.equal(
    sharedPath('http://localhost:4173/#v=2&lat=30.2672&lon=-97.7431'),
    '/#v=2&lat=30.2672&lon=-97.7431',
  );
});

test('other text and other sites are not share links', () => {
  for (const text of [
    null,
    'Paris',
    CODE,
    'https://app.godseyeview.ai/',
    `https://chatgpt.com/share/${CODE}`,
    `https://app.godseyeview.ai.evil.test/share/${CODE}`,
    `http://10.0.0.1.evil.test/share/${CODE}`,
    'https://',
  ])
    assert.equal(sharedPath(text), null, String(text));
});
