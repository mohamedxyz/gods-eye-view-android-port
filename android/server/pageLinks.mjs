/** Share links: what this phone gives out, and what it can open. */

/**
 * The official hosted app. It opens `/share/<code>` links without an account
 * (checked 23 December 2026); a recipient cannot reach this phone's own server.
 */
export const HOSTED_ORIGIN = 'https://app.godseyeview.ai';

/**
 * The address on this server for the first share link in `text`, or null. Takes
 * links of the hosted app and of installs on this phone, a computer or a home
 * network. Self-contained: the page runs it too.
 */
export function sharedPath(text) {
  for (const [match] of String(text ?? '').matchAll(/https?:\/\/[^\s<>"']+/g)) {
    let url;
    try {
      url = new URL(match);
    } catch {
      continue;
    }
    if (
      url.hostname !== 'app.godseyeview.ai' &&
      !/^(localhost|\[::1\]|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|[\w-]+\.local)$/.test(
        url.hostname,
      )
    )
      continue;
    // The end of a sentence is not part of the code.
    const code = /\/share\/([A-Za-z0-9_-]{8,})[/.,;:!?)\]]*$/.exec(
      url.pathname,
    )?.[1];
    if (code) return `/share/${code}`;
    // The long form: a computer's address bar.
    if (/^#v=\d+&/.test(url.hash)) return `/${url.hash}`;
  }
  return null;
}

/** Runs in the page. Self-contained apart from its arguments. */
export function pageLinks(sharedPath, hostedOrigin) {
  // This phone's address in a copied link means nothing to anyone else.
  const clipboard = navigator.clipboard;
  if (clipboard) {
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = async (text) => {
      const own = `${location.origin}/share/`;
      if (!String(text).startsWith(own)) return write(text);
      const link = `${hostedOrigin}/share/${new URL(text).pathname.split('/').pop()}`;
      const copied = write(link);
      // Android's share sheet opens as well, whether or not the copy worked.
      fetch('/android/share', { method: 'POST', body: link }).catch((error) =>
        console.error('[android] share failed', error),
      );
      return copied;
    };
  }

  /** Opens the share link in `text`; false when it has none. */
  function open(text) {
    const path = sharedPath(text);
    if (!path) return false;
    location.assign(path);
    return true;
  }

  // Pasted into search, by the paste command or a keyboard's clipboard row.
  window.addEventListener(
    'input',
    (event) => {
      const field = event.target;
      if (field?.id !== 'gev-omnibar-input') return;
      const text = field.value.trim();
      if (!/\s/.test(text) && open(text)) event.stopImmediatePropagation();
    },
    true,
  );
  window.__gevAndroid = { ...window.__gevAndroid, open };
}
