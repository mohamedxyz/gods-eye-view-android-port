export const MOBILE_SHELL_CLASS = 'mobile-shell';
export const MOBILE_SHEET_ATTR = 'data-mobile-sheet';

/**
 * A phone on its side: a finger-only screen no taller than a phone is wide.
 * The width cap leaves out a tablet whose window the keyboard has shrunk.
 */
export const PHONE_LANDSCAPE_MEDIA_QUERY =
  '(pointer: coarse) and (max-width: 1000px) and (max-height: 500px)';

/**
 * When the page takes the phone layout. The stylesheets repeat it, since a
 * media query cannot read a variable (phoneLandscape.test.mjs compares them).
 */
export const MOBILE_SHELL_MEDIA_QUERY = `(max-width: 720px), ${PHONE_LANDSCAPE_MEDIA_QUERY}`;

/**
 * Panels each sheet expands. A sheet also shows its rail's other panels
 * collapsed (Scenes under Layers), per styles/mobile-shell.css.
 */
export const MOBILE_SHEET_PANELS = Object.freeze({
  layers: Object.freeze(['data-panel']),
  // Radio, Missions and Cameras are in Context's Inspect view. Weather,
  // News and Recent Imagery have their own list tabs inside Context.
  context: Object.freeze(['global-context-panel']),
  more: Object.freeze(['pp-toggles']),
});

/**
 * @param {string} panelId
 * @returns {string|null} The sheet that presents `panelId`.
 */
export function sheetForPanelId(panelId) {
  // The Layers sheet also contains Tools and preserves its disclosure.
  if (panelId === 'utilities-panel') return 'layers';
  for (const [sheet, ids] of Object.entries(MOBILE_SHEET_PANELS)) {
    if (ids.includes(panelId)) return sheet;
  }
  return null;
}

/** Body modes that obscure the Context rail while leaving its disclosure open. */
export function isContextRailModeCovered(body = globalThis.document?.body) {
  return Boolean(
    body?.classList.contains('ui-clean-view') ||
    body?.classList.contains('recording-mode') ||
    body?.classList.contains('stories-mode') ||
    body?.classList.contains('ui-embed'),
  );
}

/**
 * Body modes in which Context cannot show a selection (embed, Cockpit,
 * recording, stories, scene playback): `exitContextSelectionView` refuses.
 */
export function isContextSelectionBlocked(body = globalThis.document?.body) {
  return [
    'ui-embed',
    'cockpit-mode',
    'recording-mode',
    'stories-mode',
    'scene-playback-mode',
  ].some((mode) => body?.classList.contains(mode));
}

/** Whether a body mode or the event panel covers the Context rail. */
export function isContextRailCovered(body = globalThis.document?.body) {
  return (
    isContextRailModeCovered(body) ||
    Boolean(body?.querySelector?.('#right-context-rail.bhote-event-active'))
  );
}

/** Whether the rail is available on the current desktop or phone surface. */
export function isContextSurfaceVisible(body = globalThis.document?.body) {
  return (
    !isContextRailCovered(body) &&
    (!body?.classList.contains(MOBILE_SHELL_CLASS) ||
      body.getAttribute(MOBILE_SHEET_ATTR) === 'context')
  );
}
