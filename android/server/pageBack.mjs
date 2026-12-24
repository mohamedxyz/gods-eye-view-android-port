/**
 * Runs in the page. Closes the top open surface for Android's Back, through
 * the surface's own close button or its Escape handling. Self-contained: the
 * bootstrap script carries its source.
 */
export function pageBack() {
  // Long enough for a surface to finish closing after its press.
  const CLOSING_MS = 600;
  const MAX_TRIES = 2;
  const MAX_STEPS = 8;
  const body = () => document.body;
  const shown = (element) =>
    element?.checkVisibility?.({ visibilityProperty: true }) &&
    element.getClientRects().length > 0;
  const find = (selector) =>
    [...document.querySelectorAll(selector)].filter(shown).at(-1) ?? null;
  const press = (target) =>
    (target ?? body()).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  const pressInside = (element) => {
    const focused = document.activeElement;
    press(element.contains(focused) ? focused : element);
  };
  const pressBody = () => press(body());
  const mode = (name) => () => body().classList.contains(name) && body();

  /** Top first: what is open, how it closes, and what tells its steps apart. */
  const surfaces = [
    {
      id: 'fullscreen',
      open: () => document.fullscreenElement,
      close: () => void document.exitFullscreen().catch(() => {}),
    },
    {
      id: 'popover',
      open: () => find('[popover="auto"]:popover-open'),
      close: (element) => element.hidePopover(),
    },
    {
      id: 'dialog',
      open: () => find('dialog[open]'),
      // What the browser does for Escape in a modal dialog.
      close(dialog) {
        if (dialog.dispatchEvent(new Event('cancel', { cancelable: true })))
          dialog.close();
      },
    },
    {
      id: 'modal',
      open: () =>
        find(
          '[aria-modal="true"]:not(dialog), [role="dialog"][data-owns-escape]',
        ),
      close: pressInside,
    },
    {
      id: 'language',
      open: () => find('.locale-picker.is-open'),
      close: pressBody,
    },
    {
      id: 'keys',
      open: () => find('#key-setup.visible'),
      close: (element) =>
        element.querySelector('[data-key-setup-close]').click(),
    },
    { id: 'guide', open: () => find('.gev-guide-callout'), close: pressBody },
    {
      id: 'welcome',
      open: () => find('#first-run-launcher.visible:not([aria-hidden])'),
      close: (element) =>
        element.querySelector('[data-first-run-dismiss]').click(),
    },
    {
      id: 'stories',
      open: mode('stories-mode'),
      // Story, then list, then closed: each is a step of its own.
      step: () =>
        location.href +
        document.querySelectorAll('#gev-stories *').length.toString(),
      close: pressBody,
    },
    { id: 'stories-invitation', open: () => find('#hPop'), close: press },
    {
      id: 'chat-settings',
      open: () => find('#gev-voice-panel:not([data-minimized])'),
      step: (element) => element.dataset.view ?? '',
      close(element) {
        const back = find('#gev-chat-back');
        if (back) back.click();
        else pressInside(element);
      },
    },
    {
      id: 'chat',
      open: () => find('#gev-chat-panel:not([data-minimized])'),
      close: (element) => element.querySelector('#gev-chat-close').click(),
    },
    {
      id: 'search',
      open: () => find('#gev-omnibar-list') && find('#gev-omnibar-input'),
      close: press,
    },
    {
      id: 'sheet',
      open: () => body().hasAttribute('data-mobile-sheet') && body(),
      step: (element) => element.getAttribute('data-mobile-sheet'),
      close: pressBody,
    },
    { id: 'drawing', open: mode('gev-drawing'), close: pressBody },
    {
      id: 'imagery-area',
      open: () => find('.recent-imagery-readout[data-owns-escape]'),
      close: pressBody,
    },
    {
      id: 'cockpit',
      open: mode('cockpit-mode'),
      // Its Display and Radio popovers close first.
      step: () => String(Boolean(find('.cockpit-utility-popover'))),
      close: pressBody,
    },
    { id: 'playback', open: mode('scene-playback-mode'), close: pressBody },
    {
      id: 'clean-view',
      open: mode('ui-clean-view'),
      close: () => document.getElementById('clean-view-exit')?.click(),
    },
    { id: 'card', open: () => find('#entity-card'), close: pressBody },
  ];

  // What each open surface was asked so far, by id.
  const asked = new Map();
  // Using the page again makes an earlier failed close worth another try. A
  // back swipe can send a pointerdown, but never a click.
  window.addEventListener(
    'click',
    (event) => {
      if (event.isTrusted) asked.clear();
    },
    true,
  );

  /** Whether Back closed something; false lets it leave the app. */
  function back() {
    const now = performance.now();
    for (const surface of surfaces) {
      try {
        const element = surface.open();
        if (!element) {
          asked.delete(surface.id);
          continue;
        }
        const step = surface.step?.(element) ?? '';
        const before = asked.get(surface.id);
        const same = before?.step === step;
        // Still closing: this press is spent, or it would close the next too.
        if (same && now - before.at < CLOSING_MS) return true;
        const tries = same ? before.tries + 1 : 1;
        const total = (before?.total ?? 0) + 1;
        // It does not close. Pass it by, so Back always gets out in the end.
        if (tries > MAX_TRIES || total > MAX_STEPS) continue;
        asked.set(surface.id, { step, at: now, tries, total });
        surface.close(element);
        return true;
      } catch (error) {
        console.error(`[android] back: ${surface.id}`, error);
      }
    }
    asked.clear();
    return false;
  }
  window.__gevAndroid = { ...window.__gevAndroid, back };
}
