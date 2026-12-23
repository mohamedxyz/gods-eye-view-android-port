/** The web app as the APK ships it: keys come from the bootstrap script. */
import { defineConfig } from 'vite';
import { createBrowserViteConfig } from '../../build/vite.js';

export default defineConfig(({ command }) => {
  const config = createBrowserViteConfig({
    command,
    plugins: [
      {
        name: 'android-bootstrap',
        transformIndexHtml: () => [
          {
            tag: 'script',
            attrs: { src: '/android-bootstrap.js' },
            injectTo: 'head-prepend',
          },
        ],
      },
    ],
  });
  Object.assign(config.define, {
    'import.meta.env.GOOGLE_MAPS_API_KEY': '__GEV_GOOGLE_KEY__',
    'import.meta.env.CESIUM_ION_TOKEN': '__GEV_CESIUM_TOKEN__',
    'import.meta.env.MAPILLARY_CLIENT_TOKEN': '__GEV_MAPILLARY_TOKEN__',
  });
  // Never read this checkout's .env: its keys must not reach an APK.
  return { ...config, envDir: false };
});
