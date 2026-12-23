/**
 * Builds everything the app unpacks on first launch into the folder given as
 * the first argument: the web app, the bundled server and the files it reads.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { API_CSP, BROWSER_HEADERS } from '../../build/vite.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = path.resolve(process.argv[2] ?? 'android/app/build/payload');
if (!out.startsWith(path.join(root, 'android') + path.sep))
  throw new Error(`Refusing to replace ${out}: it is outside android/`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  root,
  configFile: path.join(root, 'android/payload/web.vite.config.mjs'),
  logLevel: 'warn',
  // Relative: vite-plugin-cesium joins outDir to the root even when absolute.
  build: {
    outDir: path.relative(root, path.join(out, 'dist')),
    emptyOutDir: true,
  },
});

/**
 * Server modules find their files relative to themselves. In the bundle each
 * keeps the address it has in the repository, under GEV_ROOT.
 */
const keepModuleAddresses = {
  name: 'keep-module-addresses',
  transform: {
    order: 'pre',
    handler(code, id) {
      const file = path.relative(root, id.split('?')[0]).replaceAll('\\', '/');
      if (/^(\.\.|node_modules)/.test(file)) return null;
      if (!code.includes('import.meta.url')) return null;
      let prelude = "import { pathToFileURL as __toUrl } from 'node:url';";
      let text = code;
      const wsRequire = "createRequire(import.meta.url)('ws')";
      if (text.includes(wsRequire)) {
        prelude += "import * as __ws from 'ws';";
        text = text.replaceAll(wsRequire, '(__ws.default ?? __ws)');
      }
      text = text.replaceAll(
        'import.meta.url',
        `__toUrl(process.env.GEV_ROOT + ${JSON.stringify(`/${file}`)}).href`,
      );
      return { code: prelude + text, map: null };
    },
  },
};

async function bundle(entry, file, external = []) {
  await build({
    root,
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [keepModuleAddresses],
    ssr: { noExternal: true, external, target: 'node' },
    build: {
      ssr: path.join(root, entry),
      outDir: path.join(out, path.dirname(file)),
      emptyOutDir: false,
      target: 'node24',
      minify: false,
      rolldownOptions: {
        output: {
          format: 'es',
          entryFileNames: path.basename(file),
          codeSplitting: false,
          // A bundled CommonJS WebAssembly loader reads these.
          banner:
            'const __filename = import.meta.filename, __dirname = import.meta.dirname;',
        },
      },
    },
  });
}
const wasm = '@meri-imperiumi/eccodes-wasm';
const worker = 'server/providers/wind/decode-worker.js';
await bundle('android/server/main.mjs', 'server.mjs');
await bundle(worker, worker, [wasm]);

for (const file of [
  'config',
  'public/quebec-cameras.json',
  'src/data/local_data/cctv_ground_heights',
  'src/data/local_data/natural_earth',
  `node_modules/${wasm}`,
])
  cpSync(path.join(root, file), path.join(out, file), { recursive: true });

writeFileSync(path.join(out, 'package.json'), '{"type":"module"}\n');
writeFileSync(
  path.join(out, 'headers.json'),
  JSON.stringify({
    headers: BROWSER_HEADERS,
    apiHeaders: {
      'Content-Security-Policy': API_CSP,
      'X-Content-Type-Options': 'nosniff',
    },
  }),
);
if (!existsSync(path.join(out, 'dist/cesium/Cesium.js')))
  throw new Error('The web build has no Cesium');
if (
  /import\.meta\.url/.test(readFileSync(path.join(out, 'server.mjs'), 'utf8'))
)
  console.warn('server.mjs still uses import.meta.url');
console.log(`Payload ready in ${out}`);
