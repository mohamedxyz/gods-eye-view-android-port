import { pageBack } from './pageBack.mjs';
import { HOSTED_ORIGIN, pageLinks, sharedPath } from './pageLinks.mjs';
import { pageSaves } from './pageSaves.mjs';

/**
 * The script the page loads before the application. It supplies the browser
 * keys at launch, so none is built into the APK, and adapts two things that
 * differ from the Vite server.
 */
function pageSetup() {
  const pageFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    let url;
    try {
      url = new URL(
        input instanceof Request ? input.url : input,
        location.href,
      );
    } catch {
      return pageFetch(input, init);
    }
    if (url.origin !== location.origin) return pageFetch(input, init);
    // Some loaders omit credentials; this server needs its launch cookie.
    const response = await pageFetch(input, {
      ...init,
      credentials: 'same-origin',
    });
    // Vite's client reloads the page after a key is saved; nothing does here.
    if (url.pathname === '/api/setup/keys' && response.ok)
      setTimeout(() => location.reload(), 1200);
    return response;
  };
}

/** @param {Record<string, string|undefined>} env */
export function bootstrapScript(env) {
  const values = {
    __GEV_GOOGLE_KEY__: env.GOOGLE_MAPS_API_KEY || '',
    __GEV_CESIUM_TOKEN__: env.CESIUM_ION_TOKEN || '',
    __GEV_MAPILLARY_TOKEN__: env.MAPILLARY_CLIENT_TOKEN || '',
  };
  return [
    `Object.assign(window, ${JSON.stringify(values)});`,
    `(${pageSetup})();`,
    `(${pageSaves})();`,
    `(${pageLinks})(${sharedPath}, ${JSON.stringify(HOSTED_ORIGIN)});`,
    `(${pageBack})();`,
    '',
  ].join('\n');
}
