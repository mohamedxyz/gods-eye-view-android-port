/**
 * Runs in the page. A WebView ignores blob downloads, so a click on a download
 * link sends the file to the app's server, which hands it to Android's "Save
 * as" screen. Self-contained: the bootstrap script carries its source.
 */
export function pageSaves() {
  // Exports revoke their blob URL right after the click; the blob stays here.
  const blobs = new Map();
  const createUrl = URL.createObjectURL.bind(URL);
  const revokeUrl = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (source) => {
    const url = createUrl(source);
    if (source instanceof Blob) blobs.set(url, source);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    blobs.delete(String(url));
    revokeUrl(url);
  };

  async function save(name, href, held) {
    try {
      const blob = held ?? (await (await fetch(href)).blob());
      const query = new URLSearchParams({ name, type: blob.type });
      // The browser streams the blob; it is never one string in memory.
      const answer = await fetch(`/android/save?${query}`, {
        method: 'POST',
        body: blob,
      });
      if (!answer.ok) throw new Error(await answer.text());
    } catch (error) {
      console.error('[android] save failed', error);
      window.alert(`The file could not be saved. ${error?.message ?? ''}`);
    }
  }

  /** Takes over a download link's click; false leaves it to the WebView. */
  function take(link) {
    const url = new URL(link.href, location.href);
    if (
      url.protocol !== 'blob:' &&
      url.protocol !== 'data:' &&
      url.origin !== location.origin
    )
      return false;
    const name = link.download || url.pathname.split('/').pop() || 'download';
    void save(name, link.href, blobs.get(link.href));
    return true;
  }

  window.addEventListener(
    'click',
    (event) => {
      const link = event.composedPath()[0]?.closest?.('a[download][href]');
      if (link && take(link)) event.preventDefault();
    },
    true,
  );
  // A click on a link outside the document never reaches the window.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.isConnected && this.matches('[download][href]') && take(this))
      return;
    click.call(this);
  };
}
