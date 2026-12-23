/**
 * Entry of the Node process inside the Android app. The app sets GEV_ROOT (the
 * unpacked files, also the working directory), GEV_APP_TOKEN, GEV_APP_PORT and
 * GEV_READY_FILE before Node starts, and GEV_OUTBOX, the folder it watches for
 * files to save and links to share.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { localProviderPlugins } from '../../server/providers/local.js';
import { apiNotFoundPlugin } from '../../server/standalone/api-not-found.js';
import { googleTokenUnavailablePlugin } from '../../server/standalone/google-token-unavailable.js';
import { standaloneVoiceTools } from '../../server/standalone/voiceTools.js';
import { bootstrapScript } from './bootstrap.mjs';
import { createDeviceRoutes } from './device.mjs';
import { createHttpApp } from './httpApp.mjs';

const root = process.env.GEV_ROOT;
const token = process.env.GEV_APP_TOKEN;
const port = Number(process.env.GEV_APP_PORT);
const readyFile = process.env.GEV_READY_FILE;
if (!root || !token || !port || !readyFile)
  throw new Error('GEV_ROOT, GEV_APP_TOKEN, GEV_APP_PORT and GEV_READY_FILE');

try {
  const saved = parseEnv(fs.readFileSync(path.join(root, '.env'), 'utf8'));
  for (const [name, value] of Object.entries(saved))
    process.env[name] ??= value;
} catch (error) {
  if (error.code !== 'ENOENT') console.error('[server] .env not read', error);
}

// One failed provider request must not take the whole app down.
process.on('unhandledRejection', (error) =>
  console.error('[server] unhandled rejection', error),
);

const { headers, apiHeaders } = JSON.parse(
  fs.readFileSync(path.join(root, 'headers.json'), 'utf8'),
);
const { httpServer, middlewares } = createHttpApp({
  root: path.join(root, 'dist'),
  token,
  port: () => port,
  headers,
  apiHeaders,
  bootstrap: () => bootstrapScript(process.env),
});

middlewares.use(
  '/android',
  createDeviceRoutes({
    folder: process.env.GEV_OUTBOX || path.join(root, '.outbox'),
    origin: `http://127.0.0.1:${port}`,
  }),
);

const tools = standaloneVoiceTools();
const server = {
  middlewares,
  httpServer,
  config: { root, logger: console, server: {}, preview: {} },
  // A saved key is already live in process.env; the page reloads itself.
  restart: async () => {},
};
for (const plugin of [
  ...localProviderPlugins({
    realtime: { tools },
    gemini: { tools },
    // Off to save mobile data and memory: a layer loads when switched on.
    layerCountWarmup: false,
  }),
  googleTokenUnavailablePlugin(),
  apiNotFoundPlugin(),
]) {
  const hook = plugin.configurePreviewServer ?? plugin.configureServer;
  try {
    await (hook?.handler ?? hook)?.call(plugin, server);
  } catch (error) {
    console.error(`[server] provider ${plugin.name} did not start`, error);
  }
}

httpServer.on('error', (error) => {
  // Never fall back to another port: whoever holds this one is not us.
  console.error(`[server] cannot listen on ${port}: ${error.message}`);
  process.exit(1);
});
httpServer.listen(port, '127.0.0.1', () => {
  const staged = `${readyFile}.tmp`;
  fs.writeFileSync(staged, token, { mode: 0o600 });
  fs.renameSync(staged, readyFile);
  console.log(`[server] ready on ${port}, Node ${process.version}`);
});
