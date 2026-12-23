import { readFileSync } from 'node:fs';
import { PHONE_LANDSCAPE_MEDIA_QUERY } from '../ui/mobileSheets.js';

// Happy DOM needs a single line for selectors and calc() values split across lines.
// It also takes a comma list of media queries as "all of them", so the phone on
// its side is left out of the lists: no fixture is one.
export function styleFixture(t, sheets, html) {
  const style = document.createElement('style');
  style.textContent = sheets
    .map((name) =>
      readFileSync(new URL(`../ui/styles/${name}.css`, import.meta.url), 'utf8')
        .replace(/\s*\n\s*/g, ' ')
        .replaceAll(`, ${PHONE_LANDSCAPE_MEDIA_QUERY}`, ''),
    )
    .join('\n');
  const host = document.createElement('div');
  host.innerHTML = html;
  document.head.append(style);
  document.body.append(host);
  t.after(() => {
    host.remove();
    style.remove();
  });
  return (selector) => getComputedStyle(host.querySelector(selector));
}
